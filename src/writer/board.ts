// Planning board: books as cards and chapters in story order, one book or a whole series.
// Chapters count in the chapter numbers; plan cards (possible scenes) and lore cards (off the page) sit between
// them with labels such as "EC 12A" worked out from where they are. Scraps sit on the right: drag an item there
// to scrap it, or drag a scrap into any book.
import { shortTitle } from './project';
import { setBox } from './setbox';
import { isPrologue, labels, cardKind, type Book, type Section } from './book';
import { scope as currentScope, scopeBook, scopeBooks as booksInScope, scopeControl } from './scope';
import { washStyle } from './wash';
import { povColor, primaries, resolveRef, roleOf } from './groups';
import { Matcher } from './matcher';
import { Header, splitFile, linkLabel } from './frontmatter';
import type { Entry } from './types';
import type { Scrap } from './scraps';
import { softDate } from './dates';
import { attachDatePicker } from './datepicker';
import type { OrderChange } from './main';

export interface BoardContext {
  books: () => Book[];
  currentBook: () => Book | undefined;
  data: (path: string) => Record<string, unknown> | undefined;
  title: (path: string) => string;
  /** The written text of an item, without its header. */
  body: (path: string) => string;
  entries: () => Entry[];
  applyOrder: (book: Book, message: string, change?: OrderChange) => Promise<void>;
  runTask: (task: () => Promise<void>) => Promise<void>;
  openChapter: (path: string) => void;
  /** Opens an item's details in the side panel, staying on the board. */
  showChapter: (path: string) => void;
  /** The item open in the editor, to mark its card. */
  currentPath: () => string;
  saveCard: (book: Book, path: string, content: string) => Promise<void>;
  /** Today's date for `updated`. */
  stamp?: () => string;
  status: (text: string, kind?: 'ok' | 'dirty' | 'busy' | 'warn') => void;
  /** Moves items from one book to another. */
  transfer: (paths: string[], from: Book, to: Book, index: number, opts?: { section?: Section; pov?: string }) => Promise<void>;
  scraps: () => Scrap[];
  /** Takes items out of a book and keeps them as scraps. */
  scrapItems: (book: Book, paths: string[]) => Promise<void>;
  /** Brings a scrap into a book as a card (or back as what it was). */
  restoreScrap: (to: Book, scrap: Scrap, index: number, section?: Section) => Promise<void>;
  /** Adds a plan card at a story position (optionally at the start of a section) and opens it in the side panel. */
  addCard: (book: Book, index: number, opts?: { section?: Section; follows?: boolean; same?: boolean }) => Promise<void>;
  /** Makes a card count as a chapter, or turns a chapter back into a plan card. */
  convert: (path: string, toChapter: boolean) => Promise<void>;
  /** Plans or Lore were shown or hidden, so the chapter list redraws too. */
  filtersChanged: () => void;
}

type Size = 'list' | 'headline' | 'index' | 'full' | 'grid';
type Group = 'sections' | 'characters';
/** The levels in the By character view, in the order they are listed. */
const LEVELS = [['pov', 'POV'], ['secondary', 'Secondary'], ['tertiary', 'Tertiary'], ['incidental', 'Incidental']] as const;
type Level = typeof LEVELS[number][0];
interface Lane { key: string; name: string; level: Level; paths: string[] }
interface Target { book: Book; index: number; section?: Section; pov?: string }
const STATUSES = ['idea', 'planned', 'drafting', 'written'];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role' || k.startsWith('data-') || k.startsWith('aria-')) { if (v !== undefined && v !== false) node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}

