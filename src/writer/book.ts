// A book's story order and the chapter details that depend on it (numbers, titles).
// The order lives in the book's book.md as a `story` list, so moving a chapter is a one-line change.
import { W, standaloneLabel } from './project';
import { api } from './api';
import { Header, splitFile } from './frontmatter';
import type { TreeFile } from './types';

/** A section header between chapters, saved in the story list as "section: Name". */
export interface Section { name: string; before: string | null }
const SECTION = /^section:\s*/i;
export const isSectionItem = (s: string) => SECTION.test(s);


export interface ChapterInfo { path: string; sha: string; text: string; data: Record<string, unknown> }

export class Book {
  folder: string;
  path: string;
  sha = '';
  head: Header = new Header('');
  body = '';
  story: string[] = [];
  /** Cards and chapters pulled out of the story but kept. */
  aside: string[] = [];
  /** Section headers, each sitting just before a story entry (or at the end when `before` is null). */
  sections: Section[] = [];
  /** Full text and header of each chapter, filled in the background. */
  info = new Map<string, ChapterInfo>();
  loaded = false;

  constructor(folder: string) {
    this.folder = folder;
    this.path = `${folder}/book.md`;
  }

  get name() { return this.head.text('name'); }
  get leads() { return this.head.list('leads'); }
  get parts() { return this.head.list('parts'); }
  /** Picture keys in image storage (R2): the front cover and the spine. */
  get cover() { return this.head.text('cover'); }
  get spine() { return this.head.text('spine'); }
  /** Short code shown on cards, such as HL for The Harbor Light. */
  get abbr() {
    const a = this.head.text('abbr').trim();
    if (a) return a;
    const words = (this.name || this.folder.split('/').at(-1)!).replace(/^(the|a|an)\s+/i, '').split(/[\s-]+/).filter((w) => /^[a-z0-9]/i.test(w) && !/^(of|the|and|&)$/i.test(w));
    return words.slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  }
  /** The book's color for its tag and strip on the board. */
  get color() { return this.head.text('color'); }


  /** Story entries as full paths, in order. */
  get paths() { return this.story.map((p) => `${this.folder}/${p}`); }
  get asidePaths() { return this.aside.map((p) => `${this.folder}/${p}`); }
  rel(path: string) { return path.startsWith(`${this.folder}/`) ? path.slice(this.folder.length + 1) : path; }

  async load(tree: TreeFile[]) {
    const files = tree.filter((f) => (f.path.startsWith(`${this.folder}/chapters/`) || f.path.startsWith(`${this.folder}/cards/`)) && f.path.endsWith('.md')).map((f) => f.path);
    if (tree.some((f) => f.path === this.path)) {
      const r = await api.read(this.path);
      this.sha = r.sha;
      const { head, body } = splitFile(r.content);
      this.head = new Header(head);
      this.body = body;
    }
    // Keep the saved order, drop files that are gone, and add any new chapter files at the end.
    const have = new Set(files.map((p) => this.rel(p)));
    const raw = this.head.list('story');
    const story = raw.filter((p) => have.has(p));
    this.sections = [];
    let waiting: Section[] = [];
    for (const item of raw) {
      if (isSectionItem(item)) { const s: Section = { name: item.replace(SECTION, '').trim() || 'Section', before: null }; waiting.push(s); this.sections.push(s); }
      else if (have.has(item)) { for (const s of waiting) s.before = item; waiting = []; }
    }
    const aside = this.head.list('set_aside').filter((p) => have.has(p) && !story.includes(p));
    const listed = new Set([...story, ...aside]);
    const extra = files.map((p) => this.rel(p)).filter((p) => !listed.has(p)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    // Anything once set aside, and any loose file, joins the end of the story (Set aside is now Scraps).
    this.story = [...story, ...aside, ...extra];
    this.aside = [];
    this.loaded = true;
  }

  async loadInfo(paths = [...this.paths, ...this.asidePaths], onEach?: () => void) {
    const queue = [...paths];
    const work = async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        try {
          const r = await api.read(p);
          this.info.set(p, { path: p, sha: r.sha, text: r.content, data: splitFile(r.content).data });
          onEach?.();
        } catch { /* left for the next try */ }
      }
    };
    await Promise.all([work(), work(), work(), work(), work(), work()]);
  }

  /** Story entries and section headers in reading order. */
  outline(): ({ kind: 'section'; section: Section } | { kind: 'entry'; rel: string })[] {
    const out: ({ kind: 'section'; section: Section } | { kind: 'entry'; rel: string })[] = [];
    const placed = new Set<Section>();
    for (const rel of this.story) {
      for (const s of this.sections) if (s.before === rel) { out.push({ kind: 'section', section: s }); placed.add(s); }
      out.push({ kind: 'entry', rel });
    }
    for (const s of this.sections) if (!placed.has(s)) out.push({ kind: 'section', section: s });
    return out;
  }

  /** Before entries leave their place, hand any header sitting on them to the entry that follows, so headers stay put. */
  releaseSections(rels: string[]) {
    for (const s of this.sections) {
      if (!s.before || !rels.includes(s.before)) continue;
      const i = this.story.indexOf(s.before);
      s.before = this.story.slice(i + 1).find((r) => !rels.includes(r)) ?? null;
    }
  }

  /** Moves a header one step up or down past the next chapter (or past another header). */
  moveSection(s: Section, dir: -1 | 1) {
    const items = this.outline();
    const at = items.findIndex((x) => x.kind === 'section' && x.section === s);
    const j = at + dir;
    if (at < 0 || j < 0 || j >= items.length) return;
    const other = items[j];
    if (other.kind === 'section') {
      const a = this.sections.indexOf(s); const b = this.sections.indexOf(other.section);
      [this.sections[a], this.sections[b]] = [this.sections[b], this.sections[a]];
      return;
    }
    if (dir === -1) s.before = other.rel;
    else { const k = this.story.indexOf(other.rel); s.before = this.story[k + 1] ?? null; }
    // Keep the header after any other headers already on that spot.
    this.sections.splice(this.sections.indexOf(s), 1);
    const sameSpot = this.sections.map((x, i) => (x.before === s.before ? i : -1)).filter((i) => i >= 0);
    this.sections.splice(dir === -1 ? (sameSpot.length ? sameSpot[sameSpot.length - 1] + 1 : this.sections.length) : (sameSpot.length ? sameSpot[0] : this.sections.length), 0, s);
  }

  bookFile(): string {
    this.head.set('story', this.outline().map((x) => (x.kind === 'section' ? `section: ${x.section.name}` : x.rel)));
    if (this.aside.length || this.head.list('set_aside').length) this.head.set('set_aside', this.aside);
    return this.head.toString() + this.body;
  }
}

