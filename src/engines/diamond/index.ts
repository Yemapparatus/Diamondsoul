// DiamondSoul layer (docs/DIAMONDSOUL.md, docs/DIAMONDSOUL-DESIGN.md). Environment-agnostic and synchronous; the
// pipeline loads it lazily (src/core/pipeline.ts), so the page does not carry the templates.

import type { Bytes, DiamondContext, DiamondLayer, DiamondResult, DiamondSettings } from '../types';
import { applyDiamondWith, type DiamondEngineDeps } from './engine';
import { DS_LAYOUT } from './layout';
import { DS_MOD_IMPLS } from './mods/index';
import { DS_TEMPLATES } from './templates';

export const DIAMOND_ENGINE_DEPS: DiamondEngineDeps = { layout: DS_LAYOUT, templates: DS_TEMPLATES, impls: DS_MOD_IMPLS };

/** Applies the DiamondSoul settings to the final ROM (never changes `rom`). */
export function applyDiamond(rom: Bytes, settings: DiamondSettings | null | undefined, ctx: DiamondContext): DiamondResult {
  return applyDiamondWith(DIAMOND_ENGINE_DEPS, rom, settings, ctx);
}

/** The real layer always answers with a DiamondResult. */
export interface DiamondEngineLayer extends DiamondLayer {
  apply(rom: Bytes, settings: DiamondSettings, ctx: DiamondContext): DiamondResult;
}

/** A layer with other dependencies (tests register stand-in mods and templates this way). */
export function createDiamondLayer(deps: Partial<DiamondEngineDeps> = {}): DiamondEngineLayer {
  const d: DiamondEngineDeps = { ...DIAMOND_ENGINE_DEPS, ...deps };
  return { apply: (rom, settings, ctx) => applyDiamondWith(d, rom, settings, ctx) };
}

export const diamondLayer = createDiamondLayer();

export { applyDiamondWith, DS_HEADER_MAGIC, HEADER_FLAG_TEST, HEADER_FLAG_RESTAMP } from './engine';
export type { DiamondEngineDeps } from './engine';
export type { DsModApi, DsModImpl } from './api';
export { DiamondError } from './errors';
export type { DiamondErrorCode } from './errors';
export { DS_LAYOUT, parseLayout, moduleWriteRanges } from './layout';
export type { DsLayout, DsLayoutModule, DsRange } from './layout';
export { DS_TEMPLATES } from './templates';
export { instantiateTemplate, makeResolver, templateSite, hexBytes } from './template';
export type { DsModuleTemplates, DsTemplateEntry, DsExpectEntry, DsBases } from './template';
export { dsRng, fnv1a32 } from './rng';
export type { DsRng } from './rng';
export { DS_MOD_IMPLS } from './mods/index';
