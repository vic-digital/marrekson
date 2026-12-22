// Colors every match of the Search panel in the text, and the one being looked at more strongly.
import { StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';

/** The pattern to color, or null for none. */
export const setFind = StateEffect.define<RegExp | null>();

const pattern = StateField.define<RegExp | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setFind)) return e.value;
    return value;
  },
});

const match = Decoration.mark({ class: 'cm-find' });
const here = Decoration.mark({ class: 'cm-find cm-find-now' });

function build(view: EditorView): DecorationSet {
  const re = view.state.field(pattern);
  if (!re) return Decoration.none;
  const out: Range<Decoration>[] = [];
  const sel = view.state.selection.main;
  const doc = view.state.doc;
  let done = -1;
  for (const r of view.visibleRanges) {
    const from = Math.max(doc.lineAt(r.from).from, done);
    const to = doc.lineAt(r.to).to;
    if (to <= from) continue;
    for (const m of doc.sliceString(from, to).matchAll(re)) {
      const a = from + m.index!;
      const b = a + m[0].length;
      out.push((a === sel.from && b === sel.to ? here : match).range(a, b));
    }
    done = to;
  }
  return Decoration.set(out);
}

export const findMarks = [pattern, ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = build(view); }
  update(u: ViewUpdate) {
    if (u.docChanged || u.viewportChanged || u.selectionSet || u.state.field(pattern) !== u.startState.field(pattern)) this.decorations = build(u.view);
  }
}, { decorations: (v) => v.decorations })];
