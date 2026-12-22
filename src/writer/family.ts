// Trees. Two kinds for now:
// - Character Tree: one person's family, limited by Ancestors / Descendants and a number of generations.
// - Family Tree: a formal family page (codex type "family"): its members' tree, home, and history.
// Relationships come from character Parents, Adoptive parents, Spouse and Children. A link written
// on either side counts, so the tree never needs both entries updated.
import { linkLabel } from './frontmatter';
import { resolveRef } from './groups';
import { washStyle } from './wash';
import type { Entry } from './types';

export interface FamilyContext {
  entries: () => Entry[];
  /** The entry as the editor colors it (own color, else its primary's secondary color). */
  look: (e: Entry) => Entry;
  openEntry: (id: string) => void;
  /** The full text of a codex file, for family pages. */
  readFile: (path: string) => Promise<string>;
  /** Where an entry's image is served from. */
  imageUrl: (image: string) => string;
}

interface Person { id: string; name: string; entry?: Entry }
interface Links { parents: Map<string, Set<string>>; adoptive: Map<string, Set<string>>; spouses: Map<string, Set<string>> }
interface Graph { people: Map<string, Person>; links: Links; order: Map<string, number> }

/** Card size and spacing. Character Trees use wide cards; family pages use narrow ones that wrap into rows. */
interface Dims { W: number; H: number; GAP_X: number; GAP_Y: number; WRAP_Y: number; maxWidth?: number; compact?: boolean }
const WIDE: Dims = { W: 160, H: 54, GAP_X: 18, GAP_Y: 70, WRAP_Y: 40 };
const PAD = 30;
const { W, H } = WIDE;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role' || k.startsWith('data-') || k.startsWith('aria-')) { if (v !== undefined && v !== false && v !== '') node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}
const svg = (tag: string, attrs: Record<string, string | number>) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
};
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []).map((s) => s.trim()).filter(Boolean);
const num = (key: string, def: number) => { const n = parseInt(localStorage.getItem(key) || '', 10); return Number.isFinite(n) ? n : def; };
const flag = (key: string, def: boolean) => { const v = localStorage.getItem(key); return v === null ? def : v === 'on'; };

