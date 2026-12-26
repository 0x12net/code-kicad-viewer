"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { MIXED, collect, compareValues, rowsOf, shorthand, valueOf } = require("../media/bom.js");

const symbol = (id, ref, value, more = "", fp = "R_0402") => `(symbol (lib_id "D:${ref}") (uuid "${id}") ${more}
  (property "Reference" "${ref}") (property "Value" "${value}") (property "Footprint" "${fp}") (property "Note" "\${VALUE}/\${Value}"))`;
const files = new Map([
  ["a.kicad_sch", `(kicad_sch (version 20260306) (uuid "R") ${symbol("1", "R1", "4k7")} ${symbol("2", "R2", "4k7")} ${symbol("3", "R3", "4k7")}
    ${symbol("4", "R10", "100", "(dnp yes)")} ${symbol("5", "#PWR1", "GND")} ${symbol("6", "U1", "LM324")} ${symbol("7", "U1", "LM324")} ${symbol("8", "TP1", "TP", "(in_bom no)")}
    (sheet (uuid "S") (dnp yes) (property "Sheetname" "s") (property "Sheetfile" "b.kicad_sch")))`],
  ["b.kicad_sch", `(kicad_sch (version 20260306) (uuid "U") ${symbol("9", "C5", "100n")})`],
]);
const settings = (more) => ({
  sort_field: "Reference", sort_asc: true, group_symbols: true, exclude_dnp: false, include_excluded_from_bom: false, filter_string: "",
  fields_ordered: [["Reference", "Refs", true, false], ["Value", "Value", true, true], ["${QUANTITY}", "Qty", true, false]]
    .map(([name, label, show, group_by]) => ({ name, label, show, group_by })), ...more,
});
const { symbols, sheets } = collect(files, "a.kicad_sch");
const refs = (rows) => rows.map((r) => shorthand(r.symbols));

test("power symbols are left out, sheets are followed", () => {
  assert.deepEqual(sheets.map((s) => s.path), ["/R", "/R/S"]);
  assert.ok(!symbols.some((s) => s.reference.startsWith("#")));
  assert.equal(symbols.find((s) => s.reference === "C5").attributes["${DNP}"], true); // from its sheet
  assert.equal(symbols[0].fields.get("Note"), "${VALUE}/4k7");
});

test("rows are grouped, sorted and counted", () => {
  const rows = rowsOf(symbols, settings());
  assert.deepEqual(refs(rows), ["C5", "R1-R3", "R10", "U1"]);
  assert.deepEqual(rows.map((r) => valueOf(r, "${QUANTITY}")), ["1", "3", "1", "1"]); // units count once
  assert.deepEqual(refs(rowsOf(symbols, settings({ group_symbols: false, sort_asc: false }))), ["U1", "R10", "R3", "R2", "R1", "C5"]);
});

test("filters", () => {
  assert.deepEqual(refs(rowsOf(symbols, settings({ exclude_dnp: true }))), ["R1-R3", "U1"]);
  assert.deepEqual(refs(rowsOf(symbols, settings({ include_excluded_from_bom: true, filter_string: "tp" }))), ["TP1"]);
  assert.deepEqual(refs(rowsOf(symbols, settings({ filter_string: "r1*" }))), ["R1", "R10"]);
  assert.deepEqual(refs(rowsOf(symbols, settings({ filter_string: "/^r\\d$/" }))), ["R1-R3"]);
  assert.deepEqual(refs(rowsOf(symbols, settings(), (path) => path === "/R/S")), ["C5"]);
});

test("values compare by magnitude", () => {
  const sorted = (list) => [...list].sort(compareValues);
  assert.deepEqual(sorted(["1u", "100n", "22p", "4k7", "10k", "470", "2.2u"]), ["22p", "100n", "1u", "2.2u", "470", "4k7", "10k"]);
  assert.equal(compareValues("4k7", "4.7k"), 0);
});

test("different values in a row are marked", () => {
  const s = settings({ fields_ordered: [{ name: "Reference", label: "Refs", show: true, group_by: true }] });
  const row = rowsOf(symbols, s).find((r) => r.symbols[0].prefix === "R");
  assert.equal(shorthand(row.symbols), "R1-R3, R10");
  assert.equal(valueOf(row, "Value"), MIXED);
});
