import psl from "psl";
export type Fields = Record<string, string>;
export const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
export function pick(row: Fields, ...names: string[]) {
  for (const name of names) {
    const k = Object.keys(row).find((k) => key(k) === key(name));
    if (k && row[k]?.trim()) return row[k].trim();
  }
  return "";
}
export const org = (r: Fields) =>
  pick(r, "Company Name", "Organization", "Company", "Organization Name");
export const title = (r: Fields) => pick(r, "Title", "Job Title");
export const website = (r: Fields) =>
  pick(
    r,
    "Company Domain",
    "Company Website",
    "Website",
    "Organization Website",
    "Organization Domain",
    "Domain",
    "Company Website URL",
    "Website URL",
    "Company Root Domain",
    "Organization Website URL",
    "Company Website Domain",
    "Company URL",
    "Root Domain",
    "Primary Domain",
  );
const emailPattern =
  /^[^\s@<>(),;:"\\[\]]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i;
export function preprocess(email: string, seen: Set<string>) {
  const e = email.trim().toLowerCase(),
    local = e.split("@")[0];
  if (!e) return "blank_email";
  if (
    !emailPattern.test(e) ||
    e.length > 254 ||
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..")
  )
    return "malformed_email";
  if (seen.has(e)) return "duplicate_email";
  seen.add(e);
  return "company_pending";
}
const publicMail = new Set(
  "gmail.com googlemail.com yahoo.com ymail.com hotmail.com outlook.com live.com msn.com icloud.com me.com aol.com protonmail.com proton.me".split(
    " ",
  ),
);
function host(s: string) {
  try {
    return new URL(s.includes("://") ? s : "https://" + s).hostname
      .toLowerCase()
      .replace(/^www\.|\.$/g, "");
  } catch {
    return "";
  }
}
export function domainCheck(email: string, site: string) {
  const a = host(email.split("@")[1] || ""),
    b = host(site);
  if (publicMail.has(a) && a !== b) return "personal_email";
  const x = psl.parse(a),
    y = psl.parse(b);
  return (a && a === b) ||
    ("sld" in x &&
      "sld" in y &&
      x.listed &&
      y.listed &&
      x.sld &&
      x.sld === y.sld)
    ? "qualified"
    : "domain_mismatch";
}
export function firstName(s: string) {
  const stripped = s
    .replace(/[^\p{L}\p{M}\s.’'-]/gu, " ")
    .trim()
    .replace(/^(?:(?:dr|professor|prof|mr|mrs|ms|miss|sir)\.?(?:\s+|$))+/i, "")
    .trim();
  return stripped !== s.trim() ? stripped.split(/\s+/)[0] : stripped;
}
export function companyName(s: string) {
  let value = s.split(/\s+(?:[-–—]|\|)\s+/)[0].trim();
  const alias = value.match(/,\s*(?:inc|ltd|llc)\.?\s*\(([^()]+)\)$/i);
  if (alias) value = alias[1];
  return value
    .replace(
      /(?:[,\s]+(?:p\.?\s*t\.?\s*e\.?[\s,]+l\.?t\.?d|co\.?[\s,]+ltd|incorporated|corporation|limited|corp|l\.?l\.?[cp]|i\.?n\.?c|l\.?t\.?d|plc|gmbh|co)\.?)+$/i,
      "",
    )
    .trim();
}
export function cleaned(r: Fields) {
  const out = { ...r };
  for (const k of Object.keys(out)) {
    if (key(k) === "firstname") out[k] = firstName(out[k]);
    if (
      [
        "companyname",
        "organization",
        "company",
        "companynameforemails",
        "organizationname",
      ].includes(key(k))
    )
      out[k] = companyName(out[k]);
    if (key(k) === "email") out[k] = out[k].trim().toLowerCase();
  }
  for (const k of Object.keys(out))
    if (key(k) === "fullname" && pick(out, "First Name"))
      out[k] = [pick(out, "First Name"), pick(out, "Last Name")]
        .filter(Boolean)
        .join(" ");
  return out;
}
export function companyFacts(r: Fields) {
  const facts: Fields = { company: org(r), website: website(r) };
  for (const [k, v] of Object.entries(r))
    if (
      v &&
      /industry|employee|headcount|description|keyword|revenue|sector|specialt|technolog|company.*(country|location|city|state|region|size)|headquarter|organization.*(country|location|size)/i.test(
        key(k),
      )
    )
      facts[k] = v.slice(0, 3000);
  return facts;
}
export function* csvRecords(
  text: string,
): Generator<{ cells: string[]; error: string }> {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const start = i,
      cells: string[] = [];
    let field = "",
      quoted = false,
      closed = false,
      error = "";
    for (;;) {
      const line = lines[i];
      for (let j = 0; j < line.length; j++) {
        const ch = line[j];
        if (quoted) {
          if (ch !== '"') field += ch;
          else if (line[j + 1] === '"') {
            field += '"';
            j++;
          } else {
            quoted = false;
            closed = true;
          }
        } else if (ch === ",") {
          cells.push(field);
          field = "";
          closed = false;
        } else if (ch === '"' && !field && !closed) quoted = true;
        else {
          if (closed || ch === '"') error = "Unexpected character in CSV field";
          field += ch;
        }
      }
      if (error && i > start) {
        i = start;
        break;
      }
      if (!quoted) break;
      if (i + 1 >= lines.length || i - start >= 100) {
        error = "Unterminated quoted field";
        i = start;
        break;
      }
      field += "\n";
      i++;
    }
    cells.push(field);
    yield { cells, error };
  }
}
export const csvLine = (values: string[]) =>
  values
    .map(
      (v) =>
        '"' +
        (/^[\s]*[=+@\-\t\r]/.test(v) ? "'" : "") +
        v.replaceAll('"', '""') +
        '"',
    )
    .join(",") + "\r\n";
