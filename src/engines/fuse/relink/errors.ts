// Exceptions of the original, by Java class and message. The relinker's own failures are
// java.lang.RuntimeException with the messages below; ELF/tar loading failures are logged by the page.

export type JavaExceptionClass =
  | 'java.lang.RuntimeException'
  | 'java.lang.NumberFormatException'
  | 'java.lang.IndexOutOfBoundsException'
  | 'java.lang.ArithmeticException'
  | 'armthumb.elf32.Elf32Exception'
  | 'armthumb.elf32.TarArchive$InvalidSizeException'
  | 'armthumb.elf32.TarArchive$InvalidEntrySizeException'
  | 'armthumb.elf32.TarArchive$UnexpectedEndException';

export class RelinkError extends Error {
  /** Console lines the original had printed during the Randomize click before it threw. */
  log: string[] = [];
  /** Console lines printed earlier, when the files were added (rejected files; RelinkResult.loadLog). */
  loadLog: string[] = [];
  constructor(
    message: string,
    readonly javaClass: JavaExceptionClass = 'java.lang.RuntimeException',
  ) {
    super(message);
    this.name = 'RelinkError';
  }
}

/** Integer.parseInt's NumberFormatException (pretty/fuse.js 17546 `gy`). */
export const numberFormat = (s: string): RelinkError => new RelinkError(`For input string: "${s}"`, 'java.lang.NumberFormatException');

/** ByteBuffer / collection index errors (no stable message in the original). */
export const indexOutOfBounds = (what: string): RelinkError => new RelinkError(what, 'java.lang.IndexOutOfBoundsException');

/** armthumb.elf32.Elf32$...Exception (subclasses of Elf32Exception, pretty/fuse.js 30896-31038). */
export class ElfError extends RelinkError {
  constructor(message: string) {
    super(message, 'armthumb.elf32.Elf32Exception');
    this.name = 'ElfError';
  }
}

const TAR_EXCEPTION_CLASS = {
  'Invalid size': 'armthumb.elf32.TarArchive$InvalidSizeException',
  'Invalid entry size': 'armthumb.elf32.TarArchive$InvalidEntrySizeException',
  'Unexpected end': 'armthumb.elf32.TarArchive$UnexpectedEndException',
} as const;

/** armthumb.elf32.TarArchive$...Exception (pretty/fuse.js 31265-31295), one class per message. */
export class TarError extends RelinkError {
  constructor(message: keyof typeof TAR_EXCEPTION_CLASS) {
    super(message, TAR_EXCEPTION_CLASS[message]);
    this.name = 'TarError';
  }
}