/** Fills a book picker: one group per series (then standalone books), each book with its number. */
export function fillBookPicker(select: HTMLSelectElement, books: Book[]) {
  let group: HTMLOptGroupElement | null = null;
  let label = '';
  for (const b of books) {
    const series = b.head.text('series');
    const g = series || (b.folder.startsWith('books/') ? standaloneLabel() : 'Other');
    if (g !== label || !group) { label = g; group = document.createElement('optgroup'); group.label = g; select.append(group); }
    const opt = document.createElement('option');
    opt.value = b.folder;
    const n = b.head.text('number');
    opt.textContent = `${series && n ? `${n}. ` : ''}${b.name || b.folder}`;
    group.append(opt);
  }
}

export const isPrologue = (data: Record<string, unknown>) =>
  data.kind === 'prologue' || /^prologue\b/i.test(String(data.title || ''));

// Chapter numbers and titles follow story order: "Chapter 28: Anna 8".
// A title stays as typed when the chapter has `auto_title: false`.
export function numbering(book: Book, data: (path: string) => Record<string, unknown> | undefined) {
  const out = new Map<string, { chapter: number; title: string }>();
  let n = 0;
  const counts = new Map<string, number>();
  for (const path of book.paths) {
    if (!path.includes('/chapters/')) continue;
    const d = data(path);
    if (!d) continue;
    if (isPrologue(d)) { out.set(path, { chapter: 0, title: String(d.title || 'Prologue') }); continue; }
    n += 1;
    const pov = String(d.pov || '').trim();
    const k = pov ? (counts.get(pov) || 0) + 1 : 0;
    if (pov) counts.set(pov, k);
    const auto = d.auto_title !== false;
    const title = auto ? (pov ? `${W().chapter} ${n}: ${pov} ${k}` : `${W().chapter} ${n}`) : String(d.title || `${W().chapter} ${n}`);
    out.set(path, { chapter: n, title });
  }
  return out;
}

const isCardPath = (p: string) => p.includes('/cards/');
const letters = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letters(Math.floor(i / 26) - 1) + letters(i % 26));

/**
 * Labels for everything in a book's story, worked out from position so they follow renumbering:
 * chapters are "CH 12" (or "Prologue"); cards between chapters take the chapter before them plus a letter
 * ("12A", "12B"); cards after the last chapter (or in a book with no chapters) take the next numbers ("33", "34").
 * A card there with `follows: true` (added with "after this one") takes the letter of the item it follows instead:
 * "32A", "32B" after chapter 32, "33A" after card 33.
 */
export function labels(book: Book, data: (path: string) => Record<string, unknown> | undefined) {
  const nums = numbering(book, data);
  const out = new Map<string, string>();
  const paths = book.paths;
  let lastChapterAt = -1;
  paths.forEach((p, i) => { if (!isCardPath(p)) lastChapterAt = i; });
  let last = 0;
  let max = 0;
  let letter = 0;
  let tail = 0;
  let base = 0; // the number the next letter goes on, past the last chapter
  paths.forEach((p, i) => {
    if (!isCardPath(p)) {
      const n = nums.get(p);
      const d = data(p);
      last = n?.chapter ?? last;
      max = Math.max(max, last);
      letter = 0;
      base = last;
      out.set(p, d && isPrologue(d) ? 'Prologue' : `${W().ch} ${last}`);
    } else if (i > lastChapterAt && !(i > 0 && data(p)?.follows === true)) {
      tail += 1;
      base = max + tail;
      letter = 0;
      out.set(p, String(base));
    } else if (i > lastChapterAt) {
      out.set(p, `${base}${letters(letter++)}`);
    } else {
      out.set(p, `${last}${letters(letter++)}`);
    }
  });
  return out;
}

/** Plan (a possible scene) or Lore (off the page, but on the timeline). */
export const cardKind = (d: Record<string, unknown> | undefined) => (d?.kind === 'lore' ? 'lore' : 'plan');

export const code = (i: number) => String(i + 1).padStart(4, '0');
