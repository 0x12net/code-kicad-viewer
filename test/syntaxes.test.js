"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
const { languages, grammars } = read("package.json").contributes;

test("every language has its files, and no extension is claimed twice", () => {
  const seen = new Set();
  for (const l of languages) {
    for (const f of [l.icon.light, l.icon.dark, l.configuration].filter(Boolean)) assert.ok(fs.existsSync(path.join(root, f)), f);
    for (const e of [...(l.extensions ?? []), ...(l.filenames ?? [])]) assert.ok(!seen.has(e) && seen.add(e), e);
  }
  for (const g of grammars) assert.equal(read(g.path).scopeName, g.scopeName);
});

test("every include of a grammar exists", () => {
  for (const { path: file } of grammars) {
    const g = read(file);
    for (const [, name] of JSON.stringify(g).matchAll(/"include":"#([^"]+)"/g)) assert.ok(g.repository[name], `${file}: ${name}`);
  }
});

test("the KiCanvas build has our patches", () => {
  const build = fs.readFileSync(path.join(root, "media/kicanvas.js"), "utf8");
  for (const mark of ["globalThis.KicadThemes", "/*arc ends*/"]) assert.ok(build.includes(mark), `${mark}: run scripts/patch-kicanvas.js`);
});
