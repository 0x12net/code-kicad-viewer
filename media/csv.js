// Reads delimited text for the table view. Runs in the webview and in Node.
"use strict";
(() => {
  const { compareNumbered, compareValues } = typeof module !== "undefined" ? require("./bom.js") : globalThis.KicadBomData;
  const DELIMITERS = [",", ";", "\t", "|"];

  /** Text of a file: UTF-8 or UTF-16 by its mark, else UTF-8, else the Windows code page used in Russia. */
  function decode(bytes) {
    const as = (encoding, fatal) => new TextDecoder(encoding, { fatal }).decode(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: as("utf-16le"), encoding: "UTF-16 LE" };
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: as("utf-16be"), encoding: "UTF-16 BE" };
    try { return { text: as("utf-8", true), encoding: "UTF-8" }; } catch { return { text: as("windows-1251"), encoding: "Windows-1251" }; }
  }

  /** Split into rows of cells. Quoted cells may hold delimiters, line breaks and doubled quotes. */
  function parse(text, delimiter) {
    const rows = [];
    let row = [], i = 0;
    const end = text.length;
    while (i < end) {
      let cell;
      if (text[i] === '"') {
        cell = "";
        for (i++; ; ) {
          const quote = text.indexOf('"', i);
          if (quote < 0) { cell += text.slice(i); i = end; break; }
          cell += text.slice(i, quote);
          i = quote + 1;
          if (text[i] !== '"') break;
          cell += '"';
          i++;
        }
        const rest = i;
        while (i < end && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i++;
        cell += text.slice(rest, i);
      } else {
        const start = i;
        while (i < end && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i++;
        cell = text.slice(start, i);
      }
      row.push(cell);
      if (text[i] === delimiter) {
        i++;
        if (i === end || text[i] === "\n" || text[i] === "\r") row.push("");
        else continue;
      }
      if (text[i] === "\r") i++;
      if (text[i] === "\n") i++;
      rows.push(row);
      row = [];
    }
    return rows.filter((r) => r.length > 1 || r[0] !== "");
  }

  /** The delimiter that splits the first lines into the most, equally long rows; a comma may be part of a text or number. */
  function guessDelimiter(text) {
    const sample = text.slice(0, 20000);
    let best = ",", score = 0;
    for (const d of ["\t", ";", "|", ","]) {
      const rows = parse(sample, d).slice(0, 30);
      if (rows.length > 1 && text.length > sample.length) rows.pop(); // may be cut
      const width = rows[0]?.length ?? 0;
      if (width < 2) continue;
      const value = (rows.filter((r) => r.length === width).length / rows.length) * 100 + Math.min(width, 50);
      if (value > score) { best = d; score = value; }
    }
    return best;
  }

  const isNumber = (s) => /^\s*[-+]?(\d+([.,]\d*)?|[.,]\d+)([eE][-+]?\d+)?\s*(mm|mil|deg|%)?\s*$/.test(s);

  function read(text, delimiter) {
    text = text.replace(/^\uFEFF/, "");
    const used = delimiter || guessDelimiter(text);
    const rows = parse(text, used);
    const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
    return { delimiter: used, rows, width };
  }

  /** Component values ("4k7", "100n") rather than names, where R17 is not 0.17 ohm. */
  function hasValues(name, cells) {
    const filled = cells.filter((c) => c.trim());
    return /^(value|val|comment)s?$/i.test(name.trim()) || filled.filter((c) => /^\s*[-+]?[.,]?\d/.test(c)).length > filled.length / 2;
  }

  /** Numbers by size, values by size when `byValue`, everything else as text with numbers in it; empty cells last. */
  function compareCells(a, b, byValue) {
    if (!a.trim() || !b.trim()) return 0;
    if (isNumber(a) && isNumber(b)) return parseFloat(a.replace(",", ".")) - parseFloat(b.replace(",", "."));
    return (byValue ? compareValues : compareNumbered)(a.trim(), b.trim());
  }

  /** Indexes of the rows to show. */
  function arrange(rows, { filter = "", column = -1, ascending = true, byValue = false } = {}) {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const order = [];
    rows.forEach((r, i) => {
      if (!words.length) { order.push(i); return; }
      const line = r.join("\n").toLowerCase();
      if (words.every((w) => line.includes(w))) order.push(i);
    });
    if (column < 0) return order;
    const cell = (i) => rows[i][column] ?? "";
    const empty = (i) => (cell(i).trim() ? 0 : 1);
    return order.sort((x, y) => empty(x) - empty(y) || (ascending ? 1 : -1) * compareCells(cell(x), cell(y), byValue) || x - y);
  }

  const api = { DELIMITERS, arrange, decode, hasValues, isNumber, parse, read };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.KicadCsv = api;
})();
