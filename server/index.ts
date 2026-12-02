import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { query, transaction, init } from "./db.ts";
import { work } from "./worker.ts";
import { pdfText } from "./model.ts";
import {
  key,
  pick,
  org,
  title,
  preprocess,
  csvRecords,
  csvLine,
  companyFacts,
} from "./rules.ts";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
class HttpError extends Error {
  status: number;
  constructor(status: number, msg: string) {
    super(msg);
    this.status = status;
  }
}
async function body(req: IncomingMessage, max: number) {
  let size = 0;
  const parts: Buffer[] = [];
  for await (const buf of req) {
    size += buf.length;
    if (size > max) throw new HttpError(413, "Upload exceeds the size limit.");
    parts.push(buf);
  }
  return Buffer.concat(parts);
}
const summary = (rows: any[]) =>
  Object.fromEntries(rows.map((r) => [r.state, Number(r.n)]));
async function create(req: IncomingMessage, owner: string) {
  const raw = await body(req, 54 * 1024 * 1024);
  const data = await new Response(new Uint8Array(raw), {
    headers: { "Content-Type": req.headers["content-type"] || "" },
  })
    .formData()
    .catch(() => {
      throw new HttpError(400, "Choose a CSV and PDF to upload.");
    });
  const csv = data.get("csv"),
    pdf = data.get("pdf"),
    name = String(data.get("name") || "").trim();
  if (
    !name ||
    name.length > 120 ||
    !(csv instanceof File) ||
    !(pdf instanceof File) ||
    !csv.size ||
    !pdf.size
  )
    throw new HttpError(
      400,
      "Provide a campaign name, a leads CSV and an ICP PDF.",
    );
  if (csv.size > 48 * 1024 * 1024 || pdf.size > 5 * 1024 * 1024)
    throw new HttpError(413, "CSV limit is 48 MB. PDF limit is 5 MB.");
  const records = csvRecords(await csv.text()),
    header = records.next().value;
  if (!header || header.error)
    throw new HttpError(400, "Missing or invalid CSV header.");
  const headers: string[] = header.cells.map((s: string) => s.trim()),
    keys = headers.map(key);
  if (
    !keys.includes("email") ||
    !keys.some((k) => ["jobtitle", "title"].includes(k)) ||
    keys.some((k) => !k) ||
    new Set(keys).size !== keys.length
  )
    throw new HttpError(
      400,
      "Use distinct, nonempty headers including Email and Title.",
    );
  const profile = await pdfText(Buffer.from(await pdf.arrayBuffer())).catch(
    (e) => {
      throw new HttpError(422, e.message);
    },
  );
  const id = randomUUID(),
    seen = new Set<string>();
  await transaction(async (q) => {
    await q(
      "INSERT INTO campaigns(id,owner,name,created,status,csv,pdf,headers,profile,company_prompt,title_prompt) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      [
        id,
        owner,
        name,
        Date.now(),
        "generating",
        csv.name,
        pdf.name,
        JSON.stringify(headers),
        profile,
        "",
        "",
      ],
    );
    let batch: any[][] = [],
      num = 0;
    async function flush() {
      if (batch.length) {
        await q(
          "INSERT INTO leads(campaign,num,data,state,reason,company_key) VALUES " +
            batch.map(() => "(?,?,?,?,?,?)").join(","),
          batch.flat(),
        );
        batch = [];
      }
    }
    for (const rec of records) {
      const err =
        rec.error ||
        (rec.cells.length !== headers.length
          ? "Column count differs from header"
          : "");
      const row = Object.fromEntries(
        headers.map((h, i) => [h, rec.cells[i] || ""]),
      );
      const state = err ? "parse_error" : preprocess(pick(row, "Email"), seen);
      batch.push([
        id,
        ++num,
        JSON.stringify(row),
        state,
        err,
        hash(JSON.stringify(companyFacts(row))),
      ]);
      if (batch.length === 200) await flush();
    }
    if (!num) throw new HttpError(400, "CSV contains no data rows.");
    await flush();
  });
  return { id };
}
await init();
const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://local"),
    path = url.pathname;
  const json = (value: any, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(value));
  };
  try {
    if (path === "/health") return json({ ok: true });
    if (!path.startsWith("/api/")) {
      const file = (
        {
          "/": "index.html",
          "/app.js": "app.js",
          "/app.css": "app.css",
        } as Record<string, string>
      )[path];
      if (!file) throw new HttpError(404, "Page not found.");
      const bytes = await readFile(new URL("../dist/" + file, import.meta.url));
      res.writeHead(200, {
        "Content-Type": file.endsWith("js")
          ? "text/javascript"
          : file.endsWith("css")
            ? "text/css"
            : "text/html",
      });
      res.end(bytes);
      return;
    }
    if (
      req.method !== "GET" &&
      req.headers.origin &&
      new URL(req.headers.origin).host !== req.headers.host
    )
      throw new HttpError(403, "Cross-origin request rejected.");
    let sid = req.headers.cookie?.match(
      /(?:^|; )roister=([a-f0-9]{64})(?:;|$)/,
    )?.[1];
    if (!sid) {
      sid = randomBytes(32).toString("hex");
      res.setHeader(
        "Set-Cookie",
        "roister=" +
          sid +
          "; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000" +
          (process.env.NODE_ENV === "production" ? "; Secure" : ""),
      );
    }
    const owner = hash(sid);
    if (path === "/api/campaigns" && req.method === "POST")
      return json(await create(req, owner), 201);
    if (path === "/api/campaigns" && req.method === "GET")
      return json(
        await query(
          "SELECT c.id,c.name,c.status,c.created,(SELECT COUNT(*) FROM leads l WHERE l.campaign=c.id) AS total,(SELECT COUNT(*) FROM leads l WHERE l.campaign=c.id AND l.state=?) AS qualified FROM campaigns c WHERE owner=? ORDER BY created DESC",
          ["qualified", owner],
        ),
      );
    const match = path.match(
      /^\/api\/campaigns\/([\w-]+)(?:\/(leads|export|action))?$/,
    );
    if (!match) throw new HttpError(404, "Unknown endpoint.");
    const [, id, route] = match,
      [c] = await query("SELECT * FROM campaigns WHERE id=? AND owner=?", [
        id,
        owner,
      ]);
    if (!c) throw new HttpError(404, "Campaign not found in this browser.");
    if (!route && req.method === "GET") {
      const {
        owner: _owner,
        lease: _lease,
        expires: _expires,
        headers: _headers,
        ...detail
      } = c;
      return json({
        ...detail,
        counts: summary(
          await query(
            "SELECT state,COUNT(*) AS n FROM leads WHERE campaign=? GROUP BY state",
            [id],
          ),
        ),
      });
    }
    if (route === "action" && req.method === "POST") {
      const input = JSON.parse((await body(req, 100000)).toString());
      let next = "",
        company = c.company_prompt,
        t = c.title_prompt;
      if (c.status === "review" && input.action === "start") {
        company = String(input.company || "").trim();
        t = String(input.title || "").trim();
        if (!company || !t || Math.max(company.length, t.length) > 30000)
          throw new HttpError(
            400,
            "Both prompts must contain 1–30,000 characters.",
          );
        next = "running";
      }
      if (c.status === "running" && input.action === "pause") next = "paused";
      if (["paused", "failed"].includes(c.status) && input.action === "resume")
        next = company ? "running" : "generating";
      if (!next)
        throw new HttpError(409, "That action is unavailable at this stage.");
      const result = await query(
        "UPDATE campaigns SET status=?,company_prompt=?,title_prompt=?,lease=NULL,expires=0,error=? WHERE id=? AND status=? RETURNING id",
        [next, company, t, "", id, c.status],
      );
      if (!result.length)
        throw new HttpError(409, "Campaign status changed. Refresh and retry.");
      return json({ ok: true });
    }
    if (route === "leads" && req.method === "GET") {
      const filter = url.searchParams.get("state") || "",
        page = Math.max(
          1,
          Math.min(1000000, parseInt(url.searchParams.get("page") || "1") || 1),
        );
      const where =
          " FROM leads WHERE campaign=?" + (filter ? " AND state=?" : ""),
        params = filter ? [id, filter] : [id];
      const [count] = await query("SELECT COUNT(*) AS n" + where, params);
      const rows = await query(
        "SELECT num,state,reason,data" +
          where +
          " ORDER BY num LIMIT 30 OFFSET ?",
        [...params, (page - 1) * 30],
      );
      return json({
        total: Number(count.n),
        rows: rows.map((r) => {
          const data = JSON.parse(r.data);
          return {
            num: r.num,
            state: r.state,
            reason: r.reason,
            email: pick(data, "Email"),
            name: [pick(data, "First Name"), pick(data, "Last Name")]
              .filter(Boolean)
              .join(" "),
            company: org(data),
            title: title(data),
          };
        }),
      });
    }
    if (route === "export" && req.method === "GET") {
      if (c.status !== "completed")
        throw new HttpError(409, "Complete qualification before exporting.");
      const headers: string[] = JSON.parse(c.headers);
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="qualified-leads.csv"',
        "Cache-Control": "no-store",
      });
      res.write("\uFEFF" + csvLine(headers));
      let after = 0;
      while (!res.destroyed) {
        const rows = await query(
          "SELECT num,data FROM leads WHERE campaign=? AND state='qualified' AND num>? ORDER BY num LIMIT 500",
          [id, after],
        );
        if (!rows.length) break;
        let chunk = "";
        for (const r of rows) {
          const data = JSON.parse(r.data);
          chunk += csvLine(headers.map((h) => data[h] || ""));
          after = r.num;
        }
        if (!res.write(chunk) && !res.destroyed) {
          await new Promise<void>((resolve) => {
            const ready = () => {
              res.off("drain", ready);
              res.off("close", ready);
              resolve();
            };
            res.once("drain", ready);
            res.once("close", ready);
          });
        }
      }
      res.end();
      return;
    }
    throw new HttpError(404, "Unknown endpoint.");
  } catch (e) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const code =
      e instanceof HttpError ? e.status : e instanceof SyntaxError ? 400 : 500;
    json(
      {
        error:
          e instanceof HttpError
            ? e.message
            : code === 400
              ? "Invalid request."
              : "Request failed. Check the server configuration.",
      },
      code,
    );
    if (code === 500) console.error("Request failed:", (e as Error).name);
  }
});
server.listen(
  process.env.LISTEN_SOCKET || Number(process.env.PORT || 3000),
  () => console.log("Roister listening on port " + (process.env.PORT || 3000)),
);
void work();
