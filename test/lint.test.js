"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { checkMessage, checkText } = require("../scripts/lint.js");

const ok = (...args) => assert.deepStrictEqual(checkMessage(...args), []);
const bad = (...args) => assert.strictEqual(checkMessage(...args).length, 1);

test("main takes blocks and docs", () => {
  ok("block 3: net classes\n\n- 3.1 list", "main", ["extension.js"]);
  ok("docs: typo", "main", ["README.md"]);
  bad("docs: typo", "main", ["README.md", "extension.js"]);
  bad("fix: crash", "main", ["extension.js"]);
});

test("a block branch takes its own tasks", () => {
  ok("block 3.1: list", "block/3", []);
  ok("plan: specify block 3", "block/3", []);
  bad("block 4.1: list", "block/3", []);
  bad("list", "block/3", []);
  bad("", "block/3", []);
});

test("text is English and actions are pinned", () => {
  assert.strictEqual(checkText("README.md", "a\nпривет").length, 1);
  assert.strictEqual(checkText("test/a.js", "привет").length, 0);
  assert.strictEqual(checkText(".github/workflows/a.yml", "  - uses: actions/checkout@v7").length, 1);
  assert.strictEqual(checkText(".github/workflows/a.yml", `  - uses: a/b@${"0".repeat(40)} # v7`).length, 0);
});
