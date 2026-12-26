// Scene breaks in Write: each `* * *` line shows as a white box with the scene's name between two points.
// They are added with the button that appears right of the text between two paragraphs, the one at the
// bottom of a chapter, or by typing * * * on a line. How a break is saved is in scenes.ts.
import { EditorState, StateField, type Extension, type Line, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { setHead } from './chapter-head';
import { partsOf, rescan, setHeadings } from './manuscript';
import { breakLine, breakName, defaultSceneName, sceneBreaks, sceneName, withoutSceneNames } from './scenes';

export interface SceneHooks {
  /** The open chapter's path when one chapter is in the editor. */
  single: () => string;
  /** What the default name calls a chapter: "Chapter 5". */
  chapter: (path: string) => string;
}

const rangesOf = (state: EditorState, single: string) => {
  const parts = partsOf(state);
  return parts.length ? parts : [{ path: single, from: 0, to: state.doc.length }];
};
type Bounds = { from: number; to: number };
const boundsAt = (state: EditorState, pos: number): Bounds => rangesOf(state, '').find((r) => pos >= r.from && pos <= r.to) || { from: pos, to: pos };

/** The nearest line with words on it before (-1) or after (1) line `n`, staying inside the chapter. */
function nextFilled(state: EditorState, n: number, dir: 1 | -1, within: Bounds): Line | null {
  for (let i = n + dir; i >= 1 && i <= state.doc.lines; i += dir) {
    const line = state.doc.line(i);
    if (line.to < within.from || line.from > within.to) return null;
    if (line.text.trim()) return line;
  }
  return null;
}

/** The whole break at `pos`, which can be more than one line in older chapters. */
function breakAt(state: EditorState, pos: number): Bounds | null {
  const within = boundsAt(state, pos);
  const at = pos - within.from;
  const b = sceneBreaks(state.sliceDoc(within.from, within.to)).find((x) => at >= x.from && at <= x.to);
  return b ? { from: within.from + b.from, to: within.from + b.to } : null;
}

// ---------- adding, naming and removing ----------
/** Puts a break in place of the blank space from `from` to `to`, then opens its name for typing. */
function insertBreak(view: EditorView, from: number, to: number) {
  const at = from + 2;
  view.dispatch({
    changes: { from, to, insert: '\n\n* * *\n\n' },
    selection: { anchor: at + 7 },
    effects: EditorView.scrollIntoView(at, { y: 'center' }),
    userEvent: 'input.scene',
  });
  requestAnimationFrame(() => {
    for (const box of view.contentDOM.querySelectorAll<HTMLElement>('.scene-break')) {
      if (view.state.doc.lineAt(view.posAtDOM(box)).from !== at) continue;
      const input = box.querySelector('input')!;
      input.focus({ preventScroll: true });
      input.select();
    }
  });
}

function removeBreak(view: EditorView, b: Bounds) {
  const within = boundsAt(view.state, b.from);
  const { doc } = view.state;
  const before = nextFilled(view.state, doc.lineAt(b.from).number, -1, within);
  const after = nextFilled(view.state, doc.lineAt(b.to).number, 1, within);
  const from = before ? before.to : within.from;
  const insert = before ? (after ? '\n\n' : '\n') : '';
  view.dispatch({ changes: { from, to: after ? after.from : within.to, insert }, selection: { anchor: from + insert.length }, userEvent: 'delete.scene' });
  view.focus();
}

/** From a scene's name to the start of its text. */
function enterScene(view: EditorView, b: Bounds) {
  const within = boundsAt(view.state, b.from);
  const after = nextFilled(view.state, view.state.doc.lineAt(b.to).number, 1, within);
  if (after) view.dispatch({ selection: { anchor: after.from }, scrollIntoView: true });
  else if (within.to > b.to) view.dispatch({ selection: { anchor: within.to }, scrollIntoView: true });
  else view.dispatch({ changes: { from: b.to, insert: '\n\n' }, selection: { anchor: b.to + 2 }, scrollIntoView: true, userEvent: 'input' });
  view.focus();
}

// ---------- the box ----------
const fitBox = (input: HTMLInputElement) => { input.size = Math.max(12, input.value.length + 1); };

class BreakWidget extends WidgetType {
  constructor(readonly name: string, readonly standard: string) { super(); }
  eq(o: BreakWidget) { return o.name === this.name && o.standard === this.standard; }
  toDOM(view: EditorView) {
    const box = document.createElement('div');
    box.className = 'scene-break';
    box.setAttribute('contenteditable', 'false');
    const point = () => { const p = document.createElement('span'); p.className = 'scene-point'; return p; };
    const plate = document.createElement('div');
    plate.className = 'scene-plate';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'scene-name';
    input.setAttribute('aria-label', 'Scene name');
    input.title = 'Only you see this name. Exports show a plain scene break.';
    const here = () => breakAt(view.state, view.posAtDOM(box));
    input.oninput = () => {
      fitBox(input);
      const at = here();
      if (!at) return;
      const insert = breakLine(input.value, box.dataset.standard);
      if (insert !== view.state.sliceDoc(at.from, at.to)) view.dispatch({ changes: { from: at.from, to: at.to, insert }, userEvent: 'input.type.scene' });
    };
    input.onblur = () => { input.value = box.dataset.shown || ''; fitBox(input); };
    input.onkeydown = (e) => {
      if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.preventDefault();
      e.stopPropagation();
      const at = here();
      if (at) enterScene(view, at);
    };
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'scene-remove';
    remove.textContent = '×';
    remove.title = 'Remove this scene break';
    remove.setAttribute('aria-label', remove.title);
    remove.onclick = () => { const at = here(); if (at) removeBreak(view, at); };
    plate.append(input, remove);
    box.append(point(), plate, point());
    this.updateDOM(box);
    return box;
  }
  /** Keeps the same box while its name is typed, so the cursor stays in it. */
  updateDOM(box: HTMLElement) {
    const input = box.querySelector<HTMLInputElement>('.scene-name');
    if (!input) return false;
    box.dataset.standard = this.standard;
    box.dataset.shown = sceneName(this.name, this.standard);
    if (document.activeElement !== input) { input.value = box.dataset.shown; fitBox(input); }
    return true;
  }
  get estimatedHeight() { return 68; }
  ignoreEvent() { return true; }
}

/** The ghost button under a chapter's last paragraph. */
class EndWidget extends WidgetType {
  eq() { return true; }
  toDOM(view: EditorView) {
    const box = document.createElement('div');
    box.className = 'scene-end';
    box.setAttribute('contenteditable', 'false');
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'scene-end-add';
    add.textContent = '+ Add scene break';
    add.onmousedown = (e) => e.preventDefault();
    add.onclick = () => {
      const pos = view.posAtDOM(box);
      const within = boundsAt(view.state, pos < view.state.doc.length ? pos - 1 : pos);
      const last = view.state.doc.lineAt(within.to);
      const end = last.text.trim() ? last : nextFilled(view.state, last.number, -1, within);
      if (end) insertBreak(view, end.to, within.to);
    };
    box.append(add);
    return box;
  }
  get estimatedHeight() { return 60; }
  ignoreEvent() { return true; }
}

// ---------- drawing them ----------
interface Drawn {
  decos: DecorationSet;
  boxes: DecorationSet;
  /** The breaks shown as boxes. */
  breaks: { from: number; to: number }[];
  /** A break is still being typed: it turns into a box once the cursor leaves its line. */
  waiting: boolean;
  names: Map<string, string>;
}

function draw(state: EditorState, hooks: SceneHooks, names: Map<string, string>, already: Set<number>): Drawn {
  const boxes: Range<Decoration>[] = [];
  const ends: Range<Decoration>[] = [];
  const breaks: Drawn['breaks'] = [];
  let waiting = false;
  const { head } = state.selection.main;
  const doc = state.doc;
  for (const part of rangesOf(state, hooks.single())) {
    const text = doc.sliceString(part.from, part.to);
    const found = sceneBreaks(text);
    if (found.length && !names.has(part.path)) names.set(part.path, hooks.chapter(part.path));
    const chapter = names.get(part.path) || '';
    for (const b of found) {
      const [from, to] = [part.from + b.from, part.from + b.to];
      if (head >= from && head <= to && !already.has(from)) { waiting = true; continue; }
      breaks.push({ from, to });
      boxes.push(Decoration.replace({ widget: new BreakWidget(b.name, defaultSceneName(chapter, b.scene)), block: true }).range(from, to));
    }
    // Not under a break that has no text after it yet.
    if (text.slice(found.at(-1)?.to ?? 0).trim() && part.path.includes('/chapters/')) {
      // In the whole book it hangs on the next chapter's heading: between a chapter's last line and its line
      // break, it would get in the way of typing there.
      const next = part.to < doc.length;
      ends.push(Decoration.widget({ widget: new EndWidget(), side: next ? -1 : 1, block: true }).range(next ? part.to + 1 : part.to));
    }
  }
  return { decos: Decoration.set([...boxes, ...ends], true), boxes: Decoration.set(boxes), breaks, waiting, names };
}

/**
 * A box's line can't run into the words beside it. Deleting up against a box removes the break (the two
 * scenes become one); typing or pasting at its edge starts a paragraph of its own.
 */
const keepApart = (field: StateField<Drawn>) => EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.isUserEvent('input.type.scene')) return tr;
  const fixes: { from: number; to?: number; insert?: string }[] = [];
  for (const b of tr.startState.field(field).breaks) {
    if (!tr.changes.touchesRange(b.from, b.to)) continue;
    const text = tr.startState.sliceDoc(b.from, b.to);
    const from = tr.changes.mapPos(b.from, 1);
    if (tr.newDoc.sliceString(from, from + text.length) !== text) continue;
    const to = from + text.length;
    const [first, last] = [tr.newDoc.lineAt(from), tr.newDoc.lineAt(to)];
    if (first.from === from && last.to === to) continue;
    if (tr.isUserEvent('delete')) fixes.push({ from, to });
    else {
      if (first.from < from) fixes.push({ from, insert: '\n\n' });
      if (last.to > to) fixes.push({ from: to, insert: '\n\n' });
    }
  }
  return fixes.length ? [tr, { changes: fixes, sequential: true }] : tr;
});

