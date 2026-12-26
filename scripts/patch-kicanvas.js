// Changes to a KiCanvas build that cannot be made from outside.
// Usage after downloading a new build: node scripts/patch-kicanvas.js
"use strict";
const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "../media/kicanvas.js");
let source = fs.readFileSync(file, "utf8");

const patches = [
  {
    // media/themes.js adds themes to the fixed list.
    done: "globalThis.KicadThemes",
    find: /(var ([\w$]+)=\[[\w$]+,([\w$]+))\](,[\w$]+=new Map\(\2\.map\()/g,
    replace: "$1,...globalThis.KicadThemes($3)]$4",
  },
  {
    // Counter-clockwise arcs lost their far end, and flat ones disappeared: only one point was left of them.
    // The new code always has both ends, and enough points to keep within 5 um of the arc.
    done: "/*arc ends*/",
    find: /to_polyline\(\)\{let (\w)=\[\],\w=this\.start_angle\.radians,.{0,260}?new ([\w$]+)\(this\.center\.x\+Math\.cos.{0,420}?\1\.push\(\w\),\1\}(?=to_polygon)/g,
    replace: "to_polyline(){/*arc ends*/let a=this.start_angle.radians,b=this.end_angle.radians;if(a>b)[a,b]=[b,a];"
      + "let s=Math.min(Math.PI/32,2*Math.acos(Math.max(0,1-.005/Math.max(this.radius,.005)))),n=Math.max(1,Math.min(720,Math.ceil((b-a)/s))),p=[];"
      + "for(let i=0;i<=n;i++){let t=a+(b-a)*i/n;p.push(new $2(this.center.x+Math.cos(t)*this.radius,this.center.y+Math.sin(t)*this.radius))}"
      + 'return this.direction==="counter-clockwise"&&p.reverse(),p}',
  },
];

for (const { done, find, replace } of patches) {
  if (source.includes(done)) { console.log("Already there:", done); continue; }
  if ([...source.matchAll(find)].length !== 1) throw new Error(`Place not found for "${done}": this KiCanvas build needs a new pattern`);
  source = source.replace(find, replace);
  console.log("Patched:", done);
}
fs.writeFileSync(file, source);
