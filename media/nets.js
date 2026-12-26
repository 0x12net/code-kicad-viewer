// Net names and net class colours, computed the way KiCad does (eeschema/connection_graph.cpp,
// common/project/net_settings.cpp). Runs in the webview and in Node.
"use strict";
(() => {
  const { parse } = typeof module !== "undefined" ? require("./convert.js") : globalThis.KicadConvert;
  const { all, one, val, wildcard, expression, normalize, budget, SHEET_COST } = typeof module !== "undefined" ? require("./common.js") : globalThis.KicadCommon;

  const prop = (l, name) => all(l, "property").find((p) => p[1] === name)?.[2];
  const isYes = (l, head) => l.includes(head) || (one(l, head) && val(l, head) !== "no");

  // --- net classes ---------------------------------------------------------

  /** "rgb(1, 2, 3)" or "rgba(1, 2, 3, 0.5)" -> [r, g, b, a] in 0..1, or null when unspecified. */
  function parseColor(text) {
    const n = String(text ?? "").match(/[\d.]+/g)?.map(Number);
    if (!n || n.length < 3) return null;
    const c = [n[0] / 255, n[1] / 255, n[2] / 255, n[3] ?? 1];
    return c.every((v) => v === 0) ? null : c;
  }

  /** Netclass patterns match the whole name, either as a wildcard or as a regular expression. */
  function matcher(pattern) {
    const tests = [wildcard(pattern)];
    try {
      new RegExp(pattern); // before a stray bracket can close the group
      tests.push(expression(`^(?:${pattern})$`));
    } catch { /* not a regular expression */ }
    return (name) => tests.some((t) => t(name));
  }

  class NetClasses {
    constructor(settings) {
      this.classes = new Map((settings?.classes ?? []).map((c) => [c.name, c]));
      this.patterns = (settings?.netclass_patterns ?? []).filter((p) => typeof p.pattern === "string").map((p) => ({ name: p.netclass, test: matcher(p.pattern) }));
      this.assigned = new Map();
      for (const [net, names] of Object.entries(settings?.netclass_assignments ?? {})) this.assign(net, [names].flat());
      this.netColors = new Map(Object.entries(settings?.net_colors ?? {}).map(([n, c]) => [n, parseColor(c)]));
      this.cache = new Map();
    }

    assign(net, names) {
      const set = this.assigned.get(net) ?? new Set();
      for (const n of names) set.add(n);
      this.assigned.set(net, set);
    }

    /** Classes given to this very name, most important first. */
    own(net) {
      const found = new Set(net ? this.assigned.get(net) : []);
      if (net) for (const p of this.patterns) if (p.test(net)) found.add(p.name);
      const rank = (n) => this.classes.get(n)?.priority ?? (n === "Default" ? 2147483647 : 2147483646);
      return [...found].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
    }

    /** Class names of a net, most important first; empty means Default. A bus takes those all its members share. */
    of(net) {
      let names = this.cache.get(net);
      if (names) return names;
      names = this.own(net);
      if (!names.length) {
        const members = busMembers(net, this.aliases);
        const first = members?.length ? this.own(members[0]) : [];
        if (first.length && members.every((m) => String(this.own(m)) === String(first))) names = first;
      }
      this.cache.set(net, names);
      return names;
    }

    color(net, key) {
      for (const name of [...this.of(net), "Default"]) {
        const c = parseColor(this.classes.get(name)?.[key]);
        if (c) return c;
      }
      return null;
    }

    schematicColor(net) { return this.color(net, "schematic_color"); }
    boardColor(net) { return this.netColors.get(net) ?? this.color(net, "pcb_color"); }

    get hasColors() {
      return [...this.netColors.values()].some(Boolean)
        || [...this.classes.values()].some((c) => parseColor(c.schematic_color) || parseColor(c.pcb_color));
    }
  }

  // --- buses ---------------------------------------------------------------

  const MAX_MEMBERS = 4097, MAX_STEPS = 4 * MAX_MEMBERS, MAX_NESTING = 20;
  const newRoom = () => ({ left: MAX_MEMBERS, steps: MAX_STEPS });

  /**
   * Members of "A[0..3]" or "USB{DP DM}" with their full names, or null for a plain net.
   * Aliases may name each other, so a bus without end counts as a plain net: `room` is what is left for
   * members and for steps, as empty aliases add no members.
   */
  function busMembers(name, aliases, room = newRoom(), nesting = 0) {
    // Every character has only one way to match, or long names take forever.
    const group = /^((?:[^{}]|[~^_]\{[^}]*\}|(?<![~^_])\{slash\})*?)(?<![~^_$])\{((?!slash\}).*)\}$/.exec(name ?? "");
    if (group) {
      if (nesting >= MAX_NESTING) room.left = -1;
      const slash = group[1].lastIndexOf("/") + 1;
      const path = group[1].slice(0, slash), prefix = group[1].slice(slash);
      const out = [];
      for (const word of group[2].trim().split(/[\s,]+/).filter(Boolean)) {
        room.steps--;
        for (const w of aliases?.get(word) ?? [word]) {
          if (room.left < 0 || --room.steps < 0) { room.left = -1; return null; }
          const inner = busMembers(w, aliases, room, nesting + 1);
          if (!inner) room.left--;
          for (const m of inner ?? [w]) out.push(path + (prefix ? `${prefix}.` : "") + m);
        }
      }
      return room.left < 0 ? null : out;
    }
    const vector = /^(.*)\[(\d+)\.\.(\d+)\](.*)$/.exec(name ?? "");
    if (!vector) return null;
    const [, head, from, to, tail] = vector;
    const lo = Math.min(from, to), hi = Math.max(from, to);
    if (hi - lo >= room.left) { if (nesting) room.left = -1; return null; }
    room.left -= hi - lo + 1;
    return Array.from({ length: hi - lo + 1 }, (_, i) => `${head}${lo + i}${tail}`);
  }

  // --- schematic files -----------------------------------------------------

  const key = (x, y) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)}`;
  const escape = (s) => String(s).replace(/\//g, "{slash}").replace(/\n/g, "");
  const point = (l) => ({ x: +l[1], y: +l[2] });

  function onSegment(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (!len) return false;
    if (Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len > 1e-3) return false;
    const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len;
    return t > -1e-3 && t < len + 1e-3;
  }

  function inside(p, poly) {
    let hit = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (onSegment(p, a, b)) return true;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  }

  function crosses(a, b, poly) {
    if (inside(a, poly) || inside(b, poly)) return true;
    const side = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    return poly.some((c, i) => {
      const d = poly[(i + 1) % poly.length];
      return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
    });
  }

  /** Library pins with everything needed to place them, per library symbol. */
  function libraryPins(sch) {
    const out = new Map();
    for (const lib of all(one(sch, "lib_symbols") ?? [], "symbol")) {
      const power = one(lib, "power") ? (val(lib, "power") === "local" ? "local" : "global")
        : lib.includes("power") ? "global" : null;
      const pins = [];
      for (const sub of all(lib, "symbol")) {
        const m = /_(\d+)_(\d+)$/.exec(sub[1]);
        for (const p of all(sub, "pin")) {
          const at = one(p, "at");
          pins.push({
            unit: +m[1], style: +m[2], type: p[1], x: +at[1], y: +at[2],
            hidden: isYes(p, "hide"), name: val(p, "name") ?? "", number: val(p, "number") ?? "",
          });
        }
      }
      const units = new Set(pins.map((p) => p.unit).filter(Boolean));
      for (const sub of all(lib, "symbol")) {
        const u = +/_(\d+)_\d+$/.exec(sub[1])[1];
        if (u) units.add(u);
      }
      out.set(lib[1], { power, pins, multi: units.size > 1, reference: prop(lib, "Reference") ?? "" });
    }
    return out;
  }

  function place(pin, symbol) {
    const at = one(symbol, "at");
    let x = pin.x, y = -pin.y;
    const a = ((+at[3] || 0) * Math.PI) / 180;
    [x, y] = [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)];
    const mirror = val(symbol, "mirror");
    if (mirror === "x") y = -y;
    if (mirror === "y") x = -x;
    return { x: +at[1] + x, y: +at[2] + y };
  }

  function readFile(text) {
    const sch = parse(text);
    const lines = (head) => all(sch, head).map((w) => {
      const [a, b] = all(one(w, "pts"), "xy").map(point);
      return { a, b, uuid: val(w, "uuid"), color: ownColor(one(w, "stroke")) };
    });
    const libs = libraryPins(sch);
    return {
      uuid: val(sch, "uuid"),
      size: sch.length + all(sch, "sheet").reduce((n, s) => n + s.length, 0), // sheets have pins
      wires: lines("wire"),
      buses: lines("bus"),
      entries: all(sch, "bus_entry").map((e) => {
        const a = point(one(e, "at")), s = one(e, "size");
        return { a, b: { x: a.x + +s[1], y: a.y + +s[2] }, uuid: val(e, "uuid"), color: ownColor(one(e, "stroke")) };
      }),
      junctions: all(sch, "junction").map((j) => ({ ...point(one(j, "at")), uuid: val(j, "uuid"), color: ownColor(j) })),
      noConnects: all(sch, "no_connect").map((n) => point(one(n, "at"))),
      labels: all(sch, "label", "global_label", "hierarchical_label").map((l) => ({
        kind: l[0], text: l[1], ...point(one(l, "at")), ...labelLine(l), uuid: val(l, "uuid"),
        color: ownColor(one(one(l, "effects") ?? [], "font")), classes: netclassFields(l),
      })),
      flags: all(sch, "netclass_flag").map((f) => ({ ...point(one(f, "at")), classes: netclassFields(f) })),
      areas: all(sch, "rule_area").map((r) => all(one(one(r, "polyline") ?? [], "pts") ?? [], "xy").map(point)),
      aliases: new Map(all(sch, "bus_alias").map((a) => [a[1], (one(a, "members") ?? []).slice(1)])),
      sheets: all(sch, "sheet").map((s) => ({
        uuid: val(s, "uuid"),
        name: prop(s, "Sheetname") ?? prop(s, "Sheet name") ?? "",
        file: prop(s, "Sheetfile") ?? prop(s, "Sheet file") ?? "",
        pins: all(s, "pin").map((p) => ({ uuid: val(p, "uuid"), text: p[1], shape: p[2], ...point(one(p, "at")) })),
      })),
      symbols: all(sch, "symbol").map((s) => {
        const instances = new Map();
        for (const project of all(one(s, "instances") ?? [], "project")) {
          for (const p of all(project, "path")) {
            instances.set(p[1], { reference: val(p, "reference"), unit: +val(p, "unit") || 0 });
          }
        }
        return {
          node: s, uuid: val(s, "uuid"), lib: libs.get(val(s, "lib_name") ?? val(s, "lib_id")),
          unit: +(val(s, "unit") ?? 1), style: +(val(s, "body_style") ?? val(s, "convert") ?? 1),
          reference: prop(s, "Reference") ?? "?", value: prop(s, "Value") ?? "",
          onBoard: val(s, "on_board") !== "no", instances,
        };
      }),
    };
  }

  /** The line through the middle of a label's text, to find the label under the cursor. */
  function labelLine(l) {
    const at = one(l, "at"), p = point(at), turn = (+at[3] || 0) % 360;
    const size = +(one(one(one(l, "effects") ?? [], "font") ?? [], "size")?.[1] ?? 1.27);
    const length = l[1].length * size * 0.9 + (l[0] === "label" ? 0 : size);
    const [dx, dy] = { 0: [1, 0], 90: [0, -1], 180: [-1, 0], 270: [0, 1] }[turn] ?? [1, 0];
    const lift = l[0] === "label" ? size * 0.7 : 0; // local labels stand on the wire
    const from = dy ? { x: p.x - lift, y: p.y } : { x: p.x, y: p.y - lift };
    return { a: from, b: { x: from.x + dx * length, y: from.y + dy * length } };
  }

  function ownColor(node) {
    const c = node && one(node, "color");
    return c ? parseColor(`${c.slice(1).join(" ")}`) : null;
  }

  function netclassFields(node) {
    return all(node, "property").filter((p) => p[1] === "Netclass" && p[2]).map((p) => p[2]);
  }

  // --- connectivity --------------------------------------------------------

  const PRIORITY = { pin: 1, sheetPin: 2, hierarchical_label: 3, label: 4, localPower: 5, globalPower: 6, global_label: 7, busMember: 4.5 };

  /**
   * Net names for a whole hierarchy.
   * files: Map name -> text, root: file name.
   * Returns { items, netAt, pins, sheets }: items maps "sheetPath uuid" -> { net, color, a, b }.
   * Symbol pins are listed as "sheetPath symbolUuid number", names of power symbols as "... Value".
   */
  function connect(files, root, { variables = {}, aliases = {}, classes, limit } = {}) {
    const parsed = new Map();
    const read = (name) => {
      if (!parsed.has(name)) parsed.set(name, files.has(name) ? readFile(files.get(name)) : null);
      return parsed.get(name);
    };

    // Bus aliases are shared by all sheets of a project.
    const shared = new Map(Object.entries(aliases ?? {}));
    for (const name of files.keys()) for (const [a, m] of read(name).aliases) if (!shared.has(a)) shared.set(a, m);
    const expanded = new Map(); // name -> members, as the same names come back on every sheet
    const membersOf = (name) => {
      if (!expanded.has(name)) {
        const room = newRoom();
        expanded.set(name, busMembers(name, shared, room));
        spend(MAX_MEMBERS - Math.max(0, room.left) + MAX_STEPS - Math.max(0, room.steps)); // also when there turned out to be too many
      }
      return expanded.get(name);
    };

    const parent = [], info = [];
    const node = () => { parent.push(parent.length); info.push({ drivers: [], classes: [] }); return parent.length - 1; };
    const find = (n) => { while (parent[n] !== n) n = parent[n] = parent[parent[n]]; return n; };
    const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
    const named = new Map(); // full name -> node, for nets joined by name
    const byName = (name) => { if (!named.has(name)) named.set(name, node()); return named.get(name); };

    const spend = budget(limit);
    const spendPairs = (n) => spend(n / 100); // comparing two items is much cheaper than reading one
    const instances = [];
    const pins = [];
    const allBuses = [];
    const links = []; // hierarchical buses, resolved once every sheet is known

    const expand = (text) => String(text).replace(/\$\{([^}]+)\}/g, (m, v) => variables[v] ?? m);

    function visit(fileName, path, human, depth, stack) {
      const file = read(fileName);
      if (!file || stack.includes(fileName)) return null;
      spend(SHEET_COST + file.size);
      const sheet = { path, human, depth, file, fileName, items: [], ports: new Map() };
      instances.push(sheet);

      const at = new Map(); // point -> node
      const nodeAt = (p) => { const k = key(p.x, p.y); if (!at.has(k)) at.set(k, node()); return at.get(k); };
      const busAt = new Map();
      const busNodeAt = (p) => { const k = key(p.x, p.y); if (!busAt.has(k)) busAt.set(k, node()); return busAt.get(k); };
      const touching = (lines, p) => { spendPairs(lines.length); return lines.filter((w) => onSegment(p, w.a, w.b)); };
      const drive = (n, driver) => info[find(n)].drivers.push({ depth, ...driver });

      for (const w of file.wires) { w.n = nodeAt(w.a); join(w.n, nodeAt(w.b)); sheet.items.push([w, w.n]); }
      for (const b of file.buses) { b.n = busNodeAt(b.a); join(b.n, busNodeAt(b.b)); sheet.items.push([b, b.n]); }
      for (const e of file.entries) {
        const onBus = (p) => touching(file.buses, p).length > 0;
        const free = onBus(e.a) ? e.b : e.a;
        const bothOnBus = onBus(e.a) && onBus(e.b);
        if (bothOnBus) {
          const n = busNodeAt(e.a);
          for (const p of [e.a, e.b]) for (const b of touching(file.buses, p)) join(n, b.n);
          sheet.items.push([e, n]);
        } else {
          const n = nodeAt(free);
          sheet.items.push([e, n]);
        }
      }
      for (const j of file.junctions) {
        const wires = touching(file.wires, j), buses = touching(file.buses, j);
        if (buses.length) {
          const n = busNodeAt(j);
          for (const b of buses) join(n, b.n);
          if (!wires.length) { sheet.items.push([j, n]); continue; }
        }
        const n = nodeAt(j);
        for (const w of wires) join(n, w.n);
        sheet.items.push([j, n]);
      }

      /** Node of a label-like item: on a bus, on a wire, or on its own point. */
      const attach = (p, isBus) => {
        if (isBus) {
          const n = busNodeAt(p);
          for (const b of touching(file.buses, p)) join(n, b.n);
          return n;
        }
        const n = nodeAt(p);
        for (const w of touching(file.wires, p)) join(n, w.n);
        return n;
      };
      const local = (text) => human + text;
      // On one sheet equal names connect whatever the kind of label or power symbol.
      const onSheet = (text) => byName(`${path} ${text}`);
      const buses = []; // { node, members: [{ short, node }] }
      const addBus = (n, text, members, global) => {
        spend(members.length);
        const full = members.map((m) => ({ short: m, n: onSheet(m) }));
        full.vector = /\]$/.test(text);
        if (global) for (const m of full) join(m.n, byName(m.short));
        for (const m of full) info[find(m.n)].drivers.push({ depth, priority: PRIORITY.sheetPin, name: global ? m.short : local(m.short), weak: true });
        const bus = { n, members: full, name: global ? text : local(text), global, depth, human };
        buses.push(bus);
        allBuses.push(bus);
        return full;
      };

      for (const l of file.labels) {
        const text = escape(expand(l.text));
        const members = membersOf(text);
        const global = l.kind === "global_label";
        const name = global ? text : local(text);
        const n = attach(l, Boolean(members));
        drive(n, { priority: PRIORITY[l.kind], name });
        join(n, onSheet(members ? `bus ${text}` : text));
        if (global) join(n, byName(members ? `bus ${text}` : text));
        if (l.classes.length) info[find(n)].classes.push(...l.classes);
        sheet.items.push([l, n]);
        const full = members ? addBus(n, text, members, global) : null;
        if (l.kind === "hierarchical_label") {
          const port = sheet.ports.get(text) ?? { n, members: full };
          sheet.ports.set(text, port);
        }
      }

      for (const s of file.symbols) {
        if (!s.lib) continue;
        const inst = s.instances.get(path) ?? {};
        const reference = inst.reference ?? s.reference, unit = inst.unit || s.unit || 1;
        spendPairs(s.lib.pins.length);
        const mine = s.lib.pins.filter((p) => (!p.unit || p.unit === unit) && (!p.style || p.style === s.style));
        spend(mine.length);
        spendPairs(mine.length * (mine.length + file.noConnects.length));
        const token = s.lib.multi ? reference + unitName(unit) : reference;
        for (const p of mine) {
          const pos = place(p, s.node);
          const n = nodeAt(pos);
          const noConnect = file.noConnects.some((q) => key(q.x, q.y) === key(pos.x, pos.y));
          const isPower = p.type === "power_in" && (s.lib.power || p.hidden);
          if (isPower) {
            const isLocal = s.lib.power === "local";
            const text = escape(expand(s.lib.power ? s.value : p.name));
            const name = isLocal ? local(text) : text;
            drive(n, { priority: isLocal ? PRIORITY.localPower : PRIORITY.globalPower, name });
            join(n, onSheet(text));
            if (!isLocal) join(n, byName(text));
          } else if (s.onBoard && !s.lib.reference.startsWith("#")) {
            const shown = p.name === "~" ? "" : p.name;
            const unconnected = noConnect || p.type === "no_connect";
            const twin = mine.some((q) => (q.name === "~" ? "" : q.name) === shown && q.number !== p.number
              && unconnected === (q.type === "no_connect"));
            const number = escape(stacked(p.number));
            const name = (unconnected ? "unconnected-(" : "Net-(") + (shown && shown !== p.number
              ? `${token}-${escape(shown)}${unconnected || twin ? `-Pad${number}` : ""}`
              : `${reference}-Pad${number}`) + ")";
            drive(n, { priority: PRIORITY.pin, name });
          }
          sheet.items.push([{ ...pos, uuid: `${s.uuid} ${p.number}` }, n]);
          if (s.lib.power) sheet.items.push([{ ...pos, uuid: `${s.uuid} Value` }, n]);
          pins.push({ reference, number: p.number, n, power: s.lib.power });
        }
      }

      for (const child of file.sheets) {
        const childName = human + escape(expand(child.name)) + "/";
        const base = fileName.includes("/") ? fileName.slice(0, fileName.lastIndexOf("/") + 1) : "";
        const sub = visit(normalize(base + child.file.replace(/\\/g, "/")), `${path}/${child.uuid}`, childName, depth + 1, [...stack, fileName]);
        for (const pin of child.pins) {
          const text = escape(expand(pin.text));
          const members = membersOf(text);
          if (members) spend(members.length);
          const n = attach(pin, Boolean(members));
          // KiCanvas draws sheet pins as labels without an id, so list them by position as well.
          sheet.items.push([pin, n], [{ ...pin, uuid: `@${pin.x.toFixed(3)},${pin.y.toFixed(3)}` }, n]);
          drive(n, { priority: PRIORITY.sheetPin, name: childName + text, output: pin.shape === "output" });
          const port = sub?.ports.get(text);
          if (port) join(n, port.n);
          if (port?.members) links.push({ sheet, n, port, buses });
        }
      }

      for (const f of file.flags) {
        const onBus = touching(file.buses, f).length > 0;
        info[find(attach(f, onBus))].classes.push(...f.classes);
        for (const area of file.areas) {
          spendPairs(area.length);
          if (!area.some((a, i) => onSegment(f, a, area[(i + 1) % area.length]))) continue;
          spendPairs(area.length * (file.wires.length + file.buses.length + file.labels.length));
          for (const w of [...file.wires, ...file.buses]) if (crosses(w.a, w.b, area)) info[find(w.n)].classes.push(...f.classes);
          for (const l of file.labels) if (inside(l, area)) info[find(attach(l, false))].classes.push(...f.classes);
        }
      }
      sheet.buses = buses;
      return sheet;
    }

    const rootFile = read(root);
    if (!rootFile) throw new Error(`Schematic "${root}" not found`);
    visit(root, `/${rootFile.uuid}`, "/", 0, []);

    // Members of buses that are wired together are the same nets.
    const joinMembers = (a, b) => {
      spend(a.length + b.length);
      const tail = (m) => m.short.slice(m.short.lastIndexOf(".") + 1);
      if (a.vector && b.vector && a.length === b.length) return a.forEach((m, i) => join(m.n, b[i].n));
      const names = new Map(b.map((m) => [tail(m), m]));
      for (const m of a) { const other = names.get(tail(m)); if (other) join(m.n, other.n); }
    };
    for (const { n, port, buses } of links) {
      spendPairs(buses.length);
      for (const bus of buses) if (find(bus.n) === find(n)) joinMembers(bus.members, port.members);
    }
    // A bus that only passes through a sheet has no label there: its ends meet through the wire.
    const passing = new Map();
    for (const { n, port } of links) {
      const r = find(n), other = passing.get(r);
      if (other) joinMembers(other.members, port.members); else passing.set(r, port);
    }

    // Drivers and classes were stored on nodes that have been merged since.
    const groups = new Map();
    info.forEach((i, n) => {
      const r = find(n);
      const g = groups.get(r) ?? { drivers: [], classes: [] };
      for (const d of i.drivers) g.drivers.push(d);
      for (const c of i.classes) g.classes.push(c);
      groups.set(r, g);
    });
    const better = (a, b) => b.priority - a.priority
      || (a.priority < PRIORITY.globalPower ? a.depth - b.depth : 0)
      || Number(Boolean(b.output)) - Number(Boolean(a.output))
      || Number(a.name.includes("-Pad")) - Number(b.name.includes("-Pad"))
      || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const g of groups.values()) {
      g.net = g.drivers.sort(better)[0]?.name ?? "";
    }

    // Members of a bus are named after the label that names the whole bus.
    for (const bus of allBuses) {
      if (groups.get(find(bus.n)).net !== bus.name) continue;
      for (const m of bus.members) {
        const g = groups.get(find(m.n));
        g.drivers.push({ priority: PRIORITY.busMember, depth: bus.depth, name: bus.global ? m.short : bus.human + m.short });
        g.net = g.drivers.sort(better)[0].name;
      }
    }

    if (classes) classes.aliases = shared;
    for (const g of groups.values()) {
      if (!g.classes.length || !g.net) continue;
      classes?.assign(g.net, g.classes);
      for (const m of membersOf(g.net) ?? []) classes?.assign(m, g.classes);
    }

    const netOf = (n) => groups.get(find(n)).net;
    const items = new Map();
    for (const sheet of instances) {
      for (const [item, n] of sheet.items) items.set(`${sheet.path} ${item.uuid}`, {
        net: netOf(n), color: item.color, a: item.a ?? { x: item.x, y: item.y }, b: item.b ?? { x: item.x, y: item.y },
      });
    }

    /** Net of the wire, pin or other item nearest to a point of a sheet, within `reach` mm. */
    const netAt = (path, p, reach) => {
      let best, distance = reach;
      for (const [k, { net, a, b }] of items) {
        if (!net || !k.startsWith(`${path} `)) continue;
        const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
        const t = len ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
        const d = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
        if (d <= distance) { best = net; distance = d; }
      }
      return best;
    };
    return {
      items,
      netAt,
      pins: pins.map((p) => ({ reference: p.reference, number: p.number, power: p.power, net: netOf(p.n) })),
      sheets: instances.map((s) => ({ path: s.path, file: s.fileName })),
    };
  }

  const unitName = (n) => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

  /** "[3,1-2]" is a stack of pins; nets are named after the smallest one. */
  function stacked(number) {
    const m = /^\[(.+)\]$/.exec(number);
    if (!m) return number;
    return m[1].split(",").map((p) => p.trim().split("-")[0])
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))[0];
  }

  const api = { NetClasses, busMembers, connect, parseColor };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.KicadNets = api;
})();