// ---------- the button between paragraphs ----------
/** Hovering right of the text shows a button at the nearest gap between two paragraphs. */
export function sceneGhost(view: EditorView, area: HTMLElement, active: () => boolean) {
  const ghost = document.createElement('button');
  ghost.type = 'button';
  ghost.className = 'scene-ghost';
  ghost.textContent = '+ Add scene break';
  ghost.hidden = true;
  document.body.append(ghost);
  let gap: Bounds | null = null;
  const hide = () => { ghost.hidden = true; };
  area.addEventListener('mousemove', (e) => {
    const content = view.contentDOM.getBoundingClientRect();
    const frame = view.scrollDOM.getBoundingClientRect();
    const room = frame.left + view.scrollDOM.clientWidth - content.right;
    if (!active() || room < 150 || e.clientX < content.right) return hide();
    const pos = view.posAtCoords({ x: content.right - 4, y: e.clientY });
    if (pos == null) return hide();
    const line = view.state.doc.lineAt(pos);
    const within = boundsAt(view.state, pos);
    let [before, after]: (Line | null)[] = [line, line];
    const [top, bottom] = [view.coordsAtPos(line.from, 1)?.top, view.coordsAtPos(line.to, -1)?.bottom];
    const upper = top != null && bottom != null ? e.clientY < (top + bottom) / 2 : bottom != null;
    if (!line.text.trim() || upper) before = nextFilled(view.state, line.number, -1, within);
    if (!line.text.trim() || !upper) after = nextFilled(view.state, line.number, 1, within);
    if (!before || !after || breakName(before.text) !== null || breakName(after.text) !== null) return hide();
    const a = view.coordsAtPos(before.to, -1)?.bottom;
    const b = view.coordsAtPos(after.from, 1)?.top;
    if (a == null || b == null) return hide();
    const y = (a + b) / 2;
    if (y < frame.top + 16 || y > frame.bottom - 16) return hide();
    gap = { from: before.to, to: after.from };
    ghost.style.top = `${y}px`;
    ghost.style.left = `${content.right + 14}px`;
    ghost.style.setProperty('--scene-guide', `${content.width + 14}px`);
    ghost.hidden = false;
  });
  area.addEventListener('mouseleave', (e) => { if (e.relatedTarget !== ghost) hide(); });
  ghost.addEventListener('mouseleave', hide);
  view.scrollDOM.addEventListener('scroll', hide);
  ghost.onmousedown = (e) => e.preventDefault();
  ghost.onclick = () => { hide(); if (gap) insertBreak(view, gap.from, gap.to); };
}

