"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { copperOrder, expression, normalize, once, wildcard } = require("../media/common.js");
const { connect } = require("../media/nets.js");
const { collect } = require("../media/bom.js");

/** `levels` files, each with two sheets of the next one and `content`. */
function doubling(levels, content = "") {
  const sheet = (i, id) => `(sheet (uuid "${id}") (property "Sheetname" "${id}") (property "Sheetfile" "${i}.kicad_sch"))`;
  return new Map(Array.from({ length: levels }, (_, i) => [`${i}.kicad_sch`,
    `(kicad_sch (version 20260306) (uuid "u${i}") ${content} ${i + 1 < levels ? sheet(i + 1, "a") + sheet(i + 1, "b") : ""})`]));
}

test("D-03: sheets that double on every level are refused, not walked", () => {
  for (const walk of [connect, collect]) {
    assert.equal(walk(doubling(5), "0.kicad_sch").sheets.length, 31);
    assert.throws(() => walk(doubling(40), "0.kicad_sch"), /too large/);
  }
});

test("D-03: the content of repeated sheets counts too", () => {
  const limit = 20000; // instead of a million, to be quick
  const nets = (content) => connect(doubling(6, content), "0.kicad_sch", { limit }).sheets.length;
  const bom = (content) => collect(doubling(6, content), "0.kicad_sch", {}, limit).sheets.length;
  const wires = '(wire (pts (xy 0 0) (xy 1 0)) (uuid "w"))', label = '(label "A" (at 0 0 0) (uuid "l"))';
  const symbol = '(symbol (lib_id "D:R") (uuid "s") (property "Reference" "R1"))';
  assert.deepEqual([nets(wires.repeat(10)), bom(symbol.repeat(10))], [63, 63]);
  assert.throws(() => nets(wires.repeat(300)), /too large/);
  assert.equal(nets(wires.repeat(100)), 63);
  assert.throws(() => nets(wires.repeat(100) + label.repeat(100)), /too large/); // each is compared with each
  assert.throws(() => nets('(label "D[0..400]" (at 0 0 0) (uuid "l"))'), /too large/);
  assert.throws(() => bom(symbol.repeat(300)), /too large/);
  const lost = (pins) => `(sheet (uuid "x") (property "Sheetfile" "missing.kicad_sch") ${pins})`;
  assert.throws(() => nets(lost('(pin "A" input (at 0 0 0) (uuid "p"))'.repeat(400))), /too large/);
  assert.throws(() => nets(lost('(pin "D[0..400]" input (at 0 0 0) (uuid "p"))')), /too large/);
  assert.throws(() => bom(lost("").repeat(300)), /too large/);
});

test("a failure is kept like a result", () => {
  let calls = 0;
  const fails = once(() => { calls++; throw new Error("no"); });
  assert.throws(fails, /no/);
  assert.throws(fails, /no/);
  const works = once(() => { calls++; return undefined; });
  assert.deepEqual([works(), works(), calls], [undefined, undefined, 2]);
});

test("wildcards", () => {
  const match = (pattern, text) => wildcard(pattern)(text);
  for (const [p, t] of [["*", ""], ["/I2C*", "/I2C_SDA"], ["*_?", "D_P"], ["a*b*c", "aXbbYc"], ["(a+", "(a+"]]) assert.equal(match(p, t), true, p);
  for (const [p, t] of [["", "a"], ["?", ""], ["*_?", "D_"], ["a*b", "abc"], ["a+", "aa"]]) assert.equal(match(p, t), false, p);
});

test("D-06: expressions of a project work unless they can take forever", () => {
  const match = (source, text) => expression(source)(text);
  assert.throws(() => expression("*"), SyntaxError);
  const name = "/DDR/DQ12_P";
  for (const source of ["^/DDR/.*$", "DQ[0-9]+_[PN]", "^(/A|/DDR)/DQ\\d{1,2}(_[PN]+)?$", "^(?:/A/.*|/B/.*|/DDR/.*_P)$", "[(+*|]*DQ"]) {
    assert.equal(match(source, name), true, source);
  }
  assert.equal(match("^~{RST}$", "~{RST}"), true); // no repeat
  const usual = [["^(?:/A/.*|/B/.*|/C/.*|/D/.*|/E/.*|/F/.*)$", "/F/A_LONG_NAME_OF_A_NET_IN_SOME_SUB_SHEET"],
    ["^/CH[0-9]{2}/B[0-9]{2}/D[0-9]{2}/N[0-9]{2}/P[0-9]{2}_S.*$", "/CH01/B02/D03/N04/P05_SIGNAL_NAME_OF_THIS"]];
  for (const [source, text] of usual) assert.equal(match(source, text), true, source);
  assert.equal(match(`^${"a*".repeat(60)}b$`, "a".repeat(10)), false); // many repeats, short name
  assert.equal(match("^x|a*b", `${"a".repeat(2000)}b`), false); // the second half has no ^
  assert.equal(match("()(?:\\1){1000000000}b", "b"), false);
  const long = "a".repeat(60);
  for (const source of ["^(a+)+b$", "^((a|a))*b$", "^(?:(?:a?){30})b$", `^${"a*".repeat(12)}b$`, `^${"a?".repeat(40)}${"a".repeat(61)}$`, `^${"(a|a)".repeat(40)}b$`]) {
    assert.equal(match(source, long), false, source);
  }
  assert.equal(wildcard(`${"*a".repeat(30)}*b`)(long), false);
});

test("relative paths of sheets", () => {
  assert.equal(normalize("a/./b/../c.kicad_sch"), "a/c.kicad_sch");
  assert.equal(normalize("../../c.kicad_sch"), "../../c.kicad_sch");
});

test("copper layers go from the front to the back", () => {
  assert.deepEqual(["B.Cu", "In10.Cu", "F.Cu", "In2.Cu"].sort((a, b) => copperOrder(a) - copperOrder(b)), ["F.Cu", "In2.Cu", "In10.Cu", "B.Cu"]);
});
