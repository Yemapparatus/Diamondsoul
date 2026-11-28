// Relink adapter (docs/DIAMONDSOUL.md "Relink adapter"): links Fuse-format relink objects at fixed DiamondSoul
// addresses (link.ts), with the Thumb stubs, veneers and thunks it needs (thumb.ts), and the store of the relink
// patch files a mod uses (patches.ts).

export { linkFixed, dedupShared, vanillaName, RelinkAdapterError } from './link';
export type { FixedLinkOptions, FixedLinkResult, FixedLinkWrite, FixedLinkRedirect, RelinkSite, RelinkAdapterErrorCode } from './link';
export {
  STUB_KINDS,
  VENEER_SIZE,
  encodeStub,
  encodeVeneer,
  stubSize,
  stubTarget,
  decodeDisplaced,
  assembleThunk,
  thunkSize,
  branchesInto,
  blTarget,
  DisplacedInstructionError,
} from './thumb';
export type { StubKind, Displaced } from './thumb';
export {
  KNOWN_RELINK_PATCHES,
  knownRelinkPatch,
  checkRelinkPatchFile,
  relinkPatchObjects,
  addRelinkPatchFile,
  removeUserRelinkPatchFile,
  relinkPatchFile,
  subscribeRelinkPatches,
  relinkPatchesVersion,
  clearRelinkPatchStore,
  loadBundledRelinkPatches,
  bundledRelinkPatchNames,
  bundledRelinkPatchUrls,
} from './patches';
export type { KnownRelinkPatch, StoredRelinkPatch, RelinkPatchCheck, RelinkPatchSource, BundledLoadReport } from './patches';
