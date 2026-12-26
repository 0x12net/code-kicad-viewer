// Replaces the symbol list of KiCanvas with a BOM like the Symbol Fields Table of KiCad.
"use strict";
(() => {
  const { once } = globalThis.KicadCommon;
  const { ATTRIBUTES, MIXED, PRESETS, collect, rowsOf, valueOf } = globalThis.KicadBomData;
  const WIDTH_KEY = "kicadViewer:bomWidth";
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  const STYLE = `
    .bom { display: flex; flex-direction: column; height: 100%; font-size: 13px; color: var(--text); background: var(--panel); }
    .bar { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; padding: 6px 8px; flex: none; }
    .bar input[type="search"] { flex: 1 1 110px; min-width: 80px; }
    .bar select { flex: 0 1 auto; min-width: 0; max-width: 100%; }
    input[type="search"], select { all: revert; box-sizing: border-box; font: inherit; padding: 3px 5px; color: var(--input-fg); background: var(--input-bg); border: 1px solid var(--line); border-radius: 2px; }
    input[type="checkbox"] { all: revert; margin: 0; flex: none; }
    label { display: inline-flex; gap: 5px; align-items: center; white-space: nowrap; }
    button { all: unset; cursor: pointer; padding: 3px 8px; border: 1px solid var(--line); border-radius: 2px; background: var(--hover); }
    button:hover, button:focus-visible { border-color: var(--accent); }
    .columns { flex: none; max-height: 45%; overflow: auto; border-top: 1px solid var(--line); padding: 4px 8px; }
    .columns table { width: auto; } .columns td, .columns th { border: none; padding: 1px 8px 1px 0; }
    .scroll { flex: 1; overflow: auto; min-height: 0; outline: none; border-top: 1px solid var(--line); }
    table { border-collapse: separate; border-spacing: 0; width: 100%; }
    th, td { text-align: left; padding: 3px 8px; border-bottom: 1px solid var(--line); border-right: 1px solid var(--line); white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; font-weight: normal; }
    .scroll th { position: sticky; top: 0; background: var(--panel); cursor: pointer; font-weight: 600; user-select: none; z-index: 1; }
    td.number { text-align: right; } td.flag { text-align: center; }
    tbody tr { cursor: pointer; } .scroll tbody tr:hover { background: var(--hover); }
    tr.child td.reference { padding-left: 26px; }
    tr.selected, .scroll tbody tr.selected:hover { background: var(--list-item-active-bg); color: var(--list-item-active-fg); }
    .mixed { opacity: 0.6; font-style: italic; } a { color: var(--vscode-textLink-foreground, #4d9fff); }
    .toggle { display: inline-block; width: 14px; cursor: pointer; }
    .foot { flex: none; padding: 4px 8px; border-top: 1px solid var(--line); opacity: 0.8; }`;

  let source = null; // what the panel shows; null leaves KiCanvas its own list
  let state = null; // settings chosen by the user, kept while the file is open

  /** Tell the panel about the schematic that is going to be shown. */
  function prepare(files, project, key) {
    if (!files) { source = null; return; }
    const saved = JSON.stringify([project?.bom_settings, project?.bom_presets]);
    source = {
      key, project, opened: project?.opened ?? files[0].name, root: project?.root ?? files[0].name,
      files: new Map((project?.files ?? files).map((f) => [f.name, f.text])),
    };
    const { files: texts, root } = source;
    source.read = once(() => collect(texts, root, project?.text_variables));
    if (state?.key !== key || state.saved !== saved) {
      const own = project?.bom_settings?.fields_ordered?.length ? project.bom_settings : null;
      const presets = [
        ...(own ? [{ ...own, label: "Project settings" }] : []),
        ...(project?.bom_presets ?? []).filter((p) => p.fields_ordered?.length).map((p) => ({ ...p, label: p.name })),
        ...PRESETS.map((p) => ({ ...p, label: p.name })),
      ];
      state = {
        key, saved, presets, preset: 0, settings: structuredClone(presets[0]), expanded: new Set(), columns: false,
        scope: source.opened === source.root ? "all" : "below", scroll: [0, 0],
      };
    }
  }

  /** Data is read when the panel is first drawn: large projects take a moment. */
  function data() {
    if (!source.data) {
      source.data = source.read();
      // Offer every field in use, hidden unless the settings mention it.
      const known = new Set(state.settings.fields_ordered.map((f) => f.name));
      source.fields = [...new Set(source.data.symbols.flatMap((s) => [...s.fields.keys()]))].filter((f) => !known.has(f));
      addFields();
    }
    return source.data;
  }

  function addFields() {
    const { fields_ordered: list } = state.settings;
    const names = new Set(list.map((f) => f.name));
    for (const name of [...(source.fields ?? []), "Reference", "Value", "Footprint", "Datasheet", "${QUANTITY}", "${ITEM_NUMBER}", ...Object.keys(ATTRIBUTES)]) {
      if (names.has(name)) continue;
      names.add(name);
      const label = { "${QUANTITY}": "Qty", "${ITEM_NUMBER}": "#" }[name] ?? ATTRIBUTES[name] ?? name;
      list.push({ name, label, show: false, group_by: false });
    }
  }

  /** Path of a sheet of the project for a path in KiCanvas, where an opened sub-sheet is a root. */
  function projectPath(path) {
    const { sheets } = data();
    if (sheets.some((s) => s.path === path)) return path;
    const [, , ...rest] = path.split("/");
    return [sheets.find((s) => s.file === source.opened)?.path, ...rest].join("/");
  }

  class Panel {
    constructor(element) {
      this.element = element;
      this.viewer = element.viewer;
      this.selected = new Set(); // "path uuid"
    }

    get app() { return this.element.getRootNode().host; }
    get path() { return projectPath(this.app.project?.active_page?.sheet_path ?? ""); }

    render() {
      const s = state.settings;
      const check = (key, text) => {
        const box = el("input", { type: "checkbox", checked: Boolean(s[key]) });
        box.addEventListener("change", () => { s[key] = box.checked; this.refresh(); });
        return el("label", {}, box, text);
      };
      this.search = el("input", { type: "search", placeholder: "Filter references", value: s.filter_string ?? "", title: "Text, wildcards (C1*) or /regular expression/" });
      this.search.addEventListener("input", () => { s.filter_string = this.search.value; this.refresh(); });

      const preset = el("select", { title: "View preset" }, ...state.presets.map((p, i) => el("option", { value: String(i), textContent: p.label })));
      preset.value = String(state.preset);
      preset.addEventListener("change", () => {
        state.preset = Number(preset.value);
        state.settings = structuredClone(state.presets[state.preset]);
        addFields();
        this.element.update();
      });
      const scope = el("select", { title: "Scope" },
        el("option", { value: "all", textContent: "Entire project" }),
        el("option", { value: "sheet", textContent: "Current sheet" }),
        el("option", { value: "below", textContent: "Current sheet and below" }));
      scope.value = state.scope;
      scope.addEventListener("change", () => { state.scope = scope.value; this.refresh(); });

      const columns = el("button", { textContent: "Columns", title: "Choose the columns and what to group by" });
      columns.addEventListener("click", () => { state.columns = !state.columns; this.columns.hidden = !state.columns; });
      this.columns = el("div", { className: "columns", hidden: !state.columns });
      this.columns.style.display = ""; // `hidden` decides
      this.scroll = el("div", { className: "scroll", tabIndex: 0 });
      this.scroll.addEventListener("scroll", () => { state.scroll = [this.scroll.scrollLeft, this.scroll.scrollTop]; });
      this.scroll.addEventListener("click", (e) => this.click(e));
      this.foot = el("div", { className: "foot" });

      const content = el("div", { className: "bom" },
        el("style", { textContent: `${STYLE} [hidden] { display: none !important; }` }),
        el("div", { className: "bar" }, this.search, preset, scope),
        el("div", { className: "bar" }, check("group_symbols", "Group symbols"), check("exclude_dnp", "Exclude DNP"),
          check("include_excluded_from_bom", "Include excluded from BOM"), columns),
        this.columns, this.scroll, this.foot);
      try {
        data();
        this.renderColumns();
        this.refresh();
      } catch (e) {
        console.error("The BOM is not available:", e);
        this.foot.textContent = `Cannot build the BOM: ${e.message}`;
      }
      return content;
    }

    renderColumns() {
      const rows = state.settings.fields_ordered.map((f) => {
        const box = (key) => {
          const b = el("input", { type: "checkbox", checked: f[key] });
          b.addEventListener("change", () => { f[key] = b.checked; this.refresh(); });
          return el("td", {}, b);
        };
        return el("tr", {}, el("td", { textContent: f.label || f.name, title: f.name }), box("show"), box("group_by"));
      });
      this.columns.replaceChildren(el("table", {}, el("tr", {}, ...["Field", "Show", "Group by"].map((t) => el("th", { textContent: t }))), ...rows));
    }

    refresh() {
      const s = state.settings, here = this.path;
      const inScope = { all: () => true, sheet: (p) => p === here, below: (p) => p === here || p.startsWith(`${here}/`) }[state.scope];
      this.rows = rowsOf(data().symbols, s, inScope);
      this.draw();
    }

    draw() {
      const s = state.settings;
      const columns = s.fields_ordered.filter((f) => f.show);
      const cell = (row, f, child) => {
        const td = el("td");
        if (f.name in ATTRIBUTES) {
          const text = valueOf(row, f.name);
          td.className = "flag";
          td.textContent = text === MIXED ? "–" : text ? "✓" : "";
          td.title = text;
          return td;
        }
        const text = child && f.name === "${ITEM_NUMBER}" ? "" : valueOf(row, f.name);
        td.title = text;
        if (text === MIXED) td.className = "mixed";
        if (f.name === "${QUANTITY}" || f.name === "${ITEM_NUMBER}") td.className = "number";
        td.append(/^https?:\/\/\S+$/.test(text) ? el("a", { href: text, textContent: text.replace(/^https?:\/\/(www\.)?/, "") }) : text);
        return td;
      };
      const anchor = columns.find((f) => f.name === "Reference") ?? columns[0]; // carries the expander
      const line = (row, child) => {
        const tr = el("tr", { className: child ? "child" : "" });
        for (const f of columns) {
          const td = cell(row, f, child);
          if (f === anchor) {
            td.classList.add("reference");
            const several = !child && s.group_symbols && new Set(row.symbols.map((x) => x.reference)).size > 1;
            if (!child) td.prepend(el("span", { className: "toggle", textContent: several ? (state.expanded.has(row.symbols[0].uuid) ? "▾" : "▸") : "" }));
          }
          tr.append(td);
        }
        tr.row = row;
        tr.child = child;
        return tr;
      };

      const body = el("tbody");
      for (const row of this.rows) {
        body.append(line(row, false));
        if (!state.expanded.has(row.symbols[0].uuid) || !s.group_symbols) continue;
        const units = new Map();
        for (const x of row.symbols) units.set(x.number === "?" ? x : x.reference, [...(units.get(x.reference) ?? []), x]);
        if (units.size > 1) for (const symbols of units.values()) body.append(line({ symbols }, true));
      }
      const head = el("tr", {}, ...columns.map((f) => {
        const mark = f.name === s.sort_field ? (s.sort_asc === false ? " ▼" : " ▲") : "";
        const th = el("th", { textContent: f.label + mark, title: f.name });
        th.field = f.name;
        return th;
      }));
      this.scroll.replaceChildren(el("table", {}, el("thead", {}, head), body));
      [this.scroll.scrollLeft, this.scroll.scrollTop] = state.scroll;
      const count = new Set(this.rows.flatMap((r) => r.symbols.map((x) => (x.number === "?" ? x.uuid : x.reference)))).size;
      this.foot.textContent = `${this.rows.length} rows, ${count} components`;
      this.mark();
    }

    click(e) {
      if (e.target.closest("a")) return;
      const s = state.settings;
      const th = e.target.closest("th");
      if (th) {
        s.sort_asc = s.sort_field === th.field ? s.sort_asc === false : true;
        s.sort_field = th.field;
        return this.refresh();
      }
      const tr = e.target.closest("tr");
      if (!tr?.row) return;
      if (e.target.classList.contains("toggle") && e.target.textContent) {
        const id = tr.row.symbols[0].uuid;
        if (!state.expanded.delete(id)) state.expanded.add(id);
        return this.draw();
      }
      this.pick(tr.row.symbols);
    }

    /** Select the symbols of a row in the drawing, going to another sheet when they are not on this one. */
    pick(symbols) {
      this.selected = new Set(symbols.map((x) => `${x.path} ${x.uuid}`));
      this.mark();
      const here = this.path;
      const shown = symbols.filter((x) => x.path === here);
      if (shown.length) return this.show(shown);
      const page = [...this.app.project.pages()].find((p) => projectPath(p.sheet_path) === symbols[0].path);
      if (!page) return;
      this.pending = symbols;
      this.app.project.set_active_page(page.project_path);
    }

    show(symbols) {
      const { viewer } = this;
      this.own = true; // the selection events that follow are ours
      try {
        viewer.select(symbols.length === 1 ? symbols[0].uuid : null);
      } finally { this.own = false; }
      const boxes = symbols.map((x) => {
        const item = viewer.schematic.find_symbol(x.uuid);
        return item && [...viewer.layers.query_item_bboxes(item)][0];
      }).filter(Boolean);
      if (!boxes.length) return;
      globalThis.KicadPanel.setGroup(viewer, symbols.length > 1 ? boxes : null);
      // Bring them into view without changing the zoom, as cross-probing does.
      const view = viewer.viewport.camera.bbox, b = boxes[0];
      const visible = boxes.some((x) => x.x >= view.x && x.y >= view.y && x.x + x.w <= view.x + view.w && x.y + x.h <= view.y + view.h);
      if (!visible) viewer.viewport.camera.center.set(b.x + b.w / 2, b.y + b.h / 2);
      viewer.draw();
    }

    /** A symbol was selected in the drawing: show its row. */
    follow(item) {
      if (this.own || this.pending) return;
      this.selected = new Set(item?.lib_symbol ? [`${this.path} ${item.uuid}`] : []);
      this.mark()?.scrollIntoView({ block: "nearest" });
    }

    mark() {
      let first;
      for (const tr of this.scroll.querySelectorAll("tbody tr")) {
        const on = tr.row.symbols.some((x) => this.selected.has(`${x.path} ${x.uuid}`));
        tr.classList.toggle("selected", on);
        // Prefer the line of the single component when its group is open.
        if (on && (!first || tr.child)) first = tr;
      }
      return first;
    }

    loaded() {
      if (state.scope !== "all") this.refresh();
      if (!this.pending) return;
      // KiCanvas drops the selection right after this event.
      setTimeout(() => {
        const symbols = this.pending;
        this.pending = null;
        if (symbols) this.show(symbols.filter((x) => x.path === this.path));
      });
    }
  }

  customElements.whenDefined("kc-schematic-symbols-panel").then(() => {
    const { prototype } = customElements.get("kc-schematic-symbols-panel");
    const { render, renderedCallback, setup_initial_events: events } = prototype;
    prototype.render = function () {
      if (this.bom === undefined) this.bom = source ? new Panel(this) : null;
      return this.bom ? this.bom.render() : render.call(this);
    };
    prototype.renderedCallback = function () { if (!this.bom) renderedCallback.call(this); };
    prototype.setup_initial_events = function () {
      if (!this.bom) return events.call(this);
      this.viewer.addEventListener("kicanvas:select", (e) => this.bom.follow(e.detail.item));
      this.viewer.addEventListener("kicanvas:load", () => this.bom.loaded());
    };
  });

  /** Give the side bar more room while the BOM is open, and remember the width set by hand. */
  function attach(app) {
    if (!source || app.localName !== "kc-schematic-app") return;
    const bar = app.shadowRoot.querySelector("kc-ui-activity-side-bar");
    const activity = bar?.querySelector('kc-ui-activity[name="Symbols"]');
    const button = bar?.shadowRoot.querySelector('kc-ui-button[name="symbols"]');
    if (!activity || !button) return;
    for (const name of ["title", "tooltip-left"]) button.setAttribute(name, "BOM");
    let open = false;
    const sync = () => {
      const now = activity.hasAttribute("active");
      if (now === open) return;
      if (open && bar.style.width.endsWith("%")) localStorage.setItem(WIDTH_KEY, bar.style.width);
      open = now;
      bar.style.width = now ? localStorage.getItem(WIDTH_KEY) ?? "50%" : "";
      bar.style.maxWidth = now ? "85%" : "";
    };
    new MutationObserver(sync).observe(activity, { attributes: true, attributeFilter: ["active"] });
    sync();
  }

  /** Put the cursor into the filter; false when there is no BOM. */
  function focus(app) {
    if (!source || app.localName !== "kc-schematic-app") return false;
    app.change_activity("symbols");
    const panel = app.shadowRoot.querySelector("kc-schematic-symbols-panel")?.bom;
    panel?.search.focus();
    return Boolean(panel);
  }

  globalThis.KicadBom = { prepare, attach, focus };
})();
