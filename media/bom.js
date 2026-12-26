// The data behind the BOM panel: symbols of a hierarchy, grouped and sorted the way the
// Symbol Fields Table of KiCad does (eeschema/fields_data_model.cpp). Runs in the webview and in Node.
"use strict";
(() => {
  const { parse } = typeof module !== "undefined" ? require("./convert.js") : globalThis.KicadConvert;

  const QUANTITY = "${QUANTITY}", ITEM = "${ITEM_NUMBER}";
  const ATTRIBUTES = {
    "${DNP}": "DNP",
    "${EXCLUDE_FROM_BOM}": "Excluded from BOM",
    "${EXCLUDE_FROM_BOARD}": "Excluded from board",
    "${EXCLUDE_FROM_SIM}": "Excluded from simulation",
    "${EXCLUDE_FROM_POS_FILES}": "Excluded from position files",
  };
  const MIXED = "-- mixed values --";

  // --- presets (common/settings/bom_settings.cpp) --------------------------

  const preset = (name, fields, more) => ({
    name, sort_field: "Reference", sort_asc: true, filter_string: "", group_symbols: true,
    exclude_dnp: false, include_excluded_from_bom: false,
    fields_ordered: fields.map(([field, label, show, group_by]) => ({ name: field, label, show, group_by })), ...more,
  });
  const PRESETS = [
    preset("Default Editing", [
      ["Reference", "Reference", true, false], [QUANTITY, "Qty", true, false], ["Value", "Value", true, true],
      ["${DNP}", "DNP", true, true], ["${EXCLUDE_FROM_BOM}", "Exclude from BOM", true, true],
      ["${EXCLUDE_FROM_BOARD}", "Exclude from Board", true, true],
      ["${EXCLUDE_FROM_SIM}", "Exclude from Simulation", true, true],
      ["${EXCLUDE_FROM_POS_FILES}", "Exclude from Position Files", true, true],
      ["Footprint", "Footprint", true, true], ["Datasheet", "Datasheet", true, false],
    ], { include_excluded_from_bom: true }),
    preset("Grouped By Value", [
      ["Reference", "Reference", true, false], ["Value", "Value", true, true], ["Datasheet", "Datasheet", true, false],
      ["Footprint", "Footprint", true, false], [QUANTITY, "Qty", true, false], ["${DNP}", "DNP", true, true],
    ]),
    preset("Grouped By Value and Footprint", [
      ["Reference", "Reference", true, false], ["Value", "Value", true, true], ["Datasheet", "Datasheet", true, false],
      ["Footprint", "Footprint", true, true], [QUANTITY, "Qty", true, false], ["${DNP}", "DNP", true, true],
    ]),
    preset("Attributes", [
      ["Reference", "Reference", true, false], ["Value", "Value", true, true], ["Datasheet", "Datasheet", false, false],
      ["Footprint", "Footprint", false, true], ["${DNP}", "Do Not Place", true, false],
      ["${EXCLUDE_FROM_BOM}", "Exclude from BOM", true, false], ["${EXCLUDE_FROM_BOARD}", "Exclude from Board", true, false],
      ["${EXCLUDE_FROM_SIM}", "Exclude from Simulation", true, false],
      ["${EXCLUDE_FROM_POS_FILES}", "Exclude from Position Files", true, false],
    ], { include_excluded_from_bom: true }),
  ];

  // --- symbols -------------------------------------------------------------

  const all = (l, head) => l.filter((c) => Array.isArray(c) && c[0] === head);
  const val = (l, head) => l.find((c) => Array.isArray(c) && c[0] === head)?.[1];
  const sheetFile = (s) => all(s, "property").find((p) => p[1] === "Sheetfile" || p[1] === "Sheet file")?.[2] ?? "";
  const ESCAPED = { slash: "/", backslash: "\\", lt: "<", gt: ">", colon: ":", dblquote: '"', brace: "{", space: " ", return: "\n", tab: "\t" };
  const unescape = (s) => s.replace(/(?<![~^_$])\{(\w+)\}/g, (m, k) => ESCAPED[k] ?? m);

  /** Flags of a symbol or sheet that take it out of something. */
  const flags = (node) => ({
    "${DNP}": val(node, "dnp") === "yes",
    "${EXCLUDE_FROM_BOM}": val(node, "in_bom") === "no",
    "${EXCLUDE_FROM_BOARD}": val(node, "on_board") === "no",
    "${EXCLUDE_FROM_SIM}": val(node, "exclude_from_sim") === "yes",
    "${EXCLUDE_FROM_POS_FILES}": val(node, "in_pos_files") === "no",
  });

  /** All symbols below `root` except power symbols, and the sheets they are on. */
  function collect(files, root, variables = {}) {
    const parsed = new Map();
    const read = (name) => {
      if (!parsed.has(name)) parsed.set(name, files.has(name) ? parse(files.get(name)) : null);
      return parsed.get(name);
    };
    const symbols = [], sheets = [];

    (function visit(file, path, inherited, stack) {
      const sch = read(file);
      if (!sch || stack.includes(file)) return;
      sheets.push({ path, file });
      const old = Number(val(sch, "version")) < 20250318; // "~" stood for empty text
      for (const node of all(sch, "symbol")) {
        const fields = new Map();
        for (const p of all(node, "property")) {
          if (p[1] === "private" && typeof p[3] === "string") continue;
          fields.set(p[1], p[2] === "~" && old ? "" : unescape(p[2]));
        }
        let reference = fields.get("Reference") ?? "?";
        for (const project of all(node.find((c) => c[0] === "instances") ?? [], "project")) {
          const here = all(project, "path").find((p) => p[1] === path);
          if (here) reference = val(here, "reference") ?? reference;
        }
        if (reference.startsWith("#")) continue;
        const [, prefix, number] = /^(.*?)(\d*|\?)$/s.exec(reference);
        const own = flags(node);
        const id = String(val(node, "lib_id") ?? "").split(":");
        const lookup = (name) => fields.get(name)
          ?? { SYMBOL_NAME: id[1] ?? id[0], SYMBOL_LIBRARY: id[1] === undefined ? "" : id[0], REFERENCE: reference,
            SYMBOL_DESCRIPTION: fields.get("Description"), FOOTPRINT_NAME: fields.get("Footprint")?.split(":")[1],
            FOOTPRINT_LIBRARY: fields.get("Footprint")?.split(":")[0] }[name]
          ?? variables[name];
        for (const [name, text] of fields) {
          if (text.includes("${")) fields.set(name, text.replace(/\$\{([^}]+)\}/g, (m, v) => lookup(v) ?? m));
        }
        symbols.push({
          uuid: val(node, "uuid"), path, reference, prefix, number, fields,
          attributes: Object.fromEntries(Object.keys(own).map((k) => [k, own[k] || Boolean(inherited[k])])),
        });
      }
      for (const s of all(sch, "sheet")) {
        const own = flags(s);
        own["${EXCLUDE_FROM_POS_FILES}"] = false; // sheets do not have this one
        const base = file.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";
        visit(normalize(base + sheetFile(s).replace(/\\/g, "/")), `${path}/${val(s, "uuid")}`,
          Object.fromEntries(Object.keys(own).map((k) => [k, own[k] || Boolean(inherited[k])])), [...stack, file]);
      }
    })(root, `/${val(read(root) ?? [], "uuid")}`, {}, []);
    return { symbols, sheets };
  }

  function normalize(path) {
    const out = [];
    for (const p of path.split("/")) {
      if (p === ".." && out.length && out.at(-1) !== "..") out.pop();
      else if (p && p !== ".") out.push(p);
    }
    return out.join("/");
  }

  // --- comparison (common/string_utils.cpp) --------------------------------

  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  /** Compare with runs of digits taken as numbers, ignoring case. */
  function compareNumbered(a, b) {
    const split = (s) => s.toUpperCase().match(/\d+|\D/g) ?? [];
    const x = split(a), y = split(b);
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      const numbers = /\d/.test(x[i]) && /\d/.test(y[i]);
      const c = numbers ? order(Number(x[i]), Number(y[i])) : order(x[i], y[i]);
      if (c) return c;
    }
    return order(x.length, y.length);
  }

  const SCALE = { a: 1e-18, f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, "μ": 1e-6, m: 1e-3, L: 1e-3, R: 1, F: 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18 };

  /** "RC4k7 1%" -> what stands before the last number, the number, what stands after it. */
  function splitValue(s) {
    let end = s.length;
    while (end > 0 && !/\d/.test(s[end - 1])) end--;
    if (!end) return [s, 0, "", false];
    let start = end, infix = "";
    for (; start > 0; start--) {
      const c = s[start - 1];
      if (/\d/.test(c)) continue;
      if (!infix && /[pnuµμmLRFkKMGT]/.test(c)) { infix = c; continue; }
      if (!/[.,]/.test(c)) break;
    }
    let digits = s.slice(start, end), tail = s.slice(end);
    if (infix) { digits = digits.replace(infix, "."); tail = infix + tail; }
    const scale = SCALE[tail[0]];
    const units = (scale === undefined ? tail : tail.slice(1)).trimEnd();
    const isModifier = tail !== "" && /^(|F|hz|W|V|A|H)$/i.test(units);
    return [s.slice(0, start), (parseFloat(digits.replace(",", ".")) || 0) * (isModifier ? scale ?? 1 : 1), tail, isModifier];
  }

  function compareValues(a, b) {
    const x = splitValue(a), y = splitValue(b);
    return order(x[0].toUpperCase(), y[0].toUpperCase()) || order(x[1], y[1])
      || (x[3] || y[3] ? 0 : order(x[2].toUpperCase(), y[2].toUpperCase()));
  }

  // --- rows ----------------------------------------------------------------

  /** The filter looks for a reference: as text, with wildcards, or as /a regular expression/. */
  function filter(text) {
    const pattern = text.trim().toLowerCase();
    if (!pattern) return () => true;
    const tests = [(s) => s.includes(pattern)];
    const wildcard = pattern.replace(/[.+^${}()|[\]/\\]/g, "\\$&").replace(/\?/g, ".").replace(/\*/g, ".*");
    const expression = /^\^.*\$$/.test(pattern) ? pattern : /^\/(.*?)\/?$/.exec(pattern)?.[1];
    for (const source of [wildcard, expression].filter(Boolean)) {
      try { const re = new RegExp(source); tests.push((s) => re.test(s)); } catch { /* not an expression */ }
    }
    return (reference) => tests.some((t) => t(reference.toLowerCase()));
  }

  /** The value of one symbol as text. */
  function fieldOf(symbol, name) {
    if (name in ATTRIBUTES) return symbol.attributes[name] ? ATTRIBUTES[name] : "";
    return symbol.fields.get(name) ?? "";
  }

  /** One symbol per reference: units of a part count once. */
  function parts(symbols) {
    const seen = new Set();
    return symbols.filter((s) => s.number === "?" || s.number === "" || (!seen.has(s.reference) && seen.add(s.reference)));
  }

  /** "C1-C4, C7"; without a range delimiter every reference is listed. */
  function shorthand(symbols, delimiter = ", ", range = "-") {
    const list = parts(symbols), out = [];
    for (let i = 0; i < list.length; ) {
      let n = 1;
      while (range && list[i + n]?.prefix === list[i].prefix && Number(list[i + n].number) === Number(list[i].number) + n) n++;
      if (n > 2) out.push(`${list[i].reference}${range}${list[i + n - 1].reference}`);
      else for (let k = 0; k < n; k++) out.push(list[i + k].reference);
      i += n;
    }
    return out.join(delimiter);
  }

  function valueOf(row, name, delimiter, range) {
    if (name === "Reference") return shorthand(row.symbols, delimiter, range);
    if (name === QUANTITY) return String(parts(row.symbols).length);
    if (name === ITEM) return String(row.item ?? "");
    const first = fieldOf(row.symbols[0], name);
    return row.symbols.every((s) => fieldOf(s, name) === first) ? first : MIXED;
  }

  /** Rows of the table. `inScope(path)` limits them to some sheets. */
  function rowsOf(symbols, settings, inScope = () => true) {
    const matches = filter(settings.filter_string ?? "");
    const grouping = settings.group_symbols ? settings.fields_ordered.filter((f) => f.group_by).map((f) => f.name) : [];
    const rows = new Map();
    let alone = 0;
    for (const s of symbols) {
      if (!matches(s.reference) || !inScope(s.path)) continue;
      if (settings.exclude_dnp && s.attributes["${DNP}"]) continue;
      if (!settings.include_excluded_from_bom && s.attributes["${EXCLUDE_FROM_BOM}"]) continue;
      const annotated = s.number !== "?" && s.number !== "";
      const unit = annotated ? `unit ${s.reference}` : null;
      const group = grouping.length
        ? JSON.stringify(grouping.map((f) => (f === "Reference" ? s.prefix : fieldOf(s, f)))) : null;
      const row = (unit && rows.get(unit)) ?? (group && rows.get(group));
      if (row) { row.symbols.push(s); if (unit) rows.set(unit, row); continue; }
      const created = { symbols: [s] };
      rows.set(unit ?? `alone ${alone++}`, created);
      if (group) rows.set(group, created);
    }

    const result = [...new Set(rows.values())];
    for (const r of result) r.symbols.sort((a, b) => compareNumbered(a.reference, b.reference));
    const sign = settings.sort_asc === false ? -1 : 1, first = settings.fields_ordered[0]?.name;
    const by = settings.fields_ordered.some((f) => f.name === settings.sort_field) ? settings.sort_field : first;
    const byReference = (a, b) => compareNumbered(a.symbols[0].reference, b.symbols[0].reference);
    const keys = new Map(by === "Reference" ? [] : result.map((r) => [r, valueOf(r, by).trim()]));
    result.sort((a, b) => sign * ((by === "Reference" || keys.get(a) === keys.get(b))
      ? byReference(a, b) : compareValues(keys.get(a), keys.get(b))));
    result.forEach((r, i) => { r.item = i + 1; });
    return result;
  }

  const api = { ATTRIBUTES, MIXED, PRESETS, collect, compareNumbered, compareValues, rowsOf, shorthand, valueOf };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.KicadBomData = api;
})();
