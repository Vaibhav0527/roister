import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
type Campaign = {
  id: string;
  name: string;
  status: string;
  created: number;
  total: number;
  qualified: number;
  counts: Record<string, number>;
  company_prompt: string;
  title_prompt: string;
  csv: string;
  pdf: string;
  profile: string;
  error: string;
};
const names: Record<string, string> = {
  generating: "Generating prompts",
  review: "Ready for review",
  running: "Processing",
  completed: "Completed",
  failed: "Needs attention",
  paused: "Paused",
  parse_error: "CSV parse error",
  blank_email: "Blank email",
  malformed_email: "Malformed email",
  duplicate_email: "Duplicate email",
  company_pending: "Awaiting company fit",
  company_no_fit: "Company no fit",
  title_pending: "Awaiting title fit",
  title_no_fit: "Title no fit",
  post_pending: "Awaiting data checks",
  personal_email: "Personal email",
  domain_mismatch: "Domain mismatch",
  qualified: "Qualified",
};
const format = (v: number) => Number(v || 0).toLocaleString();
async function api(path: string, options?: RequestInit) {
  const r = await fetch("/api/campaigns" + path, options);
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
function Badge({ state }: { state: string }) {
  return <span className={"badge " + state}>{names[state] || state}</span>;
}
function Stats({ items }: { items: [string, number][] }) {
  return (
    <div className="stats">
      {items.map(([label, v]) => (
        <div key={label}>
          <small>{label}</small>
          <strong>{format(v)}</strong>
        </div>
      ))}
    </div>
  );
}
function App() {
  const [route, setRoute] = useState(location.hash.slice(1)),
    [items, setItems] = useState<Campaign[]>([]),
    [c, setC] = useState<Campaign | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [tab, setTab] = useState("Overview"),
    [revision, refresh] = useState(0);
  useEffect(() => {
    const change = () => {
      setRoute(location.hash.slice(1));
      setError("");
      setC(null);
      setLoading(true);
      setTab("Overview");
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    let alive = true,
      timer: any;
    async function load() {
      try {
        if (route === "new") return;
        const d = await api(route ? "/" + encodeURIComponent(route) : "");
        if (!alive) return;
        if (route) setC(d);
        else setItems(d);
        setError("");
        if (!route || ["running", "generating"].includes(d.status))
          timer = setTimeout(load, route ? 1700 : 6000);
      } catch (e) {
        if (alive) setError((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    }
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [route, revision]);
  async function submit(fn: () => Promise<any>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const action = (data: any) =>
    submit(async () => {
      await api("/" + route + "/action", {
        method: "POST",
        body: JSON.stringify(data),
      });
      setTab("Overview");
      refresh((v) => v + 1);
    });
  return (
    <div className="shell">
      <aside>
        <a className="brand" href="#">
          <b>r</b>roister<span>.</span>
        </a>
        <div className="navlabel">WORKSPACE</div>
        <a className="nav" href="#">
          <span>▦</span> Campaigns
        </a>
      </aside>
      <main>
        <header>
          <span>Workspace</span>
          <i>/</i>
          <a href="#">Campaigns</a>
          {route && (
            <>
              <i>/</i>
              {route === "new" ? "Create campaign" : c?.name || "Campaign"}
            </>
          )}
        </header>
        <section className="page">
          {error && (
            <div role="alert" className="error">
              {error}{" "}
              <button className="link" onClick={() => refresh((v) => v + 1)}>
                Refresh
              </button>
            </div>
          )}
          {!route ? (
            <>
              <div className="heading">
                <div>
                  <p className="eyebrow">LIST BUILDING</p>
                  <h1>Campaigns</h1>
                </div>
                <a className="button primary" href="#new">
                  + Create campaign
                </a>
              </div>
              <Stats
                items={[
                  ["Campaigns", items.length],
                  [
                    "Imported leads",
                    items.reduce((a, c) => a + Number(c.total), 0),
                  ],
                  [
                    "Qualified leads",
                    items.reduce((a, c) => a + Number(c.qualified), 0),
                  ],
                ]}
              />
              <div className="card">
                <h2>Campaign directory</h2>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        {["Campaign name", "Leads", "Status", "Created"].map(
                          (s) => (
                            <th key={s}>{s}</th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <a href={"#" + c.id}>{c.name}</a>
                          </td>
                          <td>{format(c.total)}</td>
                          <td>
                            <Badge state={c.status} />
                          </td>
                          <td>
                            {new Date(Number(c.created)).toLocaleDateString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!items.length && (
                  <div className="empty">
                    <div className="tray">▤</div>
                    <h3>
                      {loading
                        ? "Loading campaigns…"
                        : "Create your first campaign"}
                    </h3>
                    <p>
                      Upload a lead list and an ideal customer profile to start
                      qualification.
                    </p>
                    {!loading && (
                      <a href="#new" className="button">
                        Create campaign
                      </a>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : route === "new" ? (
            <>
              <h1>Create campaign</h1>
              <form
                className="card form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const body = new FormData(e.currentTarget);
                  submit(async () => {
                    const d = await api("", { method: "POST", body });
                    location.hash = d.id;
                  });
                }}
              >
                <label>
                  Campaign name
                  <input
                    name="name"
                    required
                    maxLength={120}
                    placeholder="e.g. Market research firms"
                  />
                </label>
                <Upload name="csv" label="Leads CSV" hint="CSV · up to 48 MB" />
                <Upload
                  name="pdf"
                  label="Ideal customer profile"
                  hint="PDF · up to 5 MB"
                />
                <div className="actions">
                  <a href="#" className="button">
                    Cancel
                  </a>
                  <button className="primary" disabled={busy}>
                    {busy ? "Importing…" : "Create campaign"}
                  </button>
                </div>
              </form>
            </>
          ) : c ? (
            <>
              <div className="heading">
                <div>
                  <a className="back" href="#">
                    All campaigns
                  </a>
                  <h1>{c.name}</h1>
                </div>
                <Badge state={c.status} />
              </div>
              <nav>
                {["Overview", "Prompts", "Files", "Leads"].map((t) => (
                  <button
                    key={t}
                    aria-current={t === tab ? "page" : undefined}
                    onClick={() => setTab(t)}
                  >
                    {t}
                  </button>
                ))}
              </nav>
              {tab === "Overview" ? (
                <Overview
                  c={c}
                  busy={busy}
                  action={action}
                  review={() => setTab("Prompts")}
                />
              ) : tab === "Prompts" ? (
                <Prompts
                  key={c.id + c.status}
                  c={c}
                  busy={busy}
                  action={action}
                />
              ) : tab === "Files" ? (
                <div className="card">
                  <h2>Campaign inputs</h2>
                  <dl>
                    <dt>Leads CSV</dt>
                    <dd>{c.csv}</dd>
                    <dt>ICP PDF</dt>
                    <dd>{c.pdf}</dd>
                  </dl>
                  <details>
                    <summary>Extracted customer profile</summary>
                    <pre>{c.profile}</pre>
                  </details>
                </div>
              ) : (
                <Leads c={c} />
              )}
            </>
          ) : (
            <p>{loading ? "Loading campaign…" : ""}</p>
          )}
        </section>
      </main>
    </div>
  );
}
function Upload({
  name,
  label,
  hint,
}: {
  name: string;
  label: string;
  hint: string;
}) {
  const [file, setFile] = useState("");
  return (
    <label>
      {label}
      <span className="upload">
        <b>{file || "Choose " + name.toUpperCase() + " file"}</b>
        <small>{hint}</small>
        <input
          type="file"
          required
          accept={"." + name}
          name={name}
          onChange={(e) => setFile(e.target.files?.[0]?.name || "")}
        />
      </span>
    </label>
  );
}
function Overview({ c, action, busy, review }: any) {
  const n = c.counts,
    total = Object.values(n).reduce(
      (a: number, v: any) => a + Number(v),
      0,
    ) as number;
  const after =
    total -
    ["parse_error", "blank_email", "malformed_email", "duplicate_email"].reduce(
      (s, k) => s + (n[k] || 0),
      0,
    );
  const company = after - (n.company_pending || 0) - (n.company_no_fit || 0),
    title = company - (n.title_pending || 0) - (n.title_no_fit || 0);
  const done = c.status === "completed",
    stage = done
      ? 5
      : c.status === "generating" || c.status === "review"
        ? 2
        : n.company_pending
          ? 2
          : n.title_pending
            ? 3
            : 4;
  return (
    <>
      <div className="card">
        <div className="heading">
          <h2>Qualification progress</h2>
          {c.status === "review" ? (
            <button className="primary" onClick={review}>
              Review prompts
            </button>
          ) : c.status === "running" ? (
            <button disabled={busy} onClick={() => action({ action: "pause" })}>
              Pause
            </button>
          ) : ["paused", "failed"].includes(c.status) ? (
            <button
              disabled={busy}
              onClick={() => action({ action: "resume" })}
            >
              {c.status === "failed" ? "Retry" : "Resume"}
            </button>
          ) : done ? (
            <a
              className="button primary"
              href={"/api/campaigns/" + c.id + "/export"}
            >
              Export CSV
            </a>
          ) : null}
        </div>
        <ol className="steps">
          {["Import", "Clean", "Company fit", "Title fit", "Finalize"].map(
            (s, i) => (
              <li
                className={i < stage ? "done" : i === stage ? "active" : ""}
                key={s}
              >
                <b>{i < stage ? "✓" : i + 1}</b>
                {s}
              </li>
            ),
          )}
        </ol>
        <p role="status">
          {c.error ||
            (
              {
                review:
                  "Review both generated prompts before starting qualification.",
                generating:
                  "Generating editable prompts from your customer profile.",
                paused: "Processing is paused. Completed batches are saved.",
                completed: "The final qualified list is ready to export.",
                running: "Processing leads in batches.",
              } as any
            )[c.status]}
        </p>
      </div>
      <Stats
        items={[
          ["Total imported", total],
          ["After preprocessing", after],
          ["Company fit", company],
          ["Title fit", title],
          ["Final qualified", n.qualified || 0],
        ]}
      />
      <div className="card">
        <h2>Processing breakdown</h2>
        {[
          "parse_error",
          "blank_email",
          "malformed_email",
          "duplicate_email",
          "company_no_fit",
          "title_no_fit",
          "personal_email",
          "domain_mismatch",
          "qualified",
        ].map((k) => (
          <div className="line" key={k}>
            <span>{names[k]}</span>
            <strong>{format(n[k])}</strong>
          </div>
        ))}
      </div>
    </>
  );
}
function Prompts({ c, busy, action }: any) {
  const [company, setCompany] = useState(c.company_prompt),
    [title, setTitle] = useState(c.title_prompt);
  return (
    <div className="card form">
      {[
        ["Company-fit prompt", company, setCompany],
        ["Title-fit prompt", title, setTitle],
      ].map(([label, value, set]: any) => (
        <label key={label}>
          {label}
          <textarea
            readOnly={c.status !== "review"}
            value={value}
            placeholder="Awaiting prompt generation"
            onChange={(e) => set(e.target.value)}
          />
        </label>
      ))}
      {c.status === "review" && (
        <div className="actions">
          <button
            disabled={busy || !company.trim() || !title.trim()}
            className="primary"
            onClick={() => action({ action: "start", company, title })}
          >
            Save prompts and run
          </button>
        </div>
      )}
    </div>
  );
}
function Leads({ c }: { c: Campaign }) {
  const [filter, setFilter] = useState(
      c.status === "completed" ? "qualified" : "",
    ),
    [page, setPage] = useState(1),
    [data, setData] = useState<any>({ rows: [], total: 0 }),
    [error, setError] = useState("");
  const version = JSON.stringify(c.counts);
  useEffect(() => {
    let live = true;
    api("/" + c.id + "/leads?state=" + filter + "&page=" + page)
      .then((d) => {
        if (live) {
          setData(d);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [filter, page, version, c.id]);
  return (
    <div className="card">
      <div className="heading">
        <h2>Lead results</h2>
        {c.status === "completed" && (
          <a
            className="button primary"
            href={"/api/campaigns/" + c.id + "/export"}
          >
            Export CSV
          </a>
        )}
      </div>
      <select
        aria-label="Filter by outcome"
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value);
          setPage(1);
        }}
      >
        <option value="">All outcomes</option>
        {Object.keys(names)
          .slice(6)
          .map((k) => (
            <option value={k} key={k}>
              {names[k]}
            </option>
          ))}
      </select>
      {error && <p role="alert">{error}</p>}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {["Lead", "Company", "Title", "Outcome", "Reason"].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r: any) => (
              <tr key={r.num}>
                <td>
                  <strong>{r.name || "—"}</strong>
                  <small>{r.email || "—"}</small>
                </td>
                <td>{r.company}</td>
                <td>{r.title}</td>
                <td>
                  <Badge state={r.state} />
                </td>
                <td>{r.reason || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!data.rows.length && <p>No leads with this outcome.</p>}
      <div className="pager">
        <small>
          {format(data.total)} leads · Page {page} of{" "}
          {Math.max(1, Math.ceil(data.total / 30))}
        </small>
        <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
          Previous
        </button>
        <button
          disabled={page * 30 >= data.total}
          onClick={() => setPage(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
