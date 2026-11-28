// Regression tests for the UI fixes (no ROM, no DOM): server renders of single cards, the reducer and helpers.
//   UI-A11Y-2  every "Compare all presets" button has its own accessible name
//   UI-BAN-1   ban tables show ids in hex like the QoL page (search: tests/ui.test.ts "ban search")
//   UI-TEXT-1  ROM card, Patches notes, link notices and error hints say what the rules really are
//   UI-PATCH-1 / CV-6  relink archives list their members; removable members can be removed (Fuse Update 88)
//   K2         the Fuse view tabs scroll sideways instead of wrapping
// The byte-exactness of member removal against Fuse's own page is in tests/ui-relink-members.test.ts.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { App } from '../src/app/App';
import { GenerateCard } from '../src/app/components/GenerateCard';
import { PatchesPanel } from '../src/app/components/PatchesPanel';
import { RomCard } from '../src/app/components/RomCard';
import { SetupCard } from '../src/app/components/SetupCard';
import { ShareCard } from '../src/app/components/ShareCard';
import { describeError } from '../src/app/helpers';
import { countRemovedMembers, effectiveRelinkFile, relinkFileInfo, type RelinkFile } from '../src/app/relinkMembers';
import { appReducer, initialState, linkNoticesFor, patchesOf, toCombined, type Action, type AppState } from '../src/app/state';
import type { RomController } from '../src/app/useRom';
import { COMBINED_PRESETS, FUSE_VERSION, analyzeCompatibility, expectedOutputName, identifyRom, matchCombinedPreset, parseShareUrl } from '../src/core';
import { FuseEngineError } from '../src/engines/fuse/errors';
import { buildElf, buildTar, THUMB_BL_PLACEHOLDER } from '../src/engines/fuse/relink/elf-builder';
import { flattenEntries, loadRelinkFiles } from '../src/engines/fuse/relink/load';
import { parseTar } from '../src/engines/fuse/relink/tar';
import type { NamedFile } from '../src/engines/types';

const ROOT = path.resolve(__dirname, '..');
const run = (s: AppState, ...actions: Action[]) => actions.reduce(appReducer, s);
const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

// ------------------------------------------------------------------------------------------------
// relink fixtures: ARM objects with and without the `removable` command, packed in a tar
// ------------------------------------------------------------------------------------------------
function thumb(len: number, bls: number[] = []): Uint8Array {
  const b = new Uint8Array(len);
  for (let i = 0; i + 1 < len; i += 2) b.set([0xc0, 0x46], i);
  b.set([0x70, 0x47], len - 2);
  for (const o of bls) b.set(THUMB_BL_PLACEHOLDER, o);
  return b;
}
const obj = (name: string, fn: string, comments: string[]): Uint8Array =>
  buildElf({
    file: name.replace(/\.o$/, '.c'),
    sections: [{ name: '.text', data: thumb(16, [4]), align: 2 }],
    symbols: [{ name: fn, value: 1, type: 2, section: '.text' }, { name: '_thumb_08000A90' }],
    relocs: [{ section: '.text', offset: 4, type: 10, symbol: '_thumb_08000A90' }],
    comments,
  });
function membersTar(): NamedFile {
  return {
    name: 'mods.tar',
    bytes: buildTar([
      { name: 'mods/a_first.o', data: obj('a_first.o', 'fn_a', ['code insert 080D0000', 'removable']) },
      { name: 'README.txt', data: new TextEncoder().encode('not an object') },
      { name: 'mods/b_fixed.o', data: obj('b_fixed.o', 'fn_b', ['code insert 080D0000']) },
      { name: 'docs', type: '5' },
      { name: 'c_last.o', data: obj('c_last.o', 'fn_c', ['removable', 'code insert 080D0000']) },
      { name: 'broken.o', data: Uint8Array.of(0x7f, 0x45, 0x4c, 0x46, 1, 1) },
    ]),
  };
}

