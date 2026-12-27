# KiCad Viewer for Code

Compact, offline, read-only viewer for KiCad files and CSV tables in Code (Code - OSS and its relatives).

![A board with the layer list](docs/board.png)

![A schematic with the BOM: the parts of the selected row are highlighted](docs/schematic.png)

| File | What you see |
|---|---|
| `.kicad_sch` | Schematic with its sub-sheets (folder icon on the right) |
| `.kicad_pcb` | Board with layers, footprints and nets, also in [3D](#3d-view) |
| `.kicad_sym` | Every unit and body style of a symbol, with the [electrical types of its pins](#symbol-libraries) |
| `.kicad_mod` | Footprint with its properties and layers, also in [3D](#3d-view) |
| `.csv`, `.tsv` | Table with sorting and a filter, for BOM and position files; [how to edit as text](#csv-tables) |

The view reloads when the file is saved in KiCad and keeps the current sheet and zoom.
KiCad and kicad-cli are not required. The extension is a viewer: it never writes any files.

## Install

Download the `.vsix` from [Releases](https://github.com/0x12net/code-kicad-viewer/releases) and install it with
*Extensions → … → Install from VSIX…* or:

```sh
code --install-extension code-kicad-viewer-X.Y.Z.vsix
```

## Controls

As in KiCad with default settings. The KiCad Default colour theme is used; the settings icon offers wDark and Witch Hazel.
When switched on, the corner shows the position of the selected component, or of the cursor when nothing is selected.
The settings icon also has switches for the coordinates, the zoom buttons and the flip view button, all off at first.
The *Objects* panel of a board sets how opaque tracks, vias, pads, holes, zones, the grid and the page are; zones, grid and page start at 50 %.
Its switches *Values* and *References* hide these texts of the footprints on every layer, as in KiCad.
These choices are remembered by Code for this viewer, for all windows; they are not part of `settings.json`, except the [folders of 3D models](#3d-view).

| Input | Action |
|---|---|
| Wheel / Shift+wheel / Ctrl+wheel | Zoom at the cursor / pan vertically / pan horizontally |
| Middle or right button drag | Pan |
| F1, F2 / F4 / F5 | Zoom in, out / centre on the cursor / redraw |
| Home / Ctrl+Home | Fit the page or board / fit the objects |
| Ctrl+F | Symbol or footprint list |
| `` ` `` / `~` or Esc | Highlight the net under the cursor / clear. On a board the rest goes dark, on a schematic the net turns magenta on every sheet |
| PgUp, PgDn / +, - | Board: front, back copper / next, previous copper layer |
| Ctrl+H | Board: dim the other layers on and off |
| PgUp, PgDn | Schematic: previous, next sheet |
| Double click / Alt+Backspace | Schematic: enter / leave a sheet |
| Alt+Left, Alt+Right | Schematic: back, forward |

## Symbol libraries

A symbol looks as in the symbol editor of KiCad: every pin shows its electrical type, hidden pins have a colour of their own, hidden fields are not drawn.
A hidden pin that lies on another pin is not drawn; *Properties* lists all pins and marks the hidden ones.
The buttons on the right open two panels, *Symbols* with the searchable list of the library and *Properties*.
A library with several symbols opens with the list, a single symbol with its properties. Drag the edge of the panel to resize it; the width is remembered.

In a folder library (`.kicad_symdir`) the parent of a derived symbol is read from its own file next to the opened one.

The pins listed in *Properties*, also for a symbol of a schematic, come with their electrical types.

## Origin

A small thin cross marks the origin of a symbol or footprint, on every unit of a symbol. It keeps its size at any zoom.

## 3D view

The *3D* button on the right of a board or a footprint (Alt+3) shows it in 3D, with the components from their STEP models.

| Input | Action |
|---|---|
| Left button drag | Turn |
| Middle or right button drag, Shift+left | Pan |
| Wheel, F1, F2 | Zoom |
| Z / Shift+Z / Home | From above / from below / tilted |
| Esc, Alt+3, *3D* button | Back to the drawing |

The models are searched in a list of folders, from top to bottom. It starts with the places where KiCad installs its
models (KiCad 10 on Windows; another version has its own folder). The table *3D models* under the settings icon of a board or footprint removes folders and adds others;
Code stores the list in its settings:

```json
"kicadViewer.modelFolders": ["/usr/share/kicad/3dmodels", "~/kicad/my-models"]
```

Path variables of KiCad are not looked up: for `${MY_MODELS}/Library.3dshapes/part.step` add the folder that holds
`Library.3dshapes`, or that of `part.step` itself. Only `${KIPRJMOD}`, the folder of the project, and full paths work
without the list. What was not found is listed at the bottom of the view.
The path of a model as the footprint has it is among its *Properties*.
Colours of solder mask and silkscreen are those of the board stackup.

## Net class colours

Colours set for net classes in KiCad (*Schematic Setup* or *Board Setup*, *Net Classes*) are shown here too:

- **Schematic:** wires, buses, junctions and labels. Classes given by patterns, by directive labels and by
  rule areas all count. A colour set on the wire itself wins.
- **Board:** tracks, vias, pads and zones, when *Net colors* is set to *All* in the KiCad appearance panel.
  By default KiCad colours only the ratsnest, which this viewer does not draw.

The project is found by itself: the `.kicad_pro` with the name of the file, or the only one in the folder.
Changes to it show up on save.

## Net classes

The tree button on the right of a schematic or a board lists the net classes of the project: their colours
(schematic, then board), rules, patterns and nets. A click on a class highlights all its nets, a click on a net
only that one; a second click clears.

## BOM

The first button on the right of a schematic opens a table like the *Symbol Fields Table* of KiCad:

- It starts with the BOM settings of the project; the presets of the project and of KiCad can be chosen.
- Rows can be grouped, sorted (click a header), filtered by reference and limited to a sheet.
- *Columns* chooses the fields to show and to group by; ▸ opens a group.
- A click on a row selects its components in the drawing, also on another sheet, and the other way round.

Changes to the view last while the file is open; the project itself is never changed.

## CSV tables

BOM, position and other `.csv` and `.tsv` files open as a table.
The first row is the header; the delimiter and the encoding are found by themselves. Click a header to sort (`100n` comes before
`4k7`), drag it to move the column, drag
its edge to resize (double-click to fit). The filter at the bottom searches all columns.

The table is read-only. To edit a file, use *Open With… → Text Editor*; to always open such files as text:

```json
"workbench.editorAssociations": { "*.csv": "default", "*.tsv": "default" }
```

## Syntax highlighting

KiCad files are coloured when opened as text (*Open With… → Text Editor*), in diffs and in search results:

- Design rules (`.kicad_dru`), which open as text right away: rules, constraints, limits with units, and the
  expressions inside conditions. Unknown and deprecated names stand out. `# region` … `# endregion` can be folded.
- Schematics, boards, symbols, footprints, drawing sheets and library tables.
- Project and settings files (`.kicad_pro`, `.kicad_prl`, `.kicad_jobset`, `.kicad_dbl`, `.kicad_httplib`) as JSON.

## File icons

KiCad, Gerber and drill files get the icons of the KiCad project tree. They add to the current
file icon theme (Seti or Modern in Code); a theme with its own KiCad icons, or one that turns
language icons off, takes precedence. Extensions cannot give folders such as `*.pretty` an icon this way.

## Default viewer

If another extension also opens KiCad files, choose one in the settings:

```json
"workbench.editorAssociations": {
  "*.kicad_sch": "kicadViewer.view",
  "*.kicad_pcb": "kicadViewer.view"
}
```

## Limits

- Drawing is done by KiCanvas, which is in alpha: use KiCad itself to check a design.
- Net class line widths and styles are not shown, only colours.
- 3D models are read from STEP files only (`.step`, `.stp`, `.stpz`); for a `.wrl` the STEP file next to it is used.
  Models embedded in a board, blind vias and solder paste are not shown in 3D.
- Zones are shown as last filled in KiCad.
- A sub-sheet opened on its own shows only itself and the sheets below it.
- A schematic that repeats its sheets thousands of times opens without a BOM, net highlight and net class colours.
- A net class pattern or BOM filter that is a regular expression with nested or very many repeats, like `(a+)+`, matches nothing.

## Development

```sh
git config core.hooksPath scripts/git-hooks   # once
scripts/check.sh                              # syntax, tests, lint
scripts/package.sh                            # dist/code-kicad-viewer-0.0.0-dev.vsix
code --install-extension dist/code-kicad-viewer-0.0.0-dev.vsix --force
```

A release is a tag `vX.Y.Z`: CI builds the extension with that version and attaches it to the GitHub release.

`media/kicanvas.js` is a build from <https://kicanvas.org/kicanvas/kicanvas.js> with two changes made by
`node scripts/patch-kicanvas.js`: its theme list also takes the themes of `media/themes.js`, and arcs are drawn to
their ends.
`models/occt/` holds the unchanged files of the npm package `occt-import-js`; it can be replaced by another build.
`media/convert.js` adapts KiCad 10 files and wraps symbols and footprints for it.

## Licenses

The extension is under the [MIT license](LICENSE). It includes work of others:

| Part | Source | License |
|---|---|---|
| Drawing engine | [KiCanvas](https://github.com/theacodes/kicanvas) | [MIT](media/kicanvas-LICENSE.md) |
| STEP reader | [occt-import-js](https://github.com/kovacsv/occt-import-js) 0.0.23 with [Open CASCADE](https://dev.opencascade.org) | LGPL 2.1 ([reader](models/occt/license.occt-import-js.txt), [Open CASCADE](models/occt/license.occt.txt)) |
| Button icons | [Material Symbols](https://github.com/google/material-design-icons), a subset | Apache 2.0 |
| File icons | [KiCad](https://gitlab.com/kicad/code/kicad) | [CC BY-SA 4.0](icons/LICENSE.md) |
| wDark theme | [Jan Vykydal](https://github.com/pointhi/kicad-color-schemes) | CC0 1.0 |
| Screenshots | `pic_programmer` demo of [KiCad](https://gitlab.com/kicad/code/kicad) | CC BY-SA 4.0 |
