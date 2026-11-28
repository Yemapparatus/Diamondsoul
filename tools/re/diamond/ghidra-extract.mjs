#!/usr/bin/env node
// ghidra-extract.mjs - streaming extractor for Xanthus's Ghidra XML export of Aria of Sorrow (USA).
//
// Input : research/aos_patches-main/other docs/ghidra/Castlevania - Aria of Sorrow (U) [!] - Ghidra.xml
//         (116 MB, Ghidra 10.1.5 "XML export" without the program bytes). Third-party, UNTRUSTED data:
//         names and comments are copied as data, never interpreted.
// Output: docs/re/diamond/aos-symbols.json
//         - every FUNCTION (entry, Thumb/ARM mode from the TMode register map, name, address ranges,
//           size = sum of range lengths, Xanthus's plate/typeinfo comments, non-default register/stack names)
//         - every user-named (non-default) symbol that is not a function entry (RAM variables, IO registers,
//           ROM data labels, code labels), with the DEFINED_DATA type/size at that address when present
//         - every COMMENT (pre/plate/end-of-line/...) with the containing function
//         - DATATYPES structures, MEMORY_MAP, program identity (MD5/SHA-256 of the analysed ROM image)
//
// The file is read line by line (Ghidra pretty-prints one element per line; multi-line text only occurs
// inside comment elements), so memory stays small. No ROM bytes are involved.
//
// Usage: node tools/re/diamond/ghidra-extract.mjs [--xml <path>] [--out <path>] [--check]
//   --check  re-extracts and compares with the existing output (exit 1 on difference)

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DEFAULT_XML = path.join(ROOT, 'research/aos_patches-main/other docs/ghidra/Castlevania - Aria of Sorrow (U) [!] - Ghidra.xml');
const DEFAULT_OUT = path.join(ROOT, 'docs/re/diamond/aos-symbols.json');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const XML = opt('--xml', DEFAULT_XML);
const OUT = opt('--out', DEFAULT_OUT);
const CHECK = args.includes('--check');

