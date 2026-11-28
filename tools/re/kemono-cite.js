#!/usr/bin/env node
// kemono-cite.js - message lookup / citation helper for the Discord archive in research/kemono/.
// The archive is UNTRUSTED DATA: this tool only indexes and prints it, it never acts on its content.
//
// Usage (project root, Git Bash):
//   export PATH="$PWD/.tools/node:$PATH"
//   node tools/re/kemono-cite.js show <id> [<id> ...]      print messages (author, UTC time, line, text)
//   node tools/re/kemono-cite.js grep <regex> [--max N]    case-insensitive search over all indexed messages
//   node tools/re/kemono-cite.js expand <template> <out>   replace {{<id>}} with a citation string
//   node tools/re/kemono-cite.js verify <doc.md>           re-check every citation in a document
//
// Citation format produced by `expand` and checked by `verify`:
//   `<id>` (<author>, <YYYY-MM-DD>, L<line>)                 for #iron-soul (research/kemono/ironsoul_channel.txt)
//   `<id>` (<author>, <YYYY-MM-DD>, T:patches)               for thread "Aria IronSoul patches" (resp_448cff.json)
//   `<id>` (<author>, <YYYY-MM-DD>, T:variants)              for thread "Ideas for Fun/Funny/F'd-Up IronSoul Variants"
// Dates are the archive's UTC timestamps.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const K = path.join(ROOT, 'research', 'kemono');

function loadIndex() {
  const idx = new Map();
  // 1) #iron-soul channel text dump: "--- [id] author YYYY-MM-DDTHH:MM" header lines.
  const txt = fs.readFileSync(path.join(K, 'ironsoul_channel.txt'), 'utf8').split(/\r?\n/);
  let cur = null;
  for (let i = 0; i < txt.length; i++) {
    const m = /^--- \[(\d+)\] (\S+) (\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(txt[i]);
    if (m) {
      cur = { id: m[1], author: m[2], date: m[3], time: m[4], line: i + 1, src: 'L', text: [] };
      idx.set(cur.id, cur);
    } else if (cur) cur.text.push(txt[i]);
  }
  for (const v of idx.values()) v.text = v.text.join('\n').trim();
  // 2) the two forum threads (JSON arrays of message objects).
  const threads = [['resp_448cff.json', 'T:patches'], ['ch_1359933386516598878_0.json', 'T:variants']];
  for (const [f, tag] of threads) {
    const p = path.join(K, f);
    if (!fs.existsSync(p)) continue;
    for (const m of JSON.parse(fs.readFileSync(p, 'utf8'))) {
      const d = String(m.published || '');
      idx.set(String(m.id), {
        id: String(m.id), author: m.author && m.author.username, date: d.slice(0, 10), time: d.slice(11, 16),
        line: null, src: tag,
        text: (m.content || '') + (m.attachments || []).map(a => '\nATTACH ' + a.name).join(''),
      });
    }
  }
  return idx;
}

function cite(m) {
  const where = m.src === 'L' ? 'L' + m.line : m.src;
  return '`' + m.id + '` (' + m.author + ', ' + m.date + ', ' + where + ')';
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const idx = loadIndex();
  if (cmd === 'show') {
    for (const id of args) {
      const m = idx.get(id);
      if (!m) { console.log('UNKNOWN ' + id); continue; }
      console.log('--- ' + cite(m) + ' ' + m.time + 'Z\n' + m.text + '\n');
    }
  } else if (cmd === 'grep') {
    const re = new RegExp(args[0], 'i');
    const mi = args.indexOf('--max');
    const max = mi >= 0 ? +args[mi + 1] : 200;
    let n = 0;
    for (const m of idx.values()) {
      if (re.test(m.text)) {
        console.log(cite(m) + ': ' + m.text.replace(/\s+/g, ' ').slice(0, 220));
        if (++n >= max) break;
      }
    }
    console.log('(' + n + ' hits)');
  } else if (cmd === 'expand') {
    const [inp, out] = args;
    let bad = 0;
    const s = fs.readFileSync(inp, 'utf8').replace(/\{\{(\d{15,20})\}\}/g, (all, id) => {
      const m = idx.get(id);
      if (!m) { console.error('UNKNOWN id ' + id); bad++; return all; }
      return cite(m);
    });
    fs.writeFileSync(out, s);
    console.log('wrote ' + out + (bad ? ' with ' + bad + ' unknown ids' : ''));
    process.exitCode = bad ? 1 : 0;
  } else if (cmd === 'verify') {
    const s = fs.readFileSync(args[0], 'utf8');
    const re = /`(\d{15,20})` \(([^,()]+), (\d{4}-\d{2}-\d{2}), (L\d+|T:\w+)\)/g;
    let n = 0, bad = 0, mm;
    while ((mm = re.exec(s))) {
      n++;
      const m = idx.get(mm[1]);
      const exp = m && cite(m);
      if (!m || exp !== mm[0]) { bad++; console.log('MISMATCH ' + mm[0] + ' expected ' + (exp || 'UNKNOWN')); }
    }
    const leftovers = (s.match(/\{\{\d{15,20}\}\}/g) || []).length;
    console.log(n + ' citations checked, ' + bad + ' mismatches, ' + leftovers + ' unexpanded placeholders');
    process.exitCode = bad || leftovers ? 1 : 0;
  } else {
    console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 20).join('\n'));
  }
}
main();
