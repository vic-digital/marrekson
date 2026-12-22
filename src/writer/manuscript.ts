// "Whole book" writing: every chapter of a book in one editor, one after another.
// Each chapter starts with a hidden marker line (\uE000 + its path) that shows as a chapter heading,
// can't be edited or deleted, and tells the app where one chapter's text ends and the next begins.
import { Annotation, EditorState, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { headPicture, samePicture, type HeadPicture } from './chapter-head';

export const SEP = '\uE000';

/** A chapter heading; `section` is the section header (if any) that starts just before it. */
export interface Heading { path: string; title: string; section: string; sub: string; picture?: HeadPicture | null }

/** Joins chapter bodies into one document, each behind its marker line. */
export function joinBook(chapters: { path: string; body: string }[]) {
  return chapters.map((c) => `${SEP}${c.path}\n${c.body}`).join('\n');
}

/** Where each chapter's marker line and text sit in the document. */
export interface Part { path: string; line: number; lineEnd: number; from: number; to: number }

export function partsOf(state: EditorState): Part[] {
  const starts = state.field(sepField, false) || [];
  const doc = state.doc;
  return starts.map((pos, i) => {
    const line = doc.lineAt(pos);
    const next = starts[i + 1];
    // The text ends before the newline that joins it to the next marker.
    const to = next === undefined ? doc.length : Math.max(line.to + 1, next - 1);
    return { path: line.text.slice(1), line: line.from, lineEnd: line.to, from: Math.min(line.to + 1, doc.length), to };
  });
}

export function partAt(state: EditorState, pos: number): Part | undefined {
  const parts = partsOf(state);
  let found: Part | undefined;
  for (const p of parts) { if (p.line <= pos) found = p; else break; }
  return found;
}

const scan = (state: EditorState) => {
  const out: number[] = [];
  const doc = state.doc;
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    if (line.text.charCodeAt(0) === 0xe000) out.push(line.from);
  }
  return out;
};

export const rescan = StateEffect.define<null>();
export const setHeadings = StateEffect.define<Map<string, Heading>>();

/** Positions of the marker lines; markers can't be edited, so mapping keeps them right. */
const sepField = StateField.define<number[]>({
  create: (state) => scan(state),
  update(value, tr) {
    if (tr.effects.some((e) => e.is(rescan))) return scan(tr.state);
    if (!tr.docChanged) return value;
    return value.map((p) => tr.changes.mapPos(p, 1));
  },
});

class HeadingWidget extends WidgetType {
  constructor(readonly h: Heading, readonly first: boolean) { super(); }
  eq(o: HeadingWidget) { return o.h.title === this.h.title && o.h.section === this.h.section && o.h.sub === this.h.sub && o.h.path === this.h.path && samePicture(o.h.picture, this.h.picture) && o.first === this.first; }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = `ms-heading${this.first ? ' first' : ''}`;
    wrap.setAttribute('contenteditable', 'false');
    if (this.h.section) {
      const sec = document.createElement('div');
      sec.className = 'ms-section';
      sec.textContent = this.h.section;
      wrap.append(sec);
    }
    const title = document.createElement('span');
    title.className = 'ms-title';
    title.textContent = this.h.title;
    wrap.append(title);
    if (this.h.sub) {
      const sub = document.createElement('span');
      sub.className = 'ms-sub';
      sub.textContent = this.h.sub;
      wrap.append(sub);
    }
    wrap.append(headPicture(view, this.h.path, this.h.picture));
    return wrap;
  }
  ignoreEvent() { return false; }
}

const headingsField = StateField.define<Map<string, Heading>>({
  create: () => new Map(),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setHeadings)) return e.value;
    return value;
  },
});

function buildDecorations(state: EditorState): DecorationSet {
  const heads = state.field(headingsField);
  const out: Range<Decoration>[] = [];
  for (const [i, p] of partsOf(state).entries()) {
    const h = heads.get(p.path) || { path: p.path, title: p.path.split('/').at(-1)!.replace(/\.md$/, ''), section: '', sub: '' };
    out.push(Decoration.replace({ widget: new HeadingWidget(h, i === 0), block: true }).range(p.line, p.lineEnd));
  }
  return Decoration.set(out);
}

const decoField = StateField.define<DecorationSet>({
  create: (state) => buildDecorations(state),
  update(value, tr) {
    if (tr.effects.some((e) => e.is(rescan) || e.is(setHeadings))) return buildDecorations(tr.state);
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  provide: (f) => [EditorView.decorations.from(f), EditorView.atomicRanges.of((view) => view.state.field(f))],
});

/** Refuses edits that would touch a marker line or the line break before it. */
const protect = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(allowMarkers)) return tr;
  const starts = tr.startState.field(sepField, false);
  if (!starts?.length) return tr;
  const doc = tr.startState.doc;
  const guarded = starts.map((s) => ({ from: s - 1, to: doc.lineAt(s).to + 1, line: s, lineEnd: doc.lineAt(s).to }));
  let bad = false;
  tr.changes.iterChangedRanges((fromA, toA) => {
    for (const g of guarded) {
      if (fromA === toA) { if (fromA >= g.line && fromA <= g.lineEnd) bad = true; }
      else if (fromA < g.to && toA > g.from) bad = true;
    }
  });
  if (bad) {
    blocked?.();
    return [];
  }
  return tr;
});

/** Marks a transaction that may replace marker lines (rebuilding the whole book). */
export const allowMarkers = Annotation.define<boolean>();

let blocked: (() => void) | undefined;
export function manuscriptExtension(onBlocked: () => void): Extension {
  blocked = onBlocked;
  // Copying across a chapter heading copies a blank line, not the hidden marker.
  const clean = (text: string) => text.replace(new RegExp(`^${SEP}.*$`, 'gm'), '').replace(new RegExp(SEP, 'g'), '');
  return [sepField, headingsField, decoField, protect, EditorView.clipboardOutputFilter.of(clean), EditorView.clipboardInputFilter.of(clean)];
}
