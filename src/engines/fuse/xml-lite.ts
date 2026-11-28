// Minimal XML parser with the slice of the DOMParser API that Fuse's data init touches.
//
// Fuse's AoSRandoInterface$ (Qn(), docs/re/fuse-pipeline.md §12) parses its 13 graphml map graphs
// with `(new DOMParser).parseFromString(text, "text/xml")`, then only calls
// `getElementsByTagName("node" | "edge")`, `.length`, `[i]` and `getAttribute(name)` (null when the
// attribute is missing). Web Workers have no DOMParser, so the adapter passes this class instead.
//
// Supported XML 1.0 subset: prolog/XML declaration, processing instructions, comments, CDATA,
// a DOCTYPE without internal subset, elements, attributes (both quote styles, the five predefined
// entities, decimal/hex character references, attribute-value whitespace normalization, line-end
// normalization). Unlike a browser DOMParser, malformed input throws an XmlLiteError instead of
// returning a <parsererror> document: the inputs are fixed (the bundle is sha256-pinned).

export class XmlLiteError extends Error {
  constructor(message: string, readonly offset: number) {
    super(`${message} (at offset ${offset})`);
    this.name = 'XmlLiteError';
  }
}

/** Array-like result of getElementsByTagName (a static snapshot, not a live HTMLCollection). */
export interface XmlLiteNodeList extends ReadonlyArray<XmlLiteElement> {
  item(index: number): XmlLiteElement | null;
}

export type XmlLiteChild = XmlLiteElement | XmlLiteText;

export class XmlLiteText {
  readonly nodeType = 3;
  constructor(readonly data: string) {}
  get textContent(): string {
    return this.data;
  }
}

abstract class XmlLiteContainer {
  readonly childNodes: XmlLiteChild[] = [];

  /** All descendant elements whose qualified name equals `name` ("*" = all), in document order. */
  getElementsByTagName(name: string): XmlLiteNodeList {
    const out: XmlLiteElement[] = [];
    const visit = (parent: XmlLiteContainer): void => {
      for (const c of parent.childNodes) {
        if (c instanceof XmlLiteElement) {
          if (name === '*' || c.tagName === name) out.push(c);
          visit(c);
        }
      }
    };
    visit(this);
    return toNodeList(out);
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }
}

export class XmlLiteElement extends XmlLiteContainer {
  readonly nodeType = 1;
  private readonly attrs = new Map<string, string>();

  constructor(readonly tagName: string) {
    super();
  }

  get nodeName(): string {
    return this.tagName;
  }

  getAttribute(name: string): string | null {
    const v = this.attrs.get(name);
    return v === undefined ? null : v;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  getAttributeNames(): string[] {
    return [...this.attrs.keys()];
  }

  /** @internal parser use */
  setAttr(name: string, value: string, offset: number): void {
    if (this.attrs.has(name)) throw new XmlLiteError(`duplicate attribute "${name}"`, offset);
    this.attrs.set(name, value);
  }
}

export class XmlLiteDocument extends XmlLiteContainer {
  readonly nodeType = 9;
  get documentElement(): XmlLiteElement | null {
    for (const c of this.childNodes) if (c instanceof XmlLiteElement) return c;
    return null;
  }
}

function toNodeList(items: XmlLiteElement[]): XmlLiteNodeList {
  const list = items as XmlLiteElement[] & { item?: (i: number) => XmlLiteElement | null };
  list.item = (i: number) => (i >= 0 && i < items.length ? items[i] : null);
  return list as unknown as XmlLiteNodeList;
}

const XML_MIME_TYPES = new Set(['text/xml', 'application/xml', 'application/xhtml+xml', 'image/svg+xml']);

const PREDEFINED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

// XML NameStartChar / NameChar, restricted to the BMP plus surrogates (good enough for real names).
const NAME_START = /[:A-Z_a-zÀ-ÖØ-öø-˿Ͱ-ͽͿ-῿‌-‍⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\uD800-\uDBFF]/;
const NAME_CHAR = /[-.0-9:A-Z_a-z·À-ÖØ-öø-ͽͿ-῿‌-‍‿-⁀⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\uD800-\uDFFF]/;

const isSpace = (c: string): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r';

class Parser {
  private pos = 0;
  private readonly s: string;

  constructor(text: string) {
    // XML 1.0 §2.11 end-of-line handling, then drop a leading BOM.
    let s = text.replace(/\r\n?/g, '\n');
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    this.s = s;
  }

