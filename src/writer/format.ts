// Bold, italic, underline and highlight in plain Markdown that Obsidian reads:
// **bold**, *italic*, <u>underline</u>, ==highlight== (yellow) and <mark style="background: #…">…</mark> for other colors.
import { EditorSelection, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';

export const HIGHLIGHTS: { name: string; color: string }[] = [
  { name: 'Yellow', color: '' },
  { name: 'Green', color: '#b8f2c2' },
  { name: 'Blue', color: '#bde0ff' },
  { name: 'Pink', color: '#ffc9e3' },
];

export type Mark = 'bold' | 'italic' | 'underline' | 'highlight';
const WRAP: Record<Mark, [string, string]> = {
  bold: ['**', '**'],
  italic: ['*', '*'],
  underline: ['<u>', '</u>'],
  highlight: ['==', '=='],
};
const LAYERS: { mark: Mark; open: RegExp; close: string }[] = [
  { mark: 'bold', open: /\*\*$/, close: '**' },
  { mark: 'italic', open: /\*$/, close: '*' },
  { mark: 'underline', open: /<u>$/i, close: '</u>' },
  { mark: 'highlight', open: /==$/, close: '==' },
  { mark: 'highlight', open: /<mark\b[^>]*>$/i, close: '</mark>' },
];

/** The marks wrapped around a range, innermost first, with where their tags sit. */
function layersAround(doc: string, from: number, to: number) {
  const out: { mark: Mark; openFrom: number; openTo: number; closeFrom: number; closeTo: number }[] = [];
  let a = from;
  let b = to;
  for (let guard = 0; guard < 8; guard++) {
    const before = doc.slice(Math.max(0, a - 80), a);
    const layer = LAYERS.find((l) => l.open.test(before) && doc.startsWith(l.close, b) && !(l.mark === 'italic' && /\*\*$/.test(before) && doc.startsWith('**', b)));
    if (!layer) break;
    const len = before.match(layer.open)![0].length;
    out.push({ mark: layer.mark, openFrom: a - len, openTo: a, closeFrom: b, closeTo: b + layer.close.length });
    a -= len;
    b += layer.close.length;
  }
  return out;
}

// Wraps the selection in a mark, or takes the mark off when it is already there.
// Other marks around the selection are looked through, so bold can come off underlined text.
export function toggleMark(view: EditorView, mark: Mark, color = '') {
  const [open, close] = mark === 'highlight' && color ? [`<mark style="background: ${color}">`, '</mark>'] : WRAP[mark];
  const state = view.state;
  const doc = state.doc.toString();
  const tr = state.changeByRange((range) => {
    if (range.empty) {
      return { changes: { from: range.from, insert: open + close }, range: EditorSelection.cursor(range.from + open.length) };
    }
    // Leave spaces outside the marks, so "**word **" never happens.
    const text = doc.slice(range.from, range.to);
    const from = range.from + text.match(/^\s*/)![0].length;
    const to = Math.max(from, range.to - text.match(/\s*$/)![0].length);
    const hit = layersAround(doc, from, to).find((l) => l.mark === mark);
    if (hit) {
      const sameColor = mark !== 'highlight' || doc.slice(hit.openFrom, hit.openTo) === open;
      if (!sameColor) {
        // A different highlight color: swap the color instead of removing it.
        const shift = open.length - (hit.openTo - hit.openFrom);
        return {
          changes: [{ from: hit.openFrom, to: hit.openTo, insert: open }, { from: hit.closeFrom, to: hit.closeTo, insert: close }],
          range: EditorSelection.range(from + shift, to + shift),
        };
      }
      const cut = hit.openTo - hit.openFrom;
      return {
        changes: [{ from: hit.openFrom, to: hit.openTo }, { from: hit.closeFrom, to: hit.closeTo }],
        range: EditorSelection.range(from - cut, to - cut),
      };
    }
    // The selection itself starts and ends with the mark's tags.
    const inner = doc.slice(from, to);
    const own = LAYERS.filter((l) => l.mark === mark).map((l) => inner.match(new RegExp(`^(${l.open.source.replace(/\$$/, '')})([\\s\\S]+)${l.close.replace(/[*]/g, '\\*')}$`, 'i'))).find(Boolean);
    if (own && !(mark === 'italic' && inner.startsWith('**') && !inner.startsWith('***'))) {
      return { changes: { from, to, insert: own[2] }, range: EditorSelection.range(from, from + own[2].length) };
    }
    return {
      changes: [{ from, insert: open }, { from: to, insert: close }],
      range: EditorSelection.range(from + open.length, to + open.length),
    };
  });
  view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'input.format' }));
  view.focus();
  return true;
}

