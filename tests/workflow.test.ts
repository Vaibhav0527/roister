import test from "node:test";
import { socketFetch } from "./socket.ts";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
function pdf(text: string) {
  const stream = "BT /F1 12 Tf 45 720 Td (" + text + ") Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(body.length);
    body += i + 1 + " 0 obj\n" + objects[i] + "\nendobj\n";
  }
  const xref = body.length;
  body +=
    "xref\n0 6\n0000000000 65535 f \n" +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, "0") + " 00000 n \n")
      .join("") +
    "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" +
    xref +
    "\n%%EOF";
  return new Blob([body], { type: "application/pdf" });
}
test(
  "upload, recover a failed batch, pause, restart, isolate campaigns and export",
  { timeout: 90000 },
  async () => {
    const temp = await mkdtemp(join(tmpdir(), "roister-test-"));
    let fail = true,
      modelCompanyCalls = 0,
      modelTitleCount = 0;
    const model = createServer(async (req, res) => {
      let raw = "";
      for await (const b of req) raw += b;
      const messages = JSON.parse(raw).messages,
        input = JSON.parse(messages[1].content);
      let answer;
      if (input.profile) {
        assert.match(input.profile, /research/);
        answer = {
          company: "Market research firms only",
          title: "Sales directors",
        };
      } else {
        if (fail) {
          res.writeHead(400);
          res.end();
          return;
        }
        await delay(30);
        if (input.items[0].facts.company) modelCompanyCalls++;
        else modelTitleCount += input.items.length;
        answer = {
          results: input.items.map((r: any) => ({
            id: r.id,
            fit: (
              r.facts.company
                ? r.facts.company !== "Builder"
                : r.facts.title === "Director of Sales"
            )
              ? "fit"
              : "no_fit",
            reason: "Fixture decision",
          })),
        };
      }
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(answer) } }],
        }),
      );
    });
    const sock = (name: string) =>
      process.platform === "win32"
        ? "\\\\.\\pipe\\roister-" + randomUUID()
        : join(temp, name + ".sock");
    const modelSocket = sock("model"),
      appSocket = sock("app");
    model.listen(modelSocket);
    await once(model, "listening");
    let processHandle: any;
    const address = "http://localhost";
    const fetch = (url: string, options?: RequestInit) =>
      socketFetch(appSocket, url, options);
    async function start() {
      processHandle = spawn(
        process.execPath,
        ["--import", "./tests/model-socket.ts", "server/index.ts"],
        {
          env: {
            ...process.env,
            DATABASE_URL: process.env.TEST_DATABASE_URL || "",
            NODE_ENV: "test",
            SQLITE_PATH: join(temp, "test.sqlite"),
            LISTEN_SOCKET: appSocket,
            TEST_MODEL_SOCKET: modelSocket,
            LLM_MODEL: "test",
            LLM_API_KEY: "test",
            LLM_BASE_URL: "http://model.test/v1",
          },
          stdio: ["ignore", "ignore", "inherit"],
          windowsHide: true,
        },
      );
      for (let i = 0; i < 100; i++) {
        try {
          if ((await fetch(address + "/health")).ok) return;
        } catch {}
        await delay(100);
      }
      throw Error("Server did not start");
    }
    async function stop() {
      if (
        processHandle &&
        processHandle.exitCode === null &&
        processHandle.signalCode === null
      ) {
        const exit = once(processHandle, "exit");
        processHandle.kill();
        await exit;
      }
    }
    try {
      await start();
      const index = await fetch(address + "/");
      assert.equal(index.status, 200);
      const root = address + "/api/campaigns",
        first = await fetch(root);
      const cookie = first.headers.get("set-cookie")!.split(";")[0],
        headers = { cookie };
      const csv = [
        "First Name,Last Name,Title,Company Name,Email,Company Website",
        "Dr. Mary Ann,Li,Director of Sales,Acme Inc,pat@acme.io,acme.com",
        "Jane,Smith,Director of Sales,Acme Inc,,acme.com",
        "Jan,Smith,Director of Sales,Acme Inc,xx,acme.com",
        "Duplicate,Li,Director of Sales,Acme Inc,PAT@acme.io,acme.com",
        "Bad,Row",
        "Joe,Li,Director of Sales,Builder,joe@build.com,build.com",
        "Bo,Li,Engineer,Acme Inc,bo@acme.com,acme.com",
        "Ali,Li,Director of Sales,Acme Inc,ali@gmail.com,acme.com",
        "Dan,Li,Director of Sales,Acme Inc,dan@other.com,acme.com",
      ];
      for (let i = 0; i < 1000; i++)
        csv.push(
          "Pat,Test,Director of Sales,Acme Inc,scale" +
            i +
            "@acme.com,acme.com",
        );
      for (let i = 0; i < 2000; i++)
        csv.push("Pat,Test,Director of Sales,Acme Inc,pat@acme.io,acme.com");
      const form = new FormData();
      form.set("name", "QA");
      form.set("csv", new Blob([csv.join("\n")]), "sample.csv");
      form.set(
        "pdf",
        pdf("Market research firms. Director of Sales."),
        "icp.pdf",
      );
      const reply = await fetch(root, { method: "POST", headers, body: form });
      assert.equal(reply.status, 201, await reply.clone().text());
      const { id } = await reply.json();
      const endpoint = root + "/" + id;
      const state = async () => (await fetch(endpoint, { headers })).json();
      async function wait(status: string) {
        for (let i = 0; i < 140; i++) {
          const c = await state();
          if (c.status === status) return c;
          await delay(100);
        }
        throw Error(
          "Expected " + status + "; observed " + JSON.stringify(await state()),
        );
      }
      const act = async (input: any) =>
        assert.equal(
          (
            await fetch(endpoint + "/action", {
              method: "POST",
              headers,
              body: JSON.stringify(input),
            })
          ).status,
          200,
        );
      await wait("review");
      await act({
        action: "start",
        company: "Edited market research rubric",
        title: "Sales directors",
      });
      await wait("failed");
      fail = false;
      await act({ action: "resume" });
      await act({ action: "pause" });
      await stop();
      await start();
      await wait("paused");
      await act({ action: "resume" });
      const result = await wait("completed");
      assert.equal(result.company_prompt, "Edited market research rubric");
      assert.deepEqual(result.counts, {
        blank_email: 1,
        company_no_fit: 1,
        domain_mismatch: 1,
        duplicate_email: 2001,
        malformed_email: 1,
        parse_error: 1,
        personal_email: 1,
        qualified: 1001,
        title_no_fit: 1,
      });
      assert.equal(modelCompanyCalls, 1);
      assert.equal(modelTitleCount, 1004);
      assert.equal((await fetch(endpoint)).status, 404);
      const exported = await (
        await fetch(endpoint + "/export", { headers })
      ).text();
      assert.match(
        exported,
        /"Mary","Li","Director of Sales","Acme","pat@acme.io"/,
      );
      assert.equal(exported.trim().split("\n").length, 1002);
      const page = await (
        await fetch(endpoint + "/leads?state=duplicate_email&page=2", {
          headers,
        })
      ).json();
      assert.equal(page.total, 2001);
      assert.equal(page.rows.length, 30);
    } finally {
      await stop();
      model.closeAllConnections();
      await new Promise<void>((r) => model.close(() => r()));
      await rm(temp, { recursive: true, force: true });
    }
  },
);
