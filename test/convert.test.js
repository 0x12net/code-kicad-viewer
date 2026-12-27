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

test("D-11: a line without a colour of its own gets that of the theme", () => {
  const line = (color) => `(polyline (stroke (width 0.3) (type default) ${color}) (fill (type none)))`;
  assert.equal(c.adaptSchematic(line("(color 0 0 0 0)")), "(polyline (stroke (width 0.3) (type default)) (fill (type none)))");
  assert.equal(c.adaptSchematic("(stroke\n (width 0)\n (color 0 0 0 0)\n)"), "(stroke\n (width 0)\n)");
  for (const text of [line("(color 0 0 0 1)"), line("(color 255 0 0 0.5)"), '(text "(stroke (color 0 0 0 0))")', "(fill (color 0 0 0 0))"]) {
    assert.equal(c.adaptSchematic(text), text);
  }
  const { text } = c.wrapSymbol(c.indexSymbols(`(kicad_symbol_lib (symbol "C" (symbol "C_1_1" ${line("(color 0 0 0 0)")})))`), "C");
  assert.doesNotMatch(text, /\(color/);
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
  const { text, view, origins } = c.wrapSymbol(c.indexSymbols(LIB), "Child");
  const sch = c.parse(text);
  const items = find(sch, "symbol");
  assert.deepEqual(items.map((i) => find(i, "unit")[0][1]), ["1", "2"]);
  assert.deepEqual(items.map((i) => find(i, "pin").map((p) => p[1])), [["1"], ["2"]]);
  assert.equal(find(items[0], "property").find((p) => p[1] === "Value")[2], "Child");
  assert.equal(find(find(sch, "lib_symbols")[0][1], "symbol").length, 2);
  assert.ok(view.w > 10 && view.h > 10);
  assert.deepEqual(origins, items.map((i) => find(i, "at")[0]).map(([, x, y]) => ({ x: +x, y: +y })));
  assert.ok(origins.every(({ x, y }) => x > view.x && x < view.x + view.w && y > view.y && y < view.y + view.h));
});

test("D-09: parents of derived symbols are read from their own files", async () => {
  const lib = (body) => `(kicad_symbol_lib ${body})`;
  const folder = {
    "B.kicad_sym": lib('(symbol "B" (extends "C"))'),
    "C.kicad_sym": lib('(symbol "C" (extends "A") (symbol "C_1_1" (pin input line (at 0 0 0) (number "1"))))'), // back to the start
  };
  const asked = [];
  const read = async (name) => { asked.push(name); return folder[name]; };
  const names = async (text) => (await c.readParents(text, read)).map((f) => f.name);
  assert.deepEqual(await names(lib('(symbol "A" (property "Note" "(extends \\"X\\")") (extends "B"))')), ["B.kicad_sym", "C.kicad_sym"]);
  assert.deepEqual(asked, ["B.kicad_sym", "C.kicad_sym"]);
  asked.length = 0;
  assert.deepEqual(await names(lib('(symbol "A" (extends "Gone")) (symbol "D" (extends "A")) (symbol "E" (extends "../C"))')), []);
  assert.deepEqual(asked, ["Gone.kicad_sym"]);
});

test("a broken parent file does not affect the other symbols, and reading has a limit", async () => {
  const good = '(kicad_symbol_lib (symbol "Good" (symbol "Good_1_1" (pin input line (at 0 0 0) (number "7")))))';
  const read = async (name) => ({ "Good.kicad_sym": good, "Bad.kicad_sym": good.slice(0, -5) })[name];
  const own = '(kicad_symbol_lib (symbol "Y" (extends "Bad")) (symbol "X" (extends "Good")))';
  const files = await c.readParents(own, read);
  assert.deepEqual(files.map((f) => f.name), ["Good.kicad_sym"]);
  const library = new Map([...c.indexSymbols(files[0].text), ...c.indexSymbols(own)]);
  assert.match(c.wrapSymbol(library, "X").text, /\(pin "7"\)/);
  assert.throws(() => c.wrapSymbol(library, "Y"), /"Bad" is not in this library, or its file is incomplete/);
  let reads = 0;
  const many = Array.from({ length: 5000 }, (_, i) => `(symbol "S${i}" (extends "P${i}"))`).join("");
  await c.readParents(`(kicad_symbol_lib ${many})`, async () => { reads++; });
  assert.equal(reads, 200);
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

test("a footprint becomes a board framed around its pads and origin", () => {
  const { text, view, origins } = c.wrapFootprint(`(footprint "X" (pad "1" smd rect (at 10 0) (size 2 2) (layers "F.Cu")))`);
  assert.equal(find(c.parse(text), "footprint").length, 1);
  assert.deepEqual(view, { x: -1, y: -2, w: 13, h: 4 });
  assert.deepEqual(origins, [{ x: 0, y: 0 }]);
});

test("texts of KiCad 5 that stand for a field become variables", () => {
  const texts = ["user %R", 'user "%V"', "user %Rx", 'user "a (fp_text user %R)"', "reference %R"];
  const out = c.parse(c.adaptBoard(`(kicad_pcb ${texts.map((t) => `(fp_text ${t} (at 0 0))`).join(" ")})`));
  assert.deepEqual(find(out, "fp_text").map((t) => t[2]), ["${REFERENCE}", "${VALUE}", "%Rx", "a (fp_text user %R)", "%R"]);
});
