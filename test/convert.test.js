"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const c = require("../media/convert.js");

const find = (list, head) => list.filter((x) => Array.isArray(x) && x[0] === head);

test("nets named in KiCad 10 style get stable numbers", () => {
  const out = c.parse(c.adaptBoard(
    `(kicad_pcb (gr_text "(net \\"X\\")") (segment (net "GND")) (via (net "A \\"b\\"")) (via (net "GND")))`));
  assert.deepEqual(find(out, "net").map((n) => n.slice(1)), [["0", ""], ["1", "GND"], ["2", 'A "b"']]);
  assert.equal(find(out, "segment")[0][1][1], "1");
  assert.deepEqual(find(out, "via").map((v) => v[1][1]), ["2", "1"]);
  assert.equal(find(out, "gr_text")[0][1], '(net "X")');
});

test("boards with numbered nets are left alone", () => {
  const text = `(kicad_pcb (net 0 "") (net 1 "GND") (segment (net 1)))`;
  assert.equal(c.adaptBoard(text), text);
});

test("(hide no) is dropped outside strings only", () => {
  assert.equal(c.dropHideNo(`(a "(hide no)" (hide no) (hide yes))`), `(a "(hide no)"  (hide yes))`);
});

test("sub-sheet names are found in old and new spelling", () => {
  assert.deepEqual(c.sheetFiles(
    `(property "Sheetfile" "a.kicad_sch") (property "Sheet file" "sub/b.kicad_sch") (text "(property \\"Sheetfile\\" \\"no\\")")`),
  ["a.kicad_sch", "sub/b.kicad_sch"]);
});

const LIB = `(kicad_symbol_lib (version 20251024)
 (symbol "Base" (property "Reference" "U" (at 1 2 0)) (property "Value" "Base" (at 0 0 0))
  (symbol "Base_1_1" (rectangle (start -5 5) (end 5 -5)) (pin input line (at -7 0 0) (length 2) (name "A") (number "1")))
  (symbol "Base_2_1" (pin input line (at 0 9 0) (length 2) (name "B") (number "2"))))
 (symbol "Child" (extends "Base") (property "Value" "Child" (at 0 0 0)))
 (symbol "Loop" (extends "Loop")))`;

test("library index lists symbols, not units", () => {
  assert.deepEqual([...c.indexSymbols(LIB).keys()], ["Base", "Child", "Loop"]);
});

test("a derived symbol keeps the parent body, every unit and its own value", () => {
  const { text, view } = c.wrapSymbol(c.indexSymbols(LIB), "Child");
  const sch = c.parse(text);
  const items = find(sch, "symbol");
  assert.deepEqual(items.map((i) => find(i, "unit")[0][1]), ["1", "2"]);
  assert.deepEqual(items.map((i) => find(i, "pin").map((p) => p[1])), [["1"], ["2"]]);
  assert.equal(find(items[0], "property").find((p) => p[1] === "Value")[2], "Child");
  assert.equal(find(find(sch, "lib_symbols")[0][1], "symbol").length, 2);
  assert.ok(view.w > 10 && view.h > 10);
});

test("circular and broken input is reported", () => {
  assert.throws(() => c.wrapSymbol(c.indexSymbols(LIB), "Loop"), /extends itself/);
  assert.throws(() => c.indexSymbols("(kicad_symbol_lib (symbol"), /incomplete/);
  assert.throws(() => c.wrapFootprint("(footprint"), /incomplete/);
  assert.throws(() => c.checkComplete(`(kicad_pcb (net ")")`), /incomplete/);
  assert.throws(() => c.checkComplete(""), /incomplete/);
  assert.equal(c.checkComplete(`(a "(")`), `(a "(")`);
  assert.throws(() => c.wrapFootprint("(kicad_pcb)"), /Not a KiCad footprint/);
});

test("a footprint becomes a board framed around its pads", () => {
  const { text, view } = c.wrapFootprint(`(footprint "X" (pad "1" smd rect (at 10 0) (size 2 2) (layers "F.Cu")))`);
  assert.equal(find(c.parse(text), "footprint").length, 1);
  assert.deepEqual(view, { x: 8, y: -2, w: 4, h: 4 });
});

test("texts of KiCad 5 that stand for a field become variables", () => {
  const texts = ["user %R", 'user "%V"', "user %Rx", 'user "a (fp_text user %R)"', "reference %R"];
  const out = c.parse(c.adaptBoard(`(kicad_pcb ${texts.map((t) => `(fp_text ${t} (at 0 0))`).join(" ")})`));
  assert.deepEqual(find(out, "fp_text").map((t) => t[2]), ["${REFERENCE}", "${VALUE}", "%Rx", "a (fp_text user %R)", "%R"]);
});
