// Throwaway: 6-word runs shared between string literals in src/** + docs/*.md and the originals' prose
// (Fuse help/FAQ/changelog/credits, QoL bundle strings).
import fs from 'node:fs';
import path from 'node:path';
const words = (s) => s.toLowerCase().replace(/[^a-z0-9']+/g, ' ').trim().split(' ').filter(Boolean);
const srcTexts = ['logic-help.txt', 'faq.txt', 'changelog.txt', 'credits.txt'].map((f) => fs.readFileSync('research/fuse-data/' + f, 'utf8'));
const qol = fs.readFileSync('research/qol/assets/index-BvE3OyEr.js', 'utf8');
const qolStrings = (qol.match(/"(?:[^"\\]|\\.){20,}"|`[^`]{20,}`/g) || []).filter((s) => / [a-z]+ [a-z]+ /i.test(s));
const N = Number(process.argv[2] || 6);
const src = ' ' + [...srcTexts, ...qolStrings].map((t) => words(t).join(' ')).join(' | ') + ' ';
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(tsx?|md|css)$/.test(e.name)) files.push(p);
  }
})('src');
for (const f of fs.readdirSync('docs')) if (f.endsWith('.md')) files.push(path.join('docs', f));
files.push('README.md');
const hits = new Map();
for (const f of files) {
  const t = fs.readFileSync(f, 'utf8');
  const lits = f.endsWith('.md') ? [t] : t.match(/'(?:[^'\\\n]|\\.){15,}'|"(?:[^"\\\n]|\\.){15,}"|`[^`]{15,}`|>[^<>{}\n]{15,}</g) || [];
  for (const l of lits) {
    const w = words(l);
    for (let i = 0; i + N <= w.length; i++) {
      const run = w.slice(i, i + N).join(' ');
      if (src.includes(' ' + run + ' ')) {
        if (!hits.has(f)) hits.set(f, new Set());
        hits.get(f).add(run);
      }
    }
  }
}
for (const [f, s] of hits) console.log(f, s.size, [...s].slice(0, 12));
