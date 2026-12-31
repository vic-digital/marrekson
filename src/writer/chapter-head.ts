// The top of a chapter in Write: its name, centered, and an optional chapter picture under it.
// Neither is part of the text. The name is changed in the Card panel. The picture is the header's
// `header_image` (an R2 key) and `header_width` (percent of the text width, 50 when absent).
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { imageZone } from './image-drop';

export const HEAD_WIDTH = 50;
export interface HeadPicture { key: string; width: number }

export interface HeadHooks {
  url: (key: string) => string;
  pick: (path: string) => void;
  /** A picture dropped or pasted here. */
  take: (path: string, file: File) => void | Promise<unknown>;
  remove: (path: string) => void;
  resize: (path: string, width: number) => void;
  /** The project's word for a chapter. */
  word: () => string;
}
let hooks: HeadHooks | null = null;
export const setHeadHooks = (h: HeadHooks) => { hooks = h; };

export const samePicture = (a?: HeadPicture | null, b?: HeadPicture | null) => (a?.key || '') === (b?.key || '') && (a?.width || 0) === (b?.width || 0);

/** The picture under a chapter's name, or the ghost button that adds one. */
export function headPicture(view: EditorView, path: string, pic: HeadPicture | null | undefined): HTMLElement {
  const box = document.createElement('div');
  box.className = 'head-pic';
  imageZone(box, { use: (file) => hooks?.take(path, file) });
  const button = (text: string, title: string, run: () => void, disabled = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    b.disabled = disabled;
    b.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };
    b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); run(); };
    return b;
  };
  if (!pic?.key) {
    const add = button(`+ Add ${hooks?.word() || 'Chapter'} Image`, 'A picture at the top, centered under the name. Click to choose one, drop one here, or point here and paste.', () => hooks?.pick(path));
    add.className = 'head-ghost';
    box.append(add);
    return box;
  }
  const frame = document.createElement('div');
  frame.className = 'head-frame';
  frame.style.width = `${pic.width}%`;
  const img = document.createElement('img');
  img.alt = '';
  img.draggable = false;
  img.onload = () => view.requestMeasure(); // the text below moves down by the picture's height
  img.src = hooks?.url(pic.key) || '';
  const tools = document.createElement('div');
  tools.className = 'para-img-tools';
  tools.append(
    button('−', 'Smaller', () => hooks?.resize(path, pic.width - 10), pic.width <= 20),
    button('+', 'Larger', () => hooks?.resize(path, pic.width + 10), pic.width >= 100),
    button('Replace', 'Choose another picture', () => hooks?.pick(path)),
    button('Remove', 'Take the picture off', () => hooks?.remove(path)));
  frame.append(img, tools);
  box.append(frame);
  return box;
}

// ---------- one chapter in the editor (the whole-book view draws its own headings) ----------
export interface Head { path: string; title: string; picture: HeadPicture | null; canPicture: boolean }
export const setHead = StateEffect.define<Head | null>();

class HeadWidget extends WidgetType {
  constructor(readonly h: Head) { super(); }
  eq(o: HeadWidget) { return o.h.path === this.h.path && o.h.title === this.h.title && o.h.canPicture === this.h.canPicture && samePicture(o.h.picture, this.h.picture); }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'ms-heading first single';
    wrap.setAttribute('contenteditable', 'false');
    const title = document.createElement('span');
    title.className = 'ms-title';
    title.textContent = this.h.title;
    wrap.append(title);
    if (this.h.canPicture) wrap.append(headPicture(view, this.h.path, this.h.picture));
    return wrap;
  }
  ignoreEvent() { return true; }
}

export const chapterHeadExtension: Extension = StateField.define<{ head: Head | null; decos: DecorationSet }>({
  create: () => ({ head: null, decos: Decoration.none }),
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setHead)) return { head: e.value, decos: draw(e.value) };
    return v; // it stays at the very top, whatever is typed
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decos),
});
const draw = (h: Head | null) => (h ? Decoration.set(Decoration.widget({ widget: new HeadWidget(h), side: -2, block: true }).range(0)) : Decoration.none);
