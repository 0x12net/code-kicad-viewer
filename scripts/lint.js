#!/usr/bin/env node
// Fast repository hygiene lint.
//
//   node scripts/lint.js                 lint every tracked file
//   node scripts/lint.js FILE...         lint the given files
//   node scripts/lint.js --message FILE  lint a commit message
//
// Checks:
//   - English only: no Cyrillic text (test/ may feed it on purpose);
//   - no builds (*.vsix) in the tree;
//   - actions in workflows are pinned to a commit;
//   - commit messages: English, subject by branch:
//       main:      `block N: ...`, `docs: ...` (only Markdown files);
//       block/N:   `block N.M: ...` (one task) or `<kind>: ...`;
//       any other: `block N.M: ...` or `<kind>: ...`.
"use strict";
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const MAIN = "main";
const KINDS = "plan|docs|test|fix|build|ci|refactor|deps|agents";
const CYRILLIC = /\p{Script=Cyrillic}/u;

function git(...args) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

function checkText(rel, text) {
  const problems = [];
  text.split("\n").forEach((line, i) => {
    if (!rel.startsWith("test/") && CYRILLIC.test(line)) problems.push(`${rel}:${i + 1}: non-English text (English only)`);
    if (rel.startsWith(".github/workflows/") && /^\s*(-\s+)?uses:/.test(line) && !/uses:\s+(\.\/|\S+@[0-9a-f]{40}(\s|$))/.test(line))
      problems.push(`${rel}:${i + 1}: pin the action to a commit`);
  });
  return problems;
}

function checkMessage(message, branch, staged) {
  const lines = message.split("\n").filter((line) => !line.startsWith("#"));
  while (lines.length && !lines[0].trim()) lines.shift();
  if (!lines.length) return ["commit message: empty"];
  const subject = lines[0];
  const problems = [];
  if (branch === MAIN) {
    if (/^docs: \S/.test(subject)) {
      if (!staged.length || !staged.every((f) => f.endsWith(".md")))
        problems.push("commit message: `docs:` on main may change only Markdown files");
    } else if (!/^block \d+: \S/.test(subject)) {
      problems.push("commit message: main takes only `block N: <title>` and `docs: ...`; work on block/N");
    }
  } else {
    const task = subject.match(new RegExp(`^block (\\d+)\\.\\d+: \\S|^(${KINDS}): \\S|^Revert `));
    const own = branch.match(/^block\/(\d+)$/);
    if (!task) problems.push(`commit message: subject must be \`block N.M: <summary>\` or one of ${KINDS} followed by \`: \``);
    else if (own && task[1] && task[1] !== own[1]) problems.push(`commit message: task of block ${task[1]} on branch ${branch}`);
  }
  if (lines.some((line) => CYRILLIC.test(line))) problems.push("commit message: non-English text");
  return problems;
}

function lintFile(root, rel) {
  if (rel.endsWith(".vsix")) return [`${rel}: builds do not belong in the tree`];
  const file = path.join(root, rel);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return [];
  const data = fs.readFileSync(file);
  return data.subarray(0, 8192).includes(0) ? [] : checkText(rel, data.toString("utf8"));
}

function main(args) {
  const root = git("rev-parse", "--show-toplevel") || process.cwd();
  let problems;
  if (args[0] === "--message") {
    const staged = git("diff", "--cached", "--name-only").split("\n").filter(Boolean);
    problems = checkMessage(fs.readFileSync(args[1], "utf8"), git("symbolic-ref", "--short", "-q", "HEAD"), staged);
  } else {
    const files = args.length
      ? args.map((f) => path.relative(root, path.resolve(f))).filter((f) => !f.startsWith("..") && !git("check-ignore", "--no-index", f))
      : git("-C", root, "ls-files").split("\n").filter(Boolean);
    problems = files.flatMap((rel) => lintFile(root, rel));
  }
  for (const p of problems) console.error(`lint: ${p}`);
  process.exitCode = problems.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { checkMessage, checkText };
