// XmlLiteParser: unit tests, and equality with a real DOMParser (jsdom, tools/node_modules) on the
// exact 13 graphml documents Fuse's Qn() parses. No ROM needed.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createFuseEngine } from '../src/engines/fuse/index';
import { XmlLiteError, XmlLiteParser } from '../src/engines/fuse/xml-lite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

interface DomElementLike {
  tagName: string;
  getAttribute(n: string): string | null;
  getAttributeNames(): string[];
}
interface DomDocLike {
  getElementsByTagName(n: string): ArrayLike<DomElementLike>;
}
type DomParserCtor = new () => { parseFromString(t: string, m: string): DomDocLike };

function jsdomParser(): DomParserCtor {
  const { JSDOM } = require(path.join(ROOT, 'tools/node_modules/jsdom')) as { JSDOM: new (html: string) => { window: { DOMParser: DomParserCtor } } };
  return new JSDOM('').window.DOMParser;
}

/** Every element with its attributes in document order: the full information Fuse could read. */
function fingerprint(doc: DomDocLike): Array<[string, Array<[string, string | null]>]> {
  return Array.from(doc.getElementsByTagName('*')).map((el) => [el.tagName, el.getAttributeNames().map((n) => [n, el.getAttribute(n)] as [string, string | null])]);
}

const parse = (xml: string) => new XmlLiteParser().parseFromString(xml, 'text/xml');

describe('XmlLiteParser', () => {
  it('reads elements, attributes and document order like a DOM', () => {
    const doc = parse(`<?xml version="1.0" encoding="UTF-8"?><!-- c --><g a="1"><node id="0" mainText="Door_1"/><x><node id='1' upText="s:dj&amp;f:l_hard"></node></x><edge source="0" target="1"></edge></g>`);
    const nodes = doc.getElementsByTagName('node');
    expect(nodes.length).toBe(2);
    expect(nodes[0].getAttribute('id')).toBe('0');
    expect(nodes[0].getAttribute('mainText')).toBe('Door_1');
    expect(nodes[1].getAttribute('upText')).toBe('s:dj&f:l_hard');
    expect(nodes[1].getAttribute('mainText')).toBeNull();
    expect(nodes.item(1)).toBe(nodes[1]);
    expect(nodes.item(2)).toBeNull();
    expect(doc.getElementsByTagName('edge')[0].getAttribute('target')).toBe('1');
    expect(Array.from(doc.getElementsByTagName('*')).map((e) => e.tagName)).toEqual(['g', 'node', 'x', 'node', 'edge']);
    expect(doc.documentElement?.tagName).toBe('g');
  });

  it('applies XML entity, character-reference and whitespace rules like a real DOMParser', () => {
    const Dom = jsdomParser();
    const samples = [
      '<r a="x&#10;y" b="x\ny" c="x\r\ny\tz" d="&lt;&gt;&quot;&apos;&#x41;&#66;" e=\'"q"\'/>',
      '<r>\r\n<n id="&#x1F600;">t&amp;t<![CDATA[<raw>]]></n><?pi data?><n/></r>',
      '﻿<?xml version="1.0"?>\n<!DOCTYPE r>\n<r><n  id = "1"   /></r>\n',
    ];
    for (const xml of samples) {
      const ours = parse(xml);
      const ref = new Dom().parseFromString(xml, 'text/xml');
      expect(fingerprint(ours)).toEqual(fingerprint(ref));
    }
    const r = parse(samples[0]).getElementsByTagName('r')[0];
    expect(r.getAttribute('a')).toBe('x\ny');
    expect(r.getAttribute('b')).toBe('x y');
    expect(r.getAttribute('c')).toBe('x y z');
    expect(parse(samples[1]).textContent).toBe('\nt&t<raw>');
  });

  it('rejects malformed XML with an XmlLiteError', () => {
    for (const bad of ['<a><b></a>', '<a x="1" x="2"/>', '<a x="&nope;"/>', '<a>', '<a x=1/>', '<a/><b/>', 'text', '<a x="<"/>', '<!DOCTYPE a [<!ENTITY e "x">]><a/>']) {
      expect(() => parse(bad), bad).toThrow(XmlLiteError);
    }
    expect(() => new XmlLiteParser().parseFromString('<a/>', 'text/html')).toThrow(TypeError);
  });
});

describe('XmlLiteParser on the graphml data inside the Fuse bundle', () => {
  const captured: string[] = [];
  beforeAll(async () => {
    class RecordingParser extends XmlLiteParser {
      override parseFromString(text: string, mimeType: string) {
        captured.push(text);
        return super.parseFromString(text, mimeType);
      }
    }
    const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
    await createFuseEngine({ bundleText, domParser: RecordingParser });
  });

  it('Qn() parses exactly the 13 graphml documents, as text/xml', () => {
    expect(captured.length).toBe(13);
    for (const t of captured) expect(t.startsWith('<?xml')).toBe(true);
  });

  it('gives the same elements and attribute values as jsdom for every document', () => {
    const Dom = jsdomParser();
    let nodes = 0;
    let edges = 0;
    for (const text of captured) {
      const ours = parse(text);
      const ref = new Dom().parseFromString(text, 'text/xml');
      expect(fingerprint(ours)).toEqual(fingerprint(ref));
      // The exact calls Fuse makes (pretty/fuse.js 557-601), including absent attributes -> null.
      for (const tag of ['node', 'edge']) {
        const a = ours.getElementsByTagName(tag);
        const b = ref.getElementsByTagName(tag);
        expect(a.length).toBe(b.length);
        for (let i = 0; i < a.length; i++) {
          for (const attr of ['id', 'mainText', 'source', 'target', 'isDirect', 'upText', 'notThere']) {
            expect(a[i].getAttribute(attr)).toBe(b[i].getAttribute(attr));
          }
        }
        if (tag === 'node') nodes += a.length;
        else edges += a.length;
      }
    }
    expect(nodes).toBeGreaterThan(100);
    expect(edges).toBeGreaterThan(100);
  });
});