describe('Compare all presets (UI-A11Y-2)', () => {
  it('gives every Apply button an accessible name with its preset', () => {
    const html = renderToString(createElement(App, { initialSearch: '', storedMute: false }));
    const list = /<details class="preset-list">([\s\S]*?)<\/details>/.exec(html)![1]!;
    const names = [...list.matchAll(/<button\b[^>]*\baria-label="([^"]+)"/g)].map((m) => m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    expect(names).toHaveLength(COMBINED_PRESETS.length);
    expect(new Set(names).size).toBe(COMBINED_PRESETS.length);
    for (const p of COMBINED_PRESETS) expect(names.some((n) => n.includes(p.label)), p.id).toBe(true);
    expect(names).toContain(`${COMBINED_PRESETS.find((p) => p.id === 'DiamondSoul')!.label} (current preset)`); // the default
  });
});

describe('the picked preset (UI-PRESET-1 / UI-PRESET-2 / CV-7)', () => {
  const setup = (s: AppState) => renderToString(createElement(SetupCard, { seed: s.fuse.seed, settings: toCombined(s), presetId: s.presetId, matched: matchCombinedPreset(toCombined(s), s.presetId), locked: false, dispatch: () => {} }));
  const generate = (s: AppState) => textOf(renderToString(createElement(GenerateCard, { rom: { rom: null } as unknown as RomController, settings: toCombined(s), settingsKey: '', presetId: s.presetId, blockedReason: null, locked: false, dispatch: () => {} })));

  it('of two identical presets, the picked one is selected and marked Current', () => {
    const t = COMBINED_PRESETS.find((p) => p.id === 'fuse:Tournament2022')!;
    expect(t.sameAs).toContain('fuse:SGLive2021');
    let s = run(initialState(), { type: 'applyPreset', id: 'fuse:Tournament2022' });
    expect(s.presetId).toBe('fuse:Tournament2022');
    const html = setup(s);
    expect(html).toMatch(/<option value="fuse:Tournament2022"[^>]*selected/);
    expect(html).toContain(`aria-label="${t.label.replace(/&/g, '&amp;')} (current preset)"`);
    expect(generate(s)).toContain(t.label);
    // An edit keeps the id but no longer matches; loading settings or a link clears it.
    const edited = run(s, { type: 'setFuseOption', key: 'music', value: 'RandomSafe' });
    expect(edited.presetId).toBe('fuse:Tournament2022');
    expect(matchCombinedPreset(toCombined(edited), edited.presetId)).toBeNull();
    s = run(s, { type: 'loadSettings', settings: toCombined(s) });
    expect(s.presetId).toBeNull();
    expect(run(initialState(), { type: 'applyPreset', id: 'IronSoul' }, { type: 'applyLink', link: parseShareUrl('?seed=1'), source: 'import' }).presetId).toBeNull();
  });

  it('the summary names a preset with the other patch order, and the output name comes from core', () => {
    const s = run(initialState(), { type: 'applyPreset', id: 'IronSoul' }, { type: 'setOrder', order: 'fuse-then-qol' }, { type: 'setSeed', seed: 77 });
    const g = generate(s);
    expect(g).toContain('Custom settings (IronSoul with Fuse first)');
    expect(g).toContain(expectedOutputName(toCombined(s)));
    expect(textOf(setup(s))).toContain('Custom settings (IronSoul with Fuse first): that preset’s options with the other patch order.');
  });
});

describe('ban tables (UI-BAN-1)', () => {
  it('show ids as two-digit uppercase hex, with the decimal value as a tooltip', () => {
    const html = renderToString(createElement(App, { initialSearch: '', storedMute: false }));
    expect(html).toMatch(/title="decimal 26"[^>]*>1A</); // 1A White Dragon
    expect(html).toMatch(/title="decimal 10"[^>]*>0A</); // 0A Giant Worm
    expect(html).not.toMatch(/<td class="mono">26<\/td>/);
  });
});

