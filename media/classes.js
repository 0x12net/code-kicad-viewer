// The "Net classes" panel: colours and rules of every class and the nets in it, for boards and schematics.
"use strict";
(() => {
  const { NetClasses, parseColor } = globalThis.KicadNets;
  const mm = (v) => `${+Number(v).toFixed(4)}\u00a0mm`, mil = (v) => `${v}\u00a0mil`;
  const RULES = [
    ["clearance", "Clearance", mm], ["track_width", "Track width", mm], ["via_diameter", "Via size", mm], ["via_drill", "Via hole", mm],
    ["microvia_diameter", "uVia size", mm], ["microvia_drill", "uVia hole", mm], ["diff_pair_width", "DP width", mm],
    ["diff_pair_gap", "DP gap", mm], ["wire_width", "Wire thickness", mil], ["bus_width", "Bus thickness", mil],
  ];
  const STYLE = `
    :host { display: flex; flex-direction: column; height: 100%; font-size: 13px; color: var(--text); background: var(--panel); }
    input { flex: none; box-sizing: border-box; margin: 6px 8px; padding: 3px 5px; font: inherit; color: var(--input-fg); background: var(--input-bg); border: 1px solid var(--line); border-radius: 2px; }
    #list { flex: 1; min-height: 0; overflow: auto; outline: none; border-top: 1px solid var(--line); }
    .class, .net { display: flex; align-items: center; gap: 6px; height: 24px; cursor: pointer; white-space: nowrap; }
    .class { padding: 0 8px 0 4px; font-weight: 600; border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--panel); }
    .class.empty { font-weight: normal; opacity: 0.6; }
    .toggle { width: 16px; text-align: center; flex: none; }
    .swatch { width: 12px; height: 12px; flex: none; box-sizing: border-box; border: 1px solid var(--line); border-radius: 2px; }
    .swatch.none { background: linear-gradient(to top right, transparent 45%, var(--line) 45%, var(--line) 55%, transparent 55%); }
    .name { flex: 1; overflow: hidden; text-overflow: ellipsis; }
    .count { opacity: 0.7; font-weight: normal; }
    .net { padding: 0 8px 0 26px; }
    .class:hover, .net:hover { background: var(--hover); }
    .on, .on:hover { background: var(--list-item-active-bg); color: var(--list-item-active-fg); }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 1px 12px; margin: 4px 8px 6px 26px; opacity: 0.85; }
    dt { white-space: nowrap; } dd { margin: 0; overflow-wrap: anywhere; }
    p { margin: 8px; }`;
  const el = (tag, className = "", text = "") => Object.assign(document.createElement(tag), { className, textContent: text });

  let project; // of the file that is going to be shown
  let state = { key: null, open: new Set(), filter: "" };

  function prepare(next, key) {
    project = next;
    if (state.key !== key) state = { key, open: new Set(), filter: "" };
  }

  class Panel {
    constructor(host, settings) {
      this.host = host;
      this.settings = settings;
      this.root = host.attachShadow({ mode: "open" });
      this.lit = new Set();
    }

    get app() { return this.host.getRootNode().host; }
    get isBoard() { return this.app.localName === "kc-board-app"; }

    /** Read on first use: tracing the nets of a large schematic takes a moment. */
    start() {
      if (this.groups) return;
      this.root.append(el("style", "", STYLE));
      if (!this.settings?.net_settings?.classes?.length) {
        this.groups = [];
        this.root.append(el("p", "", "No net classes: there is no KiCad project (.kicad_pro) next to this file."));
        return;
      }
      let classes, nets;
      if (this.isBoard) {
        classes = new NetClasses(this.settings.net_settings);
        nets = this.app.viewer.document.nets.map((n) => n.name).filter(Boolean);
      } else ({ classes, nets } = globalThis.KicadColors.trace());
      const rank = (c) => (c.name === "Default" ? Infinity : c.priority ?? 0);
      const byName = new Map([...classes.classes.values()].sort((a, b) => rank(a) - rank(b)).map((c) => [c.name, { settings: c, nets: [] }]));
      for (const net of [...new Set(nets)].sort((a, b) => a.localeCompare(b, "en", { numeric: true }))) {
        const names = classes.of(net);
        // A class can be named by a label without being set up in the project.
        for (const name of names.length ? names : ["Default"]) {
          if (!byName.has(name)) byName.set(name, { settings: { name }, nets: [] });
          byName.get(name).nets.push(net);
        }
      }
      this.groups = [...byName.values()];
      const patterns = this.settings.net_settings.netclass_patterns ?? [];
      for (const g of this.groups) g.patterns = patterns.filter((p) => p.netclass === g.settings.name).map((p) => p.pattern);

      this.search = Object.assign(document.createElement("input"), { type: "search", placeholder: "Filter classes and nets", value: state.filter });
      this.search.addEventListener("input", () => { state.filter = this.search.value; this.draw(); });
      this.list = el("div");
      this.list.id = "list";
      this.list.addEventListener("click", (e) => this.click(e));
      this.root.append(this.search, this.list);
      this.lit = new Set(globalThis.KicadClasses.lit);
      this.draw();
    }

    draw() {
      const words = state.filter.trim().toLowerCase();
      const has = (s) => s.toLowerCase().includes(words);
      const lines = [];
      for (const g of this.groups) {
        const { settings: c } = g;
        const nets = !words || has(c.name) ? g.nets : g.nets.filter(has);
        if (words && !has(c.name) && !nets.length) continue;
        const open = state.open.has(c.name) || Boolean(words && !has(c.name));
        const row = el("div", `class${g.nets.length ? "" : " empty"}`);
        row.classList.toggle("on", g.nets.length > 0 && g.nets.every((n) => this.lit.has(n)));
        row.append(el("span", "toggle", open ? "▾" : "▸"));
        for (const [key, where] of [["schematic_color", "schematic"], ["pcb_color", "board"]]) {
          const color = parseColor(c[key]);
          const swatch = el("span", `swatch${color ? "" : " none"}`);
          swatch.title = color ? `Colour on the ${where}: ${c[key]}` : `No colour on the ${where}`;
          if (color) swatch.style.background = c[key];
          row.append(swatch);
        }
        const name = el("span", "name", c.name);
        name.title = "Click to highlight all nets of this class";
        row.append(name, el("span", "count", String(g.nets.length)));
        row.group = g;
        lines.push(row);
        if (!open) continue;
        const rules = el("dl");
        // Zero or nothing means that the class leaves this to Default.
        for (const [key, label, format] of RULES) if (c[key]) rules.append(el("dt", "", label), el("dd", "", format(c[key])));
        if (g.patterns.length) rules.append(el("dt", "", "Patterns"), el("dd", "", g.patterns.join(", ")));
        lines.push(rules);
        for (const net of nets) {
          const line = el("div", `net${this.lit.has(net) ? " on" : ""}`);
          const label = el("span", "name", net.replaceAll("{slash}", "/"));
          label.title = label.textContent;
          line.append(label);
          line.net = net;
          lines.push(line);
        }
      }
      if (!lines.length) lines.push(el("p", "", "Nothing found."));
      this.list.replaceChildren(...lines);
    }

    click(e) {
      const row = e.target.closest(".class, .net");
      if (!row) return;
      if (row.group && (e.target.classList.contains("toggle") || !row.group.nets.length)) {
        const { name } = row.group.settings;
        if (!state.open.delete(name)) state.open.add(name);
        return this.draw();
      }
      const nets = row.net === undefined ? row.group.nets : [row.net];
      const same = nets.length === this.lit.size && nets.every((n) => this.lit.has(n));
      const target = this.isBoard ? globalThis.KicadBoardNet : globalThis.KicadColors;
      target.highlight(same ? [] : nets); // a second click clears
      if (!same && row.net !== undefined) target.reveal(row.net);
    }

    /** The highlight changed, here or in the drawing. */
    follow(nets) {
      this.lit = new Set(nets);
      if (!this.list) return;
      const top = this.list.scrollTop;
      this.draw();
      this.list.scrollTop = top;
    }
  }

  let panel = null;

  /** Add the panel to what KiCanvas puts into its side bar. */
  function extend(tag, after) {
    customElements.whenDefined(tag).then(() => {
      const { prototype } = customElements.get(tag);
      const make = prototype.make_activities;
      prototype.make_activities = function () {
        const list = make.call(this);
        const activity = document.createElement("kc-ui-activity");
        for (const [k, v] of Object.entries({ slot: "activities", name: "Net classes", icon: "account_tree" })) activity.setAttribute(k, v);
        const host = document.createElement("div");
        host.style.height = "100%";
        activity.append(host);
        const own = panel = new Panel(host, project);
        new MutationObserver(() => {
          if (!activity.hasAttribute("active")) return;
          try { own.start(); } catch (e) {
            console.error("Net classes are not available:", e);
            own.groups = [];
            own.root.append(el("p", "", `Cannot read the net classes: ${e.message}`));
          }
        }).observe(activity, { attributes: true, attributeFilter: ["active"] });
        const nodes = list.flatMap((n) => (n instanceof DocumentFragment ? [...n.children] : [n]));
        const at = nodes.findIndex((n) => n.getAttribute?.("name") === after);
        nodes.splice(at + 1, 0, activity);
        return nodes;
      };
    });
  }
  extend("kc-board-app", "Nets");
  extend("kc-schematic-app", "Symbols");

  globalThis.KicadClasses = {
    lit: [], prepare,
    changed(nets) { this.lit = [...nets]; panel?.follow(nets); },
  };
})();
