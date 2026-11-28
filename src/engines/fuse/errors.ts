// Error type shared by the Fuse core adapter, the worker and the worker client.

export type FuseErrorCode =
  /** The public build ships vendor-stub/ instead of the Fuse bundle. */
  | 'NOT_INCLUDED'
  /** The bundle text does not have the pinned sha256 (Fuse update or corrupted download). */
  | 'BUNDLE_MISMATCH'
  /** The bundle evaluated but its scope could not be reached or did not initialise. */
  | 'BUNDLE_INIT'
  /** The request itself is invalid (seed out of int32 range, mixed patch kinds, ...). */
  | 'BAD_REQUEST'
  /** patches.mode === 'relink' but no relinker was supplied to createFuseEngine. */
  | 'RELINK_UNAVAILABLE'
  /** The injected relinker threw. */
  | 'RELINK_FAILED'
  /** Fuse's randomizer threw (the original page would show nothing and log the exception). */
  | 'GENERATION_FAILED'
  /** The Web Worker could not be started or died. */
  | 'WORKER_FAILED';

export interface FuseErrorDetails {
  /** Scala class of the exception thrown inside Fuse (e.g. "java.util.NoSuchElementException"). */
  fuseClass?: string;
  /** Console lines Fuse printed before it failed. */
  spoiler?: string[];
  cause?: unknown;
}

export class FuseEngineError extends Error {
  readonly code: FuseErrorCode;
  readonly fuseClass?: string;
  readonly spoiler?: string[];

  constructor(code: FuseErrorCode, message: string, details: FuseErrorDetails = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = 'FuseEngineError';
    this.code = code;
    if (details.fuseClass !== undefined) this.fuseClass = details.fuseClass;
    if (details.spoiler !== undefined) this.spoiler = details.spoiler;
  }
}

/** Plain-object form used to send an error across the worker boundary. */
export interface SerializedFuseError {
  code: FuseErrorCode;
  message: string;
  fuseClass?: string;
  spoiler?: string[];
  stack?: string;
}

export function serializeFuseError(e: unknown): SerializedFuseError {
  if (e instanceof FuseEngineError) {
    const out: SerializedFuseError = { code: e.code, message: e.message };
    if (e.fuseClass !== undefined) out.fuseClass = e.fuseClass;
    if (e.spoiler !== undefined) out.spoiler = e.spoiler;
    if (e.stack !== undefined) out.stack = e.stack;
    return out;
  }
  const err = e instanceof Error ? e : new Error(String(e));
  return { code: 'WORKER_FAILED', message: err.message, ...(err.stack !== undefined ? { stack: err.stack } : {}) };
}

export function deserializeFuseError(s: SerializedFuseError): FuseEngineError {
  const err = new FuseEngineError(s.code, s.message, {
    ...(s.fuseClass !== undefined ? { fuseClass: s.fuseClass } : {}),
    ...(s.spoiler !== undefined ? { spoiler: s.spoiler } : {}),
  });
  if (s.stack !== undefined) err.stack = s.stack;
  return err;
}

/**
 * Describe an exception thrown by code inside the bundle. Scala.js Throwables carry their class in
 * `$classData.name` and the message in field `wu` (set by the Throwable init qy, pretty/fuse.js 17597;
 * it was `tu` in the 20260531 bundle).
 */
export function describeFuseException(e: unknown): { fuseClass: string; message: string } {
  if (e === null || e === undefined) return { fuseClass: String(e), message: String(e) };
  const o = e as { $classData?: { name?: unknown }; wu?: unknown; message?: unknown; name?: unknown };
  const fuseClass = o.$classData && typeof o.$classData.name === 'string' ? o.$classData.name : typeof o.name === 'string' ? o.name : typeof e;
  let message: string;
  try {
    message = o.wu !== undefined ? String(o.wu) : o.message !== undefined ? String(o.message) : String(e);
  } catch {
    message = '?';
  }
  return { fuseClass, message };
}