describe('wording (UI-TEXT-1)', () => {
  const fakeRom = (bytes: Uint8Array): RomController => ({
    rom: { name: 'other.gba', bytes, identity: identifyRom(bytes), source: 'file' },
    busy: false,
    error: null,
    stored: false,
    storeAvailable: true,
    confirmUnclean: false,
    setConfirmUnclean: () => {},
    loadFile: async () => {},
    setRemember: async () => {},
    clearStored: async () => {},
    unload: () => {},
  });

  it('(b) the ROM card does not claim that the QoL patcher warns about the ROM', () => {
    const t = textOf(renderToString(createElement(RomCard, { ctl: fakeRom(new Uint8Array(4096)) })));
    expect(t).toContain('Unknown ROM');
    expect(t).not.toContain('Both original tools');
    expect(t).toContain('QoL patcher does not check the ROM');
  });

  it('(a) the Patches notes follow the patch order', () => {
    const note = (s: AppState) => textOf(renderToString(createElement(PatchesPanel, { state: s, dispatch: () => {} })));
    const fuseFirst = note(run(initialState(), { type: 'setOrder', order: 'fuse-then-qol' }));
    expect(fuseFirst).not.toContain('clean ROM');
    expect(fuseFirst).toContain('Applied in this order to the input ROM, before Fuse randomizes it.');
    expect(fuseFirst).toContain("Applied in this order to Fuse's output, before the QoL patch.");
    const qolFirst = note(initialState()); // the default order
    expect(qolFirst).toContain('Applied in this order to the QoL-patched ROM');
    expect(qolFirst).toContain("Applied in this order to Fuse's output.");
    const noQol = note(run(initialState(), { type: 'setOrder', order: 'qol-then-fuse' }, { type: 'setQolEnabled', enabled: false }));
    expect(noQol).toContain('Applied in this order to the input ROM');
    expect(noQol).not.toContain('QoL-patched');
    expect(noQol).not.toContain('before the QoL patch');
  });

  it('(c) a Fuse link without seed= says that the seed became 0', () => {
    const notices = linkNoticesFor(parseShareUrl(`https://aosrando.surge.sh/?v=${FUSE_VERSION}&area=AreaRandom`), 'import');
    expect(notices[0]!.text).not.toContain('the seed and randomizer options were loaded');
    expect(notices.some((n) => n.tone === 'warning' && /no seed, so the seed is now 0/.test(n.text))).toBe(true);
    const base = run(initialState(), { type: 'setSeed', seed: 31337 });
    const after = run(base, { type: 'applyLink', link: parseShareUrl(`https://aosrando.surge.sh/?v=${FUSE_VERSION}&area=AreaRandom`), source: 'import' });
    expect(after.fuse.seed).toBe(0);
    const withSeed = linkNoticesFor(parseShareUrl(`https://aosrando.surge.sh/?seed=12&v=${FUSE_VERSION}`), 'import');
    expect(withSeed[0]!.text).toContain('the seed and randomizer options were loaded');
    expect(withSeed.some((n) => /no seed/.test(n.text))).toBe(false);
  });

  it('(d) a Fuse failure on a ROM that is not clean points at the ROM, not at the seed', () => {
    const err = new FuseEngineError('GENERATION_FAILED', 'boom');
    const dirty = describeError(err, { romIsClean: false });
    expect(dirty.message).not.toContain('Try another seed');
    expect(dirty.message).toMatch(/not the clean USA ROM/);
    expect(dirty.title).toMatch(/this ROM/);
    const clean = describeError(err, { romIsClean: true });
    expect(clean.message).toContain('Try another seed');
    expect(describeError(err).message).toContain('Try another seed');
  });
});

