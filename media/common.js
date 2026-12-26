// Small helpers shared by the other scripts. Runs in the webview and in Node.
"use strict";
(() => {
  // Parts of a parsed s-expression, see parse() in convert.js.
  const all = (list, ...heads) => list.filter((c) => Array.isArray(c) && heads.includes(c[0]));
  const one = (list, head) => list.find((c) => Array.isArray(c) && c[0] === head);
  const val = (list, head) => one(list, head)?.[1];

  /** Test for a whole text by a pattern with * and ?. Not a regular expression: many * would take it forever. */
  function wildcard(pattern) {
    return (text) => {
      let p = 0, star = -1, from = 0;
      for (let t = 0; t < text.length; ) {
        if (pattern[p] === "*") { star = p++; from = t; }
        else if (p < pattern.length && (pattern[p] === "?" || pattern[p] === text[t])) { p++; t++; }
        else if (star >= 0) { p = star + 1; t = ++from; } // the last * takes one more character
        else return false;
      }
      while (pattern[p] === "*") p++;
      return p === pattern.length;
    };
  }

  const TOKENS = /\\[\s\S]|\[(?:\\[\s\S]|[^\]\\])*\]|\((?:\?(?:[:=!]|<[=!]|<\w+>))?|\)|\||[*+?]|\{\d+(?:,\d*)?\}|[\s\S]/g;
  const MAX_TRIES = 1e6, MAX_COUNT = 1000;

  /**
   * Test for a text by a regular expression of a project, which nothing can stop once it runs. So one that
   * may take too long matches nothing: repeats inside of a repeat, or too many repeats for a long text.
   * Throws when it is not a regular expression.
   */
  function expression(source) {
    const re = new RegExp(source);
    const never = () => false;
    // Of the alternatives of a group: ways to match added up, the largest number of repeats. `ways` and
    // `repeats` are of the current alternative; `varies` when there is more than one way.
    const start = () => ({ ways: 1, repeats: 0, allWays: 0, maxRepeats: 0, options: 1, varies: false });
    const finish = (g) => { g.allWays += g.ways; g.maxRepeats = Math.max(g.maxRepeats, g.repeats); g.ways = 1; g.repeats = 0; };
    const open = [start()];
    let closed = null; // the group that ended just before
    for (const [token] of source.matchAll(TOKENS)) {
      const group = open.at(-1), before = closed;
      closed = null;
      if (token[0] === "(") open.push(start());
      else if (token === ")") {
        finish(group);
        open.pop();
        const outer = open.at(-1);
        outer.ways *= group.allWays;
        outer.repeats += group.maxRepeats;
        outer.varies ||= group.varies;
        closed = group;
      } else if (token === "|") { finish(group); group.options++; group.varies = true; }
      else if (token === "?") { group.ways *= 2; group.varies = true; }
      else if (/^([*+]|\{\d.*\})$/.test(token)) {
        if (before?.varies) return never;
        const [, min, max] = /^\{(\d+)(?:,(\d*))?\}$/.exec(token) ?? [null, 0, ""];
        if (Number(min) > MAX_COUNT) return never;
        if (max === undefined) continue; // an exact count
        if (max) group.ways *= max - min + 1; else group.repeats++;
        group.varies = true;
      }
    }
    const [all] = open;
    finish(all);
    // Without ^ it is tried from every character.
    const repeats = all.maxRepeats + (source[0] === "^" && all.options === 1 ? 0 : 1);
    return (text) => {
      let tries = all.allWays;
      for (let i = 1; i <= repeats; i++) tries *= (text.length + i) / i;
      if (tries > MAX_TRIES) return false;
      try { return re.test(text); } catch { return false; } // out of stack
    };
  }

  /** Resolve "." and ".." in a relative path. */
  function normalize(path) {
    const out = [];
    for (const p of path.split("/")) {
      if (p === ".." && out.length && out.at(-1) !== "..") out.pop();
      else if (p && p !== ".") out.push(p);
    }
    return out.join("/");
  }

  // Electrical types of pins as the symbol editor of KiCad names them.
  const PIN_TYPES = new Map(Object.entries({
    input: "Input", output: "Output", bidirectional: "Bidirectional", tri_state: "Tri-state", passive: "Passive",
    free: "Free", unspecified: "Unspecified", power_in: "Power input", power_out: "Power output",
    open_collector: "Open collector", open_emitter: "Open emitter", no_connect: "Unconnected",
  }));
  const pinType = (type) => PIN_TYPES.get(type) ?? type;
  /** Height of the type for the height of the pin name, and its distance from the end of the pin, in mm. */
  const pinTypeSize = (name) => Math.max(name * 0.75, 0.7);
  const PIN_TYPE_GAP = 0.8;

  /** Place of a copper layer from the front to the back. */
  const copperOrder = (name) => (name === "F.Cu" ? 0 : name === "B.Cu" ? 99 : Number(/\d+/.exec(name)?.[0]));

  /**
   * Limits the work on a hierarchy: sheets used twice on every level double each time, so a few small
   * files can make millions. Call the result with the number of items about to be read.
   */
  function budget(left = 1e6) {
    return (items) => {
      left -= items;
      if (left < 0) throw new Error("The schematic is too large: its sheets are repeated too many times");
    };
  }
  const SHEET_COST = 100; // items; so at most 10000 sheets, even empty ones

  /** Run `make` on the first call only; later calls return its result or throw its error again. */
  function once(make) {
    let run = () => {
      try {
        const value = make();
        run = () => value;
      } catch (e) {
        run = () => { throw e; };
      }
      return run();
    };
    return () => run();
  }

  const api = { all, one, val, wildcard, expression, normalize, pinType, pinTypeSize, PIN_TYPE_GAP, copperOrder, budget, SHEET_COST, once };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.KicadCommon = api;
})();
