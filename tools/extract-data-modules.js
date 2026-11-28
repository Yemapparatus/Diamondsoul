// Evaluate the pure-data webpack modules of the Fuse bundle and write their payloads to disk.
// usage: node extract-data-modules.js <modulesDir> <outDir>
const fs = require('fs');
const path = require('path');

const [modDir, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });

// Module numbers of the beta bundle (page version 20260913): the new built-in object consumable_status is m17,
// so every module from there on is one higher than in 20260531 (whose lists were m23-m30).
const NAMES = {
  m26: 'changelog.txt', m27: 'faq.txt', m28: 'credits.txt', m29: 'logic-help.txt',
  m30: 'logic-defs-a.txt', m31: 'logic-defs-b.txt', m24: 'addrlist-a.txt', m25: 'addrlist-b.txt',
};

for (let i = 4; i <= 31; i++) {
  const id = `m${String(i).padStart(2, '0')}`;
  // Re-read as utf8 so the embedded binary strings decode the way the browser decoded them.
  const text = fs.readFileSync(path.join(modDir, `${id}.js`), 'utf8');
  const fn = new Function('return (' + text + ')')();
  const mod = { exports: {} };
  const req = { r: (t) => t };
  fn(mod, mod.exports, req);
  const val = mod.exports.default !== undefined ? mod.exports.default : mod.exports;
  if (typeof val !== 'string') continue;
  let name = NAMES[id];
  if (!name) name = val.startsWith('ELF') || val.startsWith('\x7fELF') ? `${id}.o` : val.startsWith('<?xml') ? `${id}.graphml` : `${id}.txt`;
  if (name.endsWith('.o')) {
    // Strings hold one char per byte (charCode <= 0xFF); write them back as raw bytes.
    const buf = Buffer.from([...val].map((c) => c.charCodeAt(0) & 0xff));
    fs.writeFileSync(path.join(outDir, name), buf);
  } else {
    fs.writeFileSync(path.join(outDir, name), val, 'utf8');
  }
  console.log(id, name, val.length);
}