describe('relink archive members (UI-PATCH-1 / CV-6)', () => {
  const tar = membersTar();
  const other: NamedFile = { name: 'zz.o', bytes: obj('zz.o', 'fn_z', ['code insert 080D0000', 'removable']) };

  it('lists the members Fuse lists, with their removable flag', () => {
    const info = relinkFileInfo(tar);
    expect(info.kind).toBe('archive');
    if (info.kind !== 'archive') return;
    expect(info.members.map((m) => [m.name, m.removable])).toEqual([
      ['a_first.o', true],
      ['b_fixed.o', false],
      ['c_last.o', true],
    ]);
    expect(info.members.every((m) => m.header >= 0)).toBe(true);
    const loaded = loadRelinkFiles([tar]).entries[0]!;
    expect(loaded.kind === 'archive' && loaded.members.map((m) => m.name)).toEqual(['a_first.o', 'b_fixed.o', 'c_last.o']);
    expect(relinkFileInfo(other)).toEqual({ kind: 'object', removable: true });
    expect(relinkFileInfo({ name: 'x.o', bytes: new Uint8Array(8) }).kind).toBe('rejected');
  });

  it('removing a removable member hands the engine the archive without exactly that object', () => {
    let s = run(initialState(), { type: 'setQolEnabled', enabled: false }, { type: 'setPatchFormat', format: 'relink' }, { type: 'addPatchFiles', slot: 'relink', files: [tar, other] });
    expect(patchesOf(s)).toEqual({ mode: 'relink', objects: [tar, other] });
    // Not removable (b_fixed.o), out of range, or a plain object: nothing happens, as on Fuse's page (no X).
    expect(run(s, { type: 'setRelinkMemberRemoved', index: 0, member: 1, removed: true })).toBe(s);
    expect(run(s, { type: 'setRelinkMemberRemoved', index: 0, member: 7, removed: true })).toBe(s);
    expect(run(s, { type: 'setRelinkMemberRemoved', index: 1, member: 0, removed: true })).toBe(s);

    s = run(s, { type: 'setRelinkMemberRemoved', index: 0, member: 0, removed: true });
    const p = patchesOf(s);
    expect(p.mode).toBe('relink');
    if (p.mode !== 'relink') return;
    const eff = p.objects[0]!;
    expect(eff.name).toBe('mods.tar');
    expect(eff.bytes.length).toBe(tar.bytes.length);
    expect(p.objects[1]).toBe(other);
    expect(patchesOf(s).mode === 'relink' && (patchesOf(s) as { objects: NamedFile[] }).objects[0]).toBe(eff); // stable identity
    // The tar reader yields every other entry unchanged; the object list is the original minus a_first.o.
    const before = parseTar(tar.bytes);
    const after = parseTar(eff.bytes);
    expect(after.map((m) => m.name)).toEqual(before.map((m) => m.name).filter((n) => n !== 'a_first.o'));
    for (const m of after) expect(m.data).toEqual(before.find((b) => b.name === m.name)!.data);
    const objsBefore = flattenEntries(loadRelinkFiles([tar, other]).entries);
    const objsAfter = flattenEntries(loadRelinkFiles(p.objects).entries);
    expect(objsAfter).toEqual(objsBefore.filter((o) => o.name !== 'a_first.o'));
    expect(countRemovedMembers(s.relinkObjects)).toBe(1);

    // Both removable members out, then one put back.
    const both = run(s, { type: 'setRelinkMemberRemoved', index: 0, member: 2, removed: true });
    expect(flattenEntries(loadRelinkFiles((patchesOf(both) as { objects: NamedFile[] }).objects).entries).map((o) => o.name)).toEqual(['b_fixed.o', 'zz.o']);
    const back = run(both, { type: 'setRelinkMemberRemoved', index: 0, member: 0, removed: false });
    expect((back.relinkObjects[0] as RelinkFile).removedMembers).toEqual([2]);
    const restored = run(back, { type: 'setRelinkMemberRemoved', index: 0, member: 2, removed: false });
    expect((patchesOf(restored) as { objects: NamedFile[] }).objects[0]).toBe(restored.relinkObjects[0]);
    expect(Buffer.from(effectiveRelinkFile(restored.relinkObjects[0]!).bytes).equals(Buffer.from(tar.bytes))).toBe(true);
  });

  it('works on a locked page and survives the compatibility fix that turns QoL off', () => {
    let s = initialState(`?seed=5&v=${FUSE_VERSION}`);
    s = run(s, { type: 'setPatchFormat', format: 'relink' }, { type: 'addPatchFiles', slot: 'relink', files: [tar] }, { type: 'setRelinkMemberRemoved', index: 0, member: 2, removed: true });
    expect((s.relinkObjects[0] as RelinkFile).removedMembers).toEqual([2]);
    const u = run(initialState(), { type: 'setPatchFormat', format: 'relink' }, { type: 'addPatchFiles', slot: 'relink', files: [tar] }, { type: 'setRelinkMemberRemoved', index: 0, member: 0, removed: true });
    const fix = analyzeCompatibility(toCombined(u)).find((w) => w.id === 'qol-relink')!.fixes[0]!;
    const fixed = run(u, { type: 'loadSettings', settings: fix.settings });
    expect(fixed.qolEnabled).toBe(false);
    expect(fixed.relinkObjects).toBe(u.relinkObjects);
  });

  it('renders the member list with an X only for removable members, and the share hint mentions removals', () => {
    let s = run(initialState(), { type: 'setQolEnabled', enabled: false }, { type: 'setPatchFormat', format: 'relink' }, { type: 'addPatchFiles', slot: 'relink', files: [tar] });
    s = run(s, { type: 'setRelinkMemberRemoved', index: 0, member: 2, removed: true });
    const html = renderToString(createElement(PatchesPanel, { state: s, dispatch: () => {} }));
    expect(html).toContain('aria-expanded="false"');
    expect(textOf(html)).toContain('Archive: 3 members, 2 removable, 1 removed');
    expect(html).toContain('aria-label="Remove member a_first.o from mods.tar"');
    expect(html).not.toContain('aria-label="Remove member b_fixed.o from mods.tar"');
    expect(html).toContain('aria-label="Put c_last.o back into mods.tar"');
    const share = textOf(renderToString(createElement(ShareCard, { settings: toCombined(s), removedMembers: countRemovedMembers(s.relinkObjects), locked: false, dispatch: () => {} })));
    expect(share).toMatch(/You removed one archive member/);
  });
});

