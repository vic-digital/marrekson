// Pictures beside paragraphs: illustrations, scene images, building layouts, creatures, portraits.
// Each picture is tied to a paragraph by the paragraph's opening words and sits in the blank space to the
// left of the text. Pictures live in image storage (R2); the chapter's header lists them as `images`:
//   images:
//     - at: "The rain had not stopped for three days when"
//       key: images/chapters/exiled-crowns-ch5-1a2b3c.jpg
// (`n: 1` is added when an earlier paragraph starts with the same words.)
import { StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { imageZone } from './image-drop';
import { partsOf } from './manuscript';
import { anchorAt, findAnchors, type Anchor } from './para-anchor';

export interface ParaImage extends Anchor { path: string; key: string }

export const setParaImages = StateEffect.define<ParaImage[]>();

export interface ParaImageHooks {
  url: (key: string) => string;
  remove: (img: ParaImage) => void;
  replace: (img: ParaImage) => void;
  /** A picture dropped or pasted onto this one. */
  take: (img: ParaImage, file: File) => void | Promise<unknown>;
}

class ImageWidget extends WidgetType {
  constructor(readonly img: ParaImage, readonly hooks: ParaImageHooks) { super(); }
  eq(o: ImageWidget) { return o.img.key === this.img.key && o.img.path === this.img.path; }
  toDOM(view: EditorView) {
    const box = document.createElement('span');
    box.className = 'para-img';
    imageZone(box, { use: (file) => this.hooks.take(this.img, file) });
    box.setAttribute('contenteditable', 'false');
    const pic = document.createElement('img');
    pic.onload = () => layoutPictures(view);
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

// ---------- pictures close together ----------
const GAP = 12;
/** A picture never shrinks below this to make room for the next one; the next one moves down instead. */
const LEAST = 110;

/** Fits each picture between its paragraph and the next picture, so two never overlap. */
export function layoutPictures(view: EditorView) {
  view.requestMeasure({
    key: 'para-pictures',
    read: (v) => {
      const boxes = [...v.contentDOM.querySelectorAll<HTMLElement>('.para-img')];
      if (!boxes.length) return [];
      const lh = parseFloat(getComputedStyle(v.contentDOM).lineHeight) || 33;
      const items = boxes.map((box) => {
        const pic = box.querySelector('img')!;
        return { box, line: box.closest('.cm-line')?.getBoundingClientRect().top ?? 0, w: box.clientWidth, nw: pic.naturalWidth, nh: pic.naturalHeight };
      }).sort((a, b) => a.line - b.line);
      let free = -Infinity; // the lowest point already taken
      return items.map((it, i) => {
        const top = Math.max(it.line + 6, free);
        const room = i + 1 < items.length ? items[i + 1].line + 6 - top - GAP : Infinity;
        const cap = Math.min(lh * 10, Math.max(LEAST, room));
        const shown = it.nw ? it.nh * Math.min(1, it.w / it.nw, cap / it.nh) : 0;
        free = top + shown + GAP;
        return { box: it.box, top: top - it.line, height: cap };
      });
    },
    write: (rows) => {
      for (const { box, top, height } of rows) {
        box.style.top = `${Math.round(top)}px`;
        box.style.height = `${Math.round(height)}px`;
      }
    },
  });
}

const layoutPlugin = ViewPlugin.fromClass(class {
  constructor(view: EditorView) { layoutPictures(view); }
  update(u: ViewUpdate) {
    if (u.docChanged || u.viewportChanged || u.geometryChanged || u.transactions.some((t) => t.effects.some((e) => e.is(setParaImages)))) layoutPictures(u.view);
  }
});

// ---------- where each picture is ----------
interface Placed { img: ParaImage; pos: number } // the start of its paragraph, or -1 when the paragraph is gone

const rangesOf = (state: EditorState, single: string) => {
  const parts = partsOf(state);
  return parts.length ? parts : [{ path: single, from: 0, to: state.doc.length }];
};

function place(state: EditorState, imgs: ParaImage[], single: string): Placed[] {
  if (!imgs.length) return [];
  const out: Placed[] = [];
  for (const r of rangesOf(state, single)) {
    const mine = imgs.filter((i) => i.path === r.path);
    if (!mine.length) continue;
    const first = state.doc.lineAt(r.from).number;
    const at = findAnchors(state.sliceDoc(r.from, r.to).split('\n'), mine);
    mine.forEach((img, k) => out.push({ img, pos: at[k] < 0 ? -1 : state.doc.line(first + at[k]).from }));
  }
  return out;
}

let placedField: StateField<Placed[]> | null = null;

/** The start of every paragraph that has a picture. */
export const picturePositions = (state: EditorState) => new Set((placedField && state.field(placedField, false) || []).map((p) => p.pos));

/** The anchor for the paragraph at `pos`, or null where no picture can go. */
export function anchorHere(state: EditorState, pos: number, single: string): (Anchor & { path: string }) | null {
  const r = rangesOf(state, single).find((x) => pos >= x.from && pos <= x.to);
  if (!r) return null;
  const a = anchorAt(state.sliceDoc(r.from, r.to).split('\n'), state.doc.lineAt(pos).number - state.doc.lineAt(r.from).number);
  return a && { ...a, path: r.path };
}

/** Every picture with its paragraph's opening words as they read now (they may have been rewritten). */
export function currentAnchors(state: EditorState, single: string): ParaImage[] {
  const placed = (placedField && state.field(placedField, false)) || [];
  return placed.map(({ img, pos }) => {
    const a = pos < 0 ? null : anchorHere(state, pos, single);
    return a ? { path: img.path, key: img.key, at: a.at, ...(a.n ? { n: a.n } : {}) } : img;
  });
}

/** `single` is the open chapter's path when one chapter is in the editor (no chapter markers). */
export function paraImagesExtension(hooks: ParaImageHooks, single: () => string): Extension {
  const placed = placedField = StateField.define<Placed[]>({
    create: () => [],
    update(v, tr) {
      for (const e of tr.effects) if (e.is(setParaImages)) return place(tr.state, e.value, single());
      if (!tr.docChanged || !v.length) return v;
      // A picture stays with its paragraph while the words change. If the paragraph is cut, it waits for
      // the same opening words to come back.
      const next = v.map(({ img, pos }) => {
        if (pos < 0) return { img, pos };
        const line = tr.startState.doc.lineAt(pos);
        const gone = tr.changes.touchesRange(line.from, line.to) === 'cover' && !tr.state.sliceDoc(tr.changes.mapPos(line.from, -1), tr.changes.mapPos(line.to, 1)).trim();
        return { img, pos: gone ? -1 : tr.state.doc.lineAt(tr.changes.mapPos(pos, 1)).from };
      });
      const lost = next.filter((p) => p.pos < 0);
      if (!lost.length) return next;
      const again = place(tr.state, lost.map((p) => p.img), single());
      return next.map((p) => (p.pos < 0 ? again.find((a) => a.img === p.img) || p : p));
    },
  });
  const decos = EditorView.decorations.compute([placed], (state): DecorationSet =>
    Decoration.set(state.field(placed).filter((p) => p.pos >= 0)
      .map(({ img, pos }) => Decoration.widget({ widget: new ImageWidget(img, hooks), side: -1 }).range(pos)), true));
  return [placed, decos, layoutPlugin];
}
