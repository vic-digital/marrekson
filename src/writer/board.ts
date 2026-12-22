// Planning board: books as cards and chapters in story order, one book or a whole series.
// Chapters count in the chapter numbers; plan cards (possible scenes) and lore cards (off the page) sit between
// them with labels such as "EC 12A" worked out from where they are. Scraps sit on the right: drag an item there
// to scrap it, or drag a scrap into any book.
import { shortTitle } from './project';
import { setBox } from './setbox';
import { isPrologue, labels, cardKind, type Book, type Section } from './book';
import { scope as currentScope, scopeBook, scopeBooks as booksInScope, scopeControl } from './scope';
import { washStyle } from './wash';
import { primaries } from './groups';
import { Header, splitFile } from './frontmatter';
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
  addCard: (book: Book, index: number, opts?: { section?: Section; follows?: boolean }) => Promise<void>;
  /** Makes a card count as a chapter, or turns a chapter back into a plan card. */
  convert: (path: string, toChapter: boolean) => Promise<void>;
  /** Plans or Lore were shown or hidden, so the chapter list redraws too. */
  filtersChanged: () => void;
}

type Size = 'list' | 'headline' | 'index' | 'full' | 'grid';
type Group = 'sections' | 'characters';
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
  const selected = new Set<string>();
  const open = new Set<string>();
  let dragging: string[] = [];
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
  const leadColor = (pov: string) => {
    const e = ctx.entries().find((x) => x.folder === 'characters' && x.name === pov);
    return e?.color || '';
  };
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
    if (from !== t.book) return ctx.transfer(paths, from, t.book, t.index, { section: t.section, pov: t.pov }).then(() => render());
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
      for (const p of paths) if (t.pov !== undefined && String(ctx.data(p)?.pov || '') !== t.pov) fields.set(p, { pov: t.pov });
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

  function newCard(b: Book, index: number, section?: Section, follows = false) {
    return ctx.addCard(b, index, { section, follows }).then(() => render());
  }
  const after = (p: string) => { const b = bookOfPath(p); if (b) void newCard(b, b.paths.indexOf(p) + 1, undefined, true); };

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
    const old = root.querySelector(`.card[data-path="${CSS.escape(path)}"]`);
    if (!old) return;
    if (size === 'full') { // keep focus in the form: only update the header line
      const t = old.querySelector('.card-title');
      if (t) t.textContent = cardTitle(path);
      return;
    }
    old.replaceWith(card(path));
  }

  // ---------- rendering ----------
  function card(path: string) {
    const d = ctx.data(path) || {};
    const pov = String(d.pov || '');
    const color = leadColor(pov);
    const status = statusOf(path);
    const b0 = bookOfPath(path);
    const node = el('div', {
      className: `card card-${kindOf(path)}${isCard(path) ? ` kind-${cardKind(d)}` : ''} st-${status}${selected.has(path) ? ' selected' : ''}${open.has(path) ? ' open' : ''}${ctx.currentPath() === path ? ' current' : ''}`,
      draggable: true,
      'data-path': path,
      style: color && !isCard(path) ? washStyle(color) : color ? `--lead: ${color}` : undefined,
      title: subtitle(path) || String(d.summary || '') || undefined,
    });
    const twirl = el('button', { type: 'button', className: 'twirl', title: 'Show the summary', 'aria-expanded': String(open.has(path)) }, open.has(path) ? '▾' : '▸');
    twirl.onclick = (e) => { e.stopPropagation(); if (open.has(path)) open.delete(path); else open.add(path); render(); };
    const tag = b0 ? el('span', { className: 'book-tag', style: b0.color ? `background: ${b0.color}` : undefined, title: b0.name }, b0.abbr) : '';
    const titleText = el('span', { className: 'card-title' }, cardTitle(path));
    const more = el('button', { type: 'button', className: 'card-more', title: 'Move, open or change' }, '⋯');
    more.onclick = (e) => { e.stopPropagation(); menuFor = menuFor === path ? '' : path; armedDelete = ''; render(); };
    const line = el('div', { className: 'card-line' }, twirl, tag, titleText, more);
    node.append(line);
    const add = el('button', { type: 'button', className: 'card-add', title: 'Add a card after this' }, '+');
    add.onclick = (e) => { e.stopPropagation(); after(path); };
    node.append(add);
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
      if (open.has(path)) node.append(el('div', { className: 'card-body' }, el('p', {}, String(d.summary || 'No summary yet.')), el('div', { className: 'tags' }, ...tags)));
    } else if (size === 'headline') {
      if (open.has(path)) node.append(el('div', { className: 'card-body' }, sub ? el('em', {}, sub) : '', el('p', {}, String(d.summary || 'No summary yet.')), el('div', { className: 'tags' }, ...tags)));
    } else if (size === 'index') {
      node.append(el('div', { className: 'card-body' }, sub ? el('em', {}, sub) : '', el('p', { className: 'clip' }, String(d.summary || '')), el('div', { className: 'tags' }, ...tags)));
    } else {
      node.append(fullBody(path, d, tags));
    }
    if (menuFor === path) node.append(menu(path));

    node.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, button, .card-menu')) return;
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        if (selected.has(path)) selected.delete(path); else selected.add(path);
        render();
        return;
      }
      // A plain click shows its details in the side panel.
      root.querySelectorAll('.card.current').forEach((n) => n.classList.remove('current'));
      node.classList.add('current');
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
      requestAnimationFrame(() => { for (const p of dragging) root.querySelector(`.card[data-path="${CSS.escape(p)}"]`)?.classList.add('dragging'); });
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
    item('Add a card after this', () => after(path));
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
  function zone(b: Book, paths: string[], target: (index: number) => Target, endIndex: number) {
    const z = el('div', { className: `zone story size-${size}${paths.length ? '' : ' empty'}` });
    const indexOf = (p: string) => b.paths.indexOf(p);
    for (const p of paths) z.append(card(p));
    const ghost = el('button', { type: 'button', className: 'card ghost-card', title: 'Add a card here' }, '+ Add card');
    ghost.onclick = () => { const t = target(endIndex); void newCard(t.book, t.index, t.section); };
    z.append(ghost);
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

  // One book's items: by section (with its headers) or by point of view.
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
      // One lane per lead (the book's leads first), each in story order.
      const leads = b.leads.length ? b.leads : primaries(ctx.entries()).map((e) => e.name);
      const lanes = new Map<string, string[]>(leads.map((l) => [l, []]));
      const other: string[] = [];
      for (const p of b.paths.filter(shown)) {
        const pov = String(ctx.data(p)?.pov || '');
        if (pov) { if (!lanes.has(pov)) lanes.set(pov, []); lanes.get(pov)!.push(p); } else other.push(p);
      }
      if (other.length) lanes.set('', other);
      for (const [pov, paths] of lanes) {
        if (multi && !paths.length) continue;
        const color = leadColor(pov);
        box.append(el('h3', { className: 'part-head lane-head', style: color ? `--lead: ${color}` : undefined }, pov || 'No point of view', el('small', {}, ` ${paths.length}`)));
        const end = paths.length ? storyIdx(paths.at(-1)!) + 1 : b.story.length;
        box.append(zone(b, paths, (index) => ({ book: b, index, pov }), end));
      }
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