describe('relink uploads that Fuse’s page drops (CV-1)', () => {
  // A section header table beyond the end of the file: the page's reader throws a non-format error and the
  // FileReader chain of that upload dies (tests/relink-uploads.test.ts checks this against the page itself).
  const crasher = (name: string): NamedFile => {
    const b = buildElf({ file: 'z.c' });
    new DataView(b.buffer).setUint32(32, 0x100000, true);
    return { name, bytes: b };
  };
  const good: NamedFile = { name: 'good.o', bytes: obj('good.o', 'good_fn', []) };

  it('an upload with a file that crashes the reader is not added, with a notice; other uploads are', () => {
    const lost = loadRelinkFiles([good, crasher('z_crash.o')]).lost[0]!;
    expect(lost.file).toBe('z_crash.o');
    let s = run(initialState(), { type: 'setQolEnabled', enabled: false }, { type: 'setPatchFormat', format: 'relink' });
    s = run(s, { type: 'addPatchFiles', slot: 'relink', files: [good, crasher('z_crash.o')] });
    expect(s.relinkObjects).toEqual([]);
    expect(patchesOf(s)).toEqual({ mode: 'none' });
    expect(s.patchNotice?.tone).toBe('warning');
    expect(s.patchNotice?.text).toContain('Upload not added: “z_crash.o”');
    expect(s.patchNotice?.text).toContain(lost.error.javaClass);
    expect(s.patchNotice?.text).toContain('2 files');
    expect(textOf(renderToString(createElement(PatchesPanel, { state: s, dispatch: () => {} })))).toContain('Upload not added');
    // A later upload without the crasher is added and clears the notice.
    s = run(s, { type: 'addPatchFiles', slot: 'relink', files: [good] });
    expect(patchesOf(s)).toEqual({ mode: 'relink', objects: [good] });
    expect(s.patchNotice).toBeNull();
    // A lost upload after that leaves the listed files alone; dismissing clears the notice.
    const t = run(s, { type: 'addPatchFiles', slot: 'relink', files: [crasher('x.o')] });
    expect(t.relinkObjects).toBe(s.relinkObjects);
    expect(t.patchNotice?.text).toMatch(/“x\.o”.*drops the whole upload silently\.$/);
    expect(run(t, { type: 'dismissPatchNotice' }).patchNotice).toBeNull();
    // Files the page only skips with a console line are still added (and marked in the list).
    const skipped = { name: 'x.o', bytes: new Uint8Array(8) };
    expect(loadRelinkFiles([skipped]).lost).toEqual([]);
    expect(run(s, { type: 'addPatchFiles', slot: 'relink', files: [skipped] }).relinkObjects).toHaveLength(2);
  });
});

describe('Fuse view tabs at phone widths (K2)', () => {
  it('stay on one row that scrolls sideways', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/app/app.css'), 'utf8');
    const rule = (sel: string) => new RegExp(`(?:^|\\n)${sel.replace('.', '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(rule('.tabs')).toMatch(/flex-wrap:\s*nowrap/);
    expect(rule('.tabs')).toMatch(/overflow-x:\s*auto/);
    expect(rule('.tab')).toMatch(/flex:\s*0 0 auto/);
  });
});