export function createBoard(root: HTMLElement, ctx: BoardContext) {
  let size: Size = (localStorage.getItem('board-size') as Size) || 'headline';
  let group: Group = localStorage.getItem('board-group') === 'characters' ? 'characters' : 'sections';
  const levels = new Set<Level>((() => {
    try { const x = JSON.parse(localStorage.getItem('board-levels') || 'null'); if (Array.isArray(x)) return LEVELS.map(([id]) => id).filter((id) => x.includes(id)); } catch { /* fall through */ }
    return LEVELS.map(([id]) => id);
  })());
  let leadsOnly = localStorage.getItem('board-leads-only') === '1';
  const selected = new Set<string>();
  const open = new Set<string>();
  let dragging: string[] = [];
  let menuLane = ''; // By character shows an item once per character, so the open menu belongs to one of its copies
  let draggingScrap: Scrap | null = null;
  let menuFor = '';
  let armedDelete = '';
  let lab = new Map<string, string>();

  const book = () => scopeBook(ctx.books(), ctx.currentBook());
  const bookOfPath = (p: string) => ctx.books().find((b) => p.startsWith(`${b.folder}/`));
  const isCard = (p: string) => p.includes('/cards/');
  const kindOf = (p: string) => (isCard(p) ? 'card' : 'chapter');
  const shown = (_p: string) => true;
  const statusOf = (p: string) => {
    const s = String(ctx.data(p)?.status || '');
    if (STATUSES.includes(s)) return s;
    if (isCard(p)) return 'idea';
    return s === 'draft' ? 'drafting' : 'written';
  };
  const leadColor = (pov: string) => povColor(ctx.entries(), pov);
  const cardTitle = (p: string) => {
    const d = ctx.data(p) || {};
    if (isCard(p)) return `${lab.get(p) || ''} ${String(d.title || '').trim()}`.trim() || 'Untitled card'; // the book tag beside it completes "MK 2A"
    return shortTitle(ctx.title(p));
  };
  const subtitle = (p: string) => String((ctx.data(p) || {}).alt_title || '');
  const scopeBooks = (): Book[] => booksInScope(ctx.books(), ctx.currentBook());

  // ---------- moving ----------
  function move(paths: string[], t: Target) {
    const from = paths.length ? bookOfPath(paths[0]) : undefined;
    if (!from) return;
    paths = paths.filter((p) => bookOfPath(p) === from);
    selected.clear();
    // Dropped on a character who is already in it: that only reorders, and the point of view stays.
    const setsPov = (p: string) => t.pov !== undefined && String(ctx.data(p)?.pov || '') !== t.pov && !(t.pov && charsIn(p).has(charKey(t.pov)));
    if (from !== t.book) return ctx.transfer(paths, from, t.book, t.index, { section: t.section, pov: paths.every(setsPov) ? t.pov : undefined }).then(() => render());
    const b = from;
    return ctx.runTask(async () => {
      const rels = paths.map((p) => b.rel(p));
      const story0 = b.story.slice();
      const sections0 = b.sections.map((x) => ({ ...x }));
      b.releaseSections(rels);
      // Where the target index lands once the moved items are taken out.
      let index = t.index;
      for (const r of rels) { const i = story0.indexOf(r); if (i >= 0 && i < index) index--; }
      b.story = story0.filter((r) => !rels.includes(r));
      const at = Math.max(0, Math.min(index, b.story.length));
      // Dropped at the very start of a section: it goes under that section's header.
      const sec = t.section;
      const headerAt = sec ? (sec.before === null ? b.story.length : b.story.indexOf(sec.before)) : -1;
      b.story.splice(at, 0, ...rels);
      if (sec && at === headerAt) sec.before = rels[0];
      const fields = new Map<string, Record<string, string>>();
      for (const p of paths) if (setsPov(p)) fields.set(p, { pov: t.pov! });
      try {
        await ctx.applyOrder(b, paths.length > 1 ? `Move ${paths.length} cards` : `Move ${cardTitle(paths[0])}`, { fields });
      } catch (err) {
        b.story = story0;
        b.sections.forEach((x, i) => { x.before = sections0[i]?.before ?? null; });
        render();
        throw err;
      }
      render();
    });
  }

  function newCard(b: Book, index: number, section?: Section, follows = false, same = false) {
    return ctx.addCard(b, index, { section, follows, same }).then(() => render());
  }
  /** A new card after this one: blank, or `same` to start with its point of view and date. */
  const after = (p: string, same = false) => { const b = bookOfPath(p); if (b) void newCard(b, b.paths.indexOf(p) + 1, undefined, true, same); };

  function deleteCard(path: string) {
    const b = bookOfPath(path);
    if (!b) return;
    return ctx.runTask(async () => {
      const s0 = b.story.slice();
      const sec0 = b.sections.map((x) => x.before);
      b.releaseSections([b.rel(path)]);
      b.story = b.story.filter((r) => r !== b.rel(path));
      try { await ctx.applyOrder(b, `Delete card ${cardTitle(path)}`, { deletes: [path] }); }
      catch (err) { b.story = s0; b.sections.forEach((x, i) => { x.before = sec0[i]; }); throw err; }
      render();
    });
  }

  // ---------- card editing (full size) ----------
  const saveTimers = new Map<string, number>();
  function editCard(path: string, key: string, value: string | string[]) {
    const b = bookOfPath(path);
    const info = b?.info.get(path);
    if (!b || !info) return;
    const { head, body } = splitFile(info.text);
    const h = new Header(head);
    let text: string;
    if (key === '__body') text = h.toString() + String(value);
    else { if (!h.set(key, value)) return; text = h.toString() + body; }
    if (ctx.stamp) { const hh = new Header(splitFile(text).head); if (hh.set('updated', ctx.stamp())) text = hh.toString() + splitFile(text).body; }
    info.text = text;
    info.data = splitFile(text).data;
    ctx.status('Unsaved changes', 'dirty');
    clearTimeout(saveTimers.get(path));
    saveTimers.set(path, window.setTimeout(() => { void ctx.saveCard(b, path, info.text); }, 1200));
    if (key === 'title' || key === 'status' || key === 'pov' || key === 'kind') refreshCard(path);
  }

  function refreshCard(path: string) {
    for (const old of root.querySelectorAll<HTMLElement>(`.card[data-path="${CSS.escape(path)}"]`)) {
      if (size === 'full') { // keep focus in the form: only update the header line
        const t = old.querySelector('.card-title');
        if (t) t.textContent = cardTitle(path);
      } else old.replaceWith(card(path, old.dataset.lane));
    }
  }

  // ---------- rendering ----------
  function card(path: string, lane = '') {
    const openKey = lane ? `${lane}|${path}` : path;
    const d = ctx.data(path) || {};
    const pov = String(d.pov || '');
    const color = leadColor(pov);
    const status = statusOf(path);
    const b0 = bookOfPath(path);
    const node = el('div', {
      className: `card card-${kindOf(path)}${isCard(path) ? ` kind-${cardKind(d)}` : ''} st-${status}${selected.has(path) ? ' selected' : ''}${open.has(openKey) ? ' open' : ''}${ctx.currentPath() === path ? ' current' : ''}`,
      draggable: true,
      'data-path': path,
      'data-lane': lane || undefined,
      style: washStyle(color) || undefined,
      title: subtitle(path) || String(d.summary || '') || undefined,
    });
    const twirl = el('button', { type: 'button', className: 'twirl', title: 'Show the summary', 'aria-expanded': String(open.has(openKey)) }, open.has(openKey) ? '▾' : '▸');
    twirl.onclick = (e) => { e.stopPropagation(); if (open.has(openKey)) open.delete(openKey); else open.add(openKey); render(); };
    const tag = b0 ? el('span', { className: 'book-tag', style: b0.color ? `background: ${b0.color}` : undefined, title: b0.name }, b0.abbr) : '';
    const titleText = el('span', { className: 'card-title' }, cardTitle(path));
    const more = el('button', { type: 'button', className: 'card-more', title: 'Move, open or change' }, '⋯');
    more.onclick = (e) => { e.stopPropagation(); menuFor = menuFor === path && menuLane === lane ? '' : path; menuLane = lane; armedDelete = ''; render(); };
    const line = el('div', { className: 'card-line' }, twirl, tag, titleText, more);
    node.append(line);
    const add = el('button', { type: 'button', className: 'card-add', title: 'Add a blank card after this' }, '+');
    add.onclick = (e) => { e.stopPropagation(); after(path); };
    const cont = el('button', { type: 'button', className: 'card-add card-continue', title: `Continue: add a card after this with the same point of view${pov ? ` (${pov})` : ''} and date` }, '↪');
    cont.onclick = (e) => { e.stopPropagation(); after(path, true); };
    node.append(el('div', { className: 'card-adds' }, add, cont));
    const sub = subtitle(path);
    const tags: HTMLElement[] = [];
    if (pov) tags.push(el('span', { className: 'tag pov' }, pov));
    const costar = String(d.costar || '');
    if (costar) tags.push(el('span', { className: 'tag pov costar', title: 'Co-star' }, `with ${costar}`));
    if (d.dates) tags.push(el('span', { className: 'tag', title: `Counts as ${softDate(d.dates, d.end_date)} on the timeline` }, softDate(d.dates, d.end_date)));
    for (const s of ['subplots', 'context'].flatMap((k) => (Array.isArray(d[k]) ? d[k] as unknown[] : []))) tags.push(el('span', { className: 'tag sub' }, String(s).replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1')));
    tags.push(el('span', { className: `tag status st-${status}` }, isCard(path) ? `${cardKind(d)} · ${status}` : `chapter · ${status}`));

    if (size === 'list') {
      // One row: label and title, blurb, point of view, date, status.
      line.insertBefore(el('span', { className: 'list-meta' },
        el('em', { className: 'list-blurb' }, sub || String(d.summary || '')),
        el('span', { className: 'list-pov' }, pov, costar ? el('span', { className: 'list-costar' }, pov ? ` · ${costar}` : costar) : ''),
        el('span', { className: 'list-date', title: d.dates ? `Counts as ${softDate(d.dates, d.end_date)} on the timeline` : '' }, d.dates ? (softDate(d.dates, d.end_date)) : ''),
        el('span', { className: `tag status st-${status}` }, isCard(path) ? cardKind(d) : status)), more);
      if (open.has(openKey)) node.append(el('div', { className: 'card-body' }, el('p', {}, String(d.summary || 'No summary yet.')), el('div', { className: 'tags' }, ...tags)));
    } else if (size === 'headline') {
      if (open.has(openKey)) node.append(el('div', { className: 'card-body' }, sub ? el('em', {}, sub) : '', el('p', {}, String(d.summary || 'No summary yet.')), el('div', { className: 'tags' }, ...tags)));
    } else if (size === 'index') {
      node.append(el('div', { className: 'card-body' }, sub ? el('em', {}, sub) : '', el('p', { className: 'clip' }, String(d.summary || '')), el('div', { className: 'tags' }, ...tags)));
    } else {
      node.append(fullBody(path, d, tags));
    }
    if (menuFor === path && menuLane === lane) node.append(menu(path));

    node.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, button, .card-menu')) return;
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        if (selected.has(path)) selected.delete(path); else selected.add(path);
        render();
        return;
      }
      // A plain click shows its details in the side panel.
      root.querySelectorAll('.card.current').forEach((n) => n.classList.remove('current'));
      root.querySelectorAll(`.card[data-path="${CSS.escape(path)}"]`).forEach((n) => n.classList.add('current'));
      ctx.showChapter(path);
    });
    node.addEventListener('dblclick', (e) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, button')) return;
      ctx.openChapter(path);
    });
    node.addEventListener('dragstart', (e) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) { e.preventDefault(); return; }
      draggingScrap = null;
      dragging = selected.has(path) ? orderSelected() : [path];
      e.dataTransfer?.setData('text/plain', dragging.join('\n'));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      requestAnimationFrame(() => { for (const p of dragging) root.querySelectorAll(`.card[data-path="${CSS.escape(p)}"]`).forEach((n) => n.classList.add('dragging')); });
    });
    node.addEventListener('dragend', () => { dragging = []; clearDrop(); root.querySelectorAll('.dragging').forEach((n) => n.classList.remove('dragging')); });
    return node;
  }

  function fullBody(path: string, d: Record<string, unknown>, tags: HTMLElement[]) {
    const wrap = el('div', { className: 'card-body full' });
    if (!isCard(path)) {
      const sub = subtitle(path);
      if (sub) wrap.append(el('em', {}, sub));
      wrap.append(el('p', {}, String(d.summary || 'No summary yet. Add one in the chapter panel.')), el('div', { className: 'tags' }, ...tags), stamps(d));
      const openBtn = el('button', { type: 'button', className: 'button' }, 'Open chapter');
      openBtn.onclick = () => ctx.openChapter(path);
      wrap.append(openBtn);
      return wrap;
    }
    const b = bookOfPath(path);
    const body = b?.info.get(path) ? splitFile(b.info.get(path)!.text).body : '';
    const input = (key: string, label: string, value: string, placeholder = '', list = '') => {
      const i = el('input', { value, placeholder, className: key === 'title' ? 'card-title-input' : '' });
      if (list) i.setAttribute('list', list);
      setBox(i, (v) => editCard(path, key, v));
      return el('label', {}, label, i);
    };
    const area = (key: string, label: string, value: string, rows: number, placeholder = '') => {
      const t = el('textarea', { value, rows, placeholder });
      t.addEventListener('input', () => editCard(path, key, t.value));
      return el('label', {}, label, t);
    };
    const status = el('select', {});
    for (const s of ['idea', 'planned']) status.append(el('option', { value: s }, s[0].toUpperCase() + s.slice(1)));
    status.value = String(d.status || 'idea') === 'planned' ? 'planned' : 'idea';
    status.onchange = () => editCard(path, 'status', status.value);
    wrap.append(
      input('title', 'Title', String(d.title || ''), 'One line'),
      area('summary', 'Summary', String(d.summary || ''), 3, 'A short paragraph'),
      el('div', { className: 'row' },
        input('pov', 'Point of view', String(d.pov || ''), '', 'board-pov'),
        withPicker(input('dates', 'Date', String(d.dates || ''), '12 Sep 1911 or Spring 1911')),
        el('label', {}, 'Status', status)),
      el('div', { className: 'row' }, input('costar', 'Co-star', String(d.costar || ''), '', 'board-pov')),
      area('__body', 'Notes and details', body, 6, 'As much as you like'),
      stamps(d),
    );
    if (isCard(path)) {
      const mk = el('button', { type: 'button', className: 'button' }, 'Make it a chapter');
      mk.onclick = () => void ctx.convert(path, true).then(() => render());
      wrap.append(mk);
    }
    return wrap;
  }

  const withPicker = (label: HTMLElement) => { const i = label.querySelector('input'); if (i) attachDatePicker(i); return label; };
  /** Created and last-edited dates, at the foot of a full card. */
  function stamps(d: Record<string, unknown>) {
    const day = (v: unknown) => { const t = String(v || '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return ''; const [y, m, dd] = t.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
    const c = day(d.created);
    const u = day(d.updated);
    return el('p', { className: 'card-stamps' }, c ? `Created ${c}` : '', c && u ? ' · ' : '', u ? `Last edited ${u}` : '');
  }

  // ---------- bulk grid: every item in view, one row each, every cell editable ----------
  function bulkGrid(list: Book[]) {
    const table = el('table', { className: 'board-grid' });
    const cols: [string, string][] = [['title', 'Title'], ['alt_title', 'Blurb'], ['pov', 'Point of view'], ['costar', 'Co-star'], ['dates', 'Date'], ['end_date', 'End date'], ['status', 'Status']];
    table.append(el('thead', {}, el('tr', {}, el('th', {}, ''), ...cols.map(([, l]) => el('th', {}, l)))));
    const body = el('tbody');
    for (const b of list) {
      if (list.length > 1) body.append(el('tr', { className: 'grid-book' }, el('th', { colSpan: cols.length + 1, style: b.color ? `--book: ${b.color}` : undefined }, `${b.abbr} · ${b.name}`)));
      for (const p of b.paths) {
        const d = ctx.data(p) || {};
        const tr = el('tr', { className: `grid-row ${isCard(p) ? 'is-card' : 'is-chapter'}${ctx.currentPath() === p ? ' current' : ''}` });
        const lab0 = el('button', { type: 'button', className: 'link grid-label', title: 'Show it in the Card panel' }, lab.get(p) || '');
        lab0.onclick = () => ctx.showChapter(p);
        tr.append(el('td', {}, lab0));
        for (const [k] of cols) {
          const auto = k === 'title' && !isCard(p) && d.auto_title !== false;
          const v = k === 'title' && !isCard(p) ? ctx.title(p) : String(d[k] ?? '');
          const input = el('input', { value: v, disabled: auto || !b.info.get(p), title: auto ? 'Chapter titles are made from the number and point of view' : '' });
          if (k === 'pov' || k === 'costar') input.setAttribute('list', 'board-pov');
          setBox(input, (v) => editCard(p, k, v));
          tr.append(el('td', {}, input));
        }
        body.append(tr);
      }
    }
    table.append(body);
    return el('div', { className: 'grid-wrap' }, el('p', { className: 'quiet' }, 'Click a box to change it; Enter saves it (Escape puts it back). Chapter titles are made from the number and point of view, so they are greyed out.'), table);
  }

  function menu(path: string) {
    const b = bookOfPath(path)!;
    const m = el('div', { className: 'card-menu' });
    const item = (label: string, run: () => void) => { const bt = el('button', { type: 'button', className: 'menu-item' }, label); bt.onclick = () => { menuFor = ''; run(); }; m.append(bt); };
    const many = () => (selected.has(path) ? orderSelected().filter((p) => bookOfPath(p) === b) : [path]);
    item('Open in the editor', () => ctx.openChapter(path));
    item('Add a blank card after this', () => after(path));
    item('Continue: add a card with the same POV and date', () => after(path, true));
    if (isCard(path)) item('Make it a chapter', () => void ctx.convert(path, true).then(() => render()));
    else item('Make it a plan card (out of the chapter count)', () => void ctx.convert(path, false).then(() => render()));
    item('Scrap it (keeps it in Scraps)', () => void ctx.scrapItems(b, many()).then(() => render()));
    if (isCard(path)) {
      // A card with any writing in it takes a typed "delete" to remove.
      const info = b.info.get(path);
      const hasText = !!String((ctx.data(path) || {}).summary || '').trim() || !!(info && splitFile(info.text).body.trim());
      if (armedDelete === path && hasText) {
        const box = el('input', { type: 'text', placeholder: 'type delete', className: 'pos confirm-box', autocomplete: 'off' });
        const go2 = el('button', { type: 'button', className: 'danger', disabled: true }, 'Delete');
        box.oninput = () => { go2.disabled = box.value.trim().toLowerCase() !== 'delete'; };
        go2.onclick = () => { menuFor = ''; armedDelete = ''; void deleteCard(path); };
        m.append(el('div', { className: 'menu-row confirm-row' }, el('span', {}, 'This card has writing in it. Type “delete” to remove it for good:'), box, go2));
        setTimeout(() => box.focus(), 0);
      } else {
        const bt = el('button', { type: 'button', className: 'menu-item' }, armedDelete === path ? 'Click again to delete this empty card' : 'Delete card');
        bt.onclick = () => { if (armedDelete === path) { menuFor = ''; armedDelete = ''; void deleteCard(path); } else { armedDelete = path; render(); } };
        m.append(bt);
      }
    }
    m.addEventListener('click', (e) => e.stopPropagation());
    return m;
  }

  function orderSelected() {
    const all = scopeBooks().flatMap((b) => b.paths);
    return all.filter((p) => selected.has(p));
  }

  const dropAfter = (e: DragEvent, r: DOMRect) => (size === 'full' || size === 'list' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2);

  // A drop zone: items in it, where a drop lands, and a ghost "Add card" at the end.
  function zone(b: Book, paths: string[], target: (index: number) => Target, endIndex: number, lane?: Lane) {
    const z = el('div', { className: `zone story size-${size}${paths.length ? '' : ' empty'}` });
    const indexOf = (p: string) => b.paths.indexOf(p);
    for (const p of paths) z.append(card(p, lane?.key));
    const ghost = el('button', { type: 'button', className: 'card ghost-card', title: 'Add a card here' }, '+ Add card');
    ghost.onclick = () => { const t = target(endIndex); void newCard(t.book, t.index, t.section); };
    if (!lane || lane.level === 'pov') z.append(ghost); // the long list of other characters stays free of Add buttons
    z.addEventListener('dragover', (e) => {
      if (!dragging.length && !draggingScrap) return;
      e.preventDefault();
      clearDrop();
      const over = (e.target as HTMLElement).closest('.card:not(.ghost-card)') as HTMLElement | null;
      if (over && z.contains(over)) over.classList.add(dropAfter(e, over.getBoundingClientRect()) ? 'drop-after' : 'drop-before');
      else z.classList.add('drop-end');
    });
    z.addEventListener('dragleave', (e) => { if (!z.contains(e.relatedTarget as Node)) clearDrop(); });
    z.addEventListener('drop', (e) => {
      e.preventDefault();
      const over = (e.target as HTMLElement).closest('.card:not(.ghost-card)') as HTMLElement | null;
      let index = endIndex;
      if (over && z.contains(over)) index = indexOf(over.dataset.path!) + (dropAfter(e, over.getBoundingClientRect()) ? 1 : 0);
      const moving = dragging.slice();
      const scrap = draggingScrap;
      clearDrop();
      dragging = [];
      draggingScrap = null;
      const t = target(index);
      if (scrap) { void ctx.restoreScrap(t.book, scrap, t.index, t.section).then(() => render()); return; }
      if (moving.length) void move(moving, t);
    });
    return z;
  }

  function clearDrop() { root.querySelectorAll('.drop-before, .drop-after, .drop-end').forEach((n) => n.classList.remove('drop-before', 'drop-after', 'drop-end')); }

  function setSize(s: Size) { size = s; localStorage.setItem('board-size', s); }

  // ---------- by character ----------
  const characters = () => ctx.entries().filter((e) => e.folder === 'characters');
  const nameOf = (v: unknown) => linkLabel(String(v || '')).trim();
  /** One key per character, however the name is written; a name with no codex entry keeps its own. */
  const charKey = (ref: string) => resolveRef(characters(), ref)?.id || `name:${nameOf(ref).toLowerCase()}`;
  let castSig = '';
  let matcher: Matcher | null = null;
  const castCache = new Map<string, { text: string; ids: string[] }>();
  /** Checked once per drawing: a renamed or new entry means looking through the text again. */
  function freshMatcher() {
    const sig = JSON.stringify(ctx.entries().map((e) => [e.id, e.name, e.aliases, e.exclude, e.track, e.match_case]));
    if (sig !== castSig || !matcher) { castSig = sig; matcher = new Matcher(ctx.entries()); castCache.clear(); }
    return matcher;
  }
  function castOf(path: string): string[] {
    const chars = characters();
    // Nothing written yet: the blurb and summary say who is in it.
    const d = ctx.data(path) || {};
    const body = ctx.body(path);
    const text = body.trim() ? body : `${String(d.alt_title || '')}\n${String(d.summary || '')}`;
    const hit = castCache.get(path);
    if (hit && hit.text === text) return hit.ids;
    const known = new Set(chars.map((e) => e.id));
    const ids = [...new Set((matcher || freshMatcher()).find(text).map((h) => h.entry.id))].filter((id) => known.has(id));
    castCache.set(path, { text, ids });
    return ids;
  }
  /** Everyone in an item: point of view and co-star, and unless those are all that count, everyone named in it or linked by hand. */
  function charsIn(path: string): Map<string, string> {
    const chars = characters();
    const out = new Map<string, string>(); // key to name
    const put = (ref: unknown, onlyKnown = false) => {
      const name = nameOf(ref);
      if (!name) return;
      const e = resolveRef(chars, String(ref));
      if (e) out.set(e.id, e.name); else if (!onlyKnown) out.set(`name:${name.toLowerCase()}`, name);
    };
    const d = ctx.data(path) || {};
    put(d.pov);
    put(d.costar);
    if (leadsOnly) return out;
    const byId = new Map(chars.map((e) => [e.id, e.name]));
    for (const id of castOf(path)) out.set(id, byId.get(id)!);
    if (Array.isArray(d.context)) for (const c of d.context) put(c, true);
    return out;
  }
  // POV characters first (the book's leads, then the rest), then secondary, tertiary and incidental, each A to Z.
  function lanesOf(b: Book, multi: boolean): { lanes: Lane[]; none: string[] } {
    freshMatcher();
    const chars = characters();
    const leads = (b.leads.length ? b.leads : primaries(ctx.entries()).map((e) => e.name)).map((n) => ({ key: charKey(n), name: resolveRef(chars, n)?.name || nameOf(n) }));
    const leadAt = new Map(leads.map((l, i) => [l.key, i]));
    const povs = new Set(scopeBooks().flatMap((x) => x.paths).map((p) => ctx.data(p)?.pov).filter((v) => nameOf(v)).map((v) => charKey(String(v))));
    const levelOf = (key: string): Level => {
      const e = chars.find((x) => x.id === key);
      if (leadAt.has(key) || povs.has(key) || (e && roleOf(e) === 'primary')) return 'pov';
      return e ? roleOf(e) as Level : 'secondary';
    };
    const all = new Map<string, Lane>();
    const lane = (key: string, name: string) => { let l = all.get(key); if (!l) all.set(key, l = { key, name, level: levelOf(key), paths: [] }); return l; };
    if (!multi) for (const l of leads) lane(l.key, l.name);
    const none: string[] = [];
    for (const p of b.paths.filter(shown)) {
      for (const [key, name] of charsIn(p)) lane(key, name).paths.push(p);
      if (!nameOf(ctx.data(p)?.pov)) none.push(p);
    }
    const rank = (l: Lane) => LEVELS.findIndex(([id]) => id === l.level);
    const lanes = [...all.values()].filter((l) => levels.has(l.level))
      .sort((x, y) => rank(x) - rank(y) || (leadAt.get(x.key) ?? 999) - (leadAt.get(y.key) ?? 999) || x.name.localeCompare(y.name));
    return { lanes, none };
  }
  /** The checkboxes above the By character view. */
  function levelBar() {
    const box = (label: string, title: string, on: boolean, set: (v: boolean) => void) => {
      const i = el('input', { type: 'checkbox', checked: on });
      i.onchange = () => { set(i.checked); render(); };
      return el('label', { title }, i, label);
    };
    const bar = el('div', { className: 'board-levels', role: 'group', 'aria-label': 'Characters to show' }, el('span', { className: 'lens-label' }, 'Show:'));
    for (const [id, label] of LEVELS) bar.append(box(label, id === 'pov' ? 'Primary characters, and anyone who has a point-of-view chapter or card' : `${label} characters`, levels.has(id), (v) => {
      if (v) levels.add(id); else levels.delete(id);
      localStorage.setItem('board-levels', JSON.stringify([...levels]));
    }));
    bar.append(el('span', { className: 'levels-gap' }), box('POV / Co-star only', 'List a character only where they are the point of view or the co-star, not where they are just mentioned', leadsOnly, (v) => {
      leadsOnly = v;
      localStorage.setItem('board-leads-only', v ? '1' : '0');
    }));
    return bar;
  }

  // One book's items: by section (with its headers) or by character.
  function bookBody(b: Book, multi: boolean) {
    const box = el('div', { className: 'book-body' });
    const storyIdx = (p: string) => b.paths.indexOf(p);
    if (group === 'sections') {
      const runs: { section?: Section; paths: string[] }[] = [{ paths: [] }];
      for (const x of b.outline()) {
        if (x.kind === 'section') runs.push({ section: x.section, paths: [] });
        else runs.at(-1)!.paths.push(`${b.folder}/${x.rel}`);
      }
      if (runs.length > 1 && !runs[0].paths.length) runs.shift();
      for (const r of runs) {
        const vis = r.paths.filter(shown);
        if (r.section || runs.length > 1) box.append(el('h3', { className: 'part-head' }, r.section?.name || 'Before the first section', el('small', {}, ` ${vis.length}`)));
        const sec = r.section;
        const end = r.paths.length ? storyIdx(r.paths.at(-1)!) + 1 : sec ? (sec.before === null ? b.story.length : b.story.indexOf(sec.before)) : b.story.length;
        box.append(zone(b, vis, (index) => ({ book: b, index, section: sec }), end));
      }
    } else {
      const { lanes, none } = lanesOf(b, multi);
      const add = (lane: Lane, note: string) => {
        const color = lane.name ? leadColor(lane.name) : '';
        box.append(el('h3', { className: 'part-head lane-head', style: color ? `--lead: ${color}` : undefined }, lane.name || 'No point of view', el('small', {}, ` ${lane.paths.length}${note ? ` · ${note}` : ''}`)));
        const end = lane.paths.length ? storyIdx(lane.paths.at(-1)!) + 1 : b.story.length;
        box.append(zone(b, lane.paths, (index) => ({ book: b, index, pov: lane.name }), end, lane));
      };
      for (const lane of lanes) add(lane, lane.level === 'pov' ? '' : lane.level);
      if (none.length) add({ key: 'none', name: '', level: 'pov', paths: none }, '');
      if (!lanes.length && !none.length) box.append(el('p', { className: 'quiet' }, 'No characters to show. Tick more levels above.'));
    }
    if (!multi) return box;
    // In Series view each book gets a colored strip down its left side.
    const strip = el('div', { className: 'book-strip', style: b.color ? `background: ${b.color}` : undefined, title: b.name },
      el('span', {}, b.story.length ? `${b.abbr} · ${b.name}` : b.abbr));
    return el('section', { className: 'book-block' }, strip, box);
  }

  // Redrawing keeps the board where it was scrolled to (opening a ⋯ menu must not jump to the top).
  function render() {
    const y = root.querySelector('.board-story')?.scrollTop || 0;
    draw();
    const story = root.querySelector('.board-story');
    if (story && y) story.scrollTop = y;
  }
  function draw() {
    const b = book();
    root.replaceChildren();
    if (!b) { root.append(el('p', { className: 'quiet' }, 'No books yet.')); return; }
    const list = scopeBooks();
    lab = new Map();
    for (const x of list) for (const [k, v] of labels(x, ctx.data)) lab.set(k, v);

    // Toolbar
    const seg = (name: string, options: [string, string][], value: string, set: (v: string) => void) => {
      const g = el('div', { className: 'seg', role: 'group', 'aria-label': name });
      for (const [v, label] of options) {
        const bt = el('button', { type: 'button', 'aria-pressed': String(v === value) }, label);
        bt.onclick = () => { set(v); render(); };
        g.append(bt);
      }
      return g;
    };
    const add = el('button', { type: 'button', className: 'tool' }, '+ New card');
    add.onclick = () => void newCard(b, b.story.length);
    const items = list.flatMap((x) => x.paths);
    const chapters = items.filter((p) => !isCard(p)).length;
    const count = el('span', { className: 'quiet' }, `${chapters} chapters · ${items.length - chapters} cards${selected.size ? ` · ${selected.size} selected` : ''}`);
    root.append(el('div', { className: 'board-bar' },
      scopeControl(ctx.books(), ctx.currentBook()),
      seg('Group', [['sections', 'By section'], ['characters', 'By character']], group, (v) => { group = v as Group; localStorage.setItem('board-group', v); }),
      seg('Size', [['list', 'List'], ['headline', 'Mini cards'], ['index', 'Index cards'], ['full', 'Full cards'], ['grid', 'Bulk grid']], size, (v) => setSize(v as Size)),
      add, count));
    if (group === 'characters' && size !== 'grid') root.append(levelBar());
    const povList = el('datalist', { id: 'board-pov' });
    for (const e of ctx.entries().filter((x) => x.folder === 'characters')) povList.append(el('option', { value: e.name }));
    root.append(povList);

    const main = el('div', { className: 'board-story' });
    const multi = currentScope() !== 'book';
    if (size === 'grid') main.append(bulkGrid(list));
    else for (const x of list) main.append(bookBody(x, multi));
    root.append(el('div', { className: 'board-body' }, main));
  }

  root.addEventListener('click', (e) => {
    if (menuFor && !(e.target as HTMLElement).closest('.card-menu, .card-more')) { menuFor = ''; render(); }
  });

  return {
    render,
    show(_folder?: string) { render(); },
    get folder() { return book()?.folder || ''; },
    /** The side panel's Scraps: a scrap dragged from there into the board. */
    dragScrap(s: Scrap | null) { draggingScrap = s; if (s) dragging = []; else clearDrop(); },
    /** The side panel's Scraps: items dropped there from the board, handed over once. */
    takeDragged() { const d = dragging.slice(); dragging = []; clearDrop(); return d; },
    isDragging() { return dragging.length > 0; },
  };
}

export type Board = ReturnType<typeof createBoard>;
export { isPrologue };
