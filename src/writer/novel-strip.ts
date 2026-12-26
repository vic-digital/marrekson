// The novel strip: the whole book as one column of blocks down the right side of Write. Each chapter is a
// block, as tall as its share of the book's words and in its point-of-view character's color, with a darker
// line at every scene break and a marker for the part of the text on screen.
// Hovering shows the chapter's name and blurb; clicking goes to the start of the scene under the pointer.
import type { EditorView } from '@codemirror/view';
import { partsOf } from './manuscript';

/** A manuscript break on a line of its own: * * *, *** or ---, with the scene's name if it has one (* * * <!-- scene: The lamp room -->). */
const BREAK = /^\s*(?:\*(?:\s*\*){2,}|-(?:\s*-){2,})\s*(?:<!--\s*scene:\s*(.*?)\s*-->)?\s*$/;

export interface Scene { at: number; name: string }

/** The writer's own part of a scene's name. A saved {scene} stands for the default name ("Chapter 4 - Scene 2"), which the strip already says. */
const ownName = (name: string, scene: number) => name.replace(/^\{scene\}[\s:–—-]*/, '').replaceAll('{scene}', `Scene ${scene}`);

/** Where each scene after the first begins. Breaks side by side count once, and a break with no text before or after it marks nothing. */
export function sceneStarts(body: string): Scene[] {
  const out: Scene[] = [];
  let pos = 0;
  let text = false; // some text has come since the chapter or the last scene began
  let broken = false;
  let name = '';
  for (const line of body.split('\n')) {
    const m = line.match(BREAK);
    if (m) { broken = text; name = m[1] || name; }
    else if (line.trim()) {
      if (broken) out.push({ at: pos, name: ownName(name, out.length + 2) });
      broken = false;
      name = '';
      text = true;
    }
    pos += line.length + 1;
  }
  return out;
}

export interface StripChapter {
  path: string;
  title: string;
  blurb: string;
  pov: string;
  color: string;
  words: number;
  /** False while the words are only a guess from the file's size. */
  counted: boolean;
  /** Length of the text and where its later scenes begin, in characters. */
  length: number;
  scenes: Scene[];
}

export interface StripHooks {
  /** The open book's chapters in reading order. */
  chapters: () => StripChapter[];
  /** The open chapter. */
  current: () => string;
  /** Opens a chapter with the text at `offset` at the top. */
  go: (path: string, offset: number) => void;
}

export interface NovelStrip { render: () => void }