// Shows underline and highlight in the editor, with the tags themselves faded.
const tagMark = Decoration.mark({ class: 'cm-fmt-tag' });
const uMark = Decoration.mark({ class: 'cm-fmt-u' });
const hlMark = Decoration.mark({ class: 'cm-fmt-hl' });
const colorMarks = new Map<string, Decoration>();
const colorMark = (c: string) => {
  let d = colorMarks.get(c);
  if (!d) { d = Decoration.mark({ class: 'cm-fmt-hl', attributes: { style: `--hl: ${c}` } }); colorMarks.set(c, d); }
  return d;
};

const PATTERN = /<u>([\s\S]+?)<\/u>|==(?=\S)([^=\n]+?)==|<mark\b([^>]*)>([\s\S]+?)<\/mark>/gi;

// Tags are hidden unless the cursor is inside that piece of text, so the prose reads cleanly.
const hide = Decoration.replace({});

function decorate(view: EditorView): DecorationSet {
  const found: Range<Decoration>[] = [];
  const doc = view.state.doc;
  const sel = view.state.selection.ranges;
  for (const r of view.visibleRanges) {
    const from = doc.lineAt(r.from).from;
    const to = doc.lineAt(r.to).to;
    scan(doc.sliceString(from, to), from, 0);
  }
  // Marks can sit inside each other (underlined and highlighted), so look inside each match too.
  function scan(text: string, offset: number, depth: number) {
    for (const m of text.matchAll(PATTERN)) {
      const start = offset + m.index!;
      const end = start + m[0].length;
      let innerStart: number;
      let innerEnd: number;
      let d: Decoration;
      if (m[1] !== undefined) { innerStart = start + 3; innerEnd = end - 4; d = uMark; }
      else if (m[2] !== undefined) { innerStart = start + 2; innerEnd = end - 2; d = hlMark; }
      else {
        innerStart = start + m[0].indexOf('>') + 1; innerEnd = end - 7;
        const c = (m[3] || '').match(/background(?:-color)?\s*:\s*([^;"']+)/i);
        d = c ? colorMark(c[1].trim()) : hlMark;
      }
      const editing = sel.some((s) => s.from <= end && s.to >= start);
      const tag = editing ? tagMark : hide;
      found.push(tag.range(start, innerStart), d.range(innerStart, innerEnd), tag.range(innerEnd, end));
      if (depth < 3) scan(doc.sliceString(innerStart, innerEnd), innerStart, depth + 1);
    }
  }
  // *italic* and **bold**: hide the asterisks (or underscores) too, unless the cursor is in that piece.
  const tree = syntaxTree(view.state);
  for (const r of view.visibleRanges) {
    tree.iterate({
      from: r.from, to: r.to,
      enter: (n) => {
        if (n.name !== 'EmphasisMark') return;
        const parent = n.node.parent;
        if (!parent) return;
        const editing = sel.some((s) => s.from <= parent.to && s.to >= parent.from);
        found.push((editing ? tagMark : hide).range(n.from, n.to));
      },
    });
  }
  return Decoration.set(found, true);
}

const formatPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = decorate(view); }
    update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged || u.selectionSet || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = decorate(u.view); }
  },
  { decorations: (v) => v.decorations },
);

export function formatExtension(): Extension {
  return [
    formatPlugin,
    keymap.of([
      { key: 'Mod-b', preventDefault: true, run: (v) => toggleMark(v, 'bold') },
      { key: 'Mod-i', preventDefault: true, run: (v) => toggleMark(v, 'italic') },
      { key: 'Mod-u', preventDefault: true, run: (v) => toggleMark(v, 'underline') },
      { key: 'Mod-Shift-h', preventDefault: true, run: (v) => toggleMark(v, 'highlight') },
    ]),
  ];
}
