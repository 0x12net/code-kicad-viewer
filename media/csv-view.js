// The table for CSV and TSV files. Only the rows on screen are in the page, so long files stay quick.
"use strict";
(() => {
  const vscode = acquireVsCodeApi();
  const { DELIMITERS, arrange, hasValues, isNumber, read } = globalThis.KicadCsv;
  const ROW = 24; // px, as in csv.css
  const $ = (id) => document.getElementById(id);
  const scroll = $("scroll"), message = $("message"), filter = $("filter"), delimiter = $("delimiter"), status = $("status");

  let source = { text: "", encoding: "" };
  let table = { rows: [], width: 0 };
  let names = [], rows = [], order = [], numeric = [];
  let widths = []; // px, by column of the file
  let places = []; // columns of the file in the order they are shown
  let state = { column: -1, ascending: true, delimiter: "", places: null, ...vscode.getState() };
  let drawn = "";

  const say = (text) => { message.textContent = text ?? ""; message.hidden = !text; };

  function load() {
    table = read(source.text, state.delimiter);
    delimiter.value = state.delimiter;
    delimiter.options[0].textContent = `Auto (${{ "\t": "tab" }[table.delimiter] ?? table.delimiter})`;
    names = Array.from({ length: table.width }, (_, i) => table.rows[0][i] ?? "");
    rows = table.rows.slice(1); // the first row has the names
    places = state.places?.length === table.width ? state.places : names.map((_, i) => i);
    if (state.column >= table.width) state.column = -1;
    const sample = rows.length > 400 ? [...rows.slice(0, 200), ...rows.slice(-200)] : rows;
    numeric = names.map((_, c) => {
      const cells = sample.map((r) => r[c] ?? "").filter((x) => x.trim());
      return cells.length > 0 && cells.every(isNumber);
    });
    // Keep widths set by hand when the file is read again.
    if (widths.length !== names.length) {
      widths = names.map((_, c) => fitting(c, sample, 360));
    }
    say(table.rows.length ? "" : "This file is empty.");
    refresh();
  }

  /** Width that shows the longest text of a column. */
  function fitting(c, among, limit) {
    const longest = among.reduce((m, r) => Math.max(m, (r[c] ?? "").length), names[c].length + 2);
    return Math.min(limit, Math.max(48, Math.round(longest * 7.4) + 18));
  }

  function save() {
    const { delimiter: d, column, ascending } = state;
    vscode.setState({ delimiter: d, column, ascending, places });
  }

  function refresh() {
    const { column, ascending } = state;
    const byValue = column >= 0 && hasValues(names[column], rows.slice(0, 1000).map((r) => r[column] ?? ""));
    order = arrange(rows, { filter: filter.value, column, ascending, byValue });
    save();
    const shown = order.length === rows.length ? `${rows.length} rows` : `${order.length} of ${rows.length} rows`;
    status.textContent = `${shown}, ${table.width} columns, ${source.encoding}`;
    drawHead();
    drawn = "";
    draw();
  }

  function drawHead() {
    const cells = places.map((c) => {
      const name = names[c];
      const th = document.createElement("div");
      th.className = "cell";
      th.textContent = name + (c === state.column ? (state.ascending ? " ▲" : " ▼") : "");
      th.title = name;
      th.dataset.column = String(c);
      const grip = document.createElement("span");
      grip.className = "grip";
      grip.title = "Drag to resize, double-click to fit";
      th.append(grip);
      return th;
    });
    $("head").replaceChildren(...cells);
    layout();
  }

  function layout() {
    $("grid").style.setProperty("--columns", places.map((c) => `${widths[c]}px`).join(" "));
    $("grid").style.width = `${widths.reduce((a, b) => a + b, 0)}px`;
  }

  function draw() {
    const from = Math.max(0, Math.floor(scroll.scrollTop / ROW) - 10);
    const to = Math.min(order.length, from + Math.ceil(scroll.clientHeight / ROW) + 20);
    const key = `${from} ${to}`;
    if (key === drawn) return;
    drawn = key;
    const lines = [];
    for (let i = from; i < to; i++) {
      const line = document.createElement("div");
      line.className = i % 2 ? "row odd" : "row";
      for (const c of places) {
        const text = rows[order[i]][c] ?? "";
        const cell = document.createElement("div");
        cell.className = numeric[c] ? "cell right" : "cell";
        if (/^https?:\/\/\S+$/.test(text)) {
          const a = document.createElement("a");
          a.href = a.textContent = text;
          cell.append(a);
        } else cell.textContent = text;
        if (text.length > 6) cell.title = text;
        line.append(cell);
      }
      lines.push(line);
    }
    $("body").style.height = `${order.length * ROW}px`;
    $("lines").style.transform = `translateY(${from * ROW}px)`;
    $("lines").replaceChildren(...lines);
  }

  $("head").addEventListener("click", (e) => {
    const th = e.target.closest(".cell");
    if (!th || e.target.classList.contains("grip") || moved) return;
    const column = Number(th.dataset.column);
    // The third click on a column goes back to the order of the file.
    if (column === state.column && !state.ascending) Object.assign(state, { column: -1, ascending: true });
    else { state.ascending = column === state.column ? !state.ascending : true; state.column = column; }
    refresh();
  });
  /** Follow the pointer until it is released. */
  function track(e, move, done) {
    const target = e.target;
    target.setPointerCapture(e.pointerId);
    const stop = (u) => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", stop);
      target.removeEventListener("pointercancel", stop);
      done?.(u.type === "pointerup");
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", stop);
    target.addEventListener("pointercancel", stop);
  }

  let moved = false; // a drag must not sort as well
  $("head").addEventListener("pointerdown", (e) => {
    moved = false;
    const th = e.target.closest(".cell");
    const column = Number(th?.dataset.column ?? -1);
    if (e.button !== 0 || column < 0) return;
    const start = e.clientX;
    if (e.target.classList.contains("grip")) {
      e.preventDefault();
      const width = widths[column];
      track(e, (m) => { widths[column] = Math.max(30, width + m.clientX - start); layout(); });
      return;
    }

    const marker = $("marker");
    let place = -1; // where the column would go
    track(e, (m) => {
      if (!moved && Math.abs(m.clientX - start) < 5) return;
      moved = true;
      th.classList.add("dragged");
      const view = scroll.getBoundingClientRect();
      if (m.clientX > view.right - 30) scroll.scrollLeft += 15;
      if (m.clientX < view.left + 30) scroll.scrollLeft -= 15;
      const cells = [...$("head").children].map((c) => c.getBoundingClientRect());
      place = cells.findIndex((c) => m.clientX < c.left + c.width / 2);
      if (place < 0) place = cells.length;
      const x = place < cells.length ? cells[place].left : cells.at(-1).right;
      marker.style.left = `${x - $("grid").getBoundingClientRect().left - 1}px`;
      marker.hidden = false;
    }, (released) => {
      th.classList.remove("dragged");
      marker.hidden = true;
      if (!moved || !released) return;
      const from = places.indexOf(column);
      const next = places.filter((c) => c !== column);
      next.splice(place > from ? place - 1 : place, 0, column);
      places = state.places = next;
      refresh();
    });
  });
  $("head").addEventListener("dblclick", (e) => {
    if (!e.target.classList.contains("grip")) return;
    const column = Number(e.target.parentElement.dataset.column);
    widths[column] = fitting(column, rows, 1200);
    layout();
  });
  scroll.addEventListener("scroll", draw);
  new ResizeObserver(() => { drawn = ""; draw(); }).observe(scroll);
  filter.addEventListener("input", () => { scroll.scrollTop = 0; refresh(); });
  delimiter.append(...["", ...DELIMITERS].map((d) => new Option({ "": "Auto", ",": "Comma ,", ";": "Semicolon ;", "\t": "Tab", "|": "Bar |" }[d], d)));
  delimiter.addEventListener("change", () => { Object.assign(state, { delimiter: delimiter.value, column: -1, places: null }); widths = []; load(); });
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.code === "KeyF") { e.preventDefault(); e.stopPropagation(); filter.focus(); filter.select(); }
    if (e.key === "Escape" && e.target === filter && filter.value) { filter.value = ""; refresh(); }
  }, true);

  window.addEventListener("message", ({ data }) => {
    if (data?.type === "error") return say(`Cannot display this file.\n${data.message}`);
    if (data?.type !== "table") return;
    source = data;
    try { load(); } catch (e) { say(`Cannot display this file.\n${e.message}`); }
    document.body.dataset.shown = "table";
  });
  window.addEventListener("load", () => vscode.postMessage({ type: "ready" }));
})();
