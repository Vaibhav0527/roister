import test from "node:test";
import assert from "node:assert/strict";
import {
  firstName,
  companyName,
  domainCheck,
  csvRecords,
  preprocess,
  csvLine,
} from "../server/rules.ts";
test("assignment name cleaning examples", () => {
  for (const [raw, want] of [
    ["Dr. Mary Ann", "Mary"],
    ["Jane Smith", "Jane Smith"],
    ["🌟 Ana Maria", "Ana"],
    ["Prof. John", "John"],
  ])
    assert.equal(firstName(raw), want);
  for (const [raw, want] of [
    ["TFWW, Inc (TForce Worldwide)", "TForce Worldwide"],
    [
      "Forceget Supply Chain Logistics - Powered by AI",
      "Forceget Supply Chain Logistics",
    ],
    ["Northwind L.L.C.", "Northwind"],
    ["Atlas Pte., Ltd.", "Atlas"],
  ])
    assert.equal(companyName(raw), want);
});
test("mailbox exceptions, subdomains and public suffixes", () => {
  for (const [mail, domain, state] of [
    ["jane@gmail.com", "acme.com", "personal_email"],
    ["jane@gmail.com", "gmail.com", "qualified"],
    ["pat@acme.io", "https://www.acme.com/", "qualified"],
    ["pat@mail.acme.co.uk", "acme.com", "qualified"],
    ["pat@otherco.com", "acme.com", "domain_mismatch"],
    ["pat@acme.com.other.io", "acme.com", "domain_mismatch"],
    ["pat@acme.io", "", "domain_mismatch"],
  ])
    assert.equal(domainCheck(mail, domain), state);
});
test("preprocess in order and preserve valid quoted fields", () => {
  const seen = new Set<string>();
  assert.deepEqual(
    ["", "bad@@x.com", " A@x.COM ", "a@x.com"].map((e) => preprocess(e, seen)),
    ["blank_email", "malformed_email", "company_pending", "duplicate_email"],
  );
  const records = [
    ...csvRecords(
      'A,B\r\n"x,y","multi\nline"\r\nbad"quote,b\nx,"a""b"\n"unterminated\nnext,ok',
    ),
  ];
  assert.deepEqual(records[1].cells, ["x,y", "multi\nline"]);
  assert.ok(records[2].error);
  assert.deepEqual(records[3].cells, ["x", 'a"b']);
  assert.ok(records[4].error);
  assert.deepEqual(records[5].cells, ["next", "ok"]);
  assert.equal(csvLine(["=x", "a,b"]), '"\'=x","a,b"\r\n');
});