export function createNovelStrip(host: HTMLElement, view: EditorView, hooks: StripHooks): NovelStrip {
  const strip = document.createElement('div');
  strip.id = 'novel-strip';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'The whole book, chapter by chapter');
  const here = document.createElement('div');
  here.className = 'ns-here';
  const tip = document.createElement('div');
  tip.id = 'novel-strip-tip';
  tip.hidden = true;
  host.append(strip);
  document.body.append(tip);

  let list: StripChapter[] = [];
  let blocks = new Map<string, HTMLElement>();
  let drawn = '';
  let hovered = '';

  const share = (c: StripChapter, offset: number) => (c.length ? Math.min(1, offset / c.length) : 0);

  function render() {
    list = hooks.chapters();
    host.classList.toggle('has-strip', list.length > 0);
    // Called on every pause in typing: only redraw when something in the strip changed.
    const now = JSON.stringify(list);
    if (now !== drawn) {
      drawn = now;
      blocks = new Map(list.map((c) => [c.path, block(c)]));
      strip.style.setProperty('--n', String(list.length));
      strip.replaceChildren(...blocks.values(), here);
    }
    if (!blocks.has(hovered)) hideTip();
    mark();
  }

  function block(c: StripChapter) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ns-chapter';
    b.dataset.path = c.path;
    b.tabIndex = -1; // the chapter list is the keyboard's way in
    b.setAttribute('aria-label', c.title);
    b.style.flexGrow = String(Math.max(1, c.words));
    if (c.color) b.style.setProperty('--pov', c.color);
    b.style.setProperty('--scenes', String(c.scenes.length + 1));
    for (const s of c.scenes) {
      const line = document.createElement('i');
      line.style.top = `${share(c, s.at) * 100}%`;
      b.append(line);
    }
    return b;
  }

  /** The scene to go to from here, counting from 0: the one whose line is within a few pixels, or else the one under the pointer. */
  function sceneAt(c: StripChapter, b: HTMLElement, y: number) {
    const r = b.getBoundingClientRect();
    const tops = [0, ...c.scenes.map((s) => share(c, s.at) * r.height)];
    const far = (n: number) => Math.abs(tops[n] - (y - r.top));
    const near = tops.reduce((best, _, n) => (far(n) < far(best) ? n : best), 0);
    return far(near) <= 4 ? near : tops.findLastIndex((t) => t <= y - r.top);
  }

  // ---------- where the reader is ----------
  let frame = 0;
  function mark() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const box = view.scrollDOM.getBoundingClientRect();
      if (!box.height) return; // another view is showing
      // The spot looked at slides from the top of the window to the bottom as the text scrolls, so the marker reaches both ends.
      const room = view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight;
      const f = room > 0 ? view.scrollDOM.scrollTop / room : 0;
      const y = box.top + f * box.height - view.documentTop;
      const line = view.lineBlockAtHeight(y);
      const pos = line.from + line.length * Math.min(1, Math.max(0, (y - line.top) / (line.height || 1)));
      const parts = partsOf(view.state);
      const part = parts.length ? parts.filter((p) => p.line <= pos).at(-1) || parts[0] : { path: hooks.current(), from: 0, to: view.state.doc.length };
      const b = blocks.get(part.path);
      here.hidden = !b;
      for (const x of blocks.values()) if (x !== b) x.removeAttribute('aria-current');
      if (!b) return;
      b.setAttribute('aria-current', 'true');
      const within = Math.min(1, Math.max(0, (pos - part.from) / (part.to - part.from || 1)));
      here.style.top = `${b.offsetTop + within * b.offsetHeight}px`;
    });
  }
  view.scrollDOM.addEventListener('scroll', mark, { passive: true });
  new ResizeObserver(mark).observe(strip);

  // ---------- hover and click ----------
  const find = (e: Event) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.ns-chapter');
    const c = b && list.find((x) => x.path === b.dataset.path);
    return b && c ? { b, c } : null;
  };
  function hideTip() { tip.hidden = true; hovered = ''; }
  function line(className: string, text: string) {
    const d = document.createElement('div');
    d.className = className;
    d.textContent = text;
    return d;
  }
  strip.addEventListener('mousemove', (e) => {
    const hit = find(e);
    if (!hit) return hideTip();
    const { b, c } = hit;
    hovered = c.path;
    const n = sceneAt(c, b, e.clientY);
    const name = n ? c.scenes[n - 1].name : '';
    const facts = [
      c.pov,
      c.counted ? `${c.words.toLocaleString()} words` : '',
      c.scenes.length ? `Scene ${n + 1} of ${c.scenes.length + 1}${name ? `: ${name}` : ''}` : '',
    ].filter(Boolean);
    tip.replaceChildren(line('ns-title', c.title));
    if (c.blurb) tip.append(line('ns-blurb', c.blurb));
    if (facts.length) tip.append(line('ns-facts', facts.join(' · ')));
    tip.style.setProperty('--pov', c.color || 'var(--faint)');
    tip.hidden = false;
    const r = b.getBoundingClientRect();
    const h = tip.offsetHeight;
    tip.style.right = `${window.innerWidth - r.left + 12}px`;
    tip.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, r.top + r.height / 2 - h / 2))}px`;
  });
  strip.addEventListener('mouseleave', hideTip);
  strip.addEventListener('click', (e) => {
    const hit = find(e);
    if (!hit) return;
    const n = sceneAt(hit.c, hit.b, e.clientY);
    hideTip();
    hooks.go(hit.c.path, n ? hit.c.scenes[n - 1].at : 0);
  });

  return { render };
}
