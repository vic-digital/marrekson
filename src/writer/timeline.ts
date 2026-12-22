// Timeline mode: every dated thing in a vertical grid, earliest at the top.
// The date and the first few columns stay frozen on the left; more columns (any codex entry, or History) can be added.
// Columns go in any order: drag a heading, or open the Timeline organizer. The order starts as the leads, then the added ones.
// The date column's + buttons add a card on that day (right edge) or between that date and the next one (bottom edge).
// Chapters show in their POV column, in the column of every subplot they list, and in the column of every character and place named in the text.
import { W } from './project';
import { setBox } from './setbox';
import { type Book } from './book';
import { scope, scopeBooks, scopeControl, seriesKey, follow } from './scope';
import { splitFile, linkLabel } from './frontmatter';
import { Matcher } from './matcher';
import { parseWhen, whenOf, formatKey, nextDay, type When } from './dates';
import type { Entry } from './types';
import type { OrderChange } from './main';
import { washStyle } from './wash';
import { povColor, primaries } from './groups';

export interface TimelineContext {
  books: () => Book[];
  currentBook: () => Book | undefined;
  data: (path: string) => Record<string, unknown> | undefined;
  title: (path: string) => string;
  /** The chapter's text, from the editor when it is open. */
  body: (path: string) => string;
  entries: () => Entry[];
  applyOrder: (book: Book, message: string, change?: OrderChange) => Promise<void>;
  runTask: (task: () => Promise<void>) => Promise<void>;
  openChapter: (path: string) => void;
  /** Opens an item in the side panel, staying on the timeline. */
  openCard: (path: string) => void;
  /** Adds a dated card at a story position and opens it in the side panel. */
  addCard: (book: Book, index: number, opts: { follows: boolean; dates: string }) => Promise<void>;
  openEntry: (id: string) => void;
}

type Kind = 'chapter' | 'card' | 'event' | 'history' | 'life';
interface Item { kind: Kind; ref: string; title: string; badge: string; when: When; cols: Set<string>; tip: string; pov?: string; lead?: string }

const HISTORY = 'history';
const COL_W = 190;
const DATE_W = 128;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role' || k.startsWith('data-') || k.startsWith('aria-')) { if (v !== undefined && v !== false) node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}

const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
const short = (date: number) => formatKey(date).replace(/ \d{4}$/, '');

