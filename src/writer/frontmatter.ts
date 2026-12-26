import YAML from 'yaml';
import { withoutSceneNames } from './scenes';

// Keeps a file's header exactly as written, so saving never reformats it.
export function splitFile(text: string) {
  const m = text.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n)*/);
  if (!m) return { head: '', body: text, data: {} as Record<string, unknown> };
  let data: Record<string, unknown> = {};
  try { data = (YAML.parse(m[0].replace(/^---\r?\n/, '').replace(/\r?\n---[\s\S]*$/, '')) as Record<string, unknown>) || {}; } catch { data = {}; }
  return { head: m[0], body: text.slice(m[0].length), data };
}

export function makeFile(fields: Record<string, unknown>, body: string) {
  return `---\n${YAML.stringify(fields).trimEnd()}\n---\n\n${body}`;
}

// Fills a template from templates/ with new values, keeping its field order.
export function fillTemplate(template: string, values: Record<string, unknown>) {
  const m = template.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const doc = YAML.parseDocument(m ? m[1] : '');
  for (const [k, v] of Object.entries(values)) doc.set(k, v);
  const body = m ? template.slice(m[0].length).replace(/^\s*/, '') : template;
  return `---\n${String(doc).trimEnd()}\n---\n\n${body}`;
}

export const slugify = (s: string) =>
  String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const countWords = (text: string) => (withoutSceneNames(text).match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || []).length;

// An editable header: change fields in place and get the header text back, keeping
// field order, quoting and comments for everything that was not touched.
export class Header {
  private doc: YAML.Document;
  private trailing: string;
  constructor(head: string) {
    const m = head.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*((?:\r?\n)*)$/);
    this.doc = YAML.parseDocument(m ? m[1] : '');
    if (this.doc.errors.length || !YAML.isMap(this.doc.contents)) this.doc = new YAML.Document({});
    this.trailing = m ? m[2] || '\n' : '\n\n';
    if (!/\n\s*\n|\r\n\s*\r\n/.test(this.trailing)) this.trailing = this.trailing.includes('\r') ? '\r\n\r\n' : '\n\n';
  }
  get(key: string): unknown {
    const v = this.doc.get(key);
    return YAML.isSeq(v) ? v.toJSON() : v;
  }
  text(key: string): string {
    const v = this.get(key);
    return v == null ? '' : String(v);
  }
  list(key: string): string[] {
    const v = this.get(key);
    return Array.isArray(v) ? v.map(String) : v ? [String(v)] : [];
  }
  /** Returns true when the value actually changed. */
  set(key: string, value: string | string[] | boolean): boolean {
    const blank = Array.isArray(value) ? [] : typeof value === 'boolean' ? null : '';
    const before = JSON.stringify(this.get(key) ?? blank);
    if (before === JSON.stringify(value)) return false;
    const node = this.doc.createNode(value);
    if (Array.isArray(value) && YAML.isSeq(node)) node.flow = value.length === 0;
    this.doc.set(key, node);
    return true;
  }
  data(): Record<string, unknown> { return (this.doc.toJSON() as Record<string, unknown>) || {}; }
  setNumber(key: string, n: number) { this.doc.set(key, n); }
  /** Any value (such as a list of small records); an empty list removes the field. */
  setValue(key: string, value: unknown) { if (Array.isArray(value) && !value.length) this.doc.delete(key); else this.doc.set(key, this.doc.createNode(value)); }
  setBool(key: string, v: boolean) { this.doc.set(key, v); }
  toString() {
    return `---\n${String(this.doc).trimEnd()}\n---${this.trailing}`;
  }
}

// Updates header fields in a whole file and returns the new file text.
export function updateFields(text: string, values: Record<string, string | string[] | boolean>) {
  const { head, body } = splitFile(text);
  const h = new Header(head || '---\n---\n\n');
  for (const [k, v] of Object.entries(values)) h.set(k, v);
  return h.toString() + body;
}

// "[[slug|Name]]" links work both on the codex site and in Obsidian.
export const wikiLink = (path: string, name: string) => {
  const file = path.split('/').at(-1)!.replace(/\.md$/, '');
  return file === name ? `[[${name}]]` : `[[${file}|${name}]]`;
};
export const linkLabel = (s: string) => s.replace(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/, (_, a, b) => b || a);
export const linkTarget = (s: string) => s.replace(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/, (_, a) => a);
