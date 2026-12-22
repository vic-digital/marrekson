// Bulk edit: codex entries in a spreadsheet-style grid. Every cell saves on its own a moment after
// it changes, so the writer confirms before the grid opens.
import { wikiLink } from './frontmatter';
import { ROLES, roleOf, primaries, ownerOf, isUnderRole } from './groups';
import { folderOrder, pluralLabel } from './settings';
import type { Entry } from './types';

export interface GridContext {
  entries: () => Entry[];
  /** The look the editor gives an entry, for the color dot beside its name. */
  look: (e: Entry) => Entry;
  /** Writes header fields to the entry's file. `facts` are fields the app keeps under facts. */
  save: (e: Entry, changes: Record<string, string | string[] | boolean>, facts: Record<string, string>) => Promise<Entry>;
  close: () => void;
}

type Changes = Record<string, string | string[] | boolean>;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role' || k.startsWith('data-') || k.startsWith('aria-')) { if (v !== undefined && v !== false && v !== '') node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}

export function createGrid(root: HTMLElement, ctx: GridContext) {
  let folder = 'characters';
  let filter = '';
  // Pending changes per entry, merged until the short wait is over, then saved one entry at a time.
  const pending = new Map<string, { changes: Changes; facts: Record<string, string> }>();
  const timers = new Map<string, number>();
  const status = new Map<string, HTMLElement>();
  let chain: Promise<unknown> = Promise.resolve();

  const byId = () => new Map(ctx.entries().map((e) => [e.id, e]));

  function queue(e: Entry, changes: Changes, facts: Record<string, string> = {}) {
    const p = pending.get(e.id) || { changes: {}, facts: {} };
    Object.assign(p.changes, changes);
    Object.assign(p.facts, facts);
    pending.set(e.id, p);
    mark(e.id, 'waiting', '…');
    clearTimeout(timers.get(e.id));
    timers.set(e.id, window.setTimeout(() => flush(e.id), 700));
  }

  function flush(id: string) {
    const p = pending.get(id);
    if (!p) return chain;
    pending.delete(id);
    timers.delete(id);
    chain = chain.then(async () => {
      const e = byId().get(id);
      if (!e) return;
      mark(id, 'saving', 'Saving…');
      try {
        await ctx.save(e, p.changes, p.facts);
        mark(id, 'saved', '✓ Saved');
      } catch (err) {
        mark(id, 'error', err instanceof Error && err.message ? err.message : 'Not saved');
      }
    });
    return chain;
  }

  function mark(id: string, kind: string, text: string) {
    const s = status.get(id);
    if (!s) return;
    s.dataset.kind = kind;
    s.textContent = text;
    s.title = text;
  }

  /** Saves anything still waiting, then closes. */
  async function done() {
    for (const id of [...pending.keys()]) { clearTimeout(timers.get(id)); void flush(id); }
    await chain;
    ctx.close();
  }

  function colorCell(value: string, onSet: (v: string) => void, label: string) {
    const input = el('input', { type: 'color', value: value || '#888888', className: 'grid-color', title: label, 'aria-label': label });
    const wrap = el('span', { className: `grid-color-wrap${value ? '' : ' empty'}` }, input);
    const clear = el('button', { type: 'button', className: 'grid-clear', title: `No ${label.toLowerCase()}`, 'aria-label': `No ${label.toLowerCase()}` }, '✕');
    clear.hidden = !value;
    input.onchange = () => { wrap.classList.remove('empty'); clear.hidden = false; onSet(input.value); };
    clear.onclick = () => { wrap.classList.add('empty'); clear.hidden = true; onSet(''); };
    return el('td', { className: 'grid-colorcell' }, wrap, clear);
  }

  function render() {
    status.clear();
    const all = ctx.entries();
    const isChar = folder === 'characters';
    const folders = [...new Set([...folderOrder(), ...all.map((e) => e.folder)])].filter((f) => all.some((e) => e.folder === f));
    const pick = el('select', { className: 'family-pick', 'aria-label': 'Which entries' });
    for (const f of folders) pick.append(el('option', { value: f, selected: f === folder }, pluralLabel(f)));
    pick.onchange = () => { folder = pick.value; render(); };
    const search = el('input', { type: 'search', className: 'grid-filter', placeholder: 'Filter by name', value: filter });
    search.oninput = () => { filter = search.value; paintRows(); search.focus(); };
    const close = el('button', { type: 'button', className: 'tool primary' }, 'Done');
    close.onclick = () => void done();
    const bar = el('div', { className: 'board-bar grid-bar' },
      el('strong', {}, 'Bulk edit'), pick, search,
      el('span', { className: 'quiet' }, 'Every change saves by itself a moment later.'), el('span', { className: 'grid-spacer' }), close);

    const head = el('tr', {}, el('th', {}, 'Name'));
    if (isChar) head.append(el('th', {}, 'Role'));
    else head.append(el('th', {}, 'Secondary'));
    head.append(el('th', {}, 'Secondary to'), el('th', {}, 'Color'), el('th', {}, 'Highlight'), el('th', {}, 'Summary'), el('th', { className: 'grid-status-h' }, ''));
    const tbody = el('tbody');
    const table = el('table', { className: 'grid-table' }, el('thead', {}, head), tbody);

    const paintRows = () => {
      tbody.replaceChildren();
      status.clear();
      const list = ctx.entries().filter((e) => e.folder === folder && (!filter || e.name.toLowerCase().includes(filter.toLowerCase())))
        .sort((a, b) => a.name.localeCompare(b.name));
      const prim = primaries(ctx.entries());
      for (const e of list) tbody.append(row(e, isChar, prim));
      if (!list.length) tbody.append(el('tr', {}, el('td', { colSpan: 9, className: 'quiet' }, 'Nothing matches.')));
    };

    root.replaceChildren(bar, el('div', { className: 'grid-scroll' }, table));
    paintRows();
  }

  function row(e: Entry, isChar: boolean, prim: Entry[]) {
    const tr = el('tr');
    const look = ctx.look(e);
    const dot = el('span', { className: `dot cx-bg-${e.folder}`, style: look.color ? `background: ${look.color}` : '' });
    tr.append(el('td', {}, el('span', { className: 'grid-name' }, dot, el('span', {}, e.name))));

    // Secondary to: only for entries that can sit under a primary.
    const owner = ownerOf(ctx.entries(), { ...e, secondary: true, role: isUnderRole(roleOf(e)) ? roleOf(e) : 'secondary' });
    const sel = el('select', { className: 'grid-owner', 'aria-label': `${e.name}: secondary to` });
    sel.append(el('option', { value: '' }, '—'));
    for (const p of prim.filter((p) => p.id !== e.id)) sel.append(el('option', { value: p.id, selected: owner?.id === p.id }, p.name));
    const canOwn = () => (isChar ? isUnderRole(currentRole) : secBox.checked);
    sel.onchange = () => {
      const p = prim.find((x) => x.id === sel.value);
      queue(e, { secondary_to: p ? wikiLink(p.path, p.name) : '' });
    };

    let currentRole = roleOf(e) || 'secondary';
    const secBox = el('input', { type: 'checkbox', checked: !!e.secondary, 'aria-label': `${e.name}: secondary` });
    if (isChar) {
      // One role at a time, shown as checkboxes for a quick click.
      const roleCell = el('td', { className: 'grid-role' });
      const boxes: HTMLInputElement[] = [];
      for (const r of ROLES) {
        const cb = el('input', { type: 'checkbox', checked: currentRole === r.id, 'aria-label': `${e.name}: ${r.label}` });
        cb.onchange = () => {
          if (!cb.checked) { cb.checked = true; return; }
          currentRole = r.id;
          for (const b of boxes) if (b !== cb) b.checked = false;
          sel.disabled = !canOwn();
          queue(e, { role: r.id });
        };
        boxes.push(cb);
        roleCell.append(el('label', { className: 'check', title: r.label }, cb, r.label));
      }
      tr.append(roleCell);
    } else {
      secBox.onchange = () => { sel.disabled = !canOwn(); queue(e, { secondary: secBox.checked }); };
      tr.append(el('td', { className: 'grid-center' }, secBox));
    }
    sel.disabled = !canOwn();
    tr.append(el('td', {}, sel));

    // Color, and highlight (which also switches the highlight look on or off).
    tr.append(colorCell(e.color || '', (v) => { queue(e, { color: v }); dot.style.background = v || ''; }, 'Color'));
    let style = [...(e.style || [])];
    tr.append(colorCell(e.style?.includes('highlight') ? e.highlight_color || '' : '', (v) => {
      style = style.filter((s) => s !== 'highlight' && s !== 'plain');
      if (v) style.push('highlight');
      queue(e, { highlight_color: v, style });
    }, 'Highlight'));

    const summary = el('input', { type: 'text', className: 'grid-summary', value: e.summary, 'aria-label': `${e.name}: summary` });
    summary.oninput = () => queue(e, { summary: summary.value.trim() });
    tr.append(el('td', {}, summary));

    const st = el('span', { className: 'grid-status' });
    status.set(e.id, st);
    tr.append(el('td', { className: 'grid-status-cell' }, st));
    return tr;
  }

  return { render, done, busy: () => pending.size > 0 };
}

export type Grid = ReturnType<typeof createGrid>;
