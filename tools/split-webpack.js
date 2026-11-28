// Split a webpack-4 bundle into one file per module and print a catalogue.
// usage: node split-webpack.js <bundle.js> <outDir>
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const [bundlePath, outDir] = process.argv.slice(2);
const src = fs.readFileSync(bundlePath, 'latin1');
const ast = acorn.parse(src, { ecmaVersion: 2020, allowReturnOutsideFunction: true });

// !function(modules){...}([ m0, m1, ... ])
const call = ast.body[0].expression.argument || ast.body[0].expression;
const arr = call.arguments[0];
fs.mkdirSync(outDir, { recursive: true });
const rows = [];
arr.elements.forEach((el, i) => {
  const text = src.slice(el.start, el.end);
  const name = `m${String(i).padStart(2, '0')}.js`;
  fs.writeFileSync(path.join(outDir, name), text, 'latin1');
  const body = text.slice(text.indexOf('{') + 1, text.indexOf('{') + 140).replace(/\s+/g, ' ');
  const deps = [...text.matchAll(/\be\((\d+)\)/g)].map((m) => +m[1]);
  rows.push({ i, name, bytes: text.length, deps: [...new Set(deps)].slice(0, 25), preview: body });
});
for (const r of rows) console.log(`${r.name}\t${r.bytes}\tdeps=[${r.deps.join(',')}]\t${r.preview}`);