const attrRe = /([A-Z_]+)="([^"]*)"/g;
function attrs(line) {
  const o = {};
  let m;
  attrRe.lastIndex = 0;
  while ((m = attrRe.exec(line))) o[m[1]] = unesc(m[2]);
  return o;
}
function unesc(s) {
  return s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
const hex = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const num = (s) => parseInt(s, 16);

// Names Ghidra generates on its own (not Xanthus's work).
const DEFAULT_NAME = /^(FUN|LAB|DAT|PTR|SUB|caseD|switchD|switchdataD|s|u|BYTE|WORD|DWORD|UNK|EXT|thunk_FUN|Reset|_entry)_?[0-9a-fA-F]*$|^(caseD|switchdataD|switchD)_|^(param|local|in|uVar|iVar)_/;
const isDefault = (name) => DEFAULT_NAME.test(name);
// "Rand_FUN_08000a90" -> "Rand"; "SomaJumpSpeed_80192FC" -> "SomaJumpSpeed"; keep '?' markers (Xanthus's uncertainty).
function shortName(name) {
  return name
    .replace(/_?(FUN|DAT|PTR|LAB)_?[0-9a-fA-F]{6,8}$/, '')
    .replace(/^(FUN|DAT|PTR|LAB)_[0-9a-fA-F]{6,8}_?/, '')
    .replace(/_?0?[0-9a-fA-F]{7,8}$/, (m) => (/[a-fA-F]/.test(m) || /\d{7}/.test(m) ? '' : m)) || name;
}
function region(a) {
  const top = a >>> 24;
  return { 2: 'EWRAM', 3: 'IWRAM', 4: 'IO', 5: 'PAL', 6: 'VRAM', 7: 'OAM', 8: 'ROM', 9: 'ROM' }[top] || 'other';
}

async function extract() {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(XML);
  stream.on('data', (c) => hash.update(c));
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  const program = {};
  const memoryMap = [];
  const structures = [];
  const functions = [];
  const symbols = [];
  const comments = [];
  const definedData = new Map(); // addr -> {type, size}
  const thumbStart = new Set(); // addresses with TMode=1 (only function entries are looked up)
  const codeBlocks = [];
  const bookmarkCounts = {};
  let section = null;
  let cur = null; // current FUNCTION or STRUCTURE
  let text = null; // {target, key, buf}
  let lines = 0;

  for await (const raw of rl) {
    lines++;
    if (text) {
      const endTag = `</${text.tag}>`;
      const idx = raw.indexOf(endTag);
      if (idx >= 0) {
        text.buf.push(raw.slice(0, idx));
        text.target[text.key] = unesc(text.buf.join('\n')).replace(/\s+$/, '');
        text = null;
      } else text.buf.push(raw);
      continue;
    }
    const line = raw.trim();
    if (!line.startsWith('<')) continue;
    // section switches
    const sec = /^<(DATATYPES|MEMORY_MAP|REGISTER_VALUES|CODE|DATA|EQUATES|COMMENTS|PROPERTIES|BOOKMARKS|PROGRAM_TREES|SYMBOL_TABLE|FUNCTIONS|MARKUP)>/.exec(line);
    if (sec) { section = sec[1]; continue; }
    if (/^<\/(DATATYPES|MEMORY_MAP|REGISTER_VALUES|CODE|DATA|EQUATES|COMMENTS|PROPERTIES|BOOKMARKS|PROGRAM_TREES|SYMBOL_TABLE|FUNCTIONS)>/.test(line)) { section = null; continue; }

    if (line.startsWith('<PROGRAM ')) { Object.assign(program, { name: attrs(line).NAME, exeFormat: attrs(line).EXE_FORMAT }); continue; }
    if (line.startsWith('<INFO_SOURCE ')) { const a = attrs(line); program.user = a.USER; program.tool = a.TOOL; program.timestamp = a.TIMESTAMP; continue; }
    if (line.startsWith('<PROCESSOR ')) { const a = attrs(line); program.processor = a.NAME; program.language = a.LANGUAGE_PROVIDER; continue; }

    switch (section) {
      case 'DATATYPES': {
        if (line.startsWith('<STRUCTURE ')) { const a = attrs(line); cur = { name: a.NAME, namespace: a.NAMESPACE, size: num(a.SIZE.replace(/^0x/, '')), members: [] }; structures.push(cur); }
        else if (line.startsWith('<MEMBER ') && cur) { const a = attrs(line); cur.members.push({ offset: a.OFFSET, name: a.NAME || null, type: a.DATATYPE, size: a.SIZE }); }
        else if (line.startsWith('</STRUCTURE')) cur = null;
        break;
      }
      case 'MEMORY_MAP': {
        if (line.startsWith('<MEMORY_SECTION ')) { const a = attrs(line); memoryMap.push({ name: a.NAME, start: hex(num(a.START_ADDR)), length: a.LENGTH, permissions: a.PERMISSIONS }); }
        break;
      }
      case 'REGISTER_VALUES': {
        // one line per byte (LENGTH 0x1) or range; we keep the start of every TMode=1 range and its length
        if (line.includes('REGISTER="TMode"') && line.includes('VALUE="0x1"')) {
          const a = attrs(line);
          const s = num(a.START_ADDRESS), len = parseInt(a.LENGTH, 16) || 1;
          if (len === 1) thumbStart.add(s); else for (let i = 0; i < len; i += 2) thumbStart.add(s + i);
        }
        break;
      }
      case 'CODE': {
        if (line.startsWith('<CODE_BLOCK ')) { const a = attrs(line); codeBlocks.push([num(a.START), num(a.END)]); }
        break;
      }
      case 'DATA': {
        if (line.startsWith('<DEFINED_DATA ')) { const a = attrs(line); definedData.set(num(a.ADDRESS), { type: a.DATATYPE, size: a.SIZE ? parseInt(a.SIZE, 16) : null }); }
        break;
      }
      case 'COMMENTS': {
        if (line.startsWith('<COMMENT ')) {
          const a = attrs(raw);
          const c = { addr: num(a.ADDRESS), type: a.TYPE, text: '' };
          comments.push(c);
          const open = raw.indexOf('>') + 1;
          const rest = raw.slice(open);
          const end = rest.indexOf('</COMMENT>');
          if (end >= 0) c.text = unesc(rest.slice(0, end)).replace(/\s+$/, '');
          else text = { tag: 'COMMENT', target: c, key: 'text', buf: [rest] };
        }
        break;
      }
      case 'PROPERTIES': {
        if (line.startsWith('<PROPERTY ')) {
          const a = attrs(line);
          if (/Executable (MD5|SHA256)|Created With Ghidra Version|Executable Format/.test(a.NAME)) program[a.NAME.replace('Program Information.', '')] = a.VALUE;
        }
        break;
      }
      case 'BOOKMARKS': {
        if (line.startsWith('<BOOKMARK ')) { const a = attrs(line); const k = `${a.TYPE}/${a.CATEGORY}`; bookmarkCounts[k] = (bookmarkCounts[k] || 0) + 1; }
        break;
      }
      case 'SYMBOL_TABLE': {
        if (line.startsWith('<SYMBOL ')) {
          const a = attrs(line);
          symbols.push({ addr: num(a.ADDRESS), name: a.NAME, namespace: a.NAMESPACE || '', scope: a.TYPE, source: a.SOURCE_TYPE, primary: a.PRIMARY === 'y' });
        }
        break;
      }
      case 'FUNCTIONS': {
        if (line.startsWith('<FUNCTION ')) {
          const a = attrs(line);
          cur = { entry: num(a.ENTRY_POINT), name: a.NAME, library: a.LIBRARY_FUNCTION === 'y', ranges: [], regVars: [], stackVars: [] };
          functions.push(cur);
        } else if (cur && line.startsWith('<ADDRESS_RANGE ')) {
          const a = attrs(line); cur.ranges.push([num(a.START), num(a.END)]);
        } else if (cur && /^<(REGULAR_CMT|REPEATABLE_CMT|TYPEINFO_CMT)>/.test(line)) {
          const tag = /^<([A-Z_]+)>/.exec(line)[1];
          const key = { REGULAR_CMT: 'comment', REPEATABLE_CMT: 'repeatableComment', TYPEINFO_CMT: 'typeinfo' }[tag];
          const rest = raw.slice(raw.indexOf('>') + 1);
          const end = rest.indexOf(`</${tag}>`);
          if (end >= 0) cur[key] = unesc(rest.slice(0, end)).replace(/\s+$/, '');
          else text = { tag, target: cur, key, buf: [rest] };
        } else if (cur && line.startsWith('<REGISTER_VAR ')) {
          const a = attrs(line); if (!isDefault(a.NAME)) cur.regVars.push({ name: a.NAME, register: a.REGISTER, type: a.DATATYPE });
        } else if (cur && line.startsWith('<STACK_VAR ')) {
          const a = attrs(line); if (!isDefault(a.NAME)) cur.stackVars.push({ name: a.NAME, offset: a.STACK_PTR_OFFSET, type: a.DATATYPE });
        } else if (line.startsWith('</FUNCTION>')) cur = null;
        break;
      }
      default: break;
    }
  }

  // ---- post-processing ----
  functions.sort((x, y) => x.entry - y.entry);
  const funcByEntry = new Map(functions.map((f) => [f.entry, f]));
  // containing-function lookup via flattened ranges
  const flat = [];
  for (const f of functions) for (const [s, e] of f.ranges) flat.push([s, e, f]);
  flat.sort((x, y) => x[0] - y[0]);
  function containing(a) {
    let lo = 0, hi = flat.length - 1, best = null;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (flat[mid][0] <= a) { best = mid; lo = mid + 1; } else hi = mid - 1; }
    if (best === null) return null;
    const [s, e, f] = flat[best];
    return a >= s && a <= e ? f : null;
  }

  const outFunctions = functions.map((f) => {
    const size = f.ranges.reduce((n, [s, e]) => n + (e - s + 1), 0);
    const end = f.ranges.reduce((m, [, e]) => Math.max(m, e), 0);
    const o = {
      addr: hex(f.entry),
      mode: thumbStart.has(f.entry) ? 'thumb' : 'arm',
      callAddr: hex(thumbStart.has(f.entry) ? f.entry | 1 : f.entry),
      name: f.name,
      named: !isDefault(f.name),
      size,
      end: hex(end),
    };
    if (o.named) o.label = shortName(f.name);
    if (f.ranges.length > 1) o.ranges = f.ranges.map(([s, e]) => [hex(s), hex(e)]);
    if (f.comment) o.comment = f.comment;
    if (f.repeatableComment) o.repeatableComment = f.repeatableComment;
    if (f.typeinfo) o.typeinfo = f.typeinfo;
    if (f.regVars.length) o.registerVars = f.regVars;
    if (f.stackVars.length) o.stackVars = f.stackVars;
    if (f.library) o.library = true;
    return o;
  });

  // labelled (non-default) symbols that are not function entries
  const funcNames = new Set(functions.map((f) => f.name));
  const outSymbols = symbols
    .filter((s) => !isDefault(s.name) && !(funcByEntry.has(s.addr) && funcNames.has(s.name)))
    .map((s) => {
      const o = { addr: hex(s.addr), name: s.name, label: shortName(s.name), region: region(s.addr), source: s.source };
      if (s.namespace) o.namespace = s.namespace;
      if (s.scope && s.scope !== 'global') o.scope = s.scope;
      if (!s.primary) o.primary = false;
      const d = definedData.get(s.addr);
      if (d) { o.dataType = d.type; if (d.size != null) o.dataSize = d.size; }
      const fn = region(s.addr) === 'ROM' ? containing(s.addr) : null;
      if (fn && fn.entry !== s.addr) o.inFunction = fn.name;
      if (fn && fn.entry === s.addr) o.kind = 'function-alias';
      return o;
    })
    .sort((x, y) => num(x.addr.slice(2)) - num(y.addr.slice(2)) || x.name.localeCompare(y.name));

  const outComments = comments
    .sort((x, y) => x.addr - y.addr)
    .map((c) => {
      const o = { addr: hex(c.addr), type: c.type, text: c.text };
      const fn = region(c.addr) === 'ROM' ? containing(c.addr) : null;
      if (fn) o.function = fn.name;
      return o;
    });

  // code coverage summary (ROM only) - used by the free-space audit as "Ghidra saw code here"
  let codeBytes = 0;
  for (const [s, e] of codeBlocks) if (s >= 0x08000000) codeBytes += e - s + 1;
  const romCodeEnd = codeBlocks.filter(([s]) => s >= 0x08000000).reduce((m, [, e]) => Math.max(m, e), 0);
  const romDataEnd = [...definedData.keys()].filter((a) => a >= 0x08000000).reduce((m, a) => Math.max(m, a + (definedData.get(a).size || 1) - 1), 0);

  const namedFns = outFunctions.filter((f) => f.named).length;
  const userSymbols = symbols.filter((s) => s.source === 'USER_DEFINED').length;

  return {
    meta: {
      subject: 'Labels and comments from Xanthus\'s Ghidra export of Castlevania: Aria of Sorrow (USA)',
      source: path.relative(ROOT, XML).split(path.sep).join('/'),
      sourceSha256: hash.digest('hex'),
      sourceLines: lines,
      generatedBy: 'node tools/re/diamond/ghidra-extract.mjs',
      license: 'research/aos_patches-main has no license. Names/comments are Xanthus\'s research notes, kept here as reference data for development only (third-party; see aos-kb.md "Credits and licensing"). Do not ship them.',
      trust: 'UNTRUSTED third-party data. Names with "?" are Xanthus\'s own guesses. Verify against the ROM before relying on a label (docs/re/diamond/aos-kb.md marks what was checked).',
      program,
      romIdentityNote: 'Executable MD5 above is the MD5 of the ROM Xanthus analysed; tools/re/diamond/rom-facts.mjs checks it against the user\'s ROM (match = VERIFIED same image).',
      conventions: {
        addr: 'GBA bus address (ROM file offset = addr - 0x08000000)',
        mode: 'thumb|arm from Ghidra\'s TMode register map at the entry point',
        callAddr: 'address to put in a function pointer / bx register (entry | 1 for Thumb)',
        size: 'sum of the function\'s address ranges in bytes (Ghidra body, may exclude literal pools)',
        named: 'true if the name is not a Ghidra default (FUN_xxxxxxxx etc.), i.e. Xanthus named it',
        label: 'name with Ghidra\'s address suffix stripped (for readability only)',
      },
    },
    stats: {
      functions: outFunctions.length,
      namedFunctions: namedFns,
      thumbFunctions: outFunctions.filter((f) => f.mode === 'thumb').length,
      symbolTableEntries: symbols.length,
      userDefinedSymbols: userSymbols,
      labelledNonFunctionSymbols: outSymbols.length,
      comments: outComments.length,
      functionComments: outFunctions.filter((f) => f.comment || f.typeinfo).length,
      definedData: definedData.size,
      codeBlocks: codeBlocks.length,
      romCodeBytes: codeBytes,
      romCodeEnd: hex(romCodeEnd),
      romDefinedDataEnd: hex(romDataEnd),
      bookmarks: bookmarkCounts,
    },
    memoryMap,
    structures,
    functions: outFunctions,
    symbols: outSymbols,
    comments: outComments,
  };
}

const result = await extract();
const json = JSON.stringify(result, null, 1) + '\n';
if (CHECK) {
  const old = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (old !== json) { console.error(`DIFF: ${OUT} is out of date`); process.exit(1); }
  console.log(`OK: ${OUT} up to date`);
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, json);
  console.log(`wrote ${path.relative(ROOT, OUT)}: ${JSON.stringify(result.stats)}`);
}
