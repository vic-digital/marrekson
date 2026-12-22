// Music player: plays the Suno songs or playlists listed in a codex entry's `music` field.
// Songs play in Suno's own embedded player (Suno protects its audio files, so the embed is the
// supported way to stream them). This module keeps the song list and moves between songs.
import { api, ApiError } from './api';
import type { Entry } from './types';

interface Track { id: string; title: string; image: string }

export interface PlayerCtx {
  entries: () => Entry[];
  /** The codex entry for the open chapter's point of view, if it has music. */
  pov: () => Entry | null;
  openEntry: (id: string) => void;
}

const CACHE_HOURS = 12;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  n.append(...kids);
  return n;
}

async function tracksFor(link: string): Promise<{ name: string; tracks: Track[] }> {
  const key = `suno2:${link}`;
  try {
    const hit = JSON.parse(localStorage.getItem(key) || 'null');
    if (hit && Date.now() - hit.at < CACHE_HOURS * 3600_000) return hit.data;
  } catch { /* ignore */ }
  const data = await api.suno(link);
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch { /* full */ }
  return data;
}

export const withMusic = (list: Entry[]) => list.filter((e) => e.music?.some((m) => m.trim())).sort((a, b) => a.name.localeCompare(b.name));

export function createPlayer(bar: HTMLElement, ctx: PlayerCtx) {
  let entry: Entry | null = null;
  let tracks: Track[] = [];
  let at = -1;
  let shuffle = localStorage.getItem('music-shuffle') === 'on';
  let follow = localStorage.getItem('music-follow') !== 'off';
  let suggestion: Entry | null = null;
  let error = '';
  let loading = false;
  let shown = false;

  // ----- bar controls -----
  const openBtn = el('button', { type: 'button', className: 'tool music-open', title: 'Music' }, '♪');
  const prev = el('button', { type: 'button', className: 'tool icon', title: 'Previous song', hidden: true }, '⏮');
  const next = el('button', { type: 'button', className: 'tool icon', title: 'Next song', hidden: true }, '⏭');
  const box = el('div', { className: 'music-bar' }, openBtn, prev, next);
  bar.append(box);

  // ----- popover: stays in the page while closed so the song keeps playing -----
  const pop = el('div', { className: 'music-pop closed', role: 'dialog', ariaLabel: 'Music' });
  const controls = el('div');
  const frameBox = el('div', { className: 'music-frame' });
  const list = el('ol', { className: 'music-list' });
  pop.append(controls, frameBox, list);
  document.body.append(pop);
  let frame: HTMLIFrameElement | null = null;

  const isOpen = () => !pop.classList.contains('closed');
  const close = () => { pop.classList.add('closed'); openBtn.setAttribute('aria-expanded', 'false'); };
  const place = () => {
    const r = openBtn.getBoundingClientRect();
    pop.style.top = `${r.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 368))}px`;
  };
  const open = () => {
    shown = true;
    if (!frame && current()) mountFrame();
    renderControls();
    pop.classList.remove('closed');
    openBtn.setAttribute('aria-expanded', 'true');
    place();
  };
  openBtn.onclick = () => {
    if (isOpen()) return close();
    if (!entry) { const p = ctx.pov(); if (p) void load(p); }
    open();
  };
  document.addEventListener('mousedown', (ev) => {
    if (isOpen() && !pop.contains(ev.target as Node) && !box.contains(ev.target as Node)) close();
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && isOpen()) { ev.stopPropagation(); close(); } }, true);
  window.addEventListener('resize', () => { if (isOpen()) place(); });

  const current = () => tracks[at];

  function paintBar() {
    prev.hidden = next.hidden = tracks.length < 2;
    const t = current();
    openBtn.title = t ? `${t.title}${entry ? ` · ${entry.name}` : ''}` : 'Music';
    openBtn.classList.toggle('playing', !!t);
  }

  function renderControls() {
    controls.replaceChildren();
    const choices = withMusic(ctx.entries());
    const pick = el('select', { ariaLabel: 'Whose music', className: 'music-pick' });
    pick.append(el('option', { value: '' }, choices.length ? 'Choose whose music…' : 'No music yet'));
    const pov = ctx.pov();
    for (const e of choices) {
      const o = el('option', { value: e.id }, e.id === pov?.id ? `${e.name} (this chapter)` : e.name);
      if (e.id === entry?.id) o.selected = true;
      pick.append(o);
    }
    pick.onchange = () => { const e = ctx.entries().find((x) => x.id === pick.value); if (e) void load(e); };
    controls.append(pick);

    if (!choices.length) {
      controls.append(el('p', { className: 'quiet' }, 'Open a character in the codex, click Edit, and paste Suno song, playlist or album links under Music. They show up here.'));
      return;
    }
    if (suggestion && suggestion.id !== entry?.id) {
      const s = el('button', { type: 'button', className: 'link music-suggest' }, `Switch to ${suggestion.name}’s music (this chapter)`);
      s.onclick = () => { const e = suggestion; suggestion = null; if (e) void load(e); };
      controls.append(s);
    }

    const sh = el('input', { type: 'checkbox', checked: shuffle });
    sh.onchange = () => { shuffle = sh.checked; localStorage.setItem('music-shuffle', shuffle ? 'on' : 'off'); };
    const fo = el('input', { type: 'checkbox', checked: follow });
    fo.onchange = () => { follow = fo.checked; localStorage.setItem('music-follow', follow ? 'on' : 'off'); };
    controls.append(el('div', { className: 'music-opts' },
      el('label', { className: 'check' }, sh, 'Shuffle'),
      el('label', { className: 'check', title: 'Offer the point-of-view character’s music when you change chapters' }, fo, 'Follow the chapter')));

    if (loading) controls.append(el('p', { className: 'quiet' }, 'Loading songs…'));
    if (error) controls.append(el('p', { className: 'error', role: 'alert' }, error));
    const t = current();
    if (t) {
      const who = el('button', { type: 'button', className: 'link' }, entry?.name || '');
      who.onclick = () => { if (entry) ctx.openEntry(entry.id); close(); };
      controls.append(el('div', { className: 'music-now' }, el('span', { className: 'quiet' }, `Song ${at + 1} of ${tracks.length} · `), who));
    }
  }

  function renderList() {
    list.replaceChildren();
    tracks.forEach((tr, i) => {
      const b = el('button', { type: 'button', className: i === at ? 'on' : '' }, tr.title);
      b.onclick = () => go(i);
      list.append(el('li', {}, b));
    });
  }

  async function load(e: Entry) {
    entry = e;
    suggestion = null;
    loading = true;
    error = '';
    renderControls();
    const all: Track[] = [];
    const problems: string[] = [];
    for (const link of (e.music || []).map((m) => m.trim()).filter(Boolean)) {
      try { all.push(...(await tracksFor(link)).tracks); }
      catch (err) { problems.push(err instanceof ApiError ? err.message : 'Could not reach Suno.'); }
    }
    if (entry !== e) return;
    loading = false;
    const seen = new Set<string>();
    tracks = all.filter((t) => !seen.has(t.id) && seen.add(t.id));
    error = problems.length ? problems[0] : !tracks.length ? 'No songs found in those links.' : '';
    localStorage.setItem('music-entry', e.id);
    if (tracks.length) go(shuffle ? Math.floor(Math.random() * tracks.length) : 0);
    else { at = -1; frame?.remove(); frame = null; renderList(); renderControls(); paintBar(); }
  }

  function go(i: number) {
    if (!tracks.length) return;
    at = (i + tracks.length) % tracks.length;
    if (shown) mountFrame();
    renderList();
    renderControls();
    paintBar();
  }

  // A fresh iframe per song; Suno's player starts when you press its play button.
  function mountFrame() {
    const t = current();
    frame?.remove();
    frame = el('iframe', { src: `https://suno.com/embed/${t.id}`, className: 'music-embed', title: t.title });
    frame.setAttribute('allow', 'autoplay; encrypted-media');
    frameBox.replaceChildren(frame);
  }

  function step(dir: 1 | -1) {
    if (shuffle && tracks.length > 1 && dir === 1) {
      let j = at;
      while (j === at) j = Math.floor(Math.random() * tracks.length);
      return go(j);
    }
    go(at + dir);
  }

  prev.onclick = () => { step(-1); if (!isOpen()) open(); };
  next.onclick = () => { step(1); if (!isOpen()) open(); };

  return {
    /** Load an entry's music and show the player (from the codex panel). */
    playEntry(e: Entry) { void load(e); open(); },
    /** Called when the open chapter changes. */
    chapterChanged() {
      const p = ctx.pov();
      if (!follow || !p || p.id === entry?.id) { suggestion = null; return; }
      if (!tracks.length) { void load(p); return; }
      suggestion = p;
      if (isOpen()) renderControls();
    },
    restore() {
      const id = localStorage.getItem('music-entry');
      const e = id && ctx.entries().find((x) => x.id === id);
      if (e && e.music?.length) void load(e);
    },
  };
}
