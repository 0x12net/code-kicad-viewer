# Defects

Known bugs found but not fixed in the task that found them.
`[ ]` open, `[x]` fixed, `[-]` won't fix (say why). Newest first.
Every fix gets a regression test.

Format:

```
## D-NN [ ] file: one-line summary
- found: YYYY-MM-DD, task N.M | repro: minimal input or test name
- expected / actual: ...
- fix: task N.M, regression test name (when fixed)
```

---

## D-12 [ ] media/convert.js: a footprint file with a position of its own is framed in the wrong place
- found: 2026-12-27, task 10.2 (review, by reading the code) | repro: a `.kicad_mod` with `(at 100 50)`
- expected / actual: the footprint is in view / the view is computed around 0,0, KiCanvas draws it at 100,50

## D-11 [x] media/convert.js: lines of symbols are blue instead of the outline colour
- found: 2026-12-26, owner | repro: a symbol of KiCad 6 with `(stroke ... (color 0 0 0 0))`
- expected / actual: dark red / `0 0 0 0` means "not set", KiCanvas draws it in the colour of notes
- fix: task 8.2, test "D-11: a line without a colour of its own gets that of the theme"

## D-10 [ ] extension.js: a schematic with very many sub-sheet names makes as many reads and watchers
- found: 2026-12-26, task 7.1 (review, by reading the code) | repro: a sheet that names 50000 missing files
- expected / actual: a limit / `readSheets` reads and watches every one

## D-09 [x] extension.js: a derived symbol of a folder library does not open
- found: 2026-12-26, owner | repro: a `.kicad_symdir` with `B.kicad_sym` that extends `A` of `A.kicad_sym`
- expected / actual: the symbol / `Symbol "A" is not in this library`
- fix: task 7.1, test "D-09: parents of derived symbols are read from their own files"

## D-08 [ ] media/kicanvas.js: pin names and numbers of a schematic have the colour of the pin
- found: 2026-12-26, task 5.2 | repro: any schematic, compare with KiCad
- expected / actual: teal names, light red numbers / both dark red. Symbol
  libraries are right since task 5.2 (`media/symbols.js`)

## D-07 [ ] media/common.js: very many or very long patterns and names take seconds
- found: 2026-12-26, task 4.7 | repro: pattern `a*a*a*b` and 2000 nets of 170 letters; or a
  wildcard of 40000 letters and a name of 80000
- expected / actual: quick / every test is limited, but not their sum: 3 to 12 s

## D-06 [x] media/nets.js, media/bom.js: a net class pattern or BOM filter can hang the viewer
- found: 2026-12-26, task 4.6 | repro: pattern `(a+)+b` in `.kicad_pro`, a net named with 30 times `a`
- expected / actual: no match / KiCad patterns are also regular expressions, and
  JavaScript cannot stop one
- fix: task 4.7, risky patterns match nothing (owner's decision), test "D-06: ..."
  in `test/common.test.js`

## D-05 [x] media/nets.js: a net name with many `~{slash}` hangs the viewer
- found: 2026-12-26, task 4.6 | repro: 40 times `~{slash}` and a `{`, on a schematic or a board
- expected / actual: a plain net / the pattern for buses tries 2^40 ways to read it
- fix: task 4.6, test "D-05: a long name with escaped slashes is read at once"

## D-04 [x] media/nets.js: bus aliases that name each other hang the viewer
- found: 2026-12-26, task 4.5 | repro: 23 aliases like `a0 = {a1 a1}`, `a1 = {a2 a2}` ... and a label `{a0}`
- expected / actual: an error or a cut list / `busMembers` doubles the members with every alias
- fix: task 4.6, test "D-04: aliases that name each other are not followed without end"

## D-03 [x] media/nets.js, media/bom.js: sheets that multiply hang the viewer
- found: 2026-12-26, code review | repro: 23 files, each with two sheets of the next one
- expected / actual: an error / millions of sheets are walked until memory runs out
- fix: task 4.5, tests "D-03: ..." in `test/common.test.js`

## D-02 [x] media/kicanvas.js: with 100 and more layers the upper ones are lost
- found: 2026-12-26, task 4.3 | repro: a board with 16 or more copper layers
- expected / actual: upper layers cover lower ones / KiCanvas puts layers 0.01
  apart in depth, so from the 100th on they are not drawn over the others
- fix: task 4.3 (`media/board-view.js`), test "any number of layers is drawn from the bottom up within the depth range"

## D-01 [x] media/board-view.js: the Vias slider changes only the holes
- found: 2026-12-26, task 4.2 | repro: a board with vias, *Objects*, move *Vias*, then *Tracks*
- expected / actual: *Vias* fades the whole via / the copper of a via is on the
  layer of the tracks, so it follows *Tracks*
- fix: task 4.3, test "D-01: the copper of a via is on layers of the Vias slider, not of the tracks"
