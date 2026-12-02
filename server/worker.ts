import { randomUUID } from "node:crypto";
import { query, transaction } from "./db.ts";
import { classify, prompts } from "./model.ts";
import {
  cleaned,
  companyFacts,
  domainCheck,
  pick,
  title,
  website,
} from "./rules.ts";
export async function tick() {
  const now = Date.now(),
    token = randomUUID();
  const [c] = await query(
    "UPDATE campaigns SET lease=?,expires=? WHERE id=(SELECT id FROM campaigns WHERE status IN ('generating','running') AND expires<? ORDER BY created LIMIT 1) AND expires<? AND status IN ('generating','running') RETURNING *",
    [token, now + 240000, now, now],
  );
  if (!c) return false;
  try {
    if (c.status === "generating") {
      const p = await prompts(c.profile);
      await query(
        "UPDATE campaigns SET company_prompt=?,title_prompt=?,status='review',lease=NULL,expires=0 WHERE id=? AND lease=?",
        [p.company, p.title, c.id, token],
      );
      return true;
    }
    const [stage] = await query(
      "SELECT state FROM leads WHERE campaign=? AND state IN ('company_pending','title_pending','post_pending') ORDER BY CASE state WHEN 'company_pending' THEN 0 WHEN 'title_pending' THEN 1 ELSE 2 END LIMIT 1",
      [c.id],
    );
    if (!stage) {
      await query(
        "UPDATE campaigns SET status='completed',lease=NULL,expires=0 WHERE id=? AND lease=?",
        [c.id, token],
      );
      return true;
    }
    const state = stage.state,
      isCompany = state === "company_pending",
      post = state === "post_pending";
    const rows = isCompany
      ? await query(
          "SELECT * FROM leads WHERE campaign=? AND num IN (SELECT MIN(num) FROM leads WHERE campaign=? AND state=? GROUP BY company_key ORDER BY MIN(num) LIMIT 12)",
          [c.id, c.id, state],
        )
      : await query(
          "SELECT * FROM leads WHERE campaign=? AND state=? ORDER BY num LIMIT ?",
          [c.id, state, post ? 250 : 24],
        );
    const records = rows.map((r) => JSON.parse(r.data));
    const decisions = post
      ? null
      : await classify(
          isCompany ? c.company_prompt : c.title_prompt,
          rows.map((r, i) => ({
            id: r.num,
            facts: isCompany
              ? companyFacts(records[i])
              : {
                  title: title(records[i]),
                  department: pick(records[i], "Department"),
                  seniority: pick(records[i], "Seniority"),
                },
          })),
        );
    await transaction(async (q) => {
      const lock = await q(
        "UPDATE campaigns SET expires=0,lease=NULL WHERE id=? AND lease=? AND status=? RETURNING id",
        [c.id, token, "running"],
      );
      if (!lock.length) return;
      if (post) {
        const updates = rows.map((row, i) => {
          const data = records[i],
            next = domainCheck(pick(data, "Email"), website(data));
          return [
            row.num,
            next,
            JSON.stringify(next === "qualified" ? cleaned(data) : data),
            next === "qualified"
              ? "Passed all checks"
              : next.replaceAll("_", " "),
          ];
        });
        await q(
          "WITH changes(num,state,data,reason) AS (VALUES " +
            updates.map(() => "(CAST(? AS INTEGER),?,?,?)").join(",") +
            ") UPDATE leads SET state=changes.state,data=changes.data,reason=changes.reason FROM changes WHERE leads.campaign=? AND leads.num=changes.num",
          [...updates.flat(), c.id],
        );
      } else {
        const updates = rows.map((r) => {
          const d = decisions!.get(r.num)!;
          const next = isCompany
            ? d.fit === "fit"
              ? "title_pending"
              : "company_no_fit"
            : d.fit === "fit"
              ? "post_pending"
              : "title_no_fit";
          return [isCompany ? r.company_key : r.num, next, d.reason];
        });
        const placeholder = isCompany ? "(?,?,?)" : "(CAST(? AS INTEGER),?,?)";
        const match = isCompany ? "leads.company_key" : "leads.num";
        await q(
          "WITH changes(k,state,reason) AS (VALUES " +
            updates.map(() => placeholder).join(",") +
            ") UPDATE leads SET state=changes.state,reason=changes.reason FROM changes WHERE leads.campaign=? AND leads.state=? AND " +
            match +
            "=changes.k",
          [...updates.flat(), c.id, state],
        );
      }
    });
  } catch (err) {
    await query(
      "UPDATE campaigns SET status='failed',error=?,lease=NULL,expires=0 WHERE id=? AND lease=?",
      [(err as Error).message.slice(0, 350), c.id, token],
    );
  }
  return true;
}
export async function work() {
  for (;;) {
    try {
      if (await tick()) continue;
    } catch {
      console.error("Database unavailable. Retrying worker.");
    }
    await new Promise((r) => setTimeout(r, 900));
  }
}
