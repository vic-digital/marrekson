// Pictures beside paragraphs: illustrations, scene images, building layouts, creatures, portraits.
// Each picture is tied to a paragraph by the paragraph's opening words and sits in the blank space to the
// left of the text. Pictures live in image storage (R2); the chapter's header lists them as `images`:
//   images:
//     - at: "The rain had not stopped for three days when"
//       key: images/chapters/exiled-crowns-ch5-1a2b3c.jpg
import { StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { partsOf } from './manuscript';

export interface ParaImage { path: string; at: string; key: string }

export const setParaImages = StateEffect.define<ParaImage[]>();

/** The opening words that tie a picture to its paragraph: plain text, first 60 characters. */
export const anchorOf = (line: string) => line.replace(/[*_=]|<\/?(u|mark)\b[^>]*>|\\/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

export interface ParaImageHooks {
  url: (key: string) => string;
  remove: (img: ParaImage) => void;
  replace: (img: ParaImage) => void;
}

class ImageWidget extends WidgetType {
  constructor(readonly img: ParaImage, readonly hooks: ParaImageHooks) { super(); }
  eq(o: ImageWidget) { return o.img.key === this.img.key && o.img.at === this.img.at; }
  toDOM() {
    const box = document.createElement('span');
    box.className = 'para-img';
    box.setAttribute('contenteditable', 'false');
    const pic = document.createElement('img');
    pic.src = this.hooks.url(this.img.key);
    pic.alt = '';
    pic.draggable = false;
    const tools = document.createElement('span');
    tools.className = 'para-img-tools';
    const rep = document.createElement('button');
    rep.type = 'button';
    rep.textContent = 'Replace';
    rep.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); this.hooks.replace(this.img); };
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = 'Remove';
    rm.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); this.hooks.remove(this.img); };
    tools.append(rep, rm);
    box.append(pic, tools);
    return box;
  }
  ignoreEvent() { return true; }
}

function build(state: EditorState, imgs: ParaImage[], hooks: ParaImageHooks, single: string): DecorationSet {
  if (!imgs.length) return Decoration.none;
  const parts = partsOf(state);
  const ranges = parts.length ? parts : [{ path: single, from: 0, to: state.doc.length }];
  const out: Range<Decoration>[] = [];
  for (const r of ranges) {
    const mine = imgs.filter((i) => i.path === r.path);
    if (!mine.length) continue;
    const seen = new Set<string>();
    const first = state.doc.lineAt(r.from).number;
    const last = state.doc.lineAt(r.to).number;
    for (let n = first; n <= last && seen.size < mine.length; n++) {
      const line = state.doc.line(n);
      if (!line.text.trim()) continue;
      const a = anchorOf(line.text);
      for (const img of mine) {
        if (seen.has(img.key) || !a.startsWith(img.at)) continue;
        seen.add(img.key);
        out.push(Decoration.widget({ widget: new ImageWidget(img, hooks), side: -1 }).range(line.from));
      }
    }
  }
  return Decoration.set(out, true);
}

/** `single` is the open chapter's path when one chapter is in the editor (no chapter markers). */
export function paraImagesExtension(hooks: ParaImageHooks, single: () => string): Extension {
  const list = StateField.define<ParaImage[]>({
    create: () => [],
    update(v, tr) { for (const e of tr.effects) if (e.is(setParaImages)) return e.value; return v; },
  });
  const decos = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(v, tr) {
      if (tr.effects.some((e) => e.is(setParaImages)) || tr.docChanged) return build(tr.state, tr.state.field(list), hooks, single());
      return v;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return [list, decos];
}
