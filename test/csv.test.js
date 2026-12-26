"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { arrange, decode, hasValues, parse, read } = require("../media/csv.js");

test("quotes, line breaks and empty cells", () => {
  assert.deepEqual(parse('a,"b, ""c""\nd",\r\n,,x\n\n"open', ","), [["a", 'b, "c"\nd', ""], ["", "", "x"], ["open"]]);
  assert.deepEqual(parse("", ","), []);
});

test("the delimiter is found", () => {
  const of = (t) => { const { delimiter, width } = read(t); return [delimiter, width]; };
  assert.deepEqual(of("Ref;Val\nR1;4,7k\nR2;1,5k\n"), [";", 2]);
  assert.deepEqual(of("\uFEFFa\tb,c\n1\t2,3\n"), ["\t", 2]);
  assert.deepEqual(of("1,2\n3,4\n"), [",", 2]);
  assert.deepEqual(of("only one column\nx\n"), [",", 1]);
  assert.deepEqual(read("a|b\n", ",").rows, [["a|b"]]);
});

test("sorting by size, empty cells last, and filtering", () => {
  const rows = [["C1", "1u"], ["C2", ""], ["R1", "4k7"], ["C3", "100n"], ["R2", "10"]];
  const refs = (o) => arrange(rows, o).map((i) => rows[i][0]);
  assert.deepEqual(refs({ column: 1, byValue: true }), ["C3", "C1", "R2", "R1", "C2"]);
  assert.deepEqual(refs({ column: 1, ascending: false, byValue: true }), ["R1", "R2", "C1", "C3", "C2"]);
  assert.deepEqual(refs({ column: 0 }), ["C1", "C2", "C3", "R1", "R2"]);
  assert.equal(hasValues("Reference", ["R17", "C1,C2"]), false);
  assert.equal(hasValues("Value", ["LM324"]), true);
  assert.equal(hasValues("R", ["4k7", "10", "x"]), true);
  assert.deepEqual(refs({ filter: "c 1" }), ["C1", "C3"]);
  assert.deepEqual(arrange([["-9.5"], ["10"], ["2"]], { column: 0 }), [0, 2, 1]);
});

test("encodings", () => {
  assert.equal(decode(Buffer.from("Номинал")).text, "Номинал");
  assert.deepEqual(decode(Uint8Array.from([0xcd, 0xee, 0xec])), { text: "Ном", encoding: "Windows-1251" });
  assert.equal(decode(Uint8Array.from([0xff, 0xfe, 0x41, 0x00])).text, "A");
});