// ---------- the editor extension ----------
export function sceneBreaksExtension(hooks: SceneHooks): Extension {
  const field = StateField.define<Drawn>({
    create: (state) => draw(state, hooks, new Map(), new Set()),
    update(v, tr) {
      // Chapter names and numbers may have changed whenever the headings are drawn again.
      const renamed = tr.effects.some((e) => e.is(setHead) || e.is(setHeadings) || e.is(rescan));
      if (!renamed && !tr.docChanged && !(v.waiting && tr.selection)) return v;
      return draw(tr.state, hooks, renamed ? new Map() : v.names, new Set(v.breaks.map((b) => tr.changes.mapPos(b.from, 1))));
    },
    provide: (f) => [
      EditorView.decorations.from(f, (v) => v.decos),
      EditorView.atomicRanges.of((view) => view.state.field(f).boxes),
    ],
  });
  // Copied text carries plain breaks. Pasting it back into the manuscript brings the names back too.
  let copied = { raw: '', clean: '' };
  return [
    field,
    keepApart(field),
    EditorView.clipboardOutputFilter.of((text) => {
      copied = { raw: text, clean: withoutSceneNames(text) };
      return copied.clean;
    }),
    EditorView.clipboardInputFilter.of((text) => (copied.clean && text.replace(/\r\n?/g, '\n') === copied.clean ? copied.raw : text)),
  ];
}