  parse(): XmlLiteDocument {
    const doc = new XmlLiteDocument();
    const stack: XmlLiteContainer[] = [doc];
    let sawRoot = false;
    const s = this.s;
    while (this.pos < s.length) {
      const top = stack[stack.length - 1];
      if (s.charCodeAt(this.pos) !== 0x3c /* < */) {
        const text = this.readText();
        if (top === doc) {
          if (text.trim() !== '') this.fail('text outside the root element');
        } else top.childNodes.push(new XmlLiteText(text));
        continue;
      }
      if (s.startsWith('<?', this.pos)) {
        this.skipUntil('?>', 'processing instruction');
      } else if (s.startsWith('<!--', this.pos)) {
        const end = s.indexOf('-->', this.pos + 4);
        if (end < 0) this.fail('unterminated comment');
        this.pos = end + 3;
      } else if (s.startsWith('<![CDATA[', this.pos)) {
        if (top === doc) this.fail('CDATA outside the root element');
        const end = s.indexOf(']]>', this.pos + 9);
        if (end < 0) this.fail('unterminated CDATA section');
        top.childNodes.push(new XmlLiteText(s.slice(this.pos + 9, end)));
        this.pos = end + 3;
      } else if (s.startsWith('<!DOCTYPE', this.pos)) {
        if (sawRoot || top !== doc) this.fail('misplaced DOCTYPE');
        const end = s.indexOf('>', this.pos);
        if (end < 0) this.fail('unterminated DOCTYPE');
        if (s.slice(this.pos, end).includes('[')) this.fail('DOCTYPE internal subsets are not supported');
        this.pos = end + 1;
      } else if (s.startsWith('</', this.pos)) {
        this.pos += 2;
        const name = this.readName();
        this.skipSpaces();
        this.expect('>');
        if (!(top instanceof XmlLiteElement) || top.tagName !== name) this.fail(`unexpected end tag </${name}>`);
        stack.pop();
      } else {
        if (top === doc && sawRoot) this.fail('more than one root element');
        this.pos += 1;
        const el = new XmlLiteElement(this.readName());
        let selfClosing = false;
        for (;;) {
          const hadSpace = this.skipSpaces();
          if (s.startsWith('/>', this.pos)) {
            this.pos += 2;
            selfClosing = true;
            break;
          }
          if (s[this.pos] === '>') {
            this.pos += 1;
            break;
          }
          if (!hadSpace) this.fail('expected whitespace before attribute');
          const at = this.pos;
          const name = this.readName();
          this.skipSpaces();
          this.expect('=');
          this.skipSpaces();
          el.setAttr(name, this.readAttrValue(), at);
        }
        top.childNodes.push(el);
        if (top === doc) sawRoot = true;
        if (!selfClosing) stack.push(el);
      }
    }
    if (stack.length > 1) this.fail(`unclosed element <${(stack[stack.length - 1] as XmlLiteElement).tagName}>`);
    if (!sawRoot) this.fail('no root element');
    return doc;
  }

  private fail(msg: string): never {
    throw new XmlLiteError(msg, this.pos);
  }

  private expect(ch: string): void {
    if (this.s[this.pos] !== ch) this.fail(`expected "${ch}"`);
    this.pos += 1;
  }

  private skipSpaces(): boolean {
    const start = this.pos;
    while (this.pos < this.s.length && isSpace(this.s[this.pos])) this.pos++;
    return this.pos > start;
  }

  private skipUntil(terminator: string, what: string): void {
    const end = this.s.indexOf(terminator, this.pos);
    if (end < 0) this.fail(`unterminated ${what}`);
    this.pos = end + terminator.length;
  }

  private readName(): string {
    const start = this.pos;
    if (!NAME_START.test(this.s[this.pos] ?? '')) this.fail('expected a name');
    this.pos++;
    while (this.pos < this.s.length && NAME_CHAR.test(this.s[this.pos])) this.pos++;
    return this.s.slice(start, this.pos);
  }

  private readText(): string {
    const start = this.pos;
    const end = this.s.indexOf('<', start);
    this.pos = end < 0 ? this.s.length : end;
    const raw = this.s.slice(start, this.pos);
    if (raw.includes(']]>')) this.fail('"]]>" is not allowed in text');
    return this.decode(raw, start, false);
  }

  private readAttrValue(): string {
    const q = this.s[this.pos];
    if (q !== '"' && q !== "'") this.fail('expected a quoted attribute value');
    const start = this.pos + 1;
    const end = this.s.indexOf(q, start);
    if (end < 0) this.fail('unterminated attribute value');
    const raw = this.s.slice(start, end);
    if (raw.includes('<')) this.fail('"<" is not allowed in attribute values');
    this.pos = end + 1;
    return this.decode(raw, start, true);
  }

  /**
   * Resolve entity and character references. For attribute values, literal tab/newline (CR was
   * already normalized) become a space BEFORE reference expansion (XML 1.0 §3.3.3), so "&#10;"
   * survives as a newline while a literal newline does not.
   */
  private decode(raw: string, offset: number, attr: boolean): string {
    if (!raw.includes('&')) return attr ? raw.replace(/[\t\n]/g, ' ') : raw;
    let out = '';
    let i = 0;
    while (i < raw.length) {
      const amp = raw.indexOf('&', i);
      const chunk = amp < 0 ? raw.slice(i) : raw.slice(i, amp);
      out += attr ? chunk.replace(/[\t\n]/g, ' ') : chunk;
      if (amp < 0) break;
      const semi = raw.indexOf(';', amp);
      if (semi < 0) throw new XmlLiteError('unterminated entity reference', offset + amp);
      const ref = raw.slice(amp + 1, semi);
      out += this.resolveRef(ref, offset + amp);
      i = semi + 1;
    }
    return out;
  }

  private resolveRef(ref: string, offset: number): string {
    if (ref.startsWith('#')) {
      const hex = ref[1] === 'x';
      const digits = ref.slice(hex ? 2 : 1);
      if (!(hex ? /^[0-9A-Fa-f]+$/ : /^[0-9]+$/).test(digits)) throw new XmlLiteError(`bad character reference &${ref};`, offset);
      const cp = parseInt(digits, hex ? 16 : 10);
      const legal = cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
      if (!legal) throw new XmlLiteError(`illegal character reference &${ref};`, offset);
      return String.fromCodePoint(cp);
    }
    const v = PREDEFINED_ENTITIES[ref];
    if (v === undefined) throw new XmlLiteError(`undefined entity &${ref};`, offset);
    return v;
  }
}

/** Drop-in for `DOMParser` as used by Fuse (`new XmlLiteParser().parseFromString(xml, "text/xml")`). */
export class XmlLiteParser {
  parseFromString(text: string, mimeType: string): XmlLiteDocument {
    if (!XML_MIME_TYPES.has(mimeType)) throw new TypeError(`XmlLiteParser supports XML only, got "${mimeType}"`);
    return new Parser(String(text)).parse();
  }
}
