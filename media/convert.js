// Turns KiCad files into documents KiCanvas can draw. Runs in the webview and in Node.
"use strict";
(() => {
  const { all, one, pinType, pinTypeSize, PIN_TYPE_GAP } = typeof module !== "undefined" ? require("./common.js") : globalThis.KicadCommon;
  const STRING = String.raw`"(?:[^"\\]|\\[\s\S])*"`;
  const quote = (s) => `"${String(s).replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n")}"`;
  const unquote = (s) => s.slice(1, -1).replace(/\\([\s\S])/g, (_, c) => (c === "n" ? "\n" : c));

  /** Parse one s-expression. Lists are arrays that also carry their source text in `.raw`. */
  function parse(text) {
    const re = new RegExp(`${STRING}|[()]|[^\\s()"]+`, "g");
    const stack = [];
    for (let m; (m = re.exec(text)); ) {
      const t = m[0];
      if (t === "(") {
        const list = [];
        list.start = m.index;
        stack.at(-1)?.push(list);
        stack.push(list);
      } else if (t === ")") {
        const list = stack.pop();
        if (!list) break;
        list.raw = text.slice(list.start, m.index + 1);
        if (!stack.length) return list;
      } else {
        stack.at(-1)?.push(t[0] === '"' ? unquote(t) : t);
      }
    }
    throw new Error("Unexpected end of file: the KiCad file is incomplete");
  }

  const isHidden = (list) =>
    [list, one(list, "effects") ?? []].some((l) => l.includes("hide") || one(l, "hide")?.[1] === "yes");

  /** Sub-sheet file names mentioned in a schematic. */
  function sheetFiles(text) {
    const re = new RegExp(`${STRING}|\\(\\s*property\\s+"Sheet ?file"\\s+(${STRING})`, "g");
    return [...text.matchAll(re)].filter((m) => m[1]).map((m) => unquote(m[1]));
  }

  /** Throw if the text is cut short, for example while KiCad is still writing it. */
  function checkComplete(text) {
    let depth = 0, lists = 0;
    for (const [t] of text.matchAll(new RegExp(`${STRING}|[()]`, "g"))) {
      if (t === "(") { depth++; lists++; }
      if (t === ")") depth--;
    }
    if (depth !== 0 || !lists) throw new Error("Unexpected end of file: the KiCad file is incomplete");
    return text;
  }

  /** `(hide no)` is read by KiCanvas as "hidden", so drop it. */
  function dropHideNo(text) {
    return text.replace(new RegExp(`${STRING}|\\(\\s*hide\\s+no\\s*\\)`, "g"), (m) => (m[0] === '"' ? m : ""));
  }

  /** `(color 0 0 0 0)` of a line means the colour of the theme; KiCanvas would draw it in that of notes. */
  function dropUnsetColors(text) {
    const re = new RegExp(`${STRING}|(\\(\\s*stroke(?:\\s*\\((?:width|type)\\s[^()"]*\\))*)\\s*\\(\\s*color(?:\\s+0){4}\\s*\\)`, "g");
    return text.replace(re, (m, stroke) => stroke ?? m);
  }

  const adaptSchematic = (text) => dropUnsetColors(dropHideNo(text));

  /** KiCad 5 wrote %R and %V where later versions have variables. */
  function nameVariables(text) {
    const names = { R: '"${REFERENCE}"', V: '"${VALUE}"' };
    return text.replace(new RegExp(`(\\(\\s*fp_text\\s+user\\s+)("?)%([RV])\\2(?=[\\s)])|${STRING}`, "g"),
      (m, start, _, letter) => (letter ? start + names[letter] : m));
  }

  /** KiCad 10 boards refer to nets by name only; KiCanvas needs numbered nets. */
  function adaptBoard(text) {
    text = nameVariables(dropHideNo(text));
    const nets = new Map([["", 0]]);
    const out = text.replace(new RegExp(`\\(\\s*net\\s+(${STRING})\\s*\\)|${STRING}`, "g"), (m, name) => {
      if (name === undefined) return m;
      const key = unquote(name);
      if (!nets.has(key)) nets.set(key, nets.size);
      return `(net ${nets.get(key)} ${name})`;
    });
    if (nets.size === 1) return out;
    const table = [...nets].map(([n, i]) => `(net ${i} ${quote(n)})`).join("\n");
    return out.replace(/\)\s*$/, `\n${table}\n)`);
  }

  class Box {
    x1 = Infinity; y1 = Infinity; x2 = -Infinity; y2 = -Infinity;
    add(x, y, r = 0) {
      x = +x; y = +y; r = +r;
      if (![x, y, r].every(Number.isFinite)) return;
      this.x1 = Math.min(this.x1, x - r); this.x2 = Math.max(this.x2, x + r);
      this.y1 = Math.min(this.y1, y - r); this.y2 = Math.max(this.y2, y + r);
    }
    view(margin) {
      if (this.x1 > this.x2) return { x: -10, y: -10, w: 20, h: 20 };
      const m = Math.max(margin, 0.05 * Math.max(this.x2 - this.x1, this.y2 - this.y1));
      return { x: this.x1 - m, y: this.y1 - m, w: this.x2 - this.x1 + 2 * m, h: this.y2 - this.y1 + 2 * m };
    }
  }

  function addText(box, text, node) {
    const at = one(node, "at");
    if (!at) return;
    const effects = one(node, "effects") ?? [];
    const size = +(one(one(effects, "font") ?? [], "size")?.[1] ?? 1.27);
    const len = Math.max(...String(text).split("\n").map((l) => l.length)) * size;
    const justify = one(effects, "justify") ?? [];
    const from = justify.includes("left") ? 0 : justify.includes("right") ? -len : -len / 2;
    const vertical = Math.abs(+(at[3] ?? 0)) % 180 === 90;
    for (const d of [from, from + len]) {
      box.add(+at[1] + (vertical ? 0 : d), +at[2] + (vertical ? d : 0), size / 2);
    }
  }

  /** The end of a pin and the electrical type next to it, which symbols.js draws. */
  function addPin(box, pin) {
    const at = one(pin, "at");
    if (!at) return;
    box.add(at[1], at[2], 1.27);
    const font = one(one(one(pin, "name") ?? [], "effects") ?? [], "font") ?? [];
    const size = pinTypeSize(+(one(font, "size")?.[1] ?? 1.27));
    const length = PIN_TYPE_GAP + pinType(String(pin[1])).length * size * 0.8;
    const angle = (+(at[3] ?? 0) * Math.PI) / 180; // towards the body
    box.add(at[1] - Math.cos(angle) * length, at[2] - Math.sin(angle) * length, size / 2);
  }

  function addShape(box, s) {
    const center = one(s, "center");
    if (center) {
      const end = one(s, "end");
      const r = one(s, "radius")?.[1] ?? (end ? Math.hypot(end[1] - center[1], end[2] - center[2]) : 0);
      box.add(center[1], center[2], r);
      return;
    }
    for (const p of [...all(s, "start", "mid", "end"), ...all(one(s, "pts") ?? [], "xy")]) box.add(p[1], p[2]);
  }

  /** Wrap a footprint into an otherwise empty board. `origins`: where its origin is, as for symbols. */
  function wrapFootprint(text) {
    const fp = parse(text);
    if (fp[0] !== "footprint" && fp[0] !== "module") throw new Error("Not a KiCad footprint file");
    const box = new Box(), at = one(fp, "at");
    const origin = { x: +(at?.[1] ?? 0), y: +(at?.[2] ?? 0) };
    box.add(0, 0); // the origin is marked
    for (const s of fp.filter((c) => Array.isArray(c))) {
      if (/^fp_(line|rect|circle|arc|poly|curve)$/.test(s[0])) addShape(box, s);
      if (s[0] === "pad") {
        const at = one(s, "at"), size = one(s, "size");
        if (at && size) box.add(at[1], at[2], Math.max(size[1], size[2] ?? 0) / 2);
      }
      if (s[0] === "property" && !isHidden(s)) addText(box, s[2], s);
      if (s[0] === "fp_text" && !isHidden(s)) addText(box, s[2], s);
    }

    const copper = ["F.Cu", ...new Set(text.match(/\bIn\d+\.Cu\b/g) ?? []), "B.Cu"];
    const tech = ["Adhes", "Paste", "SilkS", "Mask", "CrtYd", "Fab"].flatMap((l) => [`F.${l}`, `B.${l}`]);
    const user = ["Dwgs.User", "Cmts.User", "Eco1.User", "Eco2.User", "Edge.Cuts", "Margin",
      ...Array.from({ length: 9 }, (_, i) => `User.${i + 1}`)];
    let n = 0;
    const layers = [...copper.map((l) => `(${n++} "${l}" signal)`), ...[...tech, ...user].map((l) => `(${n++} "${l}" user)`)];
    // Board footprints need a position; library files have none.
    const body = at ? fp.raw : fp.raw.replace(/\)$/, "(at 0 0))");
    return {
      text: adaptBoard(`(kicad_pcb (version 20240108) (generator "kicad-viewer") (general (thickness 1.6))
(paper "A4") (layers ${layers.join(" ")})\n${body.replace(/^\(\s*module\b/, "(footprint")}\n)`),
      view: box.view(1),
      origins: [origin],
    };
  }

  /** Index a symbol library without parsing symbol bodies: Map name -> source text. */
  function indexSymbols(text) {
    const re = new RegExp(`${STRING}|[()]`, "g");
    const symbols = new Map();
    let depth = 0, start = 0;
    for (let m; (m = re.exec(text)); ) {
      if (m[0] === "(") {
        if (++depth === 2) start = m.index;
      } else if (m[0] === ")") {
        if (depth-- === 2) {
          const raw = text.slice(start, m.index + 1);
          const head = new RegExp(`^\\(\\s*symbol\\s+(${STRING}|[^\\s()]+)`).exec(raw);
          if (head) symbols.set(head[1][0] === '"' ? unquote(head[1]) : head[1], raw);
        }
      }
    }
    if (depth !== 0) throw new Error("Unexpected end of file: the KiCad library is incomplete");
    return symbols;
  }

  const MAX_PARENTS = 200; // files read for one library, each is also watched

  /**
   * In a folder library (.kicad_symdir) every symbol has a file of its own, so the parent of a derived symbol
   * is in another one. `read(file)` gives the text of a file of that folder, or undefined. Files that are
   * missing or incomplete are left out: the other symbols do not need them.
   */
  async function readParents(text, read) {
    const known = new Set(), files = [];
    const libraries = [indexSymbols(text)];
    let left = MAX_PARENTS;
    for (const symbols of libraries) {
      for (const name of symbols.keys()) known.add(name);
      for (const raw of symbols.values()) {
        const re = new RegExp(`${STRING}|\\(\\s*extends\\s+(${STRING}|[^\\s()"]+)`, "g");
        const parent = [...raw.matchAll(re)].find((m) => m[1])?.[1];
        const name = parent?.[0] === '"' ? unquote(parent) : parent;
        if (name === undefined || known.has(name) || /[\\/]/.test(name)) continue; // never leave the folder
        if (left-- === 0) return files;
        known.add(name);
        const file = `${name}.kicad_sym`;
        const found = await read(file);
        if (found === undefined) continue;
        try { libraries.push(indexSymbols(found)); } catch { continue; }
        files.push({ name: file, text: found });
      }
    }
    return files;
  }

  /** Resolve `extends`: a derived symbol takes the body of its parent and overrides properties. */
  function flatten(symbols, name, seen = new Set()) {
    if (seen.has(name)) throw new Error(`Symbol "${name}" extends itself`);
    seen.add(name);
    const raw = symbols.get(name);
    if (!raw) throw new Error(`Symbol "${name}" is not in this library, or its file is incomplete`);
    const node = parse(raw);
    const parent = one(node, "extends")?.[1];
    const own = new Map(all(node, "property").map((p) => [p[1], p]));
    if (parent === undefined) {
      return { props: own, body: node.slice(2).filter((c) => !Array.isArray(c) || c[0] !== "property") };
    }
    const base = flatten(symbols, parent, seen);
    return { props: new Map([...base.props, ...own]), body: base.body };
  }

  /** Put every unit (and alternate body style) of a symbol side by side on an empty schematic. */
  function wrapSymbol(symbols, name) {
    const { props, body } = flatten(symbols, name);
    const subs = all(body, "symbol").map((s) => {
      const m = /_(\d+)_(\d+)$/.exec(s[1]);
      return { node: s, unit: +(m?.[1] ?? 0), style: +(m?.[2] ?? 0) };
    });
    const units = [...new Set(subs.map((s) => s.unit).filter(Boolean))].sort((a, b) => a - b);
    const styles = [...new Set(subs.map((s) => s.style).filter(Boolean))].sort((a, b) => a - b);
    if (!units.length) units.push(1);
    if (!styles.length) styles.push(1);

    const variants = styles.flatMap((style) => units.map((unit) => {
      const box = new Box();
      box.add(0, 0); // the origin is marked
      const pins = new Set();
      for (const s of subs) {
        if ((s.unit && s.unit !== unit) || (s.style && s.style !== style)) continue;
        for (const c of s.node.filter((n) => Array.isArray(n))) {
          if (c[0] === "pin") {
            addPin(box, c);
            pins.add(one(c, "number")?.[1] ?? "");
          } else if (c[0] === "text") addText(box, c[1], c);
          else addShape(box, c);
        }
      }
      for (const p of props.values()) if (!isHidden(p)) addText(box, p[2], p);
      return { unit, style, box, pins };
    }));

    const snap = (v) => Math.ceil(v / 2.54) * 2.54;
    // Alternate body styles go on their own rows.
    const columns = styles.length > 1 ? units.length : Math.ceil(Math.sqrt(variants.length));
    const total = new Box();
    const items = [], origins = [];
    let x = 0, y = 0, rowHeight = 0;
    variants.forEach(({ unit, style, box, pins }, i) => {
      if (i && i % columns === 0) { x = 0; y = snap(y + rowHeight + 10); rowHeight = 0; }
      const b = box.view(1);
      // Library Y points up, schematic Y points down.
      const ox = snap(x - b.x), oy = snap(y + b.y + b.h);
      origins.push({ x: ox, y: oy });
      const num = (v) => +v.toFixed(4);
      const fields = [...props.values()].map((p) => {
        const at = one(p, "at") ?? ["at", 0, 0, 0];
        const effects = one(p, "effects")?.raw ?? "(effects (font (size 1.27 1.27)))";
        const text = p[1] === "Reference" && !/[?\d]$/.test(p[2]) ? `${p[2]}?` : p[2];
        return `(property ${quote(p[1])} ${quote(text)} (at ${num(ox + +at[1])} ${num(oy - +at[2])} ${at[3] ?? 0}) ${isHidden(p) ? "(hide yes)" : ""} ${effects})`;
      });
      if (!props.has("Value")) fields.push(`(property "Value" "" (at 0 0 0) (hide yes))`);
      items.push(`(symbol (lib_id "lib:symbol") (at ${num(ox)} ${num(oy)} 0) (unit ${unit}) (convert ${style})
(in_bom yes) (on_board yes) (dnp no) (uuid "00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}") ${fields.join("\n")}
${[...pins].map((n) => `(pin ${quote(n)})`).join(" ")})`);
      total.add(ox + b.x, oy - b.y);
      total.add(ox + b.x + b.w, oy - b.y - b.h);
      x = ox + b.x + b.w + 10;
      rowHeight = Math.max(rowHeight, b.h);
    });

    const raw = (c) => (Array.isArray(c) ? c.raw : c);
    const lib = `(symbol "lib:symbol" ${body.map(raw).join("\n")}\n${[...props.values()].map(raw).join("\n")})`;
    return {
      text: adaptSchematic(`(kicad_sch (version 20231120) (generator "kicad-viewer") (uuid "00000000-0000-0000-0000-000000000000")
(paper "A4") (lib_symbols ${lib})\n${items.join("\n")}\n)`),
      view: total.view(2),
      origins,
    };
  }

  const api = { parse, checkComplete, sheetFiles, dropHideNo, adaptSchematic, adaptBoard, wrapFootprint, indexSymbols, readParents, wrapSymbol };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.KicadConvert = api;
})();
