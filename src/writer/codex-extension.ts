import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, hoverTooltip, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { Matcher } from './matcher';
import type { Entry } from './types';

export const setMatcher = StateEffect.define<Matcher>();

let latest = new Matcher([]);

export const matcherField = StateField.define<Matcher>({
  create: () => latest,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setMatcher)) return e.value;
    return value;
  },
});

export function useMatcher(view: EditorView, matcher: Matcher) {
  latest = matcher;
  view.dispatch({ effects: setMatcher.of(matcher) });
}

// How a name looks in the text: any mix of colored text, bold, italic, underline, box and highlight.
export const LOOKS = ['text', 'bold', 'italic', 'underline', 'box', 'highlight'];
/** "plain": no color or styling at all, the name reads like the rest of the text. */
export const PLAIN = 'plain';
export function looks(style: unknown): string[] {
  const raw = Array.isArray(style) ? style : String(style || '').split(/[\s,]+/);
  if (raw.includes(PLAIN)) return [PLAIN];
  const list = raw.filter((s) => LOOKS.includes(s));
  return list.length ? list : ['text'];
}
export const lookClass = (e: Pick<Entry, 'folder' | 'style'>) => `cx cx-${e.folder} ${looks(e.style).map((l) => `cx-fx-${l}`).join(' ')}`;
export const lookStyle = (e: Pick<Entry, 'color' | 'highlight_color'>) =>
  [e.color ? `--cxc: ${e.color}` : '', e.highlight_color ? `--cxh: ${e.highlight_color}` : ''].filter(Boolean).join('; ');

const marks = new Map<string, Decoration>();
const markFor = (e: Entry) => {
  const key = `${e.id}|${lookClass(e)}|${lookStyle(e)}`;
  let d = marks.get(key);
  if (!d) {
    const attributes: Record<string, string> = { 'data-entry': e.id };
    const style = lookStyle(e);
    if (style) attributes.style = style;
    d = Decoration.mark({ class: lookClass(e), attributes });
    marks.set(key, d);
  }
  return d;
};

function lineRanges(view: EditorView) {
  const doc = view.state.doc;
  const out: { from: number; to: number }[] = [];
  for (const r of view.visibleRanges) {
    const from = doc.lineAt(r.from).from;
    const to = doc.lineAt(r.to).to;
    const last = out.at(-1);
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else out.push({ from, to });
  }
  return out;
}

function decorate(view: EditorView): DecorationSet {
  const matcher = view.state.field(matcherField);
  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of lineRanges(view)) {
    const text = view.state.sliceDoc(from, to);
    for (const h of matcher.find(text)) b.add(from + h.from, from + h.to, markFor(h.entry));
  }
  return b.finish();
}

const highlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = decorate(view); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.startState.field(matcherField) !== u.state.field(matcherField)) {
        this.decorations = decorate(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

import { typeLabel } from './settings';
export { typeLabel };

export function codexExtension(onOpen: (id: string) => void, imageUrl?: (image: string) => string): Extension {
  const tooltip = hoverTooltip(
    (view, pos) => {
      const line = view.state.doc.lineAt(pos);
      const hit = view.state.field(matcherField).find(line.text)
        .find((h) => line.from + h.from <= pos && pos <= line.from + h.to);
      if (!hit) return null;
      return {
        pos: line.from + hit.from,
        end: line.from + hit.to,
        above: true,
        create() {
          const dom = document.createElement('div');
          dom.className = 'cx-tip';
          const head = document.createElement('div');
          head.className = 'cx-tip-head';
          const name = document.createElement('strong');
          name.textContent = hit.entry.name;
          const type = document.createElement('span');
          type.className = `cx-badge cx-bg-${hit.entry.folder}`;
          type.textContent = typeLabel(hit.entry.folder);
          head.append(name, type);
          if (hit.entry.image && imageUrl) {
            const img = document.createElement('img');
            img.className = 'cx-tip-img';
            img.src = imageUrl(hit.entry.image);
            img.alt = '';
            img.onerror = () => img.remove();
            dom.append(img);
          }
          dom.append(head);
          if (hit.entry.summary) {
            const p = document.createElement('p');
            p.textContent = hit.entry.summary;
            dom.append(p);
          }
          const hint = document.createElement('small');
          hint.textContent = 'Click for the full card';
          dom.append(hint);
          return { dom };
        },
      };
    },
    { hoverTime: 400 },
  );

  const clicks = EditorView.domEventHandlers({
    click(event) {
      const el = (event.target as HTMLElement | null)?.closest?.('[data-entry]');
      if (el) onOpen(el.getAttribute('data-entry')!);
      return false;
    },
  });

  return [matcherField, highlighter, tooltip, clicks];
}