export function createTimeline(root: HTMLElement, ctx: TimelineContext) {
  let adding = false;
  let query = '';
  let trayOpen = false;
  const castCache = new Map<string, { text: string; ids: string[] }>();

  // What the timeline shows follows Book / Series, like the board.
  // One book keeps its frozen columns in book.md; a series keeps them on this computer.
  type View = { books: Book[]; key: string; multi: boolean };
  const view = (): View => {
    const books = scopeBooks(ctx.books(), ctx.currentBook());
    const multi = scope() !== 'book';
    const key = !multi ? books[0]?.folder || '' : `series:${books[0] ? seriesKey(books[0]) : ''}`;
    return { books, key, multi };
  };
  const colsKey = (v: View) => `timeline-cols:${v.key}`;
  const added = (v: View): string[] => {
    try { const x = JSON.parse(localStorage.getItem(colsKey(v)) || 'null'); if (Array.isArray(x)) return x.map(String); } catch { /* fall through */ }
    return [HISTORY];
  };
  // A book without its own leads uses the primary characters.
  const defaultLeads = () => primaries(ctx.entries()).map((e) => e.name);
  const bookLeads = (b: Book) => (b.leads.length ? b.leads : defaultLeads());
  const leads = (v: View): string[] => {
    if (!v.multi) return v.books[0] ? bookLeads(v.books[0]) : defaultLeads();
    try { const x = JSON.parse(localStorage.getItem(`timeline-leads:${v.key}`) || 'null'); if (Array.isArray(x)) return x.map(String); } catch { /* fall through */ }
    const seen = new Set<string>();
    const out: string[] = [];
    for (const b of v.books) for (const n of bookLeads(b)) { const k = n.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(n); } }
    return out;
  };

  // The columns in order, and how many of them stay frozen. One book keeps them in book.md (`timeline`, `timeline_frozen`).
  interface Cols { keys: string[]; frozen: number }
  const orderKey = (v: View) => `timeline-order:${v.key}`;
  function columns(v: View): Cols {
    let keys: string[] = [];
    let frozen = 0;
    const b = v.books[0];
    if (v.multi) {
      try { const x = JSON.parse(localStorage.getItem(orderKey(v)) || 'null'); if (Array.isArray(x?.keys)) { keys = x.keys.map(String); frozen = Number(x.frozen) || 0; } } catch { /* fall through */ }
    } else if (b) {
      keys = b.head.list('timeline');
      frozen = Number(b.head.get('timeline_frozen')) || 0;
    }
    if (!keys.length) {
      const first = leads(v).map(keyFor);
      keys = [...first, ...added(v)];
      frozen = new Set(first).size;
    }
    keys = [...new Set(keys)];
    const ok = (k: string) => k === HISTORY || byId.has(k) || k.startsWith('name:');
    return { keys: keys.filter(ok), frozen: keys.slice(0, frozen).filter(ok).length };
  }
  const saveTimers = new Map<string, number>();
  function setColumns(v: View, next: Cols) {
    const b = v.books[0];
    if (v.multi) localStorage.setItem(orderKey(v), JSON.stringify(next));
    else if (b) {
      b.head.set('timeline', next.keys);
      b.head.setNumber('timeline_frozen', next.frozen);
      // Several quick moves become one save.
      clearTimeout(saveTimers.get(b.folder));
      saveTimers.set(b.folder, window.setTimeout(() => { void ctx.runTask(() => ctx.applyOrder(b, `Arrange the timeline columns of ${b.name || 'the book'}`)); }, 1000));
    }
    render();
  }
  /** The list with one item moved to just before the item now at `to` (or to the end). */
  const moved = (keys: string[], from: number, to: number) => {
    const out = keys.slice();
    const [k] = out.splice(from, 1);
    out.splice(to > from ? to - 1 : to, 0, k);
    return out;
  };

  // ---------- names to columns ----------
  let byName = new Map<string, Entry>();
  let byId = new Map<string, Entry>();
  function indexEntries() {
    byName = new Map();
    byId = new Map();
    for (const e of ctx.entries()) {
      byId.set(e.id, e);
      for (const n of [e.name, ...e.aliases]) if (n && !byName.has(n.toLowerCase())) byName.set(n.toLowerCase(), e);
    }
  }
  const spelled = new Map<string, string>(); // names with no codex entry, as they were typed
  const keyFor = (name: string) => {
    const n = linkLabel(String(name)).trim();
    if (!n) return '';
    const id = byName.get(n.toLowerCase())?.id;
    if (id) return id;
    const key = `name:${n.toLowerCase()}`;
    if (!spelled.has(key)) spelled.set(key, n);
    return key;
  };
  const colLabel = (key: string) => (key === HISTORY ? 'History' : byId.get(key)?.name || spelled.get(key) || key.replace(/^name:/, ''));
  const colEntry = (key: string) => byId.get(key);

  function castOf(matcher: Matcher, path: string, text: string) {
    const hit = castCache.get(path);
    if (hit && hit.text === text) return hit.ids;
    const ids = [...new Set(matcher.find(text).map((h) => h.entry.id))];
    castCache.set(path, { text, ids });
    return ids;
  }

  // ---------- gathering ----------
  function gather(v: View) {
    indexEntries();
    const matcher = new Matcher(ctx.entries());
    const items: Item[] = [];
    const undated: { path: string; book: Book }[] = [];
    for (const b of v.books) b.paths.forEach((path, i) => {
      const d = ctx.data(path);
      const isCard = path.includes('/cards/');
      const when = whenOf(d?.dates, d?.end_date);
      if (!when) { if (d) undated.push({ path, book: b }); return; }
      const cols = new Set<string>();
      if (d?.pov) cols.add(keyFor(String(d.pov)));
      for (const n of [...list(d?.characters), ...list(d?.places), ...list(d?.subplots), ...list(d?.context)]) cols.add(keyFor(n));
      const text = isCard ? [d?.title, d?.summary, ctx.body(path)].filter(Boolean).join('\n') : ctx.body(path);
      for (const id of castOf(matcher, path, text)) cols.add(id);
      const title = isCard ? ctx.title(path) : String(d?.alt_title || '') || ctx.title(path).replace(/^Chapter \d+:\s*/, '');
      const num = Number(d?.chapter);
      items.push({
        kind: isCard ? 'card' : 'chapter', ref: path, title, when, cols, pov: d?.pov ? keyFor(String(d.pov)) : undefined, lead: povColor(ctx.entries(), d?.pov),
        badge: `${v.multi && b.abbr ? `${b.abbr} ` : ''}${isCard ? (d?.kind === 'lore' ? 'Lore' : 'Plan') : Number.isFinite(num) ? (num === 0 ? 'Prologue' : `${W().ch.charAt(0)}${W().ch.slice(1).toLowerCase()} ${num}`) : `#${i + 1}`}`,
        tip: [ctx.title(path), String(d?.summary || '')].filter(Boolean).join('\n\n'),
      });
    });
    for (const e of ctx.entries()) {
      const f = e.facts || {};
      if (e.folder === 'events') {
        const when = parseWhen(f.date);
        if (!when) continue;
        const history = (e.tags || []).some((t) => /^real[- ]?world$|^history$/i.test(t));
        const cols = new Set<string>([e.id]);
        if (history) cols.add(HISTORY);
        for (const n of [...list(f.participants), ...list(f.place)]) cols.add(keyFor(n));
        items.push({ kind: history ? 'history' : 'event', ref: e.id, title: e.name, badge: history ? '' : 'Event', when, cols, tip: e.summary });
      }
      for (const [field, label] of [['born', 'Born'], ['died', 'Died']] as const) {
        const when = parseWhen(f[field]);
        if (when) items.push({ kind: 'life', ref: e.id, title: `${label}: ${e.name}`, badge: '', when, cols: new Set([e.id]), tip: e.summary });
      }
    }
    return { items, undated };
  }

  // ---------- saving ----------
  function saveDate(b: Book, path: string, value: string) {
    return ctx.runTask(async () => {
      await ctx.applyOrder(b, `Date ${ctx.title(path)}`, { fields: new Map([[path, { dates: value }]]) });
    });
  }

  // ---------- adding a card from the date column ----------
  type Line = [number, Item[]];
  const inStory = (it: Item) => it.kind === 'chapter' || it.kind === 'card';
  const bookOfPath = (p: string) => ctx.books().find((b) => p.startsWith(`${b.folder}/`));
  /** `between` dates the card the day after this row, as long as that still falls before the next row; otherwise the same day. */
  function addAt(v: View, lines: Line[], i: number, between: boolean) {
    const [k, its] = lines[i];
    const next = lines[i + 1];
    const same = its[0].when.rough ? its[0].when.text : formatKey(k);
    let dates = same;
    if (between && !(next && next[0] === k)) {
      const fits = (d: number) => !next || d < next[0];
      const end = Math.max(...its.map((it) => (it.when.rough ? k : it.when.end)));
      const day = [nextDay(end), nextDay(k)].find(fits);
      if (day) dates = formatKey(day);
    }
    // Its place in the story: right after this row's item, which also keeps it right below on a shared date.
    const at = (path: string, plus: number) => { const b = bookOfPath(path)!; return { b, index: b.paths.indexOf(path) + plus }; };
    const own = its.find(inStory);
    const sameDay = next && next[0] === k ? next[1].find(inStory) : undefined;
    const above = lines.slice(0, i).reverse().flatMap(([, x]) => x).find(inStory);
    const below = lines.slice(i + 1).flatMap(([, x]) => x).find(inStory);
    const spot = own ? at(own.ref, 1) : sameDay ? at(sameDay.ref, 0) : above ? at(above.ref, 1) : below ? at(below.ref, 0) : { b: v.books[0], index: v.books[0].story.length };
    return ctx.addCard(spot.b, spot.index, { follows: spot.index > 0, dates });
  }

  // ---------- the Timeline organizer ----------
  // Every column as a narrow strip, so twenty or thirty fit side by side. Nothing changes until Save.
  function organizer(v: View) {
    const start = columns(v);
    let keys = start.keys.slice();
    let drag = '';
    const strips = el('div', { className: 'tl-strips', role: 'list' });
    const nodes = new Map<string, HTMLElement>();
    const paint = () => {
      for (const [i, k] of keys.entries()) {
        const n = nodes.get(k)!;
        n.classList.toggle('is-frozen', i < start.frozen);
        n.classList.toggle('last-frozen', i === start.frozen - 1);
        if (strips.children[i] !== n) strips.insertBefore(n, strips.children[i] || null);
      }
    };
    for (const k of keys) {
      const e = colEntry(k);
      const color = e ? (e.folder === 'characters' ? povColor(ctx.entries(), e.name) : e.color || `var(--cx-${e.folder})`) : '';
      const n = el('div', { className: 'tl-strip', draggable: true, tabIndex: 0, role: 'listitem', title: `${colLabel(k)}${e ? ` (${e.folder.replace(/s$/, '')})` : ''}`, style: washStyle(color) || undefined }, el('span', {}, colLabel(k)));
      n.addEventListener('dragstart', (ev) => { drag = k; ev.dataTransfer?.setData('text/plain', k); if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move'; requestAnimationFrame(() => n.classList.add('dragging')); });
      n.addEventListener('dragend', () => { drag = ''; n.classList.remove('dragging'); });
      n.addEventListener('keydown', (ev) => {
        const step = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0;
        const i = keys.indexOf(k);
        if (!step || i + step < 0 || i + step >= keys.length) return;
        ev.preventDefault();
        keys = moved(keys, i, step > 0 ? i + 2 : i - 1);
        paint();
        n.focus();
      });
      nodes.set(k, n);
    }
    // The strips make room as one is dragged over them.
    strips.addEventListener('dragover', (ev) => {
      if (!drag) return;
      ev.preventDefault();
      const over = (ev.target as HTMLElement).closest('.tl-strip') as HTMLElement | null;
      const k = over && [...nodes].find(([, n]) => n === over)?.[0];
      if (!over || !k || k === drag) return;
      const r = over.getBoundingClientRect();
      const next = moved(keys, keys.indexOf(drag), keys.indexOf(k) + (ev.clientX > r.left + r.width / 2 ? 1 : 0));
      if (next.join('\n') !== keys.join('\n')) { keys = next; paint(); }
    });
    strips.addEventListener('drop', (ev) => ev.preventDefault());
    paint();
    const dlg = el('dialog', { className: 'tl-organizer' });
    const cancel = el('button', { type: 'button' }, 'Cancel');
    const save = el('button', { type: 'button', className: 'primary' }, 'Save');
    cancel.onclick = () => dlg.close();
    save.onclick = () => { dlg.close(); if (keys.join('\n') !== start.keys.join('\n')) setColumns(v, { keys, frozen: start.frozen }); };
    dlg.addEventListener('close', () => dlg.remove());
    dlg.append(el('h2', {}, 'Timeline organizer'),
      el('p', { className: 'quiet' }, `Drag the columns into the order you want.${start.frozen ? ` The first ${start.frozen}, left of the line, stay in view when you scroll sideways.` : ''}`),
      strips, el('div', { className: 'actions' }, cancel, save));
    document.body.append(dlg);
    dlg.showModal();
  }

  // ---------- rendering ----------
  function itemNode(it: Item, col: string) {
    const range = it.when.end > it.when.start && !it.when.rough ? `to ${it.when.end.toString().slice(0, 4) === it.when.start.toString().slice(0, 4) ? short(it.when.end) : formatKey(it.when.end)}` : '';
    const mention = !!it.pov && it.pov !== col;
    // Like the board: a soft wash of the point-of-view color, with the left edge at full strength.
    const { lead } = it;
    const node = el('button', { type: 'button', className: `tl-item tl-${it.kind}${mention ? ' tl-mention' : ''}${lead ? ' tl-pov' : ''}`, title: `${mention ? 'Named in this chapter. ' : ''}${it.tip || it.title}`, style: washStyle(lead) },
      it.badge ? el('span', { className: 'tl-badge' }, it.badge) : '',
      el('span', { className: 'tl-title' }, it.title),
      range ? el('small', { className: 'tl-range' }, range) : '',
      '');
    node.onclick = () => {
      if (it.kind === 'chapter') ctx.openChapter(it.ref);
      else if (it.kind === 'card') ctx.openCard(it.ref);
      else ctx.openEntry(it.ref);
    };
    return node;
  }

  function addPicker(v: View, have: Set<string>) {
    const box = el('div', { className: 'tl-picker' });
    const input = el('input', { type: 'search', placeholder: 'Search the codex', value: query });
    const results = el('div', { className: 'tl-results' });
    const fill = () => {
      results.replaceChildren();
      const q = input.value.trim().toLowerCase();
      query = input.value;
      const options: { key: string; label: string; sub: string }[] = [];
      if (!have.has(HISTORY) && (!q || 'history'.includes(q))) options.push({ key: HISTORY, label: 'History', sub: 'real-world events' });
      const order = ['characters', 'places', 'organizations', 'nations', 'plotlines', 'events'];
      const rank = (e: Entry) => { const i = order.indexOf(e.folder); return i < 0 ? 99 : i; };
      const matches = ctx.entries()
        .filter((e) => !have.has(e.id) && !(e.folder === 'events' && (e.tags || []).includes('real-world')))
        .filter((e) => !q || e.name.toLowerCase().includes(q) || e.aliases.some((a) => a.toLowerCase().includes(q)))
        .sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name))
        .slice(0, 40);
      for (const e of matches) options.push({ key: e.id, label: e.name, sub: e.folder.replace(/s$/, '') });
      if (!options.length) results.append(el('p', { className: 'quiet' }, 'Nothing matches.'));
      for (const o of options) {
        const bt = el('button', { type: 'button', className: 'tl-option' }, o.label, el('small', {}, o.sub));
        bt.onclick = () => { adding = false; query = ''; const c = columns(v); setColumns(v, { keys: [...c.keys, o.key], frozen: c.frozen }); };
        results.append(bt);
      }
    };
    input.addEventListener('input', fill);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { adding = false; render(); }
      if (e.key === 'Enter') (results.querySelector('.tl-option') as HTMLButtonElement | null)?.click();
    });
    fill();
    box.append(input, results);
    box.addEventListener('click', (e) => e.stopPropagation());
    requestAnimationFrame(() => input.focus());
    return box;
  }

  function undatedTray(undated: { path: string; book: Book }[], multi: boolean) {
    const det = el('details', { className: 'tl-undated', open: trayOpen });
    det.addEventListener('toggle', () => { trayOpen = det.open; });
    det.append(el('summary', {}, `${undated.length} ${undated.length === 1 ? 'chapter or card has' : 'chapters and cards have'} no date yet`));
    const eg = '12 Sep 1911, 12–15 Sep 1911 or Spring 1911';
    det.append(el('p', { className: 'quiet' }, `Type a date to put it on the timeline: ${eg}.`));
    const ul = el('ul', {});
    undated.forEach(({ path, book: b }) => {
      const d = ctx.data(path) || {};
      const label = `${multi && b.abbr ? `${b.abbr} · ` : ''}${path.includes('/cards/') ? `Card: ${d.title || !multi ? ctx.title(path) : ctx.title(path).replace(`${b.abbr} `, '')}` : ctx.title(path)}`;
      const lead = povColor(ctx.entries(), d.pov);
      const input = el('input', { placeholder: 'date…', value: String(d.dates || '') });
      const hint = el('small', { className: 'quiet' }, d.dates ? 'Can’t read this date yet' : '');
      input.addEventListener('input', () => {
        const w = parseWhen(input.value);
        hint.textContent = !input.value.trim() ? '' : w ? (w.rough ? 'rough date, OK' : `OK: ${formatKey(w.start)}`) : 'Can’t read this date yet';
      });
      setBox(input, (v) => {
        if (!v.trim() || v.trim() === String(d.dates || '')) return;
        void saveDate(b, path, v.trim());
      });
      ul.append(el('li', {}, el('span', { className: `tl-ulabel${lead ? ' tl-upov' : ''}`, style: washStyle(lead) || undefined, title: d.pov ? `Point of view: ${linkLabel(String(d.pov))}` : undefined }, label), input, hint));
    });
    det.append(ul);
    return det;
  }

  // Redrawing keeps the grid where it was scrolled to.
  let stuckNow = 0;
  const fits = () => Math.max(1, Math.floor((root.clientWidth - DATE_W - COL_W * 1.3) / COL_W));
  new ResizeObserver(() => {
    if (root.clientWidth && root.querySelector('.tl-grid') && Math.min(columns(view()).frozen, fits()) !== stuckNow) render();
  }).observe(root);
  function render() {
    const y = root.querySelector('.tl-scroll')?.scrollTop || 0;
    const x = root.querySelector('.tl-scroll')?.scrollLeft || 0;
    draw();
    const sc = root.querySelector('.tl-scroll');
    if (sc) { sc.scrollTop = y; sc.scrollLeft = x; }
  }
  function draw() {
    const v = view();
    root.replaceChildren();
    if (!v.books.length) { root.append(el('p', { className: 'quiet' }, 'No books yet.')); return; }
    const { items, undated } = gather(v);

    const { keys: cols, frozen } = columns(v);
    const have = new Set(cols);

    // Toolbar
    const add = el('button', { type: 'button', className: 'tool' }, '+ Add column');
    add.onclick = (e) => { e.stopPropagation(); adding = !adding; render(); };
    const wrapAdd = el('div', { className: 'tl-add' }, add);
    if (adding) wrapAdd.append(addPicker(v, have));
    // A chapter or card with nobody in these columns still gets its row, and sits under its date.
    const inCols = (it: Item) => cols.some((c) => it.cols.has(c));
    const shown = items.filter((it) => inStory(it) || inCols(it));
    const bar = el('div', { className: 'board-bar' }, scopeControl(ctx.books(), ctx.currentBook()), wrapAdd,
      el('span', { className: 'quiet' }, `${shown.length} dated ${shown.length === 1 ? 'item' : 'items'}`));
    root.append(bar);
    const organize = el('button', { type: 'button', className: 'tool tl-organize', title: 'Put the columns in order' }, 'Timeline organizer');
    organize.onclick = () => organizer(v);
    root.append(el('div', { className: 'tl-tools' }, undated.length ? undatedTray(undated, v.multi) : el('span', { className: 'quiet' }, 'Everything has a date.'), organize));

    // Rows: one per start date, earliest first.
    const rows = new Map<number, Item[]>();
    for (const it of shown) { const r = rows.get(it.when.start) || []; r.push(it); rows.set(it.when.start, r); }
    const keys = [...rows.keys()].sort((x, y) => x - y);
    // Chapters and cards that share a date each get their own row, in story order, with the date repeated.
    // Events, births and history on that date share one row above them.
    const lines: Line[] = [];
    for (const k of keys) {
      const its = rows.get(k)!;
      const story = its.filter((it) => inStory(it));
      const other = its.filter((it) => it.kind !== 'chapter' && it.kind !== 'card');
      if (other.length) lines.push([k, other]);
      for (const it of story) lines.push([k, [it]]);
    }

    // On a narrow timeline (the side panel is open) only as many frozen columns stay put as leave room to see another.
    const stuck = stuckNow = Math.min(frozen, fits());
    let dragCol = '';
    const clearDrop = () => root.querySelectorAll('.drop-left, .drop-right').forEach((n) => n.classList.remove('drop-left', 'drop-right'));
    const table = el('table', { className: 'tl-grid' });
    const left = (i: number) => DATE_W + i * COL_W;
    const head = el('tr', {}, el('th', { className: 'tl-date frozen', style: 'left: 0' }, 'Date'));
    cols.forEach((key, i) => {
      const isFrozen = i < frozen;
      const e = colEntry(key);
      const th = el('th', {
        className: `${i < stuck ? 'frozen' : ''}${i === stuck - 1 ? ' frozen-last' : ''}`,
        style: `${i < stuck ? `left: ${left(i)}px; ` : ''}${e?.color ? `--lead: ${e.color}` : ''}`,
      });
      const name = el('button', { type: 'button', className: 'tl-colname', title: e ? `Open ${e.name}` : '' }, colLabel(key));
      if (e) name.onclick = () => ctx.openEntry(e.id);
      th.append(name);
      const pin = el('button', { type: 'button', className: 'tl-colbtn', title: isFrozen ? 'Unfreeze this column' : 'Freeze this column on the left' }, isFrozen ? '⇥' : '⇤');
      // Freezing puts a column last among the frozen ones; unfreezing puts it first among the rest.
      pin.onclick = () => setColumns(v, { keys: moved(cols, i, frozen), frozen: frozen + (isFrozen ? -1 : 1) });
      th.append(pin);
      if (!isFrozen) {
        const x = el('button', { type: 'button', className: 'tl-colbtn', title: 'Remove this column' }, '×');
        x.onclick = () => setColumns(v, { keys: cols.filter((k) => k !== key), frozen });
        th.append(x);
      }
      // Drag a heading to move its column. How many columns are frozen stays the same.
      th.draggable = true;
      th.addEventListener('dragstart', (ev) => { dragCol = key; ev.dataTransfer?.setData('text/plain', colLabel(key)); if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move'; });
      th.addEventListener('dragend', () => { dragCol = ''; clearDrop(); });
      const past = (ev: DragEvent) => { const r = th.getBoundingClientRect(); return ev.clientX > r.left + r.width / 2; };
      th.addEventListener('dragover', (ev) => { if (!dragCol) return; ev.preventDefault(); clearDrop(); if (dragCol !== key) th.classList.add(past(ev) ? 'drop-right' : 'drop-left'); });
      th.addEventListener('drop', (ev) => {
        if (!dragCol) return;
        ev.preventDefault();
        const from = cols.indexOf(dragCol);
        dragCol = '';
        clearDrop();
        const next = moved(cols, from, i + (past(ev) ? 1 : 0));
        if (next.join('\n') !== cols.join('\n')) setColumns(v, { keys: next, frozen });
      });
      head.append(th);
    });
    table.append(el('thead', {}, head));
    const tbody = el('tbody', {});
    for (const [n, [k, its]] of lines.entries()) {
      const rough = its.every((it) => it.when.rough);
      const written = [...new Set(its.filter((it) => it.when.rough).map((it) => it.when.text))].join(' · ');
      const tr = el('tr', {});
      const [main, sub] = [rough ? `~ ${written}` : formatKey(k), ''];
      const th = el('th', { className: 'tl-date frozen', style: 'left: 0', scope: 'row' }, el('span', {}, main), sub ? el('small', {}, sub) : '');
      for (const it of its) if (!inCols(it)) th.append(itemNode(it, it.pov || ''));
      const plus = (between: boolean, title: string) => {
        const bt = el('button', { type: 'button', className: `tl-plus ${between ? 'tl-plus-below' : 'tl-plus-side'}`, title, 'aria-label': title }, '+');
        bt.onclick = () => { bt.disabled = true; void addAt(v, lines, n, between).finally(() => { bt.disabled = false; }); };
        return bt;
      };
      th.append(plus(false, 'Add a card on this date'), plus(true, lines[n + 1] ? 'Add a card between this date and the next' : 'Add a card after this date'));
      tr.append(th);
      cols.forEach((key, i) => {
        const td = el('td', { className: `${i < stuck ? 'frozen' : ''}${i === stuck - 1 ? ' frozen-last' : ''}`, style: i < stuck ? `left: ${left(i)}px` : undefined });
        for (const it of its) if (it.cols.has(key)) td.append(itemNode(it, key));
        tr.append(td);
      });
      tbody.append(tr);
    }
    table.append(tbody);
    const scroller = el('div', { className: 'tl-scroll' }, table);
    if (!keys.length) {
      scroller.append(el('p', { className: 'quiet tl-empty' }, undated.length
        ? 'Nothing is dated in these columns yet. Give a chapter a date in the list above, or in its Chapter panel (“When it takes place”).'
        : 'Nothing is dated in these columns yet.'));
    }
    root.append(scroller);
  }

  root.addEventListener('click', () => { if (adding) { adding = false; render(); } });

  return {
    render,
    show(folder?: string) {
      const b = folder ? ctx.books().find((x) => x.folder === folder) : undefined;
      if (b && follow(b, ctx.books())) return; // the scope change re-renders
      render();
    },
  };
}

export type Timeline = ReturnType<typeof createTimeline>;