export function createFamily(root: HTMLElement, ctx: FamilyContext) {
  let kind: 'character' | 'family' = localStorage.getItem('trees-kind') === 'family' ? 'family' : 'character';
  let focus = localStorage.getItem('family-focus') || '';
  let famId = localStorage.getItem('trees-family') || '';
  let showAnc = flag('trees-anc', true), showDesc = flag('trees-desc', true);
  let anc = num('trees-anc-n', 1), desc = num('trees-desc-n', 2);
  const pageText = new Map<string, string>();

  // ---------- who is related to whom ----------
  function build(): Graph {
    const entries = ctx.entries().filter((e) => e.folder === 'characters');
    const people = new Map<string, Person>();
    for (const e of entries) people.set(e.id, { id: e.id, name: e.name, entry: e });
    const ref = (raw: string) => {
      const e = resolveRef(entries, raw);
      if (e) return e.id;
      const name = linkLabel(raw);
      const id = `?${name.toLowerCase()}`;
      if (!people.has(id)) people.set(id, { id, name });
      return id;
    };
    const links: Links = { parents: new Map(), adoptive: new Map(), spouses: new Map() };
    const add = (m: Map<string, Set<string>>, a: string, b: string) => { if (a === b) return; if (!m.has(a)) m.set(a, new Set()); m.get(a)!.add(b); };
    // Birth order: the order a parent lists their children (kept the same for both parents by the editor).
    const order = new Map<string, number>();
    for (const e of entries) {
      const f = e.facts || {};
      for (const p of list(f.parents)) add(links.parents, e.id, ref(p));
      for (const p of list(f.adoptive_parents)) add(links.adoptive, e.id, ref(p));
      for (const s of list(f.spouse)) { const id = ref(s); add(links.spouses, e.id, id); add(links.spouses, id, e.id); }
      list(f.children).forEach((c, i) => { const id = ref(c); add(links.parents, id, e.id); if (!order.has(id)) order.set(id, i); });
    }
    // A child counted as adopted by someone is not also their birth child.
    for (const [child, set] of links.adoptive) for (const p of set) links.parents.get(child)?.delete(p);
    return { people, links, order };
  }

  const parentsOf = (g: Graph, id: string) => [...(g.links.parents.get(id) || []), ...(g.links.adoptive.get(id) || [])];
  const childrenOf = (g: Graph, id: string) => {
    const out: string[] = [];
    for (const m of [g.links.parents, g.links.adoptive]) for (const [child, set] of m) if (set.has(id) && !out.includes(child)) out.push(child);
    return out;
  };
  const spousesOf = (g: Graph, id: string) => [...(g.links.spouses.get(id) || [])];
  const related = (g: Graph, id: string) => parentsOf(g, id).length + childrenOf(g, id).length + spousesOf(g, id).length > 0;

  /** Who a Character Tree shows: the person, partners, ancestors and descendants within the limits. */
  function selection(g: Graph, start: string) {
    const ok = (_id: string) => true;
    const s = new Set<string>([start]);
    const withSpouses = (ids: string[]) => { for (const id of ids) { s.add(id); for (const p of spousesOf(g, id)) if (ok(p)) s.add(p); } };
    withSpouses([start]);
    if (showAnc && anc > 0) {
      let frontier = [start];
      for (let level = 1; level <= anc; level++) {
        const next = [...new Set(frontier.flatMap((id) => parentsOf(g, id)).filter(ok))];
        withSpouses(next);
        // Brothers and sisters come with the parents.
        if (level === 1) for (const p of next) for (const c of childrenOf(g, p)) if (ok(c)) s.add(c);
        frontier = next;
      }
    }
    if (showDesc && desc > 0) {
      let frontier = [start];
      for (let level = 1; level <= desc; level++) {
        const next = [...new Set(frontier.flatMap((id) => childrenOf(g, id)).filter(ok))];
        withSpouses(next);
        frontier = next;
      }
    }
    return s;
  }

  // ---------- layout ----------
  function layout(g: Graph, ids: Set<string>, start: string, d: Dims = WIDE) {
    const { links, order } = g;
    const { W, H, GAP_X, GAP_Y, WRAP_Y } = d;
    const gen = new Map<string, number>();
    const spread = (from: string, g0: number) => {
      gen.set(from, g0);
      const queue = [from];
      while (queue.length) {
        const id = queue.shift()!;
        const gg = gen.get(id)!;
        const visit = (x: string, v: number) => { if (ids.has(x) && !gen.has(x)) { gen.set(x, v); queue.push(x); } };
        for (const p of parentsOf(g, id)) visit(p, gg - 1);
        for (const sp of spousesOf(g, id)) visit(sp, gg);
        for (const c of childrenOf(g, id)) visit(c, gg + 1);
      }
    };
    spread(start, 0);
    for (const id of ids) if (!gen.has(id)) spread(id, 0);
    const gens = [...new Set(gen.values())].sort((a, b) => a - b);
    const rows: string[][] = [];
    const col = new Map<string, number>();
    for (const gg of gens) {
      const row0 = [...gen].filter(([, x]) => x === gg).map(([id]) => id);
      const prev = rows.at(-1);
      const key = (id: string) => {
        const ps = [...(links.parents.get(id) || [])].filter((p) => prev?.includes(p));
        const use = ps.length ? ps : [...(links.adoptive.get(id) || [])].filter((p) => prev?.includes(p));
        return use.length ? use.reduce((n, p) => n + col.get(p)!, 0) / use.length : null;
      };
      const keyed = row0.map((id) => ({ id, k: key(id) }));
      // Married-in people (no parents shown) sit beside their spouse.
      for (const x of keyed) if (x.k === null) {
        const sp = spousesOf(g, x.id).map((y) => keyed.find((z) => z.id === y)).find((z) => z && z.k !== null);
        if (sp) x.k = sp.k! + 0.001;
      }
      keyed.sort((a, b) => (a.k ?? 1e9) - (b.k ?? 1e9) || (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99) || a.id.localeCompare(b.id));
      const row: string[] = [];
      for (const x of keyed) {
        if (row.includes(x.id)) continue;
        row.push(x.id);
        for (const sp of spousesOf(g, x.id)) if (gen.get(sp) === gg && !row.includes(sp)) row.push(sp);
      }
      row.forEach((id, i) => col.set(id, i));
      rows.push(row);
    }
    // Each row sits under its parents: runs of brothers and sisters (with their spouses) are centered
    // below the middle of their parents, then pushed apart where they would overlap.
    const STEP = W + GAP_X;
    // Narrow pages: a generation with more people than fit across wraps onto extra lines.
    const cap = d.maxWidth ? Math.max(2, Math.floor((d.maxWidth - PAD * 2 + GAP_X) / STEP)) : Infinity;
    const xs = new Map<string, number>();
    const lines: { ids: string[]; gen: number }[] = [];
    rows.forEach((row, r) => {
      if (r === 0 && row.length <= cap) { row.forEach((id, i) => xs.set(id, i * STEP)); lines.push({ ids: row, gen: r }); return; }
      const anchor = (id: string) => {
        const ps = [...(links.parents.get(id) || [])].filter((p) => xs.has(p));
        const use = ps.length ? ps : [...(links.adoptive.get(id) || [])].filter((p) => xs.has(p));
        return use.length ? use.reduce((n, p) => n + xs.get(p)! + W / 2, 0) / use.length : null;
      };
      if (row.length > cap) {
        const anchors = row.map(anchor).filter((a): a is number => a !== null);
        const center = anchors.length ? anchors.reduce((n, a) => n + a, 0) / anchors.length : ((cap - 1) * STEP + W) / 2;
        let i = 0;
        while (i < row.length) {
          let n = Math.min(cap, row.length - i);
          // Keep a married couple on the same line.
          if (i + n < row.length && n > 1 && spousesOf(g, row[i + n - 1]).includes(row[i + n])) n--;
          const chunk = row.slice(i, i + n);
          const startX = center - (chunk.length * STEP - GAP_X) / 2;
          chunk.forEach((id, k) => xs.set(id, startX + k * STEP));
          lines.push({ ids: chunk, gen: r });
          i += n;
        }
        return;
      }
      const runs: { at: number | null; ids: string[] }[] = [];
      for (const id of row) {
        const a = anchor(id);
        const last = runs.at(-1);
        if (last && (a === null || a === last.at)) last.ids.push(id);
        else runs.push({ at: a, ids: [id] });
      }
      let cursor = -Infinity;
      for (const run of runs) {
        const startX = run.at === null ? (cursor === -Infinity ? 0 : cursor + STEP) : run.at - (run.ids.length * STEP - GAP_X) / 2;
        run.ids.forEach((id, i) => { const x = Math.max(startX + i * STEP, cursor + STEP); xs.set(id, x); cursor = x; });
      }
      lines.push({ ids: row, gen: r });
    });
    const minX = Math.min(...xs.values());
    const maxX = Math.max(...xs.values());
    const pos = new Map<string, { x: number; y: number }>();
    let y = PAD;
    lines.forEach((line, i) => {
      if (i > 0) y += H + (line.gen === lines[i - 1].gen ? WRAP_Y : GAP_Y);
      for (const id of line.ids) pos.set(id, { x: PAD + xs.get(id)! - minX, y });
    });
    return { pos, width: PAD * 2 + maxX - minX + W, height: y + H + PAD };
  }

  // ---------- drawing ----------
  function drawTree(g: Graph, ids: Set<string>, start: string, onCenter?: (id: string) => void, d: Dims = WIDE) {
    const { people, links } = g;
    const { W, H, GAP_X, GAP_Y, WRAP_Y } = d;
    const { pos, width, height } = layout(g, ids, start, d);
    const canvas = el('div', { className: 'family-canvas', style: `width: ${width}px; height: ${height}px` });
    const lines = svg('svg', { class: 'family-lines', width, height, viewBox: `0 0 ${width} ${height}` });
    canvas.append(lines);

    // Couples: a short bar between partners side by side.
    const drawn = new Set<string>();
    for (const [a, set] of links.spouses) for (const b of set) {
      const k = [a, b].sort().join('|');
      if (drawn.has(k) || !pos.has(a) || !pos.has(b)) continue;
      drawn.add(k);
      const pa = pos.get(a)!, pb = pos.get(b)!;
      if (pa.y !== pb.y) continue;
      const [l, r] = pa.x < pb.x ? [pa, pb] : [pb, pa];
      lines.append(svg('line', { x1: l.x + W, y1: l.y + H / 2, x2: r.x, y2: r.y + H / 2, class: 'fl-couple' }));
    }
    // Children: one bracket per set of parents, from between the parents down to each child.
    const groups = new Map<string, { parents: string[]; kids: string[]; adopted: boolean }>();
    for (const [m, adopted] of [[links.parents, false], [links.adoptive, true]] as const) {
      for (const [child, set] of m) {
        if (!pos.has(child)) continue;
        const ps = [...set].filter((p) => pos.has(p) && pos.get(p)!.y < pos.get(child)!.y).sort();
        if (!ps.length) continue;
        const k = `${adopted ? 'a' : 'b'}:${ps.join('|')}`;
        if (!groups.has(k)) groups.set(k, { parents: ps, kids: [], adopted });
        groups.get(k)!.kids.push(child);
      }
    }
    // Brackets landing on the same row get their own height, so separate families never merge into one line.
    const byRow = new Map<number, number>();
    const lane = new Map<object, number>();
    const all = [...groups.values()].sort((x, y) => Math.min(...x.parents.map((p) => pos.get(p)!.x)) - Math.min(...y.parents.map((p) => pos.get(p)!.x)));
    for (const gr of all) { const row = Math.min(...gr.kids.map((c) => pos.get(c)!.y)); const n = byRow.get(row) || 0; lane.set(gr, n); byRow.set(row, n + 1); }
    for (const gr of all) {
      const pp = gr.parents.map((p) => pos.get(p)!);
      const fromX = pp.reduce((n, p) => n + p.x + W / 2, 0) / pp.length;
      const fromY = Math.max(...pp.map((p) => p.y)) + (pp.length > 1 && pp.every((p) => p.y === pp[0].y) ? H / 2 : H);
      const kids = gr.kids.map((c) => pos.get(c)!);
      const rowY = Math.min(...kids.map((c) => c.y));
      const lanes = byRow.get(rowY) || 1;
      const barY = rowY - GAP_Y / 2 + (lane.get(gr)! - (lanes - 1) / 2) * Math.min(12, (GAP_Y - 24) / Math.max(1, lanes - 1));
      const cls = gr.adopted ? 'fl-kid fl-adopted' : 'fl-kid';
      const first = kids.filter((c) => c.y === rowY);
      const xs = first.map((c) => c.x + W / 2);
      // Children wrapped onto later lines hang from a trunk in the gap left of the first line.
      const wrapped = [...new Set(kids.filter((c) => c.y !== rowY).map((c) => c.y))].sort((a, b) => a - b);
      const trunkX = Math.min(...first.map((c) => c.x)) - GAP_X / 2;
      lines.append(svg('line', { x1: fromX, y1: fromY, x2: fromX, y2: barY, class: cls }));
      lines.append(svg('line', { x1: Math.min(fromX, ...xs, ...(wrapped.length ? [trunkX] : [])), y1: barY, x2: Math.max(fromX, ...xs), y2: barY, class: cls }));
      for (const c of first) lines.append(svg('line', { x1: c.x + W / 2, y1: barY, x2: c.x + W / 2, y2: c.y, class: cls }));
      if (wrapped.length) {
        const bars = wrapped.map((ly) => ly - WRAP_Y / 2);
        lines.append(svg('line', { x1: trunkX, y1: barY, x2: trunkX, y2: bars.at(-1)!, class: cls }));
        wrapped.forEach((ly, i) => {
          const here = kids.filter((c) => c.y === ly);
          lines.append(svg('line', { x1: trunkX, y1: bars[i], x2: Math.max(...here.map((c) => c.x + W / 2)), y2: bars[i], class: cls }));
          for (const c of here) lines.append(svg('line', { x1: c.x + W / 2, y1: bars[i], x2: c.x + W / 2, y2: c.y, class: cls }));
        });
      }
    }

    for (const [id, p] of pos) {
      const person = people.get(id)!;
      const e = person.entry;
      const shown = e ? ctx.look(e) : undefined;
      const dead = !!e && (!!e.facts?.died || (e.tags || []).some((t) => t.toLowerCase() === 'deceased'));
      const node = el('button', {
        type: 'button',
        className: `family-node${d.compact ? ' compact' : ''}${id === start && onCenter ? ' focus' : ''}${e ? '' : ' missing'}${dead ? ' dead' : ''}${e?.image ? ' has-img' : ''}`,
        style: `left: ${p.x}px; top: ${p.y}px; width: ${W}px; height: ${H}px; ${washStyle(shown?.color)}`,
        title: e ? `${e.name}${e.summary ? `: ${e.summary}` : ''}` : `${person.name} has no codex entry yet`,
      });
      // A sliver of the character's picture, cropped to the top of the image where faces usually are.
      const blank = () => el('span', { className: 'fn-img fn-blank', 'aria-hidden': 'true' }, person.name.slice(0, 1));
      if (e?.image) {
        const img = el('img', { className: 'fn-img', src: ctx.imageUrl(e.image), alt: '', loading: 'lazy' });
        img.onerror = () => { if (d.compact) img.replaceWith(blank()); else img.remove(); };
        node.append(img);
      } else if (d.compact && d.H > 60) node.append(blank());
      node.append(el('span', { className: 'fn-text' }, el('span', { className: 'fn-name' }, `${person.name}${dead ? ' †' : ''}`), e?.summary && !d.compact ? el('small', {}, e.summary) : ''));
      if (e) node.onclick = () => ctx.openEntry(e.id);
      if (e && onCenter && id !== start && related(g, id)) {
        const center = el('span', { className: 'fn-center', title: `Center the tree on ${e.name}`, role: 'button' }, '⌖');
        center.onclick = (ev) => { ev.stopPropagation(); onCenter(id); };
        node.append(center);
      }
      canvas.append(node);
    }
    return { canvas, pos };
  }

  // ---------- Character Tree ----------
  function renderCharacter(g: Graph, bar: HTMLElement) {
    const withFamily = [...g.people.values()].filter((p) => p.entry && related(g, p.id)).sort((a, b) => a.name.localeCompare(b.name));
    if (!g.people.has(focus) || !related(g, focus)) focus = withFamily.find((p) => p.name === 'Jovid')?.id || withFamily[0]?.id || '';
    const pick = el('select', { className: 'family-pick', 'aria-label': 'Whose tree' });
    for (const p of withFamily) pick.append(el('option', { value: p.id }, p.name));
    pick.value = focus;
    pick.onchange = () => { focus = pick.value; localStorage.setItem('family-focus', focus); render(); };

    const limit = (label: string, on: boolean, n: number, max: number, set: (on: boolean, n: number) => void, hint: string) => {
      const cb = el('input', { type: 'checkbox', checked: on });
      const slider = el('input', { type: 'range', min: 1, max, value: n, disabled: !on, className: 'gen-slider', 'aria-label': `${label}: generations` });
      const count = el('span', { className: 'gen-count' }, String(n));
      cb.onchange = () => set(cb.checked, Number(slider.value));
      slider.oninput = () => { count.textContent = slider.value; };
      slider.onchange = () => set(cb.checked, Number(slider.value));
      return el('span', { className: 'gen-limit', title: hint }, el('label', { className: 'check' }, cb, label), slider, count);
    };
    bar.append(el('strong', {}, 'Tree of'), pick,
      limit('Ancestors', showAnc, anc, 5, (on, n) => { showAnc = on; anc = n; localStorage.setItem('trees-anc', on ? 'on' : 'off'); localStorage.setItem('trees-anc-n', String(n)); render(); }, 'Generations back: 1 is parents (with brothers and sisters), 2 adds grandparents'),
      limit('Descendants', showDesc, desc, 6, (on, n) => { showDesc = on; desc = n; localStorage.setItem('trees-desc', on ? 'on' : 'off'); localStorage.setItem('trees-desc-n', String(n)); render(); }, 'Generations forward: 1 is children, 2 adds grandchildren'));
    if (!focus) { root.append(el('p', { className: 'quiet family-empty' }, 'No family links yet. Edit a character and fill in Parents, Spouse or Children.')); return; }

    const ids = selection(g, focus);
    const { canvas, pos } = drawTree(g, ids, focus, (id) => { focus = id; localStorage.setItem('family-focus', id); render(); });
    const scroll = el('div', { className: 'family-scroll' }, canvas);
    const wrap = el('div', { className: 'family-stage' }, scroll);
    root.append(wrap);
    const f = pos.get(focus);
    if (f) requestAnimationFrame(() => { scroll.scrollLeft = Math.max(0, f.x - scroll.clientWidth / 2 + W / 2); });
  }

  // ---------- Family Tree pages ----------
  function renderFamily(g: Graph, bar: HTMLElement) {
    const fams = ctx.entries().filter((e) => e.folder === 'families' || e.type === 'family').sort((a, b) => a.name.localeCompare(b.name));
    if (!fams.some((f) => f.id === famId)) famId = fams[0]?.id || '';
    const pick = el('select', { className: 'family-pick', 'aria-label': 'Which family' });
    for (const f of fams) pick.append(el('option', { value: f.id }, f.name));
    pick.value = famId;
    pick.onchange = () => { famId = pick.value; localStorage.setItem('trees-family', famId); render(); };
    bar.append(el('strong', {}, 'Family'), pick, el('span', { className: 'quiet' }, 'A family page is a codex entry of type Family. Make one with + New in the Codex panel.'));
    const fam = fams.find((f) => f.id === famId);
    if (!fam) { root.append(el('p', { className: 'quiet family-empty' }, 'No families yet. In the Codex panel, choose + New and the type Family, then list its members.')); return; }

    const chars = ctx.entries().filter((e) => e.folder === 'characters');
    const all = ctx.entries();
    const members = list(fam.facts?.members).map((m) => resolveRef(chars, m)?.id).filter((x): x is string => !!x && g.people.has(x));
    const page = el('div', { className: 'family-page' });
    const head = el('div', { className: 'fp-head' });
    if (fam.image) head.append(el('img', { className: 'fp-img', src: ctx.imageUrl(fam.image), alt: '' }));
    head.append(el('h2', {}, fam.name));
    if (fam.summary) head.append(el('p', { className: 'fp-summary' }, fam.summary));
    const meta = el('div', { className: 'fp-meta' });
    const home = String(fam.facts?.home || '');
    if (home) {
      const h = resolveRef(all, home);
      const hb = el('button', { type: 'button', className: 'link' }, `Home: ${h?.name || linkLabel(home)}`);
      if (h) hb.onclick = () => ctx.openEntry(h.id); else hb.disabled = true;
      meta.append(hb);
    }
    const open = el('button', { type: 'button', className: 'link' }, 'Open the codex page');
    open.onclick = () => ctx.openEntry(fam.id);
    meta.append(open);
    head.append(meta);
    page.append(head);
    if (members.length) {
      const counts = members.map((id) => ({ id, n: parentsOf(g, id).length + childrenOf(g, id).length }));
      const start = counts.sort((a, b) => b.n - a.n)[0].id;
      // Narrow cards (about eleven letters wide) that wrap to fit the page, so the tree reads top to bottom.
      const withImg = members.some((id) => g.people.get(id)?.entry?.image);
      const maxWidth = Math.min(1052, (root.clientWidth || 1100) - 48);
      const { canvas } = drawTree(g, new Set(members), start, undefined, { W: 108, H: withImg ? 118 : 48, GAP_X: 14, GAP_Y: 56, WRAP_Y: 36, maxWidth, compact: true });
      page.append(el('div', { className: 'fp-tree' }, canvas));
      lastWidth = root.clientWidth;
    } else page.append(el('p', { className: 'quiet' }, 'No members yet. Edit the family entry and add its members.'));
    const story = el('div', { className: 'fp-body' });
    page.append(story);
    root.append(el('div', { className: 'family-scroll' }, page));
    const showText = (text: string) => { story.replaceChildren(...pageBody(text, all)); };
    if (pageText.has(fam.path)) showText(pageText.get(fam.path)!);
    void ctx.readFile(fam.path).then((t) => { pageText.set(fam.path, t); if (famId === fam.id && kind === 'family') showText(t); }).catch(() => { if (!pageText.has(fam.path)) showText(fam.excerpt || ''); });
  }

  /** The family page's own text: headings, paragraphs and lists, with links to codex entries. */
  function pageBody(text: string, all: Entry[]) {
    const body = text.replace(/^---[\s\S]*?\n---\s*/, '');
    const out: HTMLElement[] = [];
    const inline = (s: string) => {
      const span = el('span');
      let last = 0;
      for (const m of s.matchAll(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g)) {
        span.append(s.slice(last, m.index).replace(/\*\*|\*/g, ''));
        const target = resolveRef(all, m[0]);
        const label = m[2] || m[1];
        if (target) { const b = el('button', { type: 'button', className: 'link fp-link' }, label); b.onclick = () => ctx.openEntry(target.id); span.append(b); }
        else span.append(label);
        last = m.index! + m[0].length;
      }
      span.append(s.slice(last).replace(/\*\*|\*/g, ''));
      return span;
    };
    for (const block of body.split(/\n{2,}/)) {
      const t = block.trim();
      if (!t) continue;
      const h = t.match(/^(#{1,4})\s+(.*)$/);
      if (h && !t.includes('\n')) { out.push(el(h[1].length <= 2 ? 'h3' : 'h4', {}, h[2])); continue; }
      if (/^[-*] /.test(t)) { const ul = el('ul'); for (const li of t.split('\n')) ul.append(el('li', {}, inline(li.replace(/^[-*]\s+/, '')))); out.push(ul); continue; }
      out.push(el('p', {}, inline(t.replace(/\n/g, ' '))));
    }
    // Drop headings with nothing under them, so an unfinished page stays tidy.
    return out.filter((n, i) => !(/^H[34]$/.test(n.tagName) && (!out[i + 1] || /^H[34]$/.test(out[i + 1].tagName))));
  }

  function render() {
    const g = build();
    const seg = el('div', { className: 'seg', role: 'group', 'aria-label': 'Kind of tree' });
    for (const [k, label] of [['character', 'Character Tree'], ['family', 'Family Tree']] as const) {
      const b = el('button', { type: 'button', 'aria-pressed': String(kind === k) }, label);
      b.onclick = () => { kind = k; localStorage.setItem('trees-kind', k); render(); };
      seg.append(b);
    }
    const bar = el('div', { className: 'board-bar family-bar' }, seg);
    root.replaceChildren(bar);
    if (kind === 'family') renderFamily(g, bar); else renderCharacter(g, bar);
  }

  // Family pages fit their tree to the window, so redraw when its width changes.
  let lastWidth = 0, resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => { if (kind === 'family' && root.offsetParent && root.clientWidth !== lastWidth) render(); }, 150);
  });

  return { render, show(id?: string) { if (id) { focus = id; kind = 'character'; } render(); } };
}

export type Family = ReturnType<typeof createFamily>;
