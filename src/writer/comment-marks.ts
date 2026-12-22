// Comments in the manuscript: the commented passage gets a soft underline and a small 💬 flag after it.
// Clicking the flag opens that comment in the side panel.
import { StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';

export interface CommentMark { from: number; to: number; id: string; tip: string }

export const setCommentMarks = StateEffect.define<CommentMark[]>();

class FlagWidget extends WidgetType {
  constructor(readonly id: string, readonly tip: string) { super(); }
  eq(o: FlagWidget) { return o.id === this.id && o.tip === this.tip; }
  toDOM() {
    const s = document.createElement('span');
    s.className = 'cm-comment-flag';
    s.dataset.comment = this.id;
    s.title = this.tip ? `Comment: ${this.tip}` : 'Comment';
    s.textContent = '💬';
    s.setAttribute('contenteditable', 'false');
    return s;
  }
  ignoreEvent() { return false; }
}

function build(marks: CommentMark[], docLen: number): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (const m of marks) {
    const from = Math.max(0, Math.min(m.from, docLen));
    const to = Math.max(from, Math.min(m.to, docLen));
    if (to > from) out.push(Decoration.mark({ class: 'cm-commented', attributes: { 'data-comment': m.id, title: m.tip ? `Comment: ${m.tip}` : 'Comment' } }).range(from, to));
    out.push(Decoration.widget({ widget: new FlagWidget(m.id, m.tip), side: 1 }).range(to));
  }
  return Decoration.set(out, true);
}

export function commentMarksExtension(open: (id: string) => void): Extension {
  const field = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      for (const e of tr.effects) if (e.is(setCommentMarks)) return build(e.value, tr.state.doc.length);
      return tr.docChanged ? deco.map(tr.changes) : deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  const clicks = EditorView.domEventHandlers({
    mousedown(e) {
      const t = (e.target as HTMLElement).closest<HTMLElement>('.cm-comment-flag');
      if (!t?.dataset.comment) return false;
      e.preventDefault();
      open(t.dataset.comment);
      return true;
    },
  });
  return [field, clicks];
}
