import { projectRepo, setWords, W, shortTitle, standaloneLabel, mediaPrefix } from './project'; // first: picks the project and makes saved preferences per project
import { mountSwitcher } from './projects-ui';
import { EditorView } from '@codemirror/view';
import { EditorSelection, type ChangeSet } from '@codemirror/state';
import { api, ApiError } from './api';
import { DEMO, mountDemoBar } from './demo';
import { store } from './store';
import { Matcher } from './matcher';
import { useMatcher, typeLabel, looks, lookClass, lookStyle, LOOKS, PLAIN } from './codex-extension';
import { editorExtensions, newState } from './editor';
import { splitFile, makeFile, fillTemplate, slugify, countWords, Header, updateFields, wikiLink, linkLabel, linkTarget } from './frontmatter';
import type { Format } from './export';
import { Book, numbering, labels, cardKind, fillBookPicker, type Section } from './book';
import { scopeBooks, scopeControl, onScope, follow } from './scope';
import { parseWhen, softDate, formatKey } from './dates';
import { attachDatePicker } from './datepicker';
import { toggleMark, HIGHLIGHTS, type Mark } from './format';
import { searchPattern, runSearch, replaceEdits, applyEdits, reverseEdits, fitReplacement, type TextEdit } from './search';
import { anchorAt, findAnchors } from './para-anchor';
import { findMarks, setFind } from './find-marks';
import { paraImagesExtension, setParaImages, layoutPictures, picturePositions, anchorHere, currentAnchors, type ParaImage } from './para-images';
import { sceneBreaksExtension, sceneGhost } from './scene-breaks';
import { chapterHeadExtension, setHead, setHeadHooks, HEAD_WIDTH, type HeadPicture } from './chapter-head';
import { setBox } from './setbox';
import { imageZone, installImageDrop, UNREADABLE, type Where } from './image-drop';
import { commentMarksExtension, setCommentMarks, type CommentMark } from './comment-marks';
import { manuscriptExtension, joinBook, partsOf, partAt, setHeadings, type Heading } from './manuscript';
import { noteFile, parseNote, notePath, isNotePath, type Note, type NoteKind } from './notes';
import { contextAround, scrapFile, parseScrap, scrapName, proseHtml, plainText, type Scrap } from './scraps';
import { createBoard, type Board } from './board';
import { createTimeline, type Timeline } from './timeline';
import { createFamily, type Family } from './family';
import { createGrid, type Grid } from './grid';
import { createPlayer, withMusic } from './music';
import { sceneBreaks } from './scenes';
import { createNovelStrip, sceneStarts, type Scene, type StripChapter } from './novel-strip';
import { folderRank, folderOrder, ROLES, roleOf, resolveRef, primaries, isSecondary, isUnderRole, ownerOf, plotlineCharacters, withInheritedLook, povColor, lensList, lensOf, loadLenses, saveLenses } from './groups';
import type { Entry, TreeFile, WriterIndex } from './types';
import '@fontsource/literata/400.css';
import '@fontsource/literata/400-italic.css';
import '@fontsource/literata/700.css';
import '@fontsource/eb-garamond/400.css';
import '@fontsource/eb-garamond/400-italic.css';
import '@fontsource/eb-garamond/700.css';
import '@fontsource/courier-prime/400.css';
import '@fontsource/courier-prime/400-italic.css';
import '@fontsource/courier-prime/700.css';
import { getSettings, setSettings, onSettings, normalizeSettings, folderOf, pluralLabel, withDefaults, SETTINGS_PATH } from './settings';
import { renderSettings, discardSettingsDraft, SWATCHES } from './settings-panel';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const MEDIA = ((import.meta.env.PUBLIC_MEDIA_BASE_URL as string | undefined) || '/media').replace(/\/$/, '');
const REMOTE_SAVE_DELAY = 8000;

// ---------- state ----------
let index: WriterIndex = { builtAt: '', entries: [], chapterTitles: {}, bookNames: {}, templates: {} };
let overlay: Entry[] = [];
let entries: Entry[] = [];
let byId = new Map<string, Entry>();
let tree: TreeFile[] = [];
const bookDocs = new Map<string, Book>();

interface Open { path: string; sha: string; head: string; meta: Header; saved: string; startWords: number }
let current: Open | null = null;
let draftTimer = 0;
let saveTimer = 0;
let saving: Promise<void> | null = null;
let selectedEntry: string | null = null;
let editingEntry = false;
// ⚙ Settings in the Codex panel.
let showingSettings = false;
let settingsLoading = false;
let settingsSha: string | undefined;
type Tab = 'chapter' | 'codex' | 'scraps' | 'search';
const TABS: Tab[] = ['chapter', 'codex', 'scraps', 'search'];
let panelTab: Tab = (TABS as string[]).includes(localStorage.getItem('panel-tab') || '') ? localStorage.getItem('panel-tab') as Tab : 'codex';
let castTimer = 0;

// ---------- editor ----------
const extensions = editorExtensions({
  onChange: () => { markDirty(); updateWords(); scheduleCast(); refreshSearch(); },
  onOpenEntry: (id) => showEntry(id),
  onSave: () => { void (paneDirty() ? commitPane() : saveNow()); },
  onAddEntry: () => openEntryDialog(),
  onSelection: () => { followCursor(); placeFmtBar(); if (searchShown()) queueMicrotask(paintFindBar); },
  imageUrl: (image) => `${MEDIA}/${image}`,
});
extensions.push(findMarks);
let stateGen = 0;
const bumpGen = () => { stateGen += 1; };
// Lets a task follow a spot in the text while the writer keeps typing.
const docWatchers = new Set<(c: ChangeSet) => void>();
const onDocChange = (fn: (c: ChangeSet) => void) => { docWatchers.add(fn); return () => { docWatchers.delete(fn); }; };
extensions.push(EditorView.updateListener.of((u) => { if (u.docChanged) for (const w of docWatchers) w(u.changes); }));
extensions.push(paraImagesExtension({
  url: (key) => `${MEDIA}/${key}`,
  remove: (img) => setParaImage(img, null),
  replace: (img) => pickParaImage(img),
  take: (img, file) => takePicture(img.path, chapterTitle(img.path), file, (key) => setParaImage(img, key)),
}, () => current?.path || ''));
setHeadHooks({ url: (key) => `${MEDIA}/${key}`, pick: (path) => pickHeadPicture(path), take: (path, file) => takePicture(path, `${chapterTitle(path)} top`, file, (key) => setHeadPicture(path, key)), remove: (path) => setHeadPicture(path, null), resize: (path, width) => setHeadPicture(path, undefined, width), word: () => W().chapter });
extensions.push(chapterHeadExtension);
extensions.push(sceneBreaksExtension({
  single: () => current?.path || '',
  chapter: (path) => {
    const book = bookOf(path);
    const n = book && numbering(book, chapterData).get(path)?.chapter;
    return n ? `${W().chapter} ${n}` : chapterTitle(path);
  },
}));
extensions.push(commentMarksExtension((id) => openComment(id)));
extensions.push(manuscriptExtension(() => setStatus('Chapter headings can’t be changed here. Edit inside a chapter.', 'warn')));
const view = new EditorView({ state: newState('', extensions), parent: $('editor') });

// Music: a character's Suno songs, chosen from the ♪ button or the codex panel.
function povEntry(): Entry | null {
  const raw = current?.meta.text('pov') || '';
  const name = linkLabel(raw.trim()).toLowerCase();
  const target = linkTarget(raw.trim()).toLowerCase();
  if (!name) return null;
  return withMusic(entries).find((e) => e.name.toLowerCase() === name || e.aliases.some((a) => a.toLowerCase() === name)
    || e.path.toLowerCase().endsWith(`/${target}.md`)) || null;
}
const player = createPlayer($('music-slot'), { entries: () => entries, pov: povEntry, openEntry: (id) => showEntry(id) });
view.contentDOM.setAttribute('contenteditable', 'false');
// For automated tests of the editor.
(window as unknown as { writerView: EditorView }).writerView = view;

// ---------- helpers ----------
function setStatus(text: string, kind: 'ok' | 'dirty' | 'busy' | 'warn' = 'ok') {
  const el = $('status');
  el.textContent = text;
  el.dataset.kind = kind;
}

function banner(message: string, actions: { label: string; run: () => void }[] = []) {
  const el = $('banner');
  el.replaceChildren();
  if (!message) { el.hidden = true; return; }
  const p = document.createElement('span');
  p.textContent = message;
  el.append(p);
  for (const a of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = a.label;
    b.onclick = () => { el.hidden = true; a.run(); };
    el.append(b);
  }
  el.hidden = false;
}

function markDirty() { scheduleDraft(); scheduleSave(); setStatus('Unsaved changes', 'dirty'); }

// In whole-book view the editor holds every chapter; these give the text of one of them.
let wholeBook: Book | null = null;
const segs = new Map<string, Open>();
function rangeOf(path: string | undefined) {
  if (wholeBook && path) { const p = partsOf(view.state).find((x) => x.path === path); if (p) return { from: p.from, to: p.to }; }
  return { from: 0, to: view.state.doc.length };
}
const headPos = (path: string) => partsOf(view.state).find((x) => x.path === path)?.line ?? 0;
const textOf = (path: string) => { const r = rangeOf(path); return view.state.sliceDoc(r.from, r.to); };
const bodyText = () => textOf(current?.path || '');
const fullText = () => (current ? current.head + bodyText() : bodyText());
const fileText = (f: Open) => f.head + textOf(f.path);
const openFiles = (): Open[] => (wholeBook ? [...segs.values()] : current ? [current] : []);
const dirtyFiles = () => openFiles().filter((f) => fileText(f) !== f.saved);

// Word counts: this chapter, its book (the novel) and every book in its series.
const wordMemo = new Map<string, { sha: string; n: number }>();
function storedWords(b: Book, path: string) {
  const info = b.info.get(path);
  if (!info) return 0;
  const m = wordMemo.get(path);
  if (m && m.sha === info.sha) return m.n;
  const n = countWords(splitFile(info.text).body);
  wordMemo.set(path, { sha: info.sha, n });
  return n;
}
function bookWords(b: Book) {
  let n = 0;
  for (const p of b.paths) {
    if (!p.includes('/chapters/')) continue;
    n += p === current?.path ? countWords(bodyText()) : storedWords(b, p);
  }
  return n;
}
let wordsTimer = 0;
function updateWords() {
  if (!current) { $('words').textContent = ''; return; }
  clearTimeout(wordsTimer);
  wordsTimer = window.setTimeout(paintWords, 250);
}
function paintWords() {
  if (!current) return;
  const n = countWords(bodyText());
  const delta = n - current.startWords;
  const b = bookOf(current.path);
  const novel = b ? bookWords(b) : n;
  // The series: every book in the same series (a book in no series counts alone).
  const sk = b?.head.text('series') || '';
  let series = 0;
  for (const x of bookDocs.values()) if (x === b || (sk && x.head.text('series') === sk)) series += x === b ? novel : bookWords(x);
  const box = $('words');
  box.replaceChildren(
    el('span', { title: delta ? `${delta > 0 ? '+' : ''}${delta.toLocaleString()} today` : 'Words in this chapter' }, `${isCardPath(current.path) ? 'Card' : W().chapter} ${n.toLocaleString()}${delta ? ` (${delta > 0 ? '+' : ''}${delta.toLocaleString()})` : ''}`),
    el('span', { title: `Words in ${b?.name || 'this book'}` }, `${W().book} ${novel.toLocaleString()}`),
    sk ? el('span', { title: `Words in every book of ${sk}` }, `${W().series} ${series.toLocaleString()}`) : '');
  novelStrip.render();
}
/** The blurb and date beside the chapter title. */
function paintTitleInfo() {
  const d = (current && chapterData(current.path)) || {};
  $('doc-blurb').textContent = String(d.alt_title || '');
  const date = String(d.dates || '').trim();
  const end = String(d.end_date || '').trim();
  $('doc-date').textContent = date ? (end ? `${date} – ${end}` : date) : '';
}

const prettify = (s: string) =>
  s.replace(/\.md$/, '').replace(/^\d+-/, '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** A card with no title of its own goes by its place in the book: "MK 2A". */
function defaultCardTitle(path: string) {
  const book = bookOf(path);
  const label = book && labels(book, chapterData).get(path);
  return label ? `${book.abbr} ${label}`.trim() : 'Untitled card';
}

function chapterTitle(path: string) {
  if (current?.path === path && current.meta.text('title')) return current.meta.text('title');
  const t = bookOf(path)?.info.get(path)?.data.title;
  if (path.includes('/cards/')) return (typeof t === 'string' && t.trim()) || defaultCardTitle(path);
  return (typeof t === 'string' && t) || index.chapterTitles[path] || prettify(path.split('/').at(-1)!);
}

// ---------- codex ----------
const EDITED: (keyof Entry)[] = ['facts', 'summary', 'aliases', 'exclude', 'tags', 'color', 'style', 'highlight_color', 'track', 'image', 'music', 'role', 'secondary', 'secondary_to', 'characters', 'secondary_color', 'secondary_style', 'secondary_highlight_color'];
const same = (a: unknown, b: unknown) => {
  const norm = (v: unknown) => (Array.isArray(v) && !v.length ? '' : v ?? '');
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
};

// Entries created or edited here are kept on this device until the site rebuilds with them.
function rebuildCodex() {
  const built = Date.parse(index.builtAt) || 0;
  const known = new Map(index.entries.map((e) => [e.id, e]));
  overlay = overlay.filter((o) => {
    const k = known.get(o.id);
    if (!k) return true;
    if (!o.savedAt || o.pending) return false;
    if (built > o.savedAt + 10 * 60 * 1000) return false;
    return !EDITED.every((f) => same(k[f], o[f]));
  });
  const over = new Set(overlay.map((o) => o.id));
  entries = [...index.entries.filter((e) => !over.has(e.id)), ...overlay];
  byId = new Map(entries.map((e) => [e.id, e]));
  appearMatcher = null;
  appearCache.clear();
  applyLenses();
  renderPanel();
  if (mode === 'family') family.render();
}

// ---------- codex settings ----------
/** Reads templates/settings.md for its newest version (the index can be a build behind). */
async function loadSettingsFile() {
  try {
    const f = await api.read(SETTINGS_PATH);
    settingsSha = f.sha;
    setSettings(normalizeSettings(splitFile(f.content).data));
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) console.warn('Could not read the codex settings', err);
  }
}
async function openSettings() {
  discardSettingsDraft();
  showingSettings = true;
  selectedEntry = null;
  editingEntry = false;
  setTab('codex');
  setPanel(true);
  settingsLoading = true;
  renderPanel();
  await loadSettingsFile();
  settingsLoading = false;
  renderPanel();
}
const settingsCtx = {
  sha: () => settingsSha,
  loading: () => settingsLoading,
  templates: () => index.templates,
  entries: () => entries,
  close: () => { showingSettings = false; renderPanel(); },
  saved: (s: ReturnType<typeof getSettings>, sha: string | undefined, newTemplates: Record<string, string>) => {
    settingsSha = sha;
    Object.assign(index.templates, newTemplates);
    showingSettings = false;
    setSettings(s);
    setStatus('Codex settings saved', 'ok');
  },
};

// ---------- color toggles above the editor ----------
// How an entry looks: its own look, else its primary's look for secondary elements, else the
// role default (incidental characters are gray to start with), else the type default (⚙ Settings).
const lookOf = (e: Entry): Entry => withDefaults(withInheritedLook(entries, e), roleOf(e));
let lenses = loadLenses();
function applyLenses() {
  useMatcher(view, new Matcher(entries.filter((e) => lenses.has('all') || lenses.has(lensOf(e))).map(lookOf)));
}
function renderLenses() {
  const box = $('lenses');
  box.replaceChildren(el('span', { className: 'lens-label' }, 'Color:'));
  for (const l of lensList()) {
    const cb = el('input', { type: 'checkbox', checked: lenses.has(l.id) });
    cb.onchange = () => {
      if (cb.checked) lenses.add(l.id); else lenses.delete(l.id);
      saveLenses(lenses);
      applyLenses();
    };
    box.append(el('label', { className: 'check', title: l.title }, cb, l.label));
  }
}
renderLenses();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role') { if (v) node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}

function showEntry(id: string | null) {
  showingSettings = false;
  selectedEntry = id;
  editingEntry = false;
  setTab('codex');
  setPanel(true);
  renderPanel();
}

function setTab(tab: Tab) {
  panelTab = tab;
  localStorage.setItem('panel-tab', tab);
  document.body.dataset.tab = tab;
  for (const t of TABS) $(`tab-${t}`).setAttribute('aria-selected', String(tab === t));
  if (tab === 'chapter') renderChapterPane();
  if (tab === 'scraps') renderScraps();
  if (tab === 'search') refreshSearch();
  paintFind();
}

function togglePanel(tab?: Tab) {
  const open = document.body.classList.contains('panel-open');
  if (!tab) { setPanel(!open); if (!open) setTab(panelTab); return; }
  if (open && panelTab === tab) { setPanel(false); return; }
  setTab(tab);
  setPanel(true);
}
/** Shows or hides the side panel; remembered between visits. */
function setPanel(open: boolean) {
  document.body.classList.toggle('panel-open', open);
  localStorage.setItem('panel-open', open ? '1' : '0');
  $('toggle-panel').setAttribute('aria-pressed', String(open));
  paintFind();
}

const colorStyle = (e: Entry) => (e.color ? `--c: ${e.color}` : '');

function renderPanel() {
  const body = $('panel-body');
  body.replaceChildren();
  if (showingSettings) return renderSettings(body, settingsCtx);
  const entry = selectedEntry ? byId.get(selectedEntry) : null;
  if (entry) return editingEntry ? renderEntryEditor(body, entry) : renderEntry(body, entry);

  const q = ($('panel-search') as HTMLInputElement).value.trim().toLowerCase();
  const matches = (e: Entry) => !q || e.name.toLowerCase().includes(q) || e.aliases.some((a) => a.toLowerCase().includes(q)) || e.summary.toLowerCase().includes(q);
  if (!entries.length) {
    body.append(el('p', { className: 'quiet' }, 'No codex entries yet. Select a word in your text and choose Add to codex.'));
    return;
  }
  const detailBox = el('input', { type: 'checkbox', checked: codexDetail });
  detailBox.onchange = () => { codexDetail = detailBox.checked; localStorage.setItem('codex-detail', codexDetail ? 'on' : 'off'); renderPanel(); };
  body.append(el('div', { className: 'codex-tools' }, el('label', { className: 'check', title: 'Show the summary line under each name' }, detailBox, 'Detail')));

  const byName = (a: Entry, b: Entry) => a.name.localeCompare(b.name);
  const row = (e: Entry, nested = false) => {
    const btn = el('button', { type: 'button', className: `entry-row${nested ? ' nested' : ''}${nested && roleOf(e) === 'tertiary' ? ' tertiary' : ''}` },
      el('span', { className: `dot cx-bg-${e.folder}`, style: colorStyle(lookOf(e)) }),
      el('span', { className: 'entry-row-text' }, el('strong', { style: roleOf(e) === 'primary' && e.color ? `color: ${e.color}` : '' }, e.name), codexDetail && e.summary ? el('small', {}, e.summary) : ''));
    btn.title = nested ? `${typeLabel(e.folder)}${e.summary ? `: ${e.summary}` : ''}` : e.summary;
    btn.onclick = () => showEntry(e.id);
    return btn;
  };
  const group = (key: string, title: string, count: number, fill: (box: HTMLElement) => void) => {
    if (!count) return;
    const open = q ? true : codexGroups[key] ?? key !== 'events';
    const det = el('details', { className: 'codex-group', open });
    det.append(el('summary', {}, el('span', {}, title), el('small', {}, String(count))));
    det.addEventListener('toggle', () => { if (!q) { codexGroups[key] = det.open; localStorage.setItem('codex-groups', JSON.stringify(codexGroups)); } });
    fill(det);
    body.append(det);
  };

  // Characters: each primary with the secondary elements and plotlines filed under them.
  const owned = new Map<string, Entry[]>();
  const placed = new Set<string>();
  for (const e of entries) {
    const p = ownerOf(entries, e);
    if (p) { owned.set(p.id, [...(owned.get(p.id) || []), e]); placed.add(e.id); }
  }
  for (const e of entries) for (const c of plotlineCharacters(entries, e)) {
    if (roleOf(c) === 'primary' && !(owned.get(c.id) || []).includes(e)) owned.set(c.id, [...(owned.get(c.id) || []), e]);
  }
  const blocks = primaries(entries).map((p): [Entry, Entry[]] => {
    const tier = (x: Entry) => (roleOf(x) === 'tertiary' ? 1 : 0);
    const kids = (owned.get(p.id) || []).filter(matches).sort((a, b) => folderRank(a.folder) - folderRank(b.folder) || tier(a) - tier(b) || byName(a, b));
    return [p, kids];
  }).filter(([p, kids]) => matches(p) || kids.length > 0);
  const looseSecondary = entries.filter((e) => roleOf(e) === 'secondary' && !placed.has(e.id) && matches(e)).sort(byName);
  const looseTertiary = entries.filter((e) => roleOf(e) === 'tertiary' && !placed.has(e.id) && matches(e)).sort(byName);
  const incidental = entries.filter((e) => roleOf(e) === 'incidental' && matches(e)).sort(byName);
  group('characters', 'Characters', blocks.reduce((n, [, k]) => n + 1 + k.length, 0) + looseSecondary.length + looseTertiary.length + incidental.length, (box) => {
    for (const [p, kids] of blocks) {
      box.append(row(p));
      for (const k of kids) box.append(row(k, true));
    }
    if (looseSecondary.length) {
      box.append(el('h4', { className: 'subgroup' }, 'Secondary'));
      for (const e of looseSecondary) box.append(row(e));
    }
    if (looseTertiary.length) {
      box.append(el('h4', { className: 'subgroup' }, 'Tertiary'));
      for (const e of looseTertiary) box.append(row(e));
    }
    if (incidental.length) {
      box.append(el('h4', { className: 'subgroup' }, 'Incidental'));
      for (const e of incidental) box.append(row(e));
    }
  });

  const order = folderOrder();
  const folders = [...order.filter((f) => f !== 'characters'), ...[...new Set(entries.map((e) => e.folder))].filter((f) => !order.includes(f))];
  for (const f of folders) {
    const list = entries.filter((e) => e.folder === f && (f === 'plotlines' || !placed.has(e.id)) && matches(e)).sort(byName);
    group(f, pluralLabel(f), list.length, (box) => { for (const e of list) box.append(row(e)); });
  }
  if (!body.querySelector('.codex-group')) body.append(el('p', { className: 'quiet' }, 'No entries match.'));
}
let codexDetail = localStorage.getItem('codex-detail') !== 'off';
const codexGroups: Record<string, boolean> = (() => { try { return JSON.parse(localStorage.getItem('codex-groups') || '{}'); } catch { return {}; } })();

function renderEntry(body: HTMLElement, e: Entry, center = false) {
  if (!center) {
    const back = el('button', { type: 'button', className: 'link' }, '← All entries');
    back.onclick = () => showEntry(null);
    const big = el('button', { type: 'button', className: 'link', title: 'Open this entry in the Codex view' }, 'Open in Codex view');
    big.onclick = () => showCodexPage(e.id);
    body.append(el('div', { className: 'entry-top' }, back, big));
  }
  const name = el('h2', { className: 'entry-name' }, e.name);
  body.append(name);
  // A picture dropped or pasted on an entry opens it for editing with the picture in place, to save or cancel.
  imageZone(body, { broad: true, when: () => name.isConnected, use: (file) => { droppedPicture = file; edit.click(); } });
  const meta = el('div', { className: 'entry-meta' }, el('span', { className: `cx-badge cx-bg-${e.folder}`, style: colorStyle(e) }, typeLabel(e.folder)));
  if (e.status) meta.append(el('span', { className: 'cx-status' }, e.status));
  const edit = el('button', { type: 'button', className: 'link edit-entry' }, 'Edit');
  edit.onclick = () => { if (center) { selectedEntry = e.id; showingSettings = false; setTab('codex'); setPanel(true); } editingEntry = true; renderPanel(); };
  meta.append(edit);
  body.append(meta);
  if (e.tags?.length) body.append(el('div', { className: 'tags' }, ...e.tags.map((t) => el('span', { className: 'tag' }, t))));
  if (e.image) body.append(el('img', { className: 'entry-img', src: `${MEDIA}/${e.image}`, alt: e.name, onerror: (ev: Event) => (ev.target as HTMLElement).remove() }));
  if (e.summary) body.append(el('p', { className: 'entry-summary' }, e.summary));
  if (e.music?.some((x) => x.trim())) {
    const play = el('button', { type: 'button', className: 'button play-music' }, `▶ Play ${e.name}’s music`);
    play.onclick = () => player.playEntry(e);
    body.append(play);
  }

  const facts: [string, string][] = [];
  if (e.aliases.length) facts.push(['Also called', e.aliases.join(', ')]);
  if (e.folder === 'characters') facts.push(['Role', ROLES.find((r) => r.id === roleOf(e))?.label || '']);
  else if (e.secondary) facts.push(['Secondary', 'Yes']);
  const owner = ownerOf(entries, e);
  if (owner) facts.push(['Secondary to', owner.name]);
  const pc = plotlineCharacters(entries, e);
  if (pc.length) facts.push(['Characters', pc.map((c) => c.name).join(', ')]);
  const labels: Record<string, string> = { home: 'Home', members: 'Members', nation: 'Nation', organizations: 'Belongs to', parents: 'Parents', adoptive_parents: 'Adoptive parents', spouse: 'Spouse', children: 'Children', born: 'Born', died: 'Died', date: 'Date', place: 'Place', participants: 'Who' };
  for (const [k, label] of Object.entries(labels)) {
    const v = e.facts?.[k];
    const raw = v;
    const text = (Array.isArray(raw) ? raw.join(', ') : raw || '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a);
    if (text) facts.push([label, text]);
  }
  if (facts.length) {
    const dl = el('dl', { className: 'facts' });
    for (const [k, v] of facts) dl.append(el('dt', {}, k), el('dd', {}, v));
    body.append(dl);
  }
  body.append(appearsIn(e));

  if (e.excerpt) {
    const wrap = el('div', { className: 'excerpt' });
    for (const block of e.excerpt.split(/\n{2,}/)) {
      const text = block.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a).trim();
      if (!text) continue;
      const h = text.match(/^#{1,6}\s+(.*)$/);
      wrap.append(h ? el('h4', {}, h[1]) : el('p', {}, text.replace(/^[-*]\s+/gm, '• ')));
    }
    body.append(wrap);
  }
  if (DEMO) return; // the demo has no codex site to open
  if (e.pending) {
    body.append(el('p', { className: 'quiet' }, 'Saved to the codex. Its full page appears on the site after the next update, in about two minutes.'));
  } else {
    body.append(el('a', { className: 'button', href: e.url, target: '_blank', rel: 'noopener' }, 'Open full entry ↗'));
  }
}

// The color of a chapter's point-of-view character, for chapter titles.
const chapterColor = (path: string) => povColor(entries, chapterData(path)?.pov);

// ---------- appears in ----------
// Which chapters mention an entry, found with the same name matching that colors the text.
let appearMatcher: Matcher | null = null;
const appearCache = new Map<string, { text: string; ids: Set<string> }>();

function chapterIds(path: string, text: string) {
  const hit = appearCache.get(path);
  if (hit && hit.text === text) return hit.ids;
  appearMatcher ||= new Matcher(entries);
  const ids = new Set(appearMatcher.find(text).map((h) => h.entry.id));
  appearCache.set(path, { text, ids });
  return ids;
}

function appearsIn(e: Entry) {
  const box = el('div', { className: 'appears' }, el('strong', {}, 'Appears in: '), el('span', { className: 'quiet' }, e.track ? 'checking…' : 'not tracked (coloring is off for this entry)'));
  if (!e.track) return box;
  void (async () => {
    // Let the card attach the box first: when every chapter is already loaded nothing below waits,
    // and the "still on screen" check would otherwise run before the box is on screen at all.
    await Promise.resolve();
    const books = [...bookDocs.values()].filter((b) => b.story.length);
    for (const b of books) {
      const missing = b.paths.filter((p) => p.includes('/chapters/') && !segs.has(p) && p !== current?.path && !b.info.has(p));
      if (missing.length) await b.loadInfo(missing);
    }
    if (selectedEntry !== e.id || !box.isConnected) return;
    const lines: HTMLElement[] = [];
    for (const b of books) {
      const nums = numbering(b, chapterData);
      const links: HTMLElement[] = [];
      for (const p of b.paths.filter((x) => x.includes('/chapters/'))) {
        const text = segs.has(p) || current?.path === p ? textOf(p) : splitFile(b.info.get(p)?.text || '').body;
        if (!chapterIds(p, text).has(e.id)) continue;
        const n = nums.get(p);
        const a = el('button', { type: 'button', className: 'link appear-ch', title: chapterTitle(p) }, n ? (n.chapter === 0 ? 'Prologue' : String(n.chapter)) : '?');
        a.onclick = () => { if (mode !== 'write') setMode('write'); void openFile(p); };
        links.push(a);
      }
      if (links.length) lines.push(el('div', { className: 'appear-book' }, el('span', {}, `${b.name || index.bookNames[b.folder] || prettify(b.folder.split('/').at(-1)!)}: `), ...links.flatMap((l, i) => (i ? [', ', l] : [l]))));
    }
    box.replaceChildren(el('strong', {}, 'Appears in: '));
    if (lines.length) box.append(...lines);
    else box.append(el('span', { className: 'quiet' }, 'no chapters yet'));
  })();
  return box;
}

// ---------- edit an entry ----------
/** A picture dropped on an entry that was not being edited yet. */
let droppedPicture: File | null = null;

function renderEntryEditor(body: HTMLElement, e: Entry) {
  const form = el('form', { className: 'entry-edit' });
  form.append(el('h2', { className: 'entry-name' }, e.name));
  const topActions = el('div', { className: 'actions top' });
  form.append(topActions);
  const field = (label: string, input: HTMLElement, hint = '') => {
    const l = el('label', {}, label);
    if (hint) l.append(el('small', {}, ` ${hint}`));
    l.append(input);
    form.append(l);
  };
  const aliases = el('input', { name: 'aliases', value: e.aliases.join(', '), autocomplete: 'off' });
  const summary = el('textarea', { name: 'summary', rows: 3, value: e.summary });
  const tags = el('input', { name: 'tags', value: (e.tags || []).join(', '), autocomplete: 'off', placeholder: 'main cast, royal, deceased' });
  field('Other names', aliases, '(separated by commas)');
  const exclude = el('input', { name: 'exclude', value: (e.exclude || []).join(', '), autocomplete: 'off', placeholder: 'William Wallace' });
  field('Not this entry', exclude, '(phrases that contain a name but mean someone else; never colored)');
  field('Summary', summary, '(shown in pop-up cards)');
  field('Tags', tags, '(separated by commas)');

  // Role and secondary placement
  const isChar = e.folder === 'characters';
  let role = roleOf(e) || 'secondary';
  const roleRow = el('div', { className: 'role-row' });
  if (isChar) {
    for (const r of ROLES) {
      const rb = el('input', { type: 'radio', name: 'role', value: r.id, checked: role === r.id });
      rb.onchange = () => { role = r.id; paintRole(); };
      roleRow.append(el('label', { className: 'check' }, rb, r.label));
    }
    form.append(el('div', { className: 'field-label' }, 'Role'), roleRow);
  }
  const secBox = el('input', { type: 'checkbox', checked: !!e.secondary });
  const secLabel = el('label', { className: 'check' }, secBox, 'Secondary element');
  if (!isChar) form.append(secLabel);
  const ownerSel = el('select', { name: 'secondary_to' });
  ownerSel.append(el('option', { value: '' }, 'Not placed yet'));
  const currentOwner = ownerOf(entries, { ...e, secondary: true, role: 'secondary' });
  for (const p of primaries(entries).filter((p) => p.id !== e.id)) ownerSel.append(el('option', { value: p.id, selected: currentOwner?.id === p.id }, p.name));
  const ownerField = el('label', {}, 'Secondary to', el('small', {}, ' (files it under that character and gives it their secondary look)'), ownerSel);
  form.append(ownerField);
  secBox.onchange = () => paintRole();

  // Plotlines: which characters they belong to
  const charBoxes = new Map<string, HTMLInputElement>();
  if (e.folder === 'plotlines') {
    const have = new Set(plotlineCharacters(entries, e).map((c) => c.id));
    const wrap = el('div', { className: 'looks' });
    const chars = entries.filter((x) => x.folder === 'characters').sort((a, b) => (roleOf(a) === 'primary' ? 0 : 1) - (roleOf(b) === 'primary' ? 0 : 1) || a.name.localeCompare(b.name));
    for (const c of chars) {
      const cb = el('input', { type: 'checkbox', checked: have.has(c.id) });
      charBoxes.set(c.id, cb);
      wrap.append(el('label', { className: 'check' }, cb, c.name));
    }
    form.append(el('div', { className: 'field-label' }, 'Characters', el('small', {}, ' (it shows under each one in the codex list)')), wrap);
  }

  // Characters and families: the links that draw the Trees. Each picks characters by name.
  const famPickers = new Map<string, () => string[]>();
  const isFamily = e.folder === 'families' || e.type === 'family';
  if (isChar || isFamily) {
    const others = entries.filter((x) => x.folder === 'characters' && x.id !== e.id).sort((a, b) => a.name.localeCompare(b.name));
    const dl = el('datalist', { id: `fam-names-${e.id.replace(/\W/g, '-')}` });
    for (const c of others) dl.append(el('option', { value: c.name }));
    const fam = el('fieldset', { className: 'sec-look family-edit' }, el('legend', {}, isFamily ? 'Members' : 'Family'), dl,
      el('p', { className: 'quiet' }, isFamily
        ? 'Everyone shown on this family’s tree. How they are related comes from each character’s own Family links.'
        : 'Shown in the Trees. You only need to add a link on one side: listing a child here also makes this character their parent. Drag children to put them in birth order.'));
    const picker = (key: string, label: string, single = false, orderable = false) => {
      const raw = e.facts?.[key];
      let items = (Array.isArray(raw) ? raw : raw ? [String(raw)] : []).map(String).filter(Boolean);
      const chips = el('div', { className: 'fam-chips' });
      const input = el('input', { type: 'text', placeholder: single ? 'Name' : 'Add a name', autocomplete: 'off' });
      input.setAttribute('list', dl.id);
      let dragFrom = -1;
      const paint = () => {
        chips.replaceChildren(...items.map((it, i) => {
          const x = el('button', { type: 'button', className: 'link', title: 'Remove' }, '✕');
          x.onclick = () => { items.splice(i, 1); paint(); };
          const chip = el('span', { className: `fam-chip${orderable ? ' orderable' : ''}` }, orderable ? el('span', { className: 'fam-grip', 'aria-hidden': 'true' }, '⠿') : '', linkLabel(it), x);
          if (orderable && items.length > 1) {
            chip.draggable = true;
            chip.title = 'Drag to change the order';
            chip.addEventListener('dragstart', (ev) => { dragFrom = i; chip.classList.add('dragging'); ev.dataTransfer?.setData('text/plain', String(i)); });
            chip.addEventListener('dragend', () => { chip.classList.remove('dragging'); chips.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after')); });
            chip.addEventListener('dragover', (ev) => {
              if (dragFrom < 0) return;
              ev.preventDefault();
              const r = chip.getBoundingClientRect();
              const after = ev.clientX > r.left + r.width / 2;
              chips.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after'));
              chip.classList.add(after ? 'drop-after' : 'drop-before');
            });
            chip.addEventListener('drop', (ev) => {
              ev.preventDefault();
              if (dragFrom < 0) return;
              const r = chip.getBoundingClientRect();
              let to = i + (ev.clientX > r.left + r.width / 2 ? 1 : 0);
              const [moved] = items.splice(dragFrom, 1);
              if (dragFrom < to) to -= 1;
              items.splice(to, 0, moved);
              dragFrom = -1;
              paint();
            });
          }
          return chip;
        }));
        input.hidden = single && items.length > 0;
      };
      const addName = () => {
        const name = input.value.trim();
        if (!name) return;
        const c = others.find((o) => o.name.toLowerCase() === name.toLowerCase() || o.aliases.some((a) => a.toLowerCase() === name.toLowerCase()));
        const link = c ? wikiLink(c.path, c.name) : `[[${name}]]`;
        if (!items.includes(link)) items = single ? [link] : [...items, link];
        input.value = '';
        paint();
      };
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); addName(); } });
      input.addEventListener('change', addName);
      paint();
      fam.append(el('div', { className: 'field-label' }, label), chips, input);
      famPickers.set(key, () => { if (input.value.trim()) addName(); return items; });
    };
    if (isFamily) picker('members', 'Members', false, true);
    else {
      picker('parents', 'Parents');
      picker('adoptive_parents', 'Adoptive parents');
      picker('spouse', 'Spouse', true);
      picker('children', 'Children', false, true);
    }
    form.append(fam);
  }
  const familyChanges = (): Record<string, string | string[]> => {
    const out: Record<string, string | string[]> = {};
    for (const [k, get] of famPickers) out[k] = k === 'spouse' ? get()[0] || '' : get();
    return out;
  };

  let image = e.image || '';
  const imgBox = el('div', { className: 'img-field' });
  const imgError = el('p', { className: 'error', role: 'alert' });
  const paintImage = () => {
    imgBox.replaceChildren();
    if (image) imgBox.append(el('img', { src: `${MEDIA}/${image}`, alt: '' }));
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const pick = el('button', { type: 'button', className: 'link' }, image ? 'Replace image' : '+ Add image');
    pick.onclick = () => file.click();
    file.onchange = () => { const f = file.files?.[0]; if (f) void takeImage(f); };
    const actions = el('div', { className: 'img-actions' }, pick, file);
    if (image) {
      const rm = el('button', { type: 'button', className: 'link' }, 'Remove');
      rm.onclick = () => { image = ''; paintImage(); };
      actions.append(rm);
    }
    imgBox.append(actions, el('small', {}, 'Or drop a picture here, or paste one.'));
  };
  const takeImage = async (f: File) => {
    imgBox.querySelector('.img-actions')!.replaceChildren('Uploading…');
    imgError.textContent = '';
    save.disabled = saveTop.disabled = true; // saving now would leave the picture out
    try { image = await uploadImage(f, e); }
    catch (err) { imgError.textContent = err instanceof ApiError ? err.message : 'Could not upload the image.'; }
    save.disabled = saveTop.disabled = false;
    paintImage();
    imgBox.scrollIntoView({ block: 'nearest' });
  };
  imageZone(imgBox, { use: takeImage });
  imageZone(form, { broad: true, use: takeImage, over: () => imgBox.classList.add('image-over'), out: () => imgBox.classList.remove('image-over') });
  paintImage();
  form.append(el('div', { className: 'field-label' }, 'Image'), imgBox, imgError);
  const music = el('textarea', { name: 'music', rows: 2, value: (e.music || []).join('\n'), placeholder: 'https://suno.com/playlist/…', spellcheck: false });
  field('Music', music, '(Suno song, playlist or album links, one per line)');

  let color = e.color || '';
  let hl = e.highlight_color || '';
  const chosen = new Set(e.style?.length ? looks(e.style) : ['text']);
  const preview = el('span', {}, e.name);

  const swatchRow = (get: () => string, put: (c: string) => void, defLabel: string, defTitle: string) => {
    const row = el('div', { className: 'swatches' });
    const picker = el('input', { type: 'color', value: get() || '#7c3aed', title: 'Any color' });
    const def = el('button', { type: 'button', className: 'swatch default', title: defTitle }, defLabel);
    def.dataset.color = '';
    def.onclick = () => { put(''); paint(); };
    row.append(def);
    for (const c of SWATCHES) {
      const b = el('button', { type: 'button', className: 'swatch', title: c });
      b.style.background = c;
      b.dataset.color = c;
      b.onclick = () => { put(c); picker.value = c; paint(); };
      row.append(b);
    }
    picker.oninput = () => { put(picker.value); paint(); };
    row.append(picker);
    return row;
  };
  const mainRow = swatchRow(() => color, (c) => { color = c; }, 'Type color', 'Use the color for its type');
  const hlRow = swatchRow(() => hl, (c) => { hl = c; }, 'Same color', 'Highlight in the main color');
  form.append(el('div', { className: 'field-label' }, 'Color'), mainRow);

  const LABELS: Record<string, string> = { text: 'Colored text', bold: 'Bold', italic: 'Italic', underline: 'Underline', box: 'Box', highlight: 'Highlight' };
  const lookBox = el('div', { className: 'looks' });
  const boxes = new Map<string, HTMLInputElement>();
  for (const l of LOOKS) {
    const cb = el('input', { type: 'checkbox', checked: chosen.has(l) });
    cb.onchange = () => { chosen.delete(PLAIN); if (cb.checked) chosen.add(l); else chosen.delete(l); paint(); };
    boxes.set(l, cb);
    lookBox.append(el('label', { className: 'check' }, cb, LABELS[l]));
  }
  const PRESETS: [string, string[]][] = [
    ['Spotlight', ['text', 'bold', 'box', 'highlight']],
    ['Strong', ['text', 'bold', 'underline']],
    ['Supporting', ['text', 'underline']],
    ['Quiet', ['text']],
  ];
  const presets = el('div', { className: 'presets' }, el('small', {}, 'Quick looks:'));
  for (const [name, set] of PRESETS) {
    const b = el('button', { type: 'button', className: 'link' }, name);
    b.onclick = () => { chosen.clear(); for (const l of set) chosen.add(l); for (const [l, cb] of boxes) cb.checked = chosen.has(l); paint(); };
    presets.append(b);
  }
  const clearMain = el('button', { type: 'button', className: 'link remove-all', title: 'No color, highlight or styling: the name looks like the rest of the text' }, '✕ Remove all');
  clearMain.onclick = () => { chosen.clear(); chosen.add(PLAIN); color = ''; hl = ''; for (const cb of boxes.values()) cb.checked = false; paint(); };
  presets.append(clearMain);
  form.append(el('div', { className: 'field-label' }, 'Look'), lookBox, presets);
  const hlField = el('div', { className: 'hl-field' }, el('div', { className: 'field-label' }, 'Highlight color'), hlRow);
  form.append(hlField);

  // Primaries: the default look their secondary elements pick up.
  let secColor = e.secondary_color || '';
  let secHl = e.secondary_highlight_color || '';
  const secChosen = new Set(e.secondary_style?.length ? looks(e.secondary_style) : []);
  const secPreview = el('span', {}, 'Secondary name');
  const secColorRow = swatchRow(() => secColor, (c) => { secColor = c; }, 'Type color', 'Use the color for its type');
  const secLooks = el('div', { className: 'looks' });
  const secBoxes: HTMLInputElement[] = [];
  for (const l of LOOKS) {
    const cb = el('input', { type: 'checkbox', checked: secChosen.has(l) });
    cb.onchange = () => { secChosen.delete(PLAIN); if (cb.checked) secChosen.add(l); else secChosen.delete(l); paint(); };
    secBoxes.push(cb);
    secLooks.append(el('label', { className: 'check' }, cb, LABELS[l]));
  }
  const clearSec = el('button', { type: 'button', className: 'link remove-all', title: 'Secondary elements show as plain text, with no color or styling' }, '✕ Remove all');
  clearSec.onclick = () => { secChosen.clear(); secChosen.add(PLAIN); secColor = ''; secHl = ''; for (const cb of secBoxes) cb.checked = false; paint(); };
  secLooks.append(clearSec);
  const secHlRow = swatchRow(() => secHl, (c) => { secHl = c; }, 'Same color', 'Highlight in the main color');
  const secHlField = el('div', { className: 'hl-field' }, el('div', { className: 'field-label' }, 'Highlight color'), secHlRow);
  const secSection = el('fieldset', { className: 'sec-look' },
    el('legend', {}, 'Look for their secondary elements'),
    el('p', { className: 'quiet' }, 'Secondary characters, places and other entries placed under this character use this look unless they have their own.'),
    secColorRow, secLooks, secHlField, el('p', { className: 'preview-line' }, 'Preview: ', secPreview));
  if (isChar) form.append(secSection);

  const paintRole = () => {
    const secondary = isChar ? isUnderRole(role) : secBox.checked;
    ownerField.style.display = secondary ? '' : 'none';
    secSection.style.display = isChar && role === 'primary' ? '' : 'none';
  };
  paintRole();

  const paint = () => {
    for (const [row, val] of [[mainRow, color], [hlRow, hl], [secColorRow, secColor], [secHlRow, secHl]] as const)
      for (const b of row.querySelectorAll<HTMLButtonElement>('button')) b.setAttribute('aria-pressed', String((b.dataset.color || '') === val));
    hlField.hidden = !chosen.has('highlight');
    const entryLook = { folder: e.folder, style: chosen.has(PLAIN) ? [PLAIN] : LOOKS.filter((l) => chosen.has(l)), color, highlight_color: hl };
    preview.className = `${lookClass(entryLook)} preview`;
    preview.setAttribute('style', lookStyle(entryLook));
    const secLook = { folder: e.folder, style: secChosen.has(PLAIN) ? [PLAIN] : LOOKS.filter((l) => secChosen.has(l)), color: secColor, highlight_color: secHl };
    secPreview.className = `${lookClass(secLook)} preview`;
    secPreview.setAttribute('style', lookStyle(secLook));
    secHlField.hidden = !secChosen.has('highlight');
  };

  const track = el('input', { type: 'checkbox', checked: e.track });
  const trackLabel = el('label', { className: 'check' }, track, 'Color this name in my writing');
  form.append(trackLabel, el('p', { className: 'preview-line' }, 'Preview: ', preview));
  paint();

  const error = el('p', { className: 'error', role: 'alert' });
  const cancel = el('button', { type: 'button' }, 'Cancel');
  cancel.onclick = () => { editingEntry = false; renderPanel(); };
  const save = el('button', { type: 'submit', className: 'primary' }, 'Save entry');
  const cancelTop = el('button', { type: 'button' }, 'Cancel');
  cancelTop.onclick = cancel.onclick;
  const saveTop = el('button', { type: 'submit', className: 'primary' }, 'Save entry');
  topActions.append(cancelTop, saveTop);
  form.append(error, el('div', { className: 'actions' }, cancel, save));
  const placement = () => {
    const out: Record<string, string | string[] | boolean> = {};
    const secondary = isChar ? isUnderRole(role) : secBox.checked;
    if (isChar) out.role = role; else out.secondary = secondary;
    const owner = secondary ? byId.get(ownerSel.value) : undefined;
    out.secondary_to = owner ? wikiLink(owner.path, owner.name) : '';
    if (e.folder === 'plotlines') {
      out.characters = [...charBoxes].filter(([, cb]) => cb.checked).map(([id]) => byId.get(id)).filter((c): c is Entry => !!c).map((c) => wikiLink(c.path, c.name));
    }
    if (isChar && role === 'primary') {
      out.secondary_color = secColor;
      out.secondary_style = secChosen.has(PLAIN) ? [PLAIN] : LOOKS.filter((l) => secChosen.has(l));
      out.secondary_highlight_color = secChosen.has('highlight') ? secHl : '';
    }
    return out;
  };
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
    const changes = {
      aliases: list(aliases.value), exclude: list(exclude.value), summary: summary.value.trim(), tags: list(tags.value),
      color, style: chosen.has(PLAIN) ? [PLAIN] : LOOKS.filter((l) => chosen.has(l)), highlight_color: chosen.has('highlight') ? hl : '', track: track.checked, image,
      ...placement(),
      ...familyChanges(),
      music: music.value.split(/\s+/).map((x) => x.trim()).filter((x) => /^https:\/\/(www\.)?suno\./.test(x)),
    };
    save.disabled = saveTop.disabled = true;
    error.textContent = '';
    try {
      const remote = await api.read(e.path);
      const text = updateFields(remote.content, changes);
      await api.write(e.path, text, remote.sha);
      const fam = familyChanges();
      const updated: Entry = { ...e, ...changes, facts: { ...e.facts, ...fam }, savedAt: Date.now() };
      for (const k of Object.keys(fam)) delete (updated as unknown as Record<string, unknown>)[k];
      // Children keep one order: a co-parent who lists the same children gets the new order too.
      if (Array.isArray(fam.children) && JSON.stringify(fam.children) !== JSON.stringify(e.facts?.children || [])) {
        await syncChildOrder(updated, fam.children);
      }
      overlay = overlay.filter((o) => o.id !== e.id).concat(updated);
      await store.setOverlay(overlay);
      editingEntry = false;
      rebuildCodex();
    } catch (err) {
      error.textContent = err instanceof ApiError ? err.message : 'Could not save the entry.';
    } finally {
      save.disabled = saveTop.disabled = false;
    }
  };
  body.append(form);
  if (droppedPicture) { const f = droppedPicture; droppedPicture = null; void takeImage(f); }
}


/** Puts the same children in the same order in each co-parent's Children list. */
async function syncChildOrder(parent: Entry, order: string[]) {
  const chars = entries.filter((x) => x.folder === 'characters');
  const idOf = (ref: string) => resolveRef(chars, ref)?.id || linkLabel(ref).toLowerCase();
  const rank = new Map(order.map((c, i) => [idOf(c), i]));
  const coParents = new Set<Entry>();
  for (const s of [parent.facts?.spouse].flat().filter(Boolean)) { const c = resolveRef(chars, String(s)); if (c) coParents.add(c); }
  for (const kid of order) { const k = resolveRef(chars, kid); for (const p of [k?.facts?.parents].flat().filter(Boolean)) { const c = resolveRef(chars, String(p)); if (c && c.id !== parent.id) coParents.add(c); } }
  for (const c of coParents) {
    const theirs = (Array.isArray(c.facts?.children) ? c.facts!.children : []).map(String);
    const shared = theirs.filter((x) => rank.has(idOf(x)));
    if (shared.length < 2) continue;
    const sorted = [...shared].sort((a, b) => rank.get(idOf(a))! - rank.get(idOf(b))!);
    let i = 0;
    const next = theirs.map((x) => (rank.has(idOf(x)) ? sorted[i++] : x));
    if (JSON.stringify(next) === JSON.stringify(theirs)) continue;
    try {
      const remote = await api.read(c.path);
      await api.write(c.path, updateFields(remote.content, { children: next }), remote.sha);
      overlay = overlay.filter((o) => o.id !== c.id).concat({ ...c, facts: { ...c.facts, children: next }, savedAt: Date.now() });
    } catch { /* the tree still follows this parent's order */ }
  }
}

// ---------- chapter info ----------
function scheduleCast() {
  clearTimeout(castTimer);
  castTimer = window.setTimeout(() => { if (panelTab === 'chapter') renderCast(); }, 600);
}

function castOf(text: string) {
  const counts = new Map<string, number>();
  for (const h of new Matcher(entries).find(text)) counts.set(h.entry.id, (counts.get(h.entry.id) || 0) + 1);
  return [...counts].map(([id, n]) => ({ entry: byId.get(id)!, n })).filter((x) => x.entry);
}

// Keeps the chapter's header lists of characters and places in step with the text, for Obsidian and planning.
function syncCast(f: Open) {
  if (castInto(f.meta, textOf(f.path))) f.head = f.meta.toString();
}
function castInto(meta: Header, text: string) {
  const cast = castOf(text);
  const links = (folder: string) => cast.filter((c) => c.entry.folder === folder)
    .sort((a, b) => a.entry.name.localeCompare(b.entry.name)).map((c) => wikiLink(c.entry.path, c.entry.name));
  let changed = false;
  for (const [key, folder] of [['characters', 'characters'], ['places', 'places']]) {
    const want = links(folder);
    if (!want.length && !meta.list(key).length) continue;
    changed = meta.set(key, want) || changed;
  }
  return changed;
}

// ---------- the Card panel keeps its changes until Save (or Cancel) ----------
// Its fields edit a copy of the header; Save copies them into the file and saves, Cancel throws them away.
const PANE_KEYS = ['title', 'auto_title', 'kind', 'alt_title', 'pov', 'costar', 'dates', 'end_date', 'summary', 'subplots', 'context', 'notes'];
let paneHead: Header | null = null;
let panePath = '';
let paneMove: { book: string; place: string } | null = null;
/** A card just made with + that has never been saved with anything in it: Cancel takes it away again. */
let freshCard = '';
const paneDirty = () => {
  if (!paneHead || !current || panePath !== current.path) return false;
  if (paneMove) return true;
  return PANE_KEYS.some((k) => JSON.stringify(paneHead!.get(k) ?? '') !== JSON.stringify(current!.meta.get(k) ?? ''));
};
function paintPaneBar() {
  const bar = document.getElementById('pane-save');
  if (!bar) return;
  const dirty = paneDirty();
  bar.classList.toggle('dirty', dirty);
  for (const b of bar.querySelectorAll('button')) (b as HTMLButtonElement).disabled = !dirty && !(b.classList.contains('pane-cancel') && freshCard === current?.path);
  const note = bar.querySelector('.pane-note');
  if (note) note.textContent = dirty ? 'Unsaved changes' : freshCard === current?.path ? 'New card' : 'All saved';
}
function setMeta(key: string, value: string | string[]) {
  if (!current || !paneHead || !paneHead.set(key, value)) return;
  paintPaneBar();
}

/** Saves what the Card panel holds: its fields, then a move to another book or place. */
async function commitPane() {
  if (!current || !paneHead || panePath !== current.path) return;
  const path = current.path;
  const book = bookOf(path);
  const changed = PANE_KEYS.filter((k) => JSON.stringify(paneHead!.get(k) ?? '') !== JSON.stringify(current!.meta.get(k) ?? ''));
  for (const k of changed) {
    const v = paneHead.get(k);
    if (typeof v === 'boolean') current.meta.setBool(k, v);
    else if (v == null) current.meta.set(k, '');
    else current.meta.setValue(k, v);
  }
  const move = paneMove;
  paneMove = null;
  if (changed.length) {
    current.head = current.meta.toString();
    markDirty();
    if (changed.includes('title') && !isCardPath(path) && current.meta.text('title')) index.chapterTitles[path] = current.meta.text('title');
    paintTitleInfo();
    $('doc-title').textContent = chapterTitle(path);
    paintHead();
  }
  freshCard = '';
  paneHead = null;
  if (book && (changed.includes('pov') || changed.includes('title') || changed.includes('auto_title'))) await renumber(book);
  else await saveNow();
  if (move && book) await moveCard(path, book, move.book, move.place);
  renderNav();
  if (mode === 'board') board.render();
  if (mode === 'timeline') timeline.render();
  renderChapterPane();
}

/** Throws away what the Card panel holds. A brand-new, still empty card goes away again. */
async function cancelPane() {
  const path = current?.path || '';
  paneHead = null;
  paneMove = null;
  if (path && freshCard === path && !bodyText().trim()) {
    freshCard = '';
    if (bookOf(path)) { await removeCard(path, 'Remove an unused new card'); return; }
  }
  freshCard = '';
  renderChapterPane();
}

/** Deletes a card for good (never a chapter) and opens the item before it. */
async function removeCard(path: string, message: string) {
  const book = bookOf(path);
  if (!book || !isCardPath(path)) return;
  const i = book.paths.indexOf(path);
  const back = book.paths[i - 1] || book.paths[i + 1];
  await runBookTask(async () => {
    const s0 = book.story.slice();
    const sec0 = book.sections.map((x) => x.before);
    book.releaseSections([book.rel(path)]);
    book.story = book.story.filter((r) => r !== book.rel(path));
    if (current?.path === path) { current = null; paneHead = null; paneMove = null; freshCard = ''; }
    try { await applyOrder(book, message, { deletes: [path] }); }
    catch (err) { book.story = s0; book.sections.forEach((x, k) => { x.before = sec0[k]; }); throw err; }
    void store.delDraft(path);
  });
  renderNav();
  if (mode === 'board') board.render();
  if (mode === 'timeline') timeline.render();
  if (back) await openFile(back);
}

/** Where a card number puts a card in a book: right after that chapter and the cards that follow it
 * (so a second card at 12 becomes 12B beside 12A), or at the end when the number is past the last chapter. */
function placeIndex(book: Book, place: string, skip: string) {
  const paths = book.paths.filter((p) => p !== skip);
  const n = parseInt(place, 10);
  if (!Number.isFinite(n)) return paths.length;
  const nums = numbering(book, chapterData);
  const lastChapter = paths.reduce((x, p, i) => (isCardPath(p) ? x : i), -1);
  // Past an item and the lettered cards that belong to it.
  const afterLetters = (i: number) => {
    i++;
    while (i < paths.length && isCardPath(paths[i]) && (i < lastChapter || chapterData(paths[i])?.follows === true)) i++;
    return i;
  };
  const at = paths.findIndex((p) => !isCardPath(p) && nums.get(p)?.chapter === n);
  if (at < 0) {
    // Past the last chapter, cards are numbered by position: a card typed as an existing number goes right after it.
    const lab = labels(book, chapterData);
    const same = paths.findIndex((p) => isCardPath(p) && lab.get(p) === String(n));
    return same < 0 ? paths.length : afterLetters(same);
  }
  return afterLetters(at);
}

async function moveCard(path: string, from: Book, toFolder: string, place: string) {
  const to = bookDocs.get(toFolder) || from;
  const index = placeIndex(to, place, path);
  // Given the number of something already there, it takes that number's next letter; otherwise it is next in line.
  const rest0 = to.paths.filter((p) => p !== path);
  const n = parseInt(place, 10);
  const follows = Number.isFinite(n) && index > 0 && (index < rest0.length || parseInt((labels(to, chapterData).get(rest0[index - 1]) || '').replace(/^\D+/, ''), 10) === n);
  if (to !== from) { await transfer([path], from, to, index, { follows }); return; }
  await runBookTask(async () => {
    const rel = from.rel(path);
    const s0 = from.story.slice();
    const sec0 = from.sections.map((x) => x.before);
    from.releaseSections([rel]);
    const rest = from.story.filter((r) => r !== rel);
    // The story list can hold more than the paths (sections live beside it), so place by the item that comes after.
    const nextPath = from.paths.filter((p) => p !== path)[index];
    const at = nextPath ? rest.indexOf(from.rel(nextPath)) : rest.length;
    rest.splice(at < 0 ? rest.length : at, 0, rel);
    from.story = rest;
    const fields = new Map((chapterData(path)?.follows === true) === follows ? [] : [[path, { follows }]]);
    try { await applyOrder(from, `Move ${chapterTitle(path)}`, { fields }); }
    catch (err) { from.story = s0; from.sections.forEach((x, k) => { x.before = sec0[k]; }); throw err; }
  });
}

function renderChapterPane() {
  const body = $('chapter-body');
  body.replaceChildren();
  if (!current) { body.append(el('p', { className: 'quiet' }, 'Open a chapter to see its details.')); return; }
  const path = current.path;
  if (!paneHead || panePath !== path || !paneDirty()) { paneHead = new Header(current.meta.toString()); panePath = path; paneMove = null; }
  const m = paneHead;
  const form = el('div', { className: 'chapter-info' });
  // Save / Cancel: nothing typed here is saved until Save.
  const saveBtn = el('button', { type: 'button', className: 'primary pane-save-btn' }, 'Save');
  saveBtn.onclick = () => void commitPane();
  const cancelBtn = el('button', { type: 'button', className: 'pane-cancel' }, 'Cancel');
  cancelBtn.onclick = () => void cancelPane();
  form.append(el('div', { id: 'pane-save' }, el('span', { className: 'pane-note' }), cancelBtn, saveBtn));
  const text = (key: string, label: string, placeholder = '', hint = '') => {
    const input = el('input', { value: m.text(key), placeholder, autocomplete: 'off' });
    input.addEventListener('input', () => setMeta(key, input.value));
    const l = el('label', {}, label);
    if (hint) l.append(el('small', {}, ` ${hint}`));
    l.append(input);
    form.append(l);
    return input;
  };
  const area = (key: string, label: string, rows: number, placeholder = '') => {
    const input = el('textarea', { value: m.text(key), rows, placeholder });
    input.addEventListener('input', () => setMeta(key, input.value));
    form.append(el('label', {}, label, input));
  };

  const book = bookOf(path);
  const isCard = isCardPath(path);
  if (book) {
    const after = el('button', { type: 'button', className: 'button add-after-wide' }, '+ Blank card after this');
    after.onclick = () => void addCard(book, book.paths.indexOf(path) + 1, { follows: true });
    const cont = el('button', { type: 'button', className: 'button add-after-wide', title: 'A new card after this one with the same point of view and date' }, '↪ Continue: same POV and date');
    cont.onclick = () => void addCard(book, book.paths.indexOf(path) + 1, { follows: true, same: true });
    form.append(el('div', { className: 'add-after-pair' }, after, cont));
    // The switch that makes a card count as a chapter (or takes a chapter out of the count).
    const sw = el('input', { type: 'checkbox', checked: !isCard });
    sw.onchange = () => { sw.disabled = true; void convertItem(path, sw.checked); };
    const where = isCard ? `${book.abbr} ${labels(book, chapterData).get(path) || ''}` : '';
    form.append(el('label', { className: 'check counts-switch' }, sw, isCard ? ` Counts as a ${W().chapter.toLowerCase()} (now a card: ${where})` : ` Counts as a ${W().chapter.toLowerCase()}`));
  }
  if (book && isCard) {
    // Which book the card belongs to, and its number there. A number that is taken gets the next letter (12A, 12B…).
    const pick = el('select', {});
    fillBookPicker(pick, [...bookDocs.values()]);
    pick.value = paneMove?.book || book.folder;
    const here = labels(book, chapterData).get(path) || '';
    const place = el('input', { value: paneMove?.place ?? here, placeholder: 'next', autocomplete: 'off', className: 'pane-place' });
    const hint = el('small', { className: 'quiet' });
    const showHint = () => {
      const to = bookDocs.get(pick.value) || book;
      const typed = place.value.trim();
      const n = parseInt(typed, 10);
      const last = Math.max(0, ...[...numbering(to, chapterData).values()].map((x) => x.chapter));
      hint.textContent = !Number.isFinite(n) ? ' Goes at the end, next in line.' : n <= last ? ` Goes right after ${W().ch} ${n}, as ${n} with the next free letter.` : ' Goes at the end, next in line.';
      if (to === book && typed === here) hint.textContent = '';
    };
    const stage = () => {
      const to = pick.value;
      if (to !== book.folder && place.value.trim() === here) place.value = '';
      paneMove = to === book.folder && place.value.trim() === here ? null : { book: to, place: place.value.trim() };
      showHint();
      paintPaneBar();
    };
    pick.onchange = stage;
    place.addEventListener('input', stage);
    showHint();
    form.append(el('div', { className: 'row pane-where' }, el('label', {}, W().book, pick), el('label', {}, 'Number', place)), hint);
  }
  if (isCard) {
    text('title', 'Card title', defaultCardTitle(path));
    const kind = el('select', {});
    kind.append(el('option', { value: 'plan' }, 'Plan: a possible scene or idea'), el('option', { value: 'lore' }, 'Lore: happens off the page'));
    kind.value = cardKind(m.data());
    kind.onchange = () => setMeta('kind', kind.value);
    form.append(el('label', {}, 'Kind', kind));
  }
  const title = isCard ? null : text('title', `${W().chapter} title`, '', m.get('auto_title') === false ? '(typed by you; clear it to number automatically)' : '(numbered automatically)');
  title?.addEventListener('input', () => {
    const t = title.value.trim();
    const auto = book ? numbering(book, chapterData).get(path) : undefined;
    m.setBool('auto_title', !t || (!!auto && t === auto.title));
    paintPaneBar();
  });
  text('alt_title', 'Blurb', 'One line: what happens here', '(shows when you hover)');
  const pov = text('pov', 'Point of view', 'None');
  const dl = el('datalist', { id: 'pov-list' });
  for (const e of entries.filter((x) => x.folder === 'characters')) dl.append(el('option', { value: e.name }));
  pov.setAttribute('list', 'pov-list');
  form.append(dl);
  // Co-star: a character important enough to share the chapter with the point of view .
  const costar = text('costar', 'Co-star', 'A character who shares this one with the point of view', '(optional)');
  costar.setAttribute('list', 'pov-list');
  // Date (vague is fine: it counts as a soft date) and an optional end date for a span of time.
  const soft = el('small', { className: 'soft-date' });
  const showSoft = () => {
    const typed = m.text('dates');
    const w = parseWhen(typed);
    soft.textContent = !typed ? '' : !w ? ' Can’t read this date yet' : w.rough ? ` Counts as ${softDate(typed)} on the timeline` : ` = ${formatKey(w.start)}`;
  };
  const dateIn = text('dates', 'Date', '12 Sep 1911, Early Summer 1911');
  dateIn.parentElement!.insertBefore(soft, dateIn);
  dateIn.addEventListener('input', showSoft);
  showSoft();
  attachDatePicker(dateIn);
  const endIn = text('end_date', 'End date', 'Optional, when it spans a stretch of time', '(optional)');
  attachDatePicker(endIn);
  area('summary', 'Summary', 4, 'What happens in this chapter');

  // Context: subplots, characters, places or anything else from the codex this belongs with,
  // even when the text never names them. (What the text names is listed below, on its own.)
  // Plotlines go in `subplots`; everything else in `context` (`characters` and `places` follow the text by themselves).
  const keyOf = (e: Entry) => (e.folder === 'plotlines' ? 'subplots' : 'context');
  const subs = el('div', { className: 'field' }, el('div', { className: 'field-label' }, 'Context'));
  const chips = el('div', { className: 'chips' });
  const findEntry = (s0: string) => {
    const target = linkTarget(s0);
    return entries.find((x) => x.path.endsWith(`/${target}.md`) || x.name === target);
  };
  const drawSubs = () => {
    chips.replaceChildren();
    const have = new Set<string>();
    for (const k of ['subplots', 'context']) {
      for (const s0 of m.list(k)) {
        const e = findEntry(s0);
        if (e) have.add(e.id);
        const chip = el('span', { className: `chip${e ? ` cx-bg-${e.folder}` : ''}` });
        const name = el('button', { type: 'button', className: 'chip-name' }, linkLabel(s0));
        if (e) { chip.style.cssText = colorStyle(e); name.onclick = () => showEntry(e.id); }
        const x = el('button', { type: 'button', className: 'chip-x', title: 'Remove' }, '×');
        x.onclick = () => { setMeta(k, m.list(k).filter((v) => v !== s0)); drawSubs(); };
        chip.append(name, x);
        chips.append(chip);
      }
    }
    const add = el('select', { className: 'chip-add' });
    add.append(el('option', { value: '' }, '+ Add context'));
    for (const t of [...new Set([...folderOrder(), ...entries.map((x) => x.folder)])]) {
      const list = entries.filter((x) => x.folder === t && !have.has(x.id)).sort((a, b) => a.name.localeCompare(b.name));
      if (!list.length) continue;
      const g = el('optgroup', { label: pluralLabel(t) });
      for (const e of list) g.append(el('option', { value: e.id }, e.name));
      add.append(g);
    }
    add.append(el('option', { value: '__new' }, 'New subplot…'));
    add.onchange = () => {
      if (add.value === '__new') { openEntryDialog('plotline'); add.value = ''; return; }
      const e = byId.get(add.value);
      if (e) { const k = keyOf(e); setMeta(k, [...m.list(k), wikiLink(e.path, e.name)]); drawSubs(); }
    };
    chips.append(add);
  };
  drawSubs();
  subs.append(chips);
  form.append(subs);

  form.append(el('div', { id: 'cast' }));
  form.append(el('div', { id: 'chapter-words', className: 'field' }));
  area('notes', 'Notes', 6, 'Ideas, lore, reminders, anything');
  const day = (v: string) => { const t = v.slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return ''; const [y, mo, d] = t.split('-').map(Number); return new Date(y, mo - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
  const made = day(m.text('created'));
  const edited = day(m.text('updated'));
  if (made || edited) form.append(el('p', { className: 'quiet card-stamps' }, made ? `Created ${made}` : '', made && edited ? ' · ' : '', edited ? `Last edited ${edited}` : ''));
  // Cards (never chapters) can be deleted, from the very bottom, after a yes.
  if (book && isCard) {
    const del = el('button', { type: 'button', className: 'button danger pane-delete' }, 'Delete this card');
    del.onclick = () => {
      const name = String(m.text('title') || '').trim() || 'this card';
      if (!window.confirm(`Delete “${name}” for good?\n\nIts title, details and any writing on it will be removed. This can’t be undone from the app.`)) return;
      void removeCard(path, `Delete card ${name}`);
    };
    form.append(del);
  }
  body.append(form);
  paintPaneBar();
  renderCast();
}

function renderCast() {
  const box = document.getElementById('cast');
  if (!box || !current) return;
  box.replaceChildren();
  const cast = castOf(bodyText()).sort((a, b) => b.n - a.n || a.entry.name.localeCompare(b.entry.name));
  const groups: [string, (e: Entry) => boolean][] = [
    ['Characters', (e) => e.folder === 'characters'],
    ['Places', (e) => e.folder === 'places'],
    ['Also mentioned', (e) => e.folder !== 'characters' && e.folder !== 'places'],
  ];
  for (const [label, test] of groups) {
    const items = cast.filter((c) => test(c.entry));
    const f = el('div', { className: 'field' }, el('div', { className: 'field-label' }, `${label}${items.length ? ` (${items.length})` : ''}`));
    if (!items.length) f.append(el('p', { className: 'quiet' }, label === 'Also mentioned' ? 'Nothing else from the codex yet.' : `No ${label.toLowerCase()} from the codex yet.`));
    const chips = el('div', { className: 'chips' });
    for (const { entry, n } of items) {
      const b = el('button', { type: 'button', className: `chip cast cx-bg-${entry.folder}`, title: entry.summary }, entry.name, el('small', {}, String(n)));
      if (entry.color) b.style.cssText = colorStyle(entry);
      b.onclick = () => showEntry(entry.id);
      chips.append(b);
    }
    f.append(chips);
    box.append(f);
  }
  const words = countWords(bodyText());
  const delta = words - current.startWords;
  const w = document.getElementById('chapter-words');
  if (w) w.replaceChildren(el('div', { className: 'field-label' }, 'Words'),
    el('p', { className: 'stat' }, `${words.toLocaleString()} words · about ${Math.max(1, Math.round(words / 250))} pages`,
      delta ? el('small', {}, ` · ${delta > 0 ? '+' : ''}${delta.toLocaleString()} today`) : ''));
}

// ---------- export ----------
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
function exportName(scope: string) {
  const b = currentBook();
  const info = b ? index.books?.[b.folder] : undefined;
  if (scope === 'chapter' && current) return `${chapterTitle(current.path)} (${today()})`;
  const name = info?.series || info?.name || b?.name || 'Manuscript';
  return `${name}${info?.number ? ` Book ${info.number}` : ''} - Full manuscript (${today()})`;
}

function openExportDialog() {
  const form = $<HTMLFormElement>('export-form');
  (form.querySelector('input[name="scope"][value="book"]') as HTMLInputElement).checked = true;
  (form.elements.namedItem('filename') as HTMLInputElement).value = exportName('book');
  const b = currentBook();
  $('export-book-label').textContent = b ? `The whole book (${b.name})` : 'The whole book';
  $('export-chapter-label').textContent = current ? `This chapter (${chapterTitle(current.path)})` : 'This chapter';
  ($('export-form').querySelector('input[value="chapter"]') as HTMLInputElement).disabled = !current;
  (form.elements.namedItem('images') as HTMLInputElement).checked = false;
  $('export-status').textContent = '';
  $<HTMLDialogElement>('export-dialog').showModal();
}

const currentBook = () => books().find((b) => current && b.chapters.includes(current.path)) || books()[0];

async function runExport(form: HTMLFormElement) {
  const data = new FormData(form);
  const scope = String(data.get('scope') || 'book');
  const format = String(data.get('format') || 'docx') as Format;
  const fileName = String(data.get('filename') || '').trim() || exportName(scope);
  const status = $('export-status');
  const button = $<HTMLButtonElement>('export-go');
  button.disabled = true;
  try {
    await saveNow();
    const b = currentBook();
    const info = b ? index.books?.[b.folder] : undefined;
    const bookTitle = info?.series || info?.name || b?.name || 'Manuscript';
    const subtitle = info?.series ? `Book ${info.number}: ${info.name}` : '';
    const paths = scope === 'chapter' && current ? [current.path] : b?.chapters || [];
    const texts: string[] = new Array(paths.length);
    let done = 0;
    const queue = paths.map((p, i) => ({ p, i }));
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        texts[job.i] = job.p === current?.path ? fullText() : (await api.read(job.p)).content;
        status.textContent = `Gathering chapters… ${++done} of ${paths.length}`;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    const { exportBook, chapterFrom, gatherPictures } = await import('./export');
    const chapters = paths.map((p, i) => chapterFrom(texts[i], chapterTitle(p)));
    let missed = 0;
    if (data.get('images')) {
      status.textContent = 'Gathering pictures…';
      missed = await gatherPictures(chapters, texts, (key) => `${MEDIA}/${key}`);
    }
    const one = scope === 'chapter' && chapters[0];
    const book = one
      ? { title: one.title, subtitle: bookTitle, author: info?.author || '', chapters, titlePage: false }
      : { title: bookTitle, subtitle, author: info?.author || '', chapters };
    await exportBook(book, format, fileName.replace(/[\/\\:*?"<>|]+/g, '-'));
    status.textContent = format === 'pdf' ? 'The print window is opening. Choose "Save as PDF" there.' : 'Done. Check your downloads.';
    if (missed) status.textContent += ` ${missed === 1 ? 'One picture' : `${missed} pictures`} could not be loaded and ${missed === 1 ? 'was' : 'were'} left out.`;
  } catch (err) {
    status.textContent = err instanceof ApiError ? err.message : 'The export did not work. Try again.';
  } finally {
    button.disabled = false;
  }
}

// ---------- add to codex ----------
// A small "+ Add to codex" button that appears next to text selected in the side panels.
let selPick = '';
function hideSelAdd() { $('sel-add').hidden = true; }
function showSelAdd() {
  const text = outsideSelection().trim();
  if (!text || text.length > 80 || document.querySelector('dialog[open]')) { hideSelAdd(); return; }
  selPick = text;
  let rect: DOMRect | null = null;
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) rect = active.getBoundingClientRect();
  else { const s = window.getSelection(); if (s?.rangeCount) rect = s.getRangeAt(0).getBoundingClientRect(); }
  if (!rect) return;
  const btn = $('sel-add');
  btn.hidden = false;
  const top = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement ? rect.top - 34 : rect.bottom + 6;
  btn.style.top = `${Math.max(8, Math.min(window.innerHeight - 40, top))}px`;
  btn.style.left = `${Math.max(8, Math.min(window.innerWidth - 150, rect.left))}px`;
}

// Text selected outside the editor: in a codex card, the chapter panel, or a notes box.
function outsideSelection(): string {
  const active = document.activeElement;
  if ((active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) && active.closest('#panel')
      && active.selectionStart != null && active.selectionEnd != null && active.selectionEnd > active.selectionStart) {
    return active.value.slice(active.selectionStart, active.selectionEnd);
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return '';
  const node = sel.getRangeAt(0).commonAncestorContainer;
  const host = node instanceof Element ? node : node.parentElement;
  if (!host || host.closest('#editor') || !host.closest('#panel, #nav')) return '';
  return sel.toString();
}

function openEntryDialog(type = '', text?: string) {
  const sel = view.state.selection.main;
  const fromEditor = view.hasFocus ? view.state.sliceDoc(sel.from, sel.to) : '';
  const raw = text ?? (outsideSelection() || fromEditor || view.state.sliceDoc(sel.from, sel.to));
  const picked = raw.trim().replace(/\s+/g, ' ');
  hideSelAdd();
  const form = $<HTMLFormElement>('entry-form');
  form.reset();
  (form.elements.namedItem('name') as HTMLInputElement).value = picked.length <= 80 ? picked : '';
  if (type) (form.elements.namedItem('type') as HTMLSelectElement).value = type;
  if (type) (form.elements.namedItem('name') as HTMLInputElement).value = '';
  $('entry-error').textContent = '';
  const owner = $<HTMLSelectElement>('entry-owner');
  owner.replaceChildren(el('option', { value: '' }, 'Not placed yet'), ...primaries(entries).map((p) => el('option', { value: p.id }, p.name)));
  paintEntryDialog();
  const dup = picked && !type ? existingEntry([picked]) : null;
  if (dup) showDuplicate(dup);
  $<HTMLDialogElement>('entry-dialog').showModal();
}

// Shows Role for characters, the Secondary checkbox for everything else, and "Secondary to" when it applies.
function paintEntryDialog() {
  const type = $<HTMLSelectElement>('entry-type').value;
  const isChar = type === 'character';
  const secondary = isChar ? isUnderRole($<HTMLSelectElement>('entry-role').value) : $<HTMLInputElement>('entry-secondary').checked;
  $('entry-role-field').style.display = isChar ? '' : 'none';
  $('entry-secondary-field').style.display = isChar ? 'none' : '';
  $('entry-owner-field').style.display = secondary ? '' : 'none';
}

// Finds an existing entry that already uses this name or one of its other names.
const nameKey = (s: string) => s.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
function existingEntry(names: string[]): { entry: Entry; name: string } | null {
  const want = new Set(names.map(nameKey).filter(Boolean));
  for (const e of entries) {
    for (const n of [e.name, ...e.aliases]) if (want.has(nameKey(n))) return { entry: e, name: n };
  }
  return null;
}

function showDuplicate(found: { entry: Entry; name: string }) {
  const box = $('entry-error');
  box.replaceChildren(`“${found.name}” is already in the codex${found.name === found.entry.name ? '' : ` (as another name for ${found.entry.name})`}. `);
  const open = el('button', { type: 'button', className: 'link' }, `Open ${found.entry.name}`);
  open.onclick = () => { $<HTMLDialogElement>('entry-dialog').close(); showEntry(found.entry.id); };
  box.append(open);
}

async function createEntry(form: HTMLFormElement) {
  const data = new FormData(form);
  const name = String(data.get('name') || '').trim();
  const type = String(data.get('type') || 'character');
  const summary = String(data.get('summary') || '').trim();
  const aliases = String(data.get('aliases') || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!name) { $('entry-error').textContent = 'Give the entry a name.'; return; }
  const dup = existingEntry([name, ...aliases]);
  if (dup) { showDuplicate(dup); return; }
  const folder = folderOf(type);
  const slug = slugify(name);
  const path = `codex/${folder}/${slug}.md`;
  if (byId.has(`${folder}/${slug}`)) { $('entry-error').textContent = 'An entry with that name already exists.'; return; }

  const template = index.templates[type] || '';
  const isChar = type === 'character';
  const role = isChar ? String(data.get('role') || 'secondary') : '';
  const secondary = isChar ? isUnderRole(role) : data.get('secondary') === 'on';
  const ownerEntry = secondary ? byId.get(String(data.get('secondary_to') || '')) : undefined;
  const secondaryTo = ownerEntry ? wikiLink(ownerEntry.path, ownerEntry.name) : '';
  const placement: Record<string, string | boolean> = isChar ? { role, secondary_to: secondaryTo } : { secondary, secondary_to: secondaryTo };
  const base = template
    ? fillTemplate(template, { name, aliases, summary, status: 'draft' })
    : makeFile({ type, name, aliases, summary, status: 'draft' }, '## Overview\n');
  const content = updateFields(base, placement);

  $('entry-error').textContent = '';
  $<HTMLButtonElement>('entry-create').disabled = true;
  try {
    await api.write(path, content);
    const entry: Entry = {
      id: `${folder}/${slug}`, path, folder, url: `/${folder}/${slug}/`, type, name, aliases, summary,
      image: '', track: true, match_case: true, status: 'draft', facts: {}, excerpt: '', pending: true, role, secondary: isChar ? undefined : secondary, secondary_to: secondaryTo,
      color: '', style: [], highlight_color: '', tags: [], savedAt: Date.now(),
    };
    overlay.push(entry);
    await store.setOverlay(overlay);
    rebuildCodex();
    $<HTMLDialogElement>('entry-dialog').close();
    showEntry(entry.id);
    view.focus();
  } catch (err) {
    $('entry-error').textContent = err instanceof ApiError ? err.message : 'Could not create the entry.';
  } finally {
    $<HTMLButtonElement>('entry-create').disabled = false;
  }
}

// ---------- books and chapters ----------
interface BookView { folder: string; name: string; chapters: string[]; doc: Book }

const BOOK_DIR = /^(series\/[^/]+\/[^/]+|books\/[^/]+)\/(?:book\.md|chapters\/[^/]+\.md)$/;

function bookFolders() {
  const set = new Set<string>();
  for (const f of tree) { const m = f.path.match(BOOK_DIR); if (m) set.add(m[1]); }
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function bookOf(path: string): Book | undefined {
  for (const b of bookDocs.values()) if (path.startsWith(`${b.folder}/`)) return b;
  return undefined;
}

function books(): BookView[] {
  return [...bookDocs.values()].map((doc) => ({
    folder: doc.folder,
    name: index.bookNames[doc.folder] || doc.name || prettify(doc.folder.split('/').at(-1)!),
    chapters: doc.paths.filter((p) => p.includes('/chapters/')),
    doc,
  }));
}

async function loadBooks() {
  bookDocs.clear();
  await Promise.all(bookFolders().map(async (folder) => {
    const b = new Book(folder);
    try { await b.load(tree); } catch { b.story = tree.filter((f) => f.path.startsWith(`${folder}/chapters/`)).map((f) => b.rel(f.path)); }
    bookDocs.set(folder, b);
  }));
  // Series in their own order (series.md number), then standalone books, then anything else.
  const rank = (folder: string) => folder.startsWith('series/') ? (index.books?.[folder]?.seriesNumber ?? 500) : folder.startsWith('books/') ? 1000 : 2000;
  const sorted = [...bookDocs.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], undefined, { numeric: true }));
  bookDocs.clear();
  for (const [k, v] of sorted) bookDocs.set(k, v);
}

const seriesName = (folder: string) => {
  const info = index.books?.[folder];
  if (info?.series) return info.series;
  if (folder.startsWith('books/')) return standaloneLabel();
  return '';
};

let navRendering = false;
function renderNav() {
  const nav = $('nav-tree');
  // Redrawing removes a section name box being typed in; that is not the writer leaving it.
  navRendering = true;
  try { nav.replaceChildren(); } finally { navRendering = false; }
  const all = books();
  if (!all.length) {
    nav.append(el('p', { className: 'quiet' }, 'No books yet.'));
    return;
  }
  // Book / Series: the chapter list shows only the books in view (the board follows the same choice).
  const open0 = current ? bookOf(current.path) : undefined;
  const inView = new Set(scopeBooks([...bookDocs.values()], open0));
  const list = all.filter((b) => inView.has(b.doc));
  nav.append(scopeControl([...bookDocs.values()], open0));
  const open = current ? bookOf(current.path)?.folder : list[0].folder;
  let series = '';
  for (const b of list) {
    const c = seriesName(b.folder);
    if (c !== series) { series = c; if (c) nav.append(el('h2', { className: 'cycle' }, c)); }
    const details = el('details', { className: `book${b.doc.cover ? ' has-cover' : ''}`, open: b.folder === open || (!open && b.chapters.length > 0) });
    // Closed: a small cover beside the title. Open: the whole cover under it.
    const artBtn = el('button', { type: 'button', className: 'book-art-btn', title: 'Cover and spine' }, '🖼');
    artBtn.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); editingArt = editingArt === b.folder ? '' : b.folder; renderNav(); };
    details.append(el('summary', {},
      b.doc.cover ? el('img', { className: 'book-thumb', src: `${MEDIA}/${b.doc.cover}`, alt: '' }) : '',
      el('span', { className: 'book-name' }, b.name, el('small', {}, b.chapters.length ? ` ${b.chapters.length}` : '')),
      artBtn));
    if (editingArt === b.folder) details.append(bookArtEditor(b.doc));
    if (b.doc.cover) details.append(el('img', { className: 'book-cover', src: `${MEDIA}/${b.doc.cover}`, alt: `Cover of ${b.name}` }));
    const ol = el('ol', { className: 'chapters' });
    // Only chapters and section headers: cards live in Plan until "Counts as a chapter" is ticked.
    for (const item of b.doc.outline()) {
      if (item.kind === 'section') { ol.append(sectionRow(b.doc, item.section)); continue; }
      const path = `${b.doc.folder}/${item.rel}`;
      if (isCardPath(path)) continue;
      const d = chapterData(path);
      const btn = el('button', { type: 'button', className: 'chapter', title: String(d?.alt_title || '') || undefined }, shortTitle(chapterTitle(path)));
      const pc = chapterColor(path);
      if (pc) btn.style.setProperty('--pov', pc);
      if (current?.path === path) btn.setAttribute('aria-current', 'true');
      btn.onclick = () => { setMode('write'); void openFile(path); document.body.classList.remove('nav-open'); };
      const after = el('button', { type: 'button', className: 'add-after', title: 'Add a blank card after this one' }, '+');
      after.onclick = () => void addCard(b.doc, b.doc.paths.indexOf(path) + 1, { follows: true });
      const cont = el('button', { type: 'button', className: 'add-after add-continue', title: 'Continue: add a card after this one with the same point of view and date' }, '↪');
      cont.onclick = () => void addCard(b.doc, b.doc.paths.indexOf(path) + 1, { follows: true, same: true });
      const sec = el('button', { type: 'button', className: 'add-after add-section', title: 'Add a section header after this' }, '§');
      sec.onclick = () => addSectionAfter(b.doc, path);
      ol.append(el('li', {}, btn, sec, after, cont));
    }
    details.append(ol);
    const cards = b.doc.paths.filter(isCardPath).length;
    if (!b.chapters.length) details.append(el('p', { className: 'quiet empty-book' }, cards ? `No ${W().chapters.toLowerCase()} yet. ${cards} ${cards === 1 ? 'card is' : 'cards are'} in Plan.` : 'Nothing here yet.'));
    const add = el('button', { type: 'button', className: 'link add-chapter' }, b.doc.story.length ? '+ Card at the end' : '+ First card');
    add.onclick = () => void addCard(b.doc, b.doc.story.length);
    details.append(add);
    nav.append(details);
  }
  paintSpine();
  novelStrip.render();
}

// ---------- novel strip ----------
const sceneMemo = new Map<string, { sha: string; length: number; scenes: Scene[] }>();
/** A closed chapter's length and scenes, worked out once for each saved version. */
function storedScenes(info: { path: string; sha: string; text: string }) {
  const m = sceneMemo.get(info.path);
  if (m && m.sha === info.sha) return m;
  const { body } = splitFile(info.text);
  const made = { sha: info.sha, length: body.length, scenes: sceneStarts(body) };
  sceneMemo.set(info.path, made);
  return made;
}
function stripChapters(): StripChapter[] {
  const book = current && bookOf(current.path);
  if (!book) return [];
  return book.paths.filter((p) => !isCardPath(p)).map((path) => {
    const d = chapterData(path);
    const base = { path, title: chapterTitle(path), blurb: String(d?.alt_title || ''), pov: linkLabel(String(d?.pov || '').trim()), color: chapterColor(path) };
    if (path === current?.path) { const body = bodyText(); return { ...base, words: countWords(body), counted: true, length: body.length, scenes: sceneStarts(body) }; }
    const info = book.info.get(path);
    if (info) { const { length, scenes } = storedScenes(info); return { ...base, words: storedWords(book, path), counted: true, length, scenes }; }
    // Not read yet: about six characters to a word.
    return { ...base, words: Math.round((tree.find((f) => f.path === path)?.size || 0) / 6), counted: false, length: 0, scenes: [] };
  });
}
/** Goes to the scene that starts at `offset`: its heading near the top, with the end of the scene before it still in sight. */
function showScene(path: string, offset: number) {
  const r = rangeOf(path);
  const at = Math.min(r.from + offset, r.to);
  const brk = sceneBreaks(textOf(path)).findLast((b) => b.to < offset);
  // Read from the styles: a chapter opened just now has not been measured yet.
  const lineHeight = parseFloat(getComputedStyle(view.contentDOM).lineHeight) || 33;
  const above = Math.min(lineHeight * 4.4, view.scrollDOM.clientHeight / 4);
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(brk ? r.from + brk.from : at, { y: 'start', yMargin: above }) });
  followCursor();
  view.focus();
}
const novelStrip = createNovelStrip($('editor'), view, {
  chapters: stripChapters,
  current: () => current?.path || '',
  go: (path, offset) => void (async () => {
    await openFile(path);
    if (current?.path !== path) return;
    if (offset) { showScene(path, offset); return; }
    if (wholeBook) { jumpTo(path); return; }
    view.dispatch({ selection: { anchor: 0 } });
    view.scrollDOM.scrollTop = 0;
    view.focus();
  })(),
});

// ---------- book art: covers and spines ----------
let editingArt = '';
let showArt = localStorage.getItem('book-art') !== 'off';
function bookArtEditor(book: Book) {
  const box = el('div', { className: 'book-art-edit' });
  const err = el('p', { className: 'error', role: 'alert' });
  const row = (key: 'cover' | 'spine', label: string) => {
    const now = book[key];
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const pick = el('button', { type: 'button', className: 'link' }, now ? 'Replace' : `+ Add ${label.toLowerCase()}`);
    pick.onclick = () => file.click();
    const take = async (f: File) => {
      pick.textContent = 'Uploading…';
      err.textContent = '';
      try { await setBookArt(book, key, await uploadImageAs(f, 'books', `${book.name || 'book'}-${key}`, 1800)); }
      catch (e) { err.textContent = e instanceof ApiError ? e.message : 'Could not upload the picture.'; pick.textContent = 'Try again'; }
    };
    file.onchange = () => { const f = file.files?.[0]; if (f) void take(f); };
    const parts: (Node | string)[] = [el('strong', {}, label)];
    if (now) parts.push(el('img', { src: `${MEDIA}/${now}`, alt: '' }));
    parts.push(pick, file);
    if (now) { const rm = el('button', { type: 'button', className: 'link' }, 'Remove'); rm.onclick = () => void setBookArt(book, key, ''); parts.push(rm); }
    return imageZone(el('div', { className: 'art-row', title: `Drop a picture here for the ${label.toLowerCase()}, or point here and paste one` }, ...parts), { use: take });
  };
  box.append(row('cover', 'Cover'), row('spine', 'Spine'), err);
  return box;
}
// Covers and spines. If book.md changed elsewhere since it was read (the version this page holds is
// out of date), it fetches the current version and tries once more; if it still fails the change is taken back
// on screen, so a picture never looks saved when it is not (22 Dec 2026: covers for books 2 to 4 were lost this way).
function setBookField(book: Book, key: string, value: string | string[], message: string) {
  const before = book.head.get(key);
  if (!book.head.set(key, value)) return Promise.resolve();
  renderNav();
  if (mode === 'timeline') timeline.render();
  const write = async () => {
    const r = await api.batch([{ path: book.path, content: book.bookFile(), sha: book.sha || undefined }], message);
    const f = r.files.find((x) => x.path === book.path);
    if (f?.sha) book.sha = f.sha;
  };
  return runBookTask(async () => {
    setStatus('Saving…', 'busy');
    try {
      try { await write(); }
      catch {
        // Keep what changed elsewhere: put this one field into the current version.
        const fresh = await api.read(book.path);
        const r = await api.batch([{ path: book.path, content: updateFields(fresh.content, { [key]: value }), sha: fresh.sha }], message);
        const f = r.files.find((x) => x.path === book.path);
        if (f?.sha) book.sha = f.sha;
      }
      setStatus('Saved', 'ok');
    } catch (err) {
      if (before === undefined) book.head.set(key, Array.isArray(value) ? [] : ''); else book.head.setValue(key, before);
      renderNav();
      setStatus('Not saved', 'warn');
      banner(`The ${key} could not be saved. ${err instanceof ApiError ? err.message : ''} Please try again.`);
    }
  });
}
function setBookArt(book: Book, key: 'cover' | 'spine', value: string) {
  return setBookField(book, key, value, `${value ? 'Set' : 'Remove'} the ${key} picture of ${book.name || 'the book'} [skip ci]`);
}
/** The open chapter's book spine, faint and fixed in the empty space left of the text. */
function paintSpine() {
  const host = $('editor');
  let img = host.querySelector<HTMLImageElement>('.book-spine');
  const spine = current ? bookOf(current.path)?.spine : '';
  $('book-art').setAttribute('aria-pressed', String(showArt));
  document.body.classList.toggle('no-graphics', !showArt);
  if (!spine || !showArt) { img?.remove(); return; }
  if (!img) { img = el('img', { className: 'book-spine', alt: '' }); img.onerror = () => img!.remove(); host.prepend(img); }
  const src = `${MEDIA}/${spine}`;
  if (img.getAttribute('src') !== src) img.src = src;
}
// ---------- text size and width ----------
const FIT = { size: 19, width: 700, lh: 1.75, gap: 1 };
const FONTS: Record<string, string> = {
  classic: "'Iowan Old Style', Georgia, 'Palatino Linotype', serif",
  literata: "'Literata', Georgia, serif",
  garamond: "'EB Garamond', Garamond, Georgia, serif",
  typewriter: "'Courier Prime', 'Courier New', monospace",
  sans: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
};
const FIT_KEYS = ['ms-size', 'ms-width', 'ms-lh', 'ms-gap', 'ms-font', 'ms-indent'];
function applyFit() {
  const num = (key: string, def: number) => Number(localStorage.getItem(key)) || def;
  const size = num('ms-size', FIT.size);
  const width = num('ms-width', FIT.width);
  const lh = num('ms-lh', FIT.lh);
  const gap = num('ms-gap', FIT.gap);
  const font = FONTS[localStorage.getItem('ms-font') || ''] ? localStorage.getItem('ms-font')! : 'classic';
  const indent = localStorage.getItem('ms-indent') === '1';
  const root = document.documentElement.style;
  root.setProperty('--ms-size', `${size}px`);
  root.setProperty('--ms-width', `${width}px`);
  root.setProperty('--ms-lh', String(lh));
  root.setProperty('--ms-gap', String(gap));
  root.setProperty('--ms-font', FONTS[font]);
  document.body.classList.toggle('ms-indent', indent);
  ($('fit-size') as HTMLInputElement).value = String(size);
  ($('fit-width') as HTMLInputElement).value = String(width);
  ($('fit-lh') as HTMLInputElement).value = String(lh);
  ($('fit-gap') as HTMLInputElement).value = String(gap);
  ($('fit-font') as HTMLSelectElement).value = font;
  ($('fit-indent') as HTMLInputElement).checked = indent;
  $('fit-size-out').textContent = `${size} px`;
  $('fit-width-out').textContent = `about ${Math.round(width / (size * 0.45))} letters`;
  $('fit-lh-out').textContent = lh.toFixed(2);
  $('fit-gap-out').textContent = gap === 1 ? 'normal' : `${Math.round(gap * 100)}%`;
  view.requestMeasure();
}
for (const [id, key] of [['fit-size', 'ms-size'], ['fit-width', 'ms-width'], ['fit-lh', 'ms-lh'], ['fit-gap', 'ms-gap'], ['fit-font', 'ms-font']] as const) {
  $(id).oninput = () => { localStorage.setItem(key, ($(id) as HTMLInputElement).value); applyFit(); };
}
$('fit-indent').onchange = () => { localStorage.setItem('ms-indent', ($('fit-indent') as HTMLInputElement).checked ? '1' : '0'); applyFit(); };
$('fit-reset').onclick = () => { for (const k of FIT_KEYS) localStorage.removeItem(k); applyFit(); };
$('text-fit').onclick = () => { const pop = $('text-fit-pop'); pop.hidden = !pop.hidden; $('text-fit').setAttribute('aria-expanded', String(!pop.hidden)); };
document.addEventListener('mousedown', (e) => {
  if (!$('text-fit-pop').hidden && !$('text-fit-wrap').contains(e.target as Node)) { $('text-fit-pop').hidden = true; $('text-fit').setAttribute('aria-expanded', 'false'); }
});
applyFit();
$('book-art').onclick = () => { showArt = !showArt; localStorage.setItem('book-art', showArt ? 'on' : 'off'); paintSpine(); };

// ---------- section headers in the chapter list ----------
// Spacers between chapters, saved in the book's story list. They don't belong to any chapter.
let editingSection: Section | null = null;
let sectionDraft: string | null = null;
function saveSections(book: Book, message: string, undo: () => void) {
  renderNav();
  board.render();
  void runBookTask(async () => {
    try { await applyOrder(book, message); }
    catch (err) { undo(); renderNav(); board.render(); throw err; }
  });
}
const snapshot = (book: Book) => {
  const list = book.sections.slice();
  const spots = list.map((x) => ({ ...x }));
  return () => { book.sections = list; list.forEach((x, i) => { x.name = spots[i].name; x.before = spots[i].before; }); };
};
function addSectionAfter(book: Book, path: string) {
  const undo = snapshot(book);
  const i = book.story.indexOf(book.rel(path));
  const before = book.story.slice(i + 1).find((r) => r.startsWith('chapters/')) ?? book.story[i + 1] ?? null;
  const s: Section = { name: 'New section', before };
  // Put it after any headers already on that spot, so it sits right under this chapter.
  const firstThere = book.sections.findIndex((x) => x.before === before);
  book.sections.splice(firstThere < 0 ? book.sections.length : firstThere, 0, s);
  editingSection = s;
  sectionDraft = null;
  saveSections(book, 'Add a section header', undo);
}
function sectionRow(book: Book, s: Section) {
  const li = el('li', { className: 'section-row' });
  if (editingSection === s) {
    // The list can redraw while you type (a save finishing), so the typed name is kept aside.
    if (sectionDraft === null) sectionDraft = s.name;
    const input = el('input', { type: 'text', value: sectionDraft, className: 'section-input', 'aria-label': 'Section name' });
    input.oninput = () => { sectionDraft = input.value; };
    let done = false;
    const finish = (keep: boolean) => {
      if (done || !input.isConnected) return;
      done = true;
      editingSection = null;
      const name = (sectionDraft ?? '').trim();
      sectionDraft = null;
      if (!keep || !name || name === s.name) { renderNav(); return; }
      const undo = snapshot(book);
      s.name = name;
      saveSections(book, `Rename section to ${name}`, undo);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => { if (!navRendering) finish(true); });
    li.append(input);
    setTimeout(() => { if (input.isConnected) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); if (input.value === 'New section') input.select(); } }, 0);
    return li;
  }
  const name = el('button', { type: 'button', className: 'section-name', title: 'Rename this section' }, s.name);
  name.onclick = () => { editingSection = s; sectionDraft = null; renderNav(); };
  const tool = (label: string, title: string, run: () => void) => { const t = el('button', { type: 'button', className: 'section-tool', title }, label); t.onclick = run; return t; };
  const move = (dir: -1 | 1) => () => { const undo = snapshot(book); book.moveSection(s, dir); saveSections(book, `Move section ${s.name}`, undo); };
  li.append(name, el('span', { className: 'section-tools' },
    tool('↑', 'Move up', move(-1)), tool('↓', 'Move down', move(1)),
    tool('✕', 'Remove this section header (chapters stay as they are)', () => {
      const undo = snapshot(book);
      book.sections = book.sections.filter((x) => x !== s);
      saveSections(book, `Remove section ${s.name}`, undo);
    })));
  return li;
}

// The latest known header of a chapter: the open one from the editor, others from the background load.
function chapterData(path: string): Record<string, unknown> | undefined {
  if (current?.path === path) {
    return current.meta.data();
  }
  return bookOf(path)?.info.get(path)?.data;
}

let bookBusy: Promise<unknown> = Promise.resolve();

// Saves a change to a book's order plus any chapter numbers and titles that change with it, in one commit.
export interface OrderChange {
  extra?: { path: string; content: string }[];
  deletes?: string[];
  fields?: Map<string, Record<string, string | string[] | boolean>>;
}

// Saves a change to a book (order, set-aside shelf, card or chapter fields) plus every chapter
// number and title that changes with it, in one commit.
async function applyOrder(book: Book, message: string, change: OrderChange = {}) {
  const extra = change.extra || [];
  const deletes = new Set(change.deletes || []);
  const all = [...book.paths, ...book.asidePaths];
  const missing = all.filter((p) => !deletes.has(p) && !chapterData(p) && !extra.some((x) => x.path === p));
  if (missing.length) { setStatus('Reading chapters…', 'busy'); await book.loadInfo(missing); }

  const edits = new Map<string, { header: Header; body: string; sha?: string }>();
  for (const x of extra) { const h = splitFile(x.content); edits.set(x.path, { header: new Header(h.head), body: h.body }); }
  let currentChanged = false;
  const headerOf = (path: string): Header | null => {
    if (current?.path === path) return current.meta;
    let e = edits.get(path);
    if (!e) {
      const info = book.info.get(path);
      if (!info) return null;
      const h = splitFile(info.text);
      e = { header: new Header(h.head), body: h.body, sha: info.sha };
      edits.set(path, e);
    }
    return e.header;
  };
  const touched = new Set<string>(extra.map((x) => x.path));
  for (const [path, values] of change.fields || []) {
    const h = headerOf(path);
    if (!h) continue;
    let changed = false;
    for (const [k, v] of Object.entries(values)) changed = h.set(k, v) || changed;
    if (changed) { if (current?.path === path) currentChanged = true; else touched.add(path); }
  }
  const dataOf = (path: string) => (edits.has(path) ? edits.get(path)!.header.data() : chapterData(path));
  for (const [path, want] of numbering(book, dataOf)) {
    const d = dataOf(path);
    if (!d || (Number(d.chapter) === want.chapter && String(d.title || '') === want.title)) continue;
    const h = headerOf(path);
    if (!h) continue;
    setNumber(h, want);
    if (current?.path === path) currentChanged = true; else touched.add(path);
  }

  const files: { path: string; content?: string; sha?: string; delete?: boolean }[] = [];
  for (const path of touched) {
    const e = edits.get(path)!;
    files.push({ path, content: e.header.toString() + e.body, ...(e.sha ? { sha: e.sha } : {}) });
  }
  if (currentChanged && current) current.head = current.meta.toString();
  if (current && bookOf(current.path) === book && !deletes.has(current.path) && (currentChanged || fullText() !== current.saved)) {
    files.push({ path: current.path, content: fullText(), sha: current.sha });
  }
  for (const path of deletes) files.push({ path, delete: true, sha: book.info.get(path)?.sha });
  files.push({ path: book.path, content: book.bookFile(), sha: book.sha || undefined });
  setStatus('Saving…', 'busy');
  const r = await api.batch(files, message);
  const sent = new Map(files.map((f) => [f.path, f.content || '']));
  for (const f of r.files) {
    if (!f.sha) {
      book.info.delete(f.path);
      tree = tree.filter((x) => x.path !== f.path);
      continue;
    }
    const content = sent.get(f.path)!;
    if (f.path === book.path) { book.sha = f.sha; continue; }
    book.info.set(f.path, { path: f.path, sha: f.sha, text: content, data: splitFile(content).data });
    const t = tree.find((x) => x.path === f.path);
    if (t) t.sha = f.sha; else tree.push({ path: f.path, sha: f.sha, size: content.length });
    if (current?.path === f.path) { current.sha = f.sha; current.saved = content; void store.delDraft(f.path); }
    const title = splitFile(content).data.title;
    if (typeof title === 'string' && f.path.includes('/chapters/')) index.chapterTitles[f.path] = title;
  }
  if (current) { $('doc-title').textContent = chapterTitle(current.path); if (!wholeBook) paintHead(); }
  const dirty = !!current && fullText() !== current.saved;
  setStatus(dirty ? 'Unsaved changes' : 'Saved', dirty ? 'dirty' : 'ok');
  renderNav();
  if (panelTab === 'chapter') renderChapterPane();
  board.render();
  if (mode === 'timeline') timeline.render();
  await syncWhole(book);
}

function setNumber(h: Header, want: { chapter: number; title: string }) {
  if (Number(h.get('chapter')) !== want.chapter) h.setNumber('chapter', want.chapter);
  h.set('title', want.title);
}

function runBookTask(task: () => Promise<void>) {
  const run = bookBusy.then(task).catch((err) => {
    const msg = err instanceof ApiError ? err.message : 'Could not update the book.';
    setStatus('Not saved', 'warn');
    banner(`${msg} Reload the page to see the latest version.`, [{ label: 'Reload', run: () => location.reload() }]);
  });
  bookBusy = run;
  return run;
}

// Moves cards and chapters from one book to another (dragged across books on the board).
// The files are copied into the new book first, then removed from the old one, so nothing is lost if a step fails.
function transfer(paths: string[], from: Book, to: Book, index: number, opts: { section?: Section; pov?: string; follows?: boolean } = {}) {
  return runBookTask(async () => {
    await saveNow();
    const need = paths.filter((p) => !from.info.has(p));
    if (need.length) { setStatus('Reading…', 'busy'); await from.loadInfo(need); }
    const extra: { path: string; content: string }[] = [];
    const moved = new Map<string, string>();
    for (const p of paths) {
      const info = from.info.get(p);
      if (!info) throw new Error('Could not read a card to move.');
      const folder = p.includes('/cards/') ? 'cards' : 'chapters';
      const taken = new Set(extra.map((x) => x.path));
      let path = uniquePath(to, folder, p.split('/').at(-1)!.replace(/\.md$/, ''));
      for (let i = 2; taken.has(path); i++) path = uniquePath(to, folder, `${p.split('/').at(-1)!.replace(/\.md$/, '')}-${i}`);
      const { head, body } = splitFile(info.text);
      const h = new Header(head);
      if (opts.pov !== undefined && opts.pov !== h.text('pov')) h.set('pov', opts.pov);
      if (opts.follows !== undefined && opts.follows !== (h.get('follows') === true)) h.set('follows', opts.follows);
      extra.push({ path, content: h.toString() + body });
      moved.set(p, path);
    }
    const rels = extra.map((x) => to.rel(x.path));
    const at = Math.max(0, Math.min(index, to.story.length));
    const story0 = to.story.slice();
    const sec = opts.section;
    const headerAt = sec ? (sec.before === null ? to.story.length : to.story.indexOf(sec.before)) : -1;
    to.story.splice(at, 0, ...rels);
    if (sec && at === headerAt) sec.before = rels[0];
    const label = paths.length > 1 ? `${paths.length} cards` : `"${chapterTitle(paths[0])}"`;
    const where = (b: Book) => b.name || b.folder;
    try { await applyOrder(to, `Move ${label} from ${where(from)} to ${where(to)}`, { extra }); }
    catch (err) { to.story = story0; throw err; }
    const fromRels = paths.map((p) => from.rel(p));
    from.releaseSections(fromRels);
    from.story = from.story.filter((r) => !fromRels.includes(r));
    from.aside = from.aside.filter((r) => !fromRels.includes(r));
    await applyOrder(from, `Remove ${label} from ${where(from)}`, { deletes: paths });
    for (const p of paths) from.info.delete(p);
    if (current && moved.has(current.path)) {
      const next = moved.get(current.path)!;
      current = null;
      await openFile(next);
    }
  });
}

// Takes cards or chapters out of a book and keeps each as a scrap, with all its details,
// so it can be dragged back into any book later.
function scrapItems(book: Book, paths: string[]) {
  if (!paths.length) return Promise.resolve();
  return runBookTask(async () => {
    await saveNow();
    const need = paths.filter((p) => !book.info.has(p) && current?.path !== p);
    if (need.length) await book.loadInfo(need);
    const lab = labels(book, chapterData);
    const taken = new Set(tree.map((f) => f.path));
    const extra: { path: string; content: string }[] = [];
    const made: Omit<Scrap, 'path' | 'sha'>[] = [];
    for (const p of paths) {
      const text = current?.path === p ? fullText() : book.info.get(p)?.text;
      if (text == null) throw new Error('Could not read it.');
      const { body, data } = splitFile(text);
      const label = isCardPath(p) ? `${book.abbr} ${lab.get(p) || ''}`.trim() : shortTitle(chapterTitle(p));
      const where = book.paths.indexOf(p);
      const prevChapter = book.paths.slice(0, where).reverse().find((x) => !isCardPath(x));
      const fields: Omit<Scrap, 'path' | 'sha'> = {
        text: body.trim(), from_path: p, from_title: `${label}${isCardPath(p) && data.title ? ` ${String(data.title)}` : ''}${prevChapter ? `, after ${shortTitle(chapterTitle(prevChapter))}` : ''}`,
        code: '', book: book.name || book.folder, before: '', after: '', created: new Date().toISOString().slice(0, 19), updated: '', offset: 0, note: '',
        item: { ...data, was: isCardPath(p) ? 'card' : 'chapter' },
      };
      const path = scrapName(String(data.title || data.alt_title || '') || body || 'scrap', taken);
      taken.add(path);
      extra.push({ path, content: scrapFile(fields) });
      made.push(fields);
    }
    const rels = paths.map((p) => book.rel(p));
    const s0 = book.story.slice();
    const sec0 = book.sections.map((x) => x.before);
    book.releaseSections(rels);
    book.story = book.story.filter((r) => !rels.includes(r));
    const wasOpen = current && paths.includes(current.path);
    if (wasOpen) current = null;
    try {
      await applyOrder(book, paths.length > 1 ? `Scrap ${paths.length} items from ${book.name}` : `Scrap ${made[0].from_title}`, { extra, deletes: paths });
    } catch (err) { book.story = s0; book.sections.forEach((x, i) => { x.before = sec0[i]; }); throw err; }
    extra.forEach((x, i) => {
      book.info.delete(x.path);
      const sha = tree.find((f) => f.path === x.path)?.sha || '';
      scraps.unshift(parseScrap(x.path, sha, x.content));
      void made[i];
    });
    if (wasOpen) { const first = book.paths.find((x) => !isCardPath(x)) || book.paths[0]; if (first) await openFile(first); }
    if (panelTab === 'scraps') renderScraps();
  });
}

// Brings a scrap into a book. A card or chapter scrapped from the board comes back as it was (and leaves the scraps);
// a passage cut from the text becomes a new plan card, and the scrap stays.
function restoreScrap(to: Book, s: Scrap, index: number, section?: Section) {
  return runBookTask(async () => {
    const item = s.item;
    const wasChapter = item?.was === 'chapter';
    let content: string;
    if (item) {
      const fields: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(item)) if (k !== 'was') fields[k] = v;
      content = makeFile(fields, s.text ? `${s.text}\n` : '');
    } else {
      const words = s.text.replace(/\s+/g, ' ').trim().split(' ');
      const title = words.slice(0, 7).join(' ') + (words.length > 7 ? '…' : '');
      content = makeFile({ type: 'card', kind: 'plan', title, alt_title: '', summary: s.note || '', pov: '', dates: '', status: 'idea', created: today(), updated: today(), from_scrap: s.path, from_title: s.from_title }, `${s.text.trim()}\n`);
    }
    const base = s.from_path ? s.from_path.split('/').at(-1)!.replace(/\.md$/, '') : `scrap-${Date.now().toString(36).slice(-5)}`;
    const path = uniquePath(to, wasChapter ? 'chapters' : 'cards', base);
    const at = Math.max(0, Math.min(index, to.story.length));
    const headerAt = section ? (section.before === null ? to.story.length : to.story.indexOf(section.before)) : -1;
    to.story.splice(at, 0, to.rel(path));
    if (section && at === headerAt) section.before = to.rel(path);
    if (item) to.info.set(s.path, { path: s.path, sha: s.sha, text: '', data: {} });
    try {
      await applyOrder(to, `Bring ${item ? s.from_title || 'a scrap' : 'a scrap'} into ${to.name || to.folder}`, { extra: [{ path, content }], deletes: item ? [s.path] : [] });
    } catch (err) { to.story = to.story.filter((r) => r !== to.rel(path)); to.info.delete(s.path); throw err; }
    if (item) { scraps = scraps.filter((x) => x.path !== s.path); if (panelTab === 'scraps') renderScraps(); }
  });
}

function uniquePath(book: Book, folder: 'chapters' | 'cards', base: string) {
  const taken = new Set([...tree.map((f) => f.path), ...book.paths, ...book.asidePaths]);
  const root = base || (folder === 'cards' ? 'card' : 'new-chapter');
  let name = root;
  for (let i = 2; taken.has(`${book.folder}/${folder}/${name}.md`); i++) name = `${root}-${i}`;
  return `${book.folder}/${folder}/${name}.md`;
}

// Adds a chapter right after `after` (or first, when null). It starts with the previous chapter's date.
function addChapterAfter(book: Book, after: string | null) {
  return runBookTask(async () => {
    await saveNow();
    const prev = after ? chapterData(after) : undefined;
    const at = after ? book.paths.indexOf(after) + 1 : book.story.length;
    const tempTitle = `${W().chapter} ${at + 1}`;
    const path = uniquePath(book, 'chapters', `new-chapter-${Date.now().toString(36).slice(-4)}`);
    const fields: Record<string, unknown> = { chapter: 0, title: tempTitle, pov: '', dates: String(prev?.dates || ''), status: 'draft', created: today(), updated: today() };
    const content = makeFile(fields, '');
    book.story.splice(at, 0, book.rel(path));
    try {
      await applyOrder(book, `Add a chapter to ${book.name || book.folder}`, { extra: [{ path, content }] });
    } catch (err) {
      book.story = book.story.filter((p) => p !== book.rel(path));
      throw err;
    }
    renderNav();
    await openFile(path);
    setTab('chapter');
    setPanel(true);
  });
}

const isCardPath = (p: string) => p.includes('/cards/');
/** "CH 12: Anna 3" for a chapter, "12A Title" for a card. */
function itemLabel(book: Book, path: string, lab = labels(book, chapterData)) {
  if (!isCardPath(path)) return shortTitle(chapterTitle(path));
  const d = chapterData(path);
  const label = lab.get(path) || '';
  const title = String(d?.title || '').trim();
  return title ? `${label} ${title}`.trim() : `${book.abbr} ${label}`.trim() || 'Untitled card';
}

// Adds a plan card at a spot in the story (after a chapter, at the start of a section, or at the end) and opens it.
// `same`: starts with the point of view and date of the item before it, to carry straight on with that character.
// `follows`: added with "after this one", so it takes the next letter (2A, 2B) even past the last chapter.
async function addCard(book: Book, index: number, opts: { section?: Section; open?: boolean; kind?: 'plan' | 'lore'; follows?: boolean; same?: boolean; dates?: string } = {}) {
  // Unsaved panel changes come first, since they may hold the point of view to copy. This must happen before
  // the book task: saving them can start a book task of its own, which would wait for this one forever.
  const before = book.paths[index - 1];
  await settlePane();
  if (before && book.paths.includes(before)) index = book.paths.indexOf(before) + 1;
  return runBookTask(async () => {
    await saveNow();
    const at = Math.max(0, Math.min(index, book.story.length));
    const prevPath = book.paths[at - 1];
    const prev = prevPath ? chapterData(prevPath) : undefined;
    const path = uniquePath(book, 'cards', `card-${Date.now().toString(36).slice(-5)}`);
    const content = makeFile({ type: 'card', kind: opts.kind || 'plan', title: '', alt_title: '', pov: opts.same ? String(prev?.pov || '') : '', dates: opts.dates ?? String(prev?.dates || ''), ...(opts.same && prev?.end_date ? { end_date: String(prev.end_date) } : {}), status: 'idea', summary: '', created: today(), updated: today(), ...(opts.follows ? { follows: true } : {}) }, '');
    const sec = opts.section;
    const headerAt = sec ? (sec.before === null ? book.story.length : book.story.indexOf(sec.before)) : -1;
    book.story.splice(at, 0, book.rel(path));
    if (sec && at === headerAt) sec.before = book.rel(path);
    try {
      await applyOrder(book, `Add a card to ${book.name || book.folder}`, { extra: [{ path, content }] });
    } catch (err) {
      book.story = book.story.filter((p) => p !== book.rel(path));
      throw err;
    }
    if (opts.open !== false) {
      await openFile(path);
      freshCard = path;
      paneHead = null;
      setTab('chapter');
      setPanel(true);
      renderChapterPane();
    }
  });
}

// Turns a card into a chapter (it starts counting in the chapter numbers) or a chapter back into a plan card.
// It keeps its place in the story, its text and its details.
function convertItem(path: string, toChapter: boolean) {
  const book = bookOf(path);
  if (!book) return Promise.resolve();
  return runBookTask(async () => {
    await saveNow();
    if (current?.path !== path && !book.info.has(path)) await book.loadInfo([path]);
    const text = current?.path === path ? fullText() : book.info.get(path)?.text;
    if (text == null) throw new Error('Could not read it.');
    const { body, data } = splitFile(text);
    const keep: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) if (!['type', 'kind', 'chapter', 'title', 'auto_title', 'status', 'follows'].includes(k)) keep[k] = v;
    let fields: Record<string, unknown>;
    if (toChapter) {
      fields = { chapter: 0, title: W().chapter, ...keep, status: 'draft' };
      if (!fields.alt_title && data.title) fields.alt_title = String(data.title);
    } else {
      const name = String(data.alt_title || '') || chapterTitle(path).replace(/^Chapter\s+\d+:?\s*/i, '');
      fields = { type: 'card', kind: 'plan', title: name, ...keep, status: 'idea' };
    }
    const base = path.split('/').at(-1)!.replace(/\.md$/, '');
    const newPath = uniquePath(book, toChapter ? 'chapters' : 'cards', base);
    const rel = book.rel(path);
    for (const sct of book.sections) if (sct.before === rel) sct.before = book.rel(newPath);
    const s0 = book.story.slice();
    book.story = book.story.map((r) => (r === rel ? book.rel(newPath) : r));
    const wasOpen = current?.path === path;
    if (wasOpen) current = null;
    try {
      await applyOrder(book, toChapter ? `Make "${String(data.title || 'a card')}" a chapter` : `Make ${chapterTitle(path)} a plan card`, { extra: [{ path: newPath, content: makeFile(fields, body) }], deletes: [path] });
    } catch (err) { book.story = s0; throw err; }
    if (wasOpen) { await openFile(newPath); setTab('chapter'); }
  });
}

// Renumbers a book after a point-of-view or title change.
function renumber(book: Book) {
  return runBookTask(async () => {
    await saveNow();
    await applyOrder(book, `Renumber ${book.name || 'the book'}`);
  });
}

// ---------- open and save ----------
/** Before leaving a card or chapter with unsaved Card panel changes: save them or let them go. */
async function settlePane() {
  if (paneDirty()) {
    if (window.confirm('Save the changes in the Card panel first?\n\nOK saves them. Cancel throws them away.')) await commitPane();
  }
  paneHead = null;
  paneMove = null;
  freshCard = '';
}

async function openFile(path: string) {
  if (current && current.path !== path) await settlePane();
  // Opening something outside Book / Series view moves the view to it.
  if (follow(bookOf(path), [...bookDocs.values()])) renderNav();
  if (wholeBook && segs.has(path)) { jumpTo(path); return; }
  if (wholeOn && path.includes('/chapters/')) {
    const book = bookOf(path);
    if (book) { await saveNow(); await buildWhole(book, path); return; }
  }
  if (current?.path === path) return;
  await saveNow();
  setStatus('Opening…', 'busy');
  banner('');
  let remote: { content: string; sha: string } | null = null;
  try {
    remote = await api.read(path);
  } catch (err) {
    const draft = await store.getDraft(path);
    if (!draft) { setStatus('Could not open', 'warn'); banner(err instanceof ApiError ? err.message : 'Could not open this chapter.'); return; }
    remote = null;
    load(path, draft.content, draft.baseSha, draft.content);
    setStatus('Offline: showing the copy saved on this device', 'warn');
    return;
  }

  const draft = await store.getDraft(path);
  if (draft && draft.content !== remote.content) {
    if (draft.baseSha === remote.sha) {
      load(path, draft.content, remote.sha, remote.content);
      setStatus('Restored unsaved changes from this device', 'dirty');
      scheduleSave();
      return;
    }
    load(path, remote.content, remote.sha, remote.content);
    const mine = countWords(splitFile(draft.content).body);
    const saved = countWords(splitFile(remote.content).body);
    banner(`You are looking at the saved version (${saved.toLocaleString()} words). This computer also has an older copy that was never saved (${mine.toLocaleString()} words). Keeping the saved version is usually right.`, [
      { label: 'Keep the saved version (recommended)', run: () => { void store.delDraft(path); } },
      { label: `Replace it with this computer’s copy (${mine.toLocaleString()} words)`, run: () => { if (!window.confirm(`Replace the saved version (${saved.toLocaleString()} words) with this computer’s older copy (${mine.toLocaleString()} words)?`)) return; replaceBody(splitFile(draft.content).body); scheduleSave(); } },
    ]);
    return;
  }
  load(path, remote.content, remote.sha, remote.content);
}

function load(path: string, text: string, sha: string, saved: string) {
  // Opening one file always leaves the whole-book view. Its old chapter ranges no longer match the editor,
  // and keeping them made a save write one chapter's text into every chapter (21 Dec 2026).
  wholeBook = null;
  segs.clear();
  const { head, body, data } = splitFile(text);
  if (typeof data.title === 'string' && data.title.trim()) index.chapterTitles[path] = data.title.trim();
  bumpGen(), view.setState(newState(body, extensions));
  view.contentDOM.setAttribute('contenteditable', 'true');
  current = { path, sha, head, meta: new Header(head), saved, startWords: countWords(splitFile(saved).body) };
  // Keep its details with the book too, so the numbering still counts it once another chapter opens.
  const home = bookOf(path);
  if (home && !home.info.has(path)) home.info.set(path, { path, sha, text: saved, data: splitFile(saved).data });
  $('doc-title').textContent = chapterTitle(path);
  document.title = `${chapterTitle(path)} · Marrekson`;
  paintTitleInfo();
  refreshParaImages();
  remember();
  updateWords();
  setStatus('Saved', 'ok');
  renderNav();
  void store.setLast(path);
  if (panelTab === 'chapter') renderChapterPane();
  paintFind();
  if (search.scope === 'chapter') refreshSearch();
  player.chapterChanged();
  view.focus();
}

function replaceBody(body: string) {
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: body } });
}

function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = window.setTimeout(() => {
    for (const f of dirtyFiles()) void store.setDraft(f.path, { content: fileText(f), baseSha: f.sha, updated: Date.now() });
  }, 400);
}

function scheduleSave(delay = REMOTE_SAVE_DELAY) {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { void saveNow(); }, delay);
}

async function saveNow(): Promise<void> {
  if (saving) await saving;
  clearTimeout(saveTimer);
  if (!dirtyFiles().length) return;
  keepAnchors();
  for (const f of dirtyFiles()) syncCast(f);
  saving = (async () => {
    setStatus('Saving…', 'busy');
    for (const file of dirtyFiles()) {
      // Stamp the day it was last edited.
      if (file.meta.set('updated', today())) file.head = file.meta.toString();
      const content = fileText(file);
      await store.setDraft(file.path, { content, baseSha: file.sha, updated: Date.now() });
      try {
        const r = await api.write(file.path, content, file.sha);
        file.sha = r.sha;
        file.saved = content;
        bookOf(file.path)?.info.set(file.path, { path: file.path, sha: r.sha, text: content, data: splitFile(content).data });
        if (fileText(file) === content) await store.delDraft(file.path);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          setStatus('Not saved: changed elsewhere', 'warn');
          banner(`${chapterTitle(file.path)} was changed somewhere else (another device or Obsidian) since you opened it. Your words are safe on this device.`, [
            { label: 'Overwrite with my version', run: () => void overwrite(file) },
            { label: 'Load the other version', run: () => void reloadFrom(file.path) },
          ]);
        } else {
          setStatus(err instanceof ApiError && err.status === 0 ? 'Offline: saved on this device' : 'Not saved yet: will retry', 'warn');
          if (err instanceof ApiError && err.status !== 0 && err.status < 500) banner(err.message);
          scheduleSave(30000);
        }
        return;
      }
    }
    if (dirtyFiles().length) scheduleSave();
    else setStatus('Saved', 'ok');
  })();
  try { await saving; } finally { saving = null; }
}

async function overwrite(file: Open) {
  try {
    const remote = await api.read(file.path);
    file.sha = remote.sha;
    file.saved = remote.content;
    await saveNow();
  } catch (err) {
    banner(err instanceof ApiError ? err.message : 'Could not overwrite.');
  }
}

async function reloadFrom(path: string) {
  await store.delDraft(path);
  if (wholeBook) {
    const book = wholeBook;
    const r = await api.read(path);
    book.info.set(path, { path, sha: r.sha, text: r.content, data: splitFile(r.content).data });
    const seg = segs.get(path);
    if (seg) { seg.sha = r.sha; seg.saved = r.content; seg.head = splitFile(r.content).head; seg.meta = new Header(seg.head); }
    await buildWhole(book, path, 0, new Set([path]));
    return;
  }
  current = null;
  await openFile(path);
}

// ---------- whole-book view ----------
let wholeOn = localStorage.getItem('writer-whole') === 'on';

function headings(book: Book) {
  const map = new Map<string, Heading>();
  let waiting: string[] = [];
  for (const x of book.outline()) {
    if (x.kind === 'section') { waiting.push(x.section.name); continue; }
    const path = `${book.folder}/${x.rel}`;
    if (!path.includes('/chapters/')) continue;
    const d = chapterData(path) || {};
    map.set(path, { path, title: chapterTitle(path), section: waiting.join(' · '), sub: String(d.alt_title || ''), picture: headPictureOf(d) });
    waiting = [];
  }
  return map;
}

/** Puts every chapter of a book into the editor. `fresh` chapters are reloaded from their saved text. */
async function buildWhole(book: Book, focus: string | undefined, offset = 0, fresh = new Set<string>()) {
  const chapters = book.paths.filter((p) => p.includes('/chapters/'));
  const missing = chapters.filter((p) => !book.info.has(p) && !segs.has(p) && current?.path !== p);
  if (missing.length) { setStatus('Opening the whole book…', 'busy'); await book.loadInfo(missing); }
  const keep = new Map<string, { file: Open; body: string }>();
  // Keep what is in the editor now (it may not be saved yet).
  for (const f of openFiles()) if (!fresh.has(f.path)) keep.set(f.path, { file: f, body: textOf(f.path) });
  segs.clear();
  const bodies = chapters.map((path) => {
    const kept = keep.get(path);
    const info = book.info.get(path);
    if (kept && kept.file.sha === (info?.sha ?? kept.file.sha)) { segs.set(path, kept.file); return { path, body: kept.body }; }
    const text = info?.text || '';
    const { head, body } = splitFile(text);
    segs.set(path, { path, sha: info?.sha || '', head, meta: new Header(head), saved: text, startWords: kept?.file.startWords ?? countWords(body) });
    return { path, body };
  });
  wholeBook = book;
  bumpGen(), view.setState(newState(joinBook(bodies), extensions));
  view.contentDOM.setAttribute('contenteditable', 'true');
  view.dispatch({ effects: setHeadings.of(headings(book)) });
  paintFind();
  current = segs.get(focus || '') || segs.get(chapters[0]) || null;
  if (current) {
    const r = rangeOf(current.path);
    const at = Math.min(r.from + offset, r.to);
    view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(offset ? at : headPos(current.path), { y: offset ? 'center' : 'start', yMargin: 10 }) });
  }
  afterChapterSwitch();
  setStatus(dirtyFiles().length ? 'Unsaved changes' : 'Saved', dirtyFiles().length ? 'dirty' : 'ok');
}

function afterChapterSwitch(following = false) {
  if (!current) return;
  if (!following) refreshParaImages();
  $('doc-title').textContent = chapterTitle(current.path);
  paintTitleInfo();
  if (!following) remember();
  document.title = `${chapterTitle(current.path)} · Marrekson`;
  updateWords();
  renderNav();
  void store.setLast(current.path);
  if (panelTab === 'chapter') renderChapterPane();
  paintFind();
  if (search.scope === 'chapter') refreshSearch();
  player.chapterChanged();
}

/** In whole-book view, the chapter with the cursor is the one the panels show. */
function followCursor() {
  if (!wholeBook) return;
  const part = partAt(view.state, view.state.selection.main.head);
  if (!part || part.path === current?.path) return;
  const next = segs.get(part.path);
  if (!next) return;
  current = next;
  afterChapterSwitch(true);
}

function jumpTo(path: string, offset = 0, length = 0) {
  const r = rangeOf(path);
  const at = Math.min(r.from + offset, r.to);
  view.dispatch({
    selection: length ? { anchor: at, head: Math.min(at + length, r.to) } : { anchor: at },
    effects: EditorView.scrollIntoView(offset ? at : headPos(path), { y: offset ? 'center' : 'start', yMargin: 10 }),
  });
  followCursor();
  view.focus();
}

async function setWhole(on: boolean) {
  wholeOn = on;
  localStorage.setItem('writer-whole', on ? 'on' : 'off');
  $('view-book').setAttribute('aria-pressed', String(on));
  $('view-chapter').setAttribute('aria-pressed', String(!on));
  if (!current) return;
  const path = current.path;
  const offset = Math.max(0, view.state.selection.main.head - rangeOf(path).from);
  if (on) {
    const book = bookOf(path);
    if (book) await buildWhole(book, path, offset);
  } else if (wholeBook) {
    await saveNow();
    const c = current;
    const text = fileText(c);
    wholeBook = null;
    segs.clear();
    load(c.path, text, c.sha, c.saved);
    view.dispatch({ selection: { anchor: Math.min(offset, view.state.doc.length) }, effects: EditorView.scrollIntoView(Math.min(offset, view.state.doc.length), { y: 'center' }) });
  }
}

/** After a change to the book's order or chapter headers, bring the whole-book view up to date. */
async function syncWhole(book: Book) {
  if (wholeBook !== book) return;
  const chapters = book.paths.filter((p) => p.includes('/chapters/'));
  const same = chapters.length === segs.size && chapters.every((p, i) => [...segs.keys()][i] === p);
  for (const [path, seg] of segs) {
    if (seg === current) continue;
    const info = book.info.get(path);
    if (info && info.sha !== seg.sha && fileText(seg) === seg.saved) {
      seg.sha = info.sha; seg.saved = info.text; seg.head = splitFile(info.text).head; seg.meta = new Header(seg.head);
    }
  }
  if (same) { view.dispatch({ effects: setHeadings.of(headings(book)) }); return; }
  const path = current?.path;
  const offset = path ? Math.max(0, view.state.selection.main.head - rangeOf(path).from) : 0;
  const top = view.scrollDOM.scrollTop;
  await buildWhole(book, path, offset);
  view.scrollDOM.scrollTop = top;
}

// ---------- pictures beside paragraphs ----------
function imagesOf(f: Open): ParaImage[] {
  const raw = f.meta.get('images');
  return (Array.isArray(raw) ? raw : []).filter((x): x is { at: string; key: string } => !!x && typeof x === 'object' && 'key' in x)
    .map((x) => ({ path: f.path, at: String(x.at || ''), key: String(x.key), ...(Number((x as { n?: unknown }).n) > 0 ? { n: Number((x as { n?: unknown }).n) } : {}) }));
}
const imageRecord = ({ at, key, n }: ParaImage) => ({ at, key, ...(n ? { n } : {}) });
/** Rewriting a paragraph's opening keeps its picture: the header follows the new words when the chapter saves. */
function keepAnchors() {
  const now = currentAnchors(view.state, current?.path || '');
  if (!now.length) return;
  for (const f of dirtyFiles()) {
    const mine = now.filter((x) => x.path === f.path).map(imageRecord);
    if (!mine.length || JSON.stringify(mine) === JSON.stringify(imagesOf(f).map(imageRecord))) continue;
    f.meta.setValue('images', mine);
    f.head = f.meta.toString();
  }
}

// ---------- the chapter's name and picture above its text ----------
function headPictureOf(d: Record<string, unknown> | undefined): HeadPicture | null {
  const key = String(d?.header_image || '');
  return key ? { key, width: Math.min(100, Math.max(20, Number(d?.header_width) || HEAD_WIDTH)) } : null;
}
function paintHead() {
  if (wholeBook) view.dispatch({ effects: setHeadings.of(headings(wholeBook)) });
  else view.dispatch({ effects: setHead.of(current ? { path: current.path, title: chapterTitle(current.path), picture: headPictureOf(chapterData(current.path)), canPicture: !isCardPath(current.path) } : null) });
}
/** Sets (key), removes (null) or resizes (key undefined) a chapter's picture. */
function setHeadPicture(path: string, key: string | null | undefined, width?: number) {
  const f = segs.get(path) || (current?.path === path ? current : null);
  if (!f) return;
  if (key === null) { f.meta.setValue('header_image', []); f.meta.setValue('header_width', []); }
  else {
    if (key) f.meta.set('header_image', key);
    if (width) f.meta.setNumber('header_width', Math.min(100, Math.max(20, width)));
  }
  f.head = f.meta.toString();
  markDirty();
  paintHead();
}
function pickHeadPicture(path: string) {
  pickPicture(path, `${chapterTitle(path)} top`, (key) => setHeadPicture(path, key));
}
function refreshParaImages() {
  view.dispatch({ effects: setParaImages.of(openFiles().flatMap(imagesOf)) });
  paintHead();
  refreshCommentMarks();
}

/** Where a comment's passage is. If its words changed (a replaced name, say), it is found by the words around it. */
function commentSpan(body: string, n: Note) {
  let best = -1;
  for (let i = body.indexOf(n.quote); i >= 0; i = body.indexOf(n.quote, i + 1)) {
    if (best < 0 || Math.abs(i - n.offset) < Math.abs(best - n.offset)) best = i;
  }
  if (best >= 0) return { from: best, to: best + n.quote.length };
  const lead = n.before.trim().slice(-30);
  const tail = n.after.trim().slice(0, 30);
  if (lead.length < 12 || tail.length < 12) return null;
  const a = body.indexOf(lead);
  const b = a < 0 ? -1 : body.indexOf(tail, a + lead.length);
  if (b < 0 || b - a - lead.length > n.quote.length * 2 + 40) return null;
  const inside = body.slice(a + lead.length, b);
  const from = a + lead.length + (inside.length - inside.trimStart().length);
  return inside.trim() ? { from, to: from + inside.trim().length } : null;
}

/** Marks every commented passage in what is open: the copy of the quote nearest where it was made. */
function refreshCommentMarks() {
  const marks: CommentMark[] = [];
  for (const f of openFiles()) {
    const mine = notes.filter((n) => n.kind === 'comment' && n.from_path === f.path && n.quote);
    if (!mine.length) continue;
    const body = textOf(f.path);
    const r = rangeOf(f.path);
    for (const n of mine) {
      const at = commentSpan(body, n);
      if (!at) continue;
      marks.push({ from: r.from + at.from, to: r.from + at.to, id: n.path, tip: n.text.slice(0, 120) });
    }
  }
  view.dispatch({ effects: setCommentMarks.of(marks) });
}

/** Opens a comment in the side panel: Scraps tab, Comments, scrolled to it. */
function openComment(id: string) {
  const n = notes.find((x) => x.path === id);
  if (!n) return;
  scrapsKind = 'comments';
  localStorage.setItem('scraps-kind', scrapsKind);
  focusNote = n.path;
  setPanel(true);
  setTab('scraps');
  renderScraps();
}
/** Adds, replaces (img given) or removes (key null) a picture in its chapter's header. */
function setParaImage(img: ParaImage, key: string | null) {
  const f = segs.get(img.path) || (current?.path === img.path ? current : null);
  if (!f) return;
  // The other pictures keep the paragraphs they are beside now, even if those were reworded since the last save.
  const now = currentAnchors(view.state, current?.path || '').filter((x) => x.path === f.path);
  const list = now.filter((x) => x.key !== img.key).map(imageRecord);
  if (key) list.push(imageRecord({ ...(now.find((x) => x.key === img.key) || img), key }));
  f.meta.setValue('images', list);
  f.head = f.meta.toString();
  markDirty();
  refreshParaImages();
}
function pickParaImage(img: ParaImage) {
  pickPicture(img.path, chapterTitle(img.path), (key) => setParaImage(img, key));
}
/** Asks for a picture file, uploads it, and hands back its key. */
function pickPicture(path: string, name: string, use: (key: string) => void) {
  const input = el('input', { type: 'file', accept: 'image/*' });
  input.onchange = () => { const file = input.files?.[0]; if (file) void takePicture(path, name, file, use); };
  input.click();
}
/** Uploads a picture for a chapter or card, however it arrived, and hands back its key. */
async function takePicture(path: string, name: string, file: File, use: (key: string) => void) {
  setStatus('Uploading the picture…', 'busy');
  try {
    const b = bookOf(path);
    const key = await uploadImageAs(file, 'chapters', `${b?.abbr || 'book'}-${name}`, 1600);
    if (current?.path !== path && !segs.has(path)) throw new ApiError(0, `“${name}” was closed before the picture was ready. Open it and add the picture again.`);
    use(key);
  } catch (err) {
    setStatus('Not uploaded', 'warn');
    banner(err instanceof ApiError ? err.message : 'Could not upload the picture.', [{ label: 'OK', run: () => {} }]);
  }
}
// Hover to the left of a paragraph: a ghost "+ Add image" box appears in the margin.
const paraGhost = el('button', { type: 'button', className: 'para-ghost', hidden: true, title: 'Click to choose a picture, drop one here, or point here and paste' }, '+ Add image');
document.body.append(paraGhost);
let ghostAt: ParaImage | null = null;
function layoutParaImages() {
  const ed = $('editor').getBoundingClientRect();
  const content = view.contentDOM.getBoundingClientRect();
  const spine = showArt ? ($('editor').querySelector<HTMLElement>('.book-spine')?.getBoundingClientRect().width || 0) : 0;
  const blank = Math.max(0, content.left - ed.left - spine);
  document.body.style.setProperty('--para-img-w', `${Math.round(blank * 2 / 3)}px`);
  document.body.style.setProperty('--para-img-gap', `${Math.round(blank / 6)}px`);
  document.body.classList.toggle('para-narrow', blank < 120);
  layoutPictures(view);
}
new ResizeObserver(() => layoutParaImages()).observe($('editor'));
$('editor').addEventListener('mousemove', (e) => {
  if (mode !== 'write' || !showArt || document.body.classList.contains('para-narrow')) { paraGhost.hidden = true; return; }
  const content = view.contentDOM.getBoundingClientRect();
  if (e.clientX > content.left) { if (!paraGhost.matches(':hover')) paraGhost.hidden = true; return; }
  const pos = view.posAtCoords({ x: content.left + 4, y: e.clientY });
  if (pos == null) { paraGhost.hidden = true; return; }
  const line = view.state.doc.lineAt(pos);
  if (!line.text.trim() || line.text.charCodeAt(0) === 0xe000) { paraGhost.hidden = true; return; }
  const top = view.coordsAtPos(line.from)?.top;
  const here = anchorHere(view.state, pos, current?.path || '');
  // Not beside the chapter's name, nor where a picture already is.
  if (!here || top == null || e.clientY < top - 6 || picturePositions(view.state).has(line.from)) { paraGhost.hidden = true; return; }
  ghostAt = { ...here, key: '' };
  showParaGhost(content, top);
});
function showParaGhost(content: DOMRect, top: number) {
  const w = Math.max(90, Math.min(220, parseFloat(getComputedStyle(document.body).getPropertyValue('--para-img-w')) || 160));
  paraGhost.style.width = `${w}px`;
  paraGhost.style.top = `${Math.max(content.top, top)}px`;
  paraGhost.style.left = `${content.left - (parseFloat(getComputedStyle(document.body).getPropertyValue('--para-img-gap')) || 20) - w}px`;
  paraGhost.hidden = false;
}
$('editor').addEventListener('mouseleave', (e) => { if (e.relatedTarget !== paraGhost) paraGhost.hidden = true; });
paraGhost.addEventListener('mouseleave', () => { paraGhost.hidden = true; });
paraGhost.onclick = () => { if (ghostAt) pickParaImage(ghostAt); paraGhost.hidden = true; };
view.scrollDOM.addEventListener('scroll', () => { paraGhost.hidden = true; });

// ---------- pictures dropped or pasted into the text ----------
/** The start of the paragraph at `pos`; on a blank line or a scene break, the nearest one above, else below. */
function paragraphNear(pos: number) {
  const single = current?.path || '';
  const doc = view.state.doc;
  const start = doc.lineAt(pos).number;
  const fits = (n: number) => { const from = doc.line(n).from; return anchorHere(view.state, from, single) ? from : null; };
  for (let n = start; n >= 1; n--) { const at = fits(n); if (at != null) return at; }
  for (let n = start + 1; n <= doc.lines; n++) { const at = fits(n); if (at != null) return at; }
  return null;
}
const paragraphAtY = (y: number) => paragraphNear(view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left + 4, y }, false));
async function takeParaPicture(file: File, { y, how }: Where) {
  const say = (text: string) => banner(text, [{ label: 'OK', run: () => {} }]);
  if (!showArt) return say('Pictures are hidden. Turn on Graphics at the top, then add the picture again.');
  if (document.body.classList.contains('para-narrow')) return say('There is no room for pictures beside the text. Make the window wider or the side panel narrower, then add the picture again.');
  // A paste goes beside the paragraph being written, or the one whose "+ Add image" box is showing.
  const byPointer = how === 'drop' || (how === 'point' && (!paraGhost.hidden || !view.hasFocus));
  let spot = byPointer ? paragraphAtY(y) : paragraphNear(view.state.selection.main.head);
  paraGhost.hidden = true;
  const first = spot == null ? null : anchorHere(view.state, spot, current?.path || '');
  if (spot == null || !first) return say('A picture goes beside a paragraph, and there is none here yet. Write something first.');
  if (picturePositions(view.state).has(spot)) return say('That paragraph already has a picture. To replace it, drop the new one on the picture itself.');
  // The writer may keep typing while it uploads: follow the paragraph.
  const gen = stateGen;
  const unsub = onDocChange((c) => { spot = c.mapPos(spot!, 1); });
  await takePicture(first.path, chapterTitle(first.path), file, (key) => {
    const now = stateGen === gen ? anchorHere(view.state, spot!, current?.path || '') : null;
    setParaImage({ ...(now?.path === first.path ? now : first), key: '' }, key);
  });
  unsub();
}
const paraGhostText = paraGhost.textContent;
const overText = {
  broad: true,
  when: () => mode === 'write' && !!current,
  use: takeParaPicture,
  over: (_x: number, y: number) => {
    const at = showArt && !document.body.classList.contains('para-narrow') ? paragraphAtY(y) : null;
    const top = at == null || picturePositions(view.state).has(at) ? null : view.coordsAtPos(at)?.top;
    paraGhost.classList.add('dropping');
    paraGhost.textContent = 'Drop picture here';
    if (top == null) paraGhost.hidden = true;
    else showParaGhost(view.contentDOM.getBoundingClientRect(), top);
  },
  out: () => { paraGhost.classList.remove('dropping'); paraGhost.textContent = paraGhostText; paraGhost.hidden = true; },
};
imageZone($('editor'), overText);
imageZone(paraGhost, { ...overText, broad: false });
installImageDrop({ say: (text) => banner(text, [{ label: 'OK', run: () => {} }]) });
sceneGhost(view, $('editor'), () => mode === 'write' && !!current && !isCardPath(current.path));

// ---------- images ----------
// Shrinks a picture to at most 1200 pixels on its long side before it goes to storage.
async function uploadImage(file: File, e: Entry) {
  return uploadImageAs(file, e.folder, e.name);
}
async function uploadImageAs(file: File, folder: string, name: string, longSide = 1200) {
  let blob: Blob = file;
  let ext = (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  if (!/^(jpg|png|webp|gif)$/.test(ext)) ext = 'jpg';
  if (ext !== 'gif') {
    const bmp = await createImageBitmap(file).catch(() => { throw new ApiError(0, UNREADABLE); });
    const scale = Math.min(1, longSide / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const keepPng = ext === 'png' && file.size < 600_000;
    const ctx = canvas.getContext('2d')!;
    if (!keepPng) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); } // JPG has no see-through
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    ext = keepPng ? 'png' : 'jpg';
    blob = await new Promise<Blob>((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error('resize failed'))), keepPng ? 'image/png' : 'image/jpeg', 0.86));
  }
  const key = `${mediaPrefix}images/${slugify(folder) || 'misc'}/${slugify(name) || 'image'}-${Date.now().toString(36)}.${ext}`;
  await api.media(key, blob);
  return key;
}

// ---------- light, dark and teal ----------
// Teal is the dark workspace with dark-teal side panels and top bar.
const THEMES = ['dark', 'teal', 'light'] as const;
const NEXT_LABEL: Record<string, [string, string]> = { dark: ['◐', 'Switch to teal mode'], teal: ['☀', 'Switch to light mode'], light: ['☾', 'Switch to dark mode'] };
function setTheme(theme: string) {
  if (!(THEMES as readonly string[]).includes(theme)) theme = 'dark';
  document.documentElement.dataset.theme = theme === 'teal' ? 'dark' : theme;
  if (theme === 'teal') document.documentElement.dataset.chrome = 'teal'; else delete document.documentElement.dataset.chrome;
  localStorage.setItem('writer-theme', theme);
  $('theme').textContent = { dark: 'Dark', teal: 'Teal', light: 'Light' }[theme] || 'Dark';
  $('theme').title = NEXT_LABEL[theme][1];
}
const currentTheme = () => localStorage.getItem('writer-theme') || 'dark';

// ---------- formatting toolbar ----------
const fmtBar = $('fmt-bar');
const hlColors = fmtBar.querySelector<HTMLElement>('.hl-colors')!;
for (const h of HIGHLIGHTS) {
  const b = el('button', { type: 'button', title: h.name, className: 'hl-choice' }, el('span', { className: 'hl-swatch', style: h.color ? `background: ${h.color}` : undefined }), h.name);
  b.onclick = () => { hlColors.hidden = true; toggleMark(view, 'highlight', h.color); };
  hlColors.append(b);
}
fmtBar.addEventListener('mousedown', (e) => e.preventDefault());
fmtBar.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-fmt]');
  if (!b) return;
  const f = b.dataset.fmt!;
  if (f === 'colors') { hlColors.hidden = !hlColors.hidden; return; }
  hlColors.hidden = true;
  if (f === 'codex') { openEntryDialog(); return; }
  if (f === 'scrap') { void sendToScrapyard(); return; }
  if (f === 'comment') { startComment(); return; }
  if (f === 'nocolor') { void stopColoring(); return; }
  toggleMark(view, f as Mark);
});

// "⊘ Don't color": the selected phrase holds a codex name but means someone else ("William Wallace"
// when William is William Cavendish). The phrase goes on that entry's exclude list.
function noColorTargets(): { phrase: string; entries: Entry[] } {
  const sel = view.state.selection.main;
  const phrase = view.state.sliceDoc(sel.from, sel.to).replace(/\s+/g, ' ').trim();
  if (!phrase || phrase.length > 80 || phrase.includes('\n')) return { phrase, entries: [] };
  const hits = new Matcher(entries).find(phrase);
  // Excluding exactly a name would switch the entry off; that's what "Color this name" is for.
  const found = hits.filter((h) => h.to - h.from < phrase.length).map((h) => h.entry);
  return { phrase, entries: [...new Set(found)] };
}
async function stopColoring() {
  const { phrase, entries: targets } = noColorTargets();
  if (!targets.length) return;
  setStatus('Saving…', 'busy');
  try {
    for (const e of targets) {
      const list = [...new Set([...(e.exclude || []), phrase])];
      const remote = await api.read(e.path);
      await api.write(e.path, updateFields(remote.content, { exclude: list }), remote.sha);
      overlay = overlay.filter((o) => o.id !== e.id).concat({ ...e, exclude: list, savedAt: Date.now() });
    }
    await store.setOverlay(overlay);
    rebuildCodex();
    setStatus('Saved', 'ok');
    banner(`“${phrase}” won't be colored as ${targets.map((t) => t.name).join(' or ')}. Undo it under “Not this entry” on ${targets.length > 1 ? 'their codex cards' : 'the codex card'}.`);
  } catch (err) {
    setStatus('Not saved', 'warn');
    banner(err instanceof ApiError ? err.message : 'Could not save that.');
  }
}

function placeFmtBar() {
  const sel = view.state.selection.main;
  if (sel.empty || !view.hasFocus || !current || document.body.classList.contains('mode-board') || document.body.classList.contains('mode-timeline')) {
    fmtBar.hidden = true;
    hlColors.hidden = true;
    return;
  }
  const a = view.coordsAtPos(sel.from);
  const b = view.coordsAtPos(sel.to);
  if (!a || !b) { fmtBar.hidden = true; return; }
  fmtBar.hidden = false;
  $('fmt-nocolor').hidden = !noColorTargets().entries.length;
  const w = fmtBar.offsetWidth;
  const h = fmtBar.offsetHeight;
  const stage = $('stage').getBoundingClientRect();
  let top = a.top - h - 10;
  if (top < stage.top + 4) top = b.bottom + 10;
  const left = Math.min(Math.max(stage.left + 8, a.left - 20), stage.right - w - 8);
  fmtBar.style.top = `${Math.round(top)}px`;
  fmtBar.style.left = `${Math.round(left)}px`;
}

// ---------- search ----------
type SearchScope = 'chapter' | 'book' | 'all' | 'plan' | 'codex' | 'scraps';
const SCOPES: SearchScope[] = ['chapter', 'book', 'all', 'plan', 'codex', 'scraps'];
const search = {
  query: '',
  scope: (SCOPES as string[]).includes(localStorage.getItem('search-scope') || '') ? localStorage.getItem('search-scope') as SearchScope : 'book' as SearchScope,
  matchCase: false,
  whole: false,
};
let searchTimer = 0;
let searchRun = 0;
let searchHits: ReturnType<typeof runSearch>['hits'] = [];
/** The text changed or another chapter opened: search again shortly, if the results are showing. */
function refreshSearch() {
  if (!searchShown() || !search.query.trim() || replacing) return;
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => { search.query = ($('search') as HTMLInputElement).value; void runPanelSearch(); }, 500);
}

/** Ctrl+F: the side panel's Search tab, with the box ready to type in. */
function openSearch(box = $('search') as HTMLInputElement) {
  setTab('search');
  setPanel(true);
  const find = $('search') as HTMLInputElement;
  if (box !== find && !canReplace()) setSearchScope('book');
  const sel = view.hasFocus ? view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) : '';
  if (sel && sel.length < 80 && !sel.includes('\n')) { find.value = sel; search.query = sel; void runPanelSearch(); }
  else if (find.value.trim()) refreshSearch();
  if (box !== find && !find.value.trim()) box = find;
  box.focus();
  box.select();
}

const fieldText = (d: Record<string, unknown> | undefined, keys: string[]) =>
  keys.map((k) => d?.[k]).flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => typeof v === 'string' && v.trim()).join('\n');

async function runPanelSearch() {
  const box = $('search-body');
  const q = search.query.trim();
  const run = ++searchRun;
  paintFind();
  if (!q) { searchHits = []; paintFindBar(); box.replaceChildren(el('p', { className: 'quiet' }, 'Type to search. Choose where with the box on the right.')); return; }
  const re = searchPattern(q, search.matchCase, search.whole);
  if (!re) return;
  if (!box.querySelector('.search-hit')) box.replaceChildren(el('p', { className: 'quiet' }, 'Searching…'));
  let sources: { path: string; title: string; text: string }[] = [];
  const allBooks = [...bookDocs.values()];
  if (canReplace()) {
    sources = await manuscriptSources();
  } else if (search.scope === 'plan') {
    for (const b of allBooks) {
      const missing = b.paths.filter((p) => p !== current?.path && !b.info.has(p));
      if (missing.length) await b.loadInfo(missing);
    }
    // Cards (title, blurb and text) and the planning details of chapters (blurb, summary, notes).
    sources = allBooks.flatMap((b) => b.paths.map((p) => {
      const d = chapterData(p);
      const card = isCardPath(p);
      const body = card ? (current?.path === p ? bodyText() : splitFile(b.info.get(p)?.text || '').body) : '';
      return { path: p, title: card && !String(d?.title || '').trim() ? chapterTitle(p) : `${b.abbr} · ${itemLabel(b, p)} · ${chapterTitle(p)}`, text: [fieldText(d, card ? ['title', 'alt_title', 'summary', 'notes'] : ['alt_title', 'summary', 'notes']), body].filter(Boolean).join('\n') };
    }));
  } else if (search.scope === 'codex') {
    sources = entries.map((e) => ({
      path: e.id,
      title: `${e.name} · ${typeLabel(e.folder)}`,
      text: [e.aliases.join(', '), e.summary, ...Object.values(e.facts || {}).map((v) => (Array.isArray(v) ? v.join(', ') : String(v ?? ''))), (e.excerpt || '').replace(/^#{1,6}\s+.*$/gm, '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a, b) => b || a)].filter(Boolean).join('\n'),
    }));
  } else {
    await loadScraps();
    sources = [
      ...scraps.map((x) => ({ path: x.path, title: x.from_title ? `From ${x.from_title}` : 'Scrap', text: [x.text, x.note].filter(Boolean).join('\n') })),
      ...notes.map((n) => ({ path: n.path, title: n.kind === 'comment' ? `Comment on ${n.from_title}` : 'Note', text: [n.text, n.quote].filter(Boolean).join('\n') })),
    ];
  }
  if (run !== searchRun) return;
  const { hits, total } = runSearch(sources, re, 100000);
  searchHits = hits;
  renderSearch(q, hits.slice(0, 1000), total);
  paintReplaceNote();
  paintFindBar();
}

/** The chapters' text as it is now: from the editor for what is open, from the saved files for the rest. */
async function sourcesOf(books: Book[], paths?: string[]) {
  const chapters = (b: Book) => b.paths.filter((p) => (paths ? paths.includes(p) : p.includes('/chapters/')));
  const open = (p: string) => segs.has(p) || current?.path === p;
  for (const b of books) {
    const missing = chapters(b).filter((p) => !open(p) && !b.info.has(p));
    if (missing.length) await b.loadInfo(missing);
  }
  return books.flatMap((b) => chapters(b).filter((p) => open(p) || b.info.has(p)).map((p) => ({ path: p, title: chapterTitle(p), text: open(p) ? textOf(p) : splitFile(b.info.get(p)!.text).body })));
}
/** What This chapter, This book or All books covers. */
async function manuscriptSources() {
  if (search.scope === 'chapter') return current ? [{ path: current.path, title: chapterTitle(current.path), text: textOf(current.path) }] : [];
  const all = [...bookDocs.values()];
  const here = current ? bookOf(current.path) : all.find((b) => b.story.length);
  return sourcesOf(search.scope === 'all' ? all : here ? [here] : []);
}

function renderSearch(q: string, hits: ReturnType<typeof runSearch>['hits'], total: number) {
  const box = $('search-body');
  box.replaceChildren();
  const groups = new Set(hits.map((h) => h.path)).size;
  const noun = { chapter: ['chapter', 'chapters'], book: ['chapter', 'chapters'], all: ['chapter', 'chapters'], plan: ['item', 'items'], codex: ['entry', 'entries'], scraps: ['scrap', 'scraps'] }[search.scope];
  const summary = el('p', { className: 'search-summary' }, total
    ? `${total.toLocaleString()} ${total === 1 ? 'match' : 'matches'} for “${q}” in ${groups} ${groups === 1 ? noun[0] : noun[1]}`
    : `No matches for “${q}”.`);
  box.append(el('div', { className: 'search-head' }, summary));
  if (hits.length < total) box.append(el('p', { className: 'quiet' }, `Showing the first ${hits.length.toLocaleString()}.`));
  // A scrap lives only in the Scraps, so its result is the whole scrap.
  if (search.scope === 'scraps') {
    const re = searchPattern(q, search.matchCase, search.whole)!;
    for (const path of new Set(hits.map((h) => h.path))) {
      const nt = notes.find((y) => y.path === path);
      if (nt) {
        const card = el('article', { className: 'scrap search-scrap' });
        card.append(el('span', { className: 'scrap-corner' }, nt.kind === 'comment' ? `Comment · ${nt.from_title}` : `Note · ${niceDay(nt.created)}`));
        if (nt.quote) card.append(el('mark', { className: 'comment-quote' }, plainText(nt.quote)));
        const text = el('div', { className: 'scrap-text' });
        text.innerHTML = proseHtml(nt.text).replace(new RegExp(`(?![^<]*>)(${re.source})`, re.flags), '<mark>$1</mark>');
        card.append(text);
        box.append(card);
        continue;
      }
      const x = scraps.find((y) => y.path === path);
      if (!x) continue;
      const card = el('article', { className: 'scrap search-scrap' });
      if (x.from_title) card.append(el('span', { className: 'scrap-corner' }, scrapChapterTag(x)));
      const text = el('div', { className: 'scrap-text' });
      text.innerHTML = proseHtml(x.text).replace(new RegExp(`(?![^<]*>)(${re.source})`, re.flags), '<mark>$1</mark>');
      card.append(text);
      if (x.note) card.append(el('p', { className: 'quiet' }, x.note));
      box.append(card);
    }
    return;
  }
  let path = '';
  let group: HTMLElement | null = null;
  for (const [i, h] of hits.entries()) {
    if (h.path !== path) {
      path = h.path;
      const n = hits.filter((x) => x.path === path).length;
      group = el('section', { className: 'search-group' }, el('h4', {}, h.title, el('small', {}, ` ${n}`)));
      box.append(group);
    }
    const b = el('button', { type: 'button', className: 'search-hit' }, el('span', { className: 'ctx' }, h.before), el('mark', {}, h.match), el('span', { className: 'ctx' }, h.after));
    b.dataset.hit = String(i);
    const scope = search.scope;
    b.onclick = () => {
      if (scope === 'codex') showCodexPage(h.path);
      else if (scope === 'plan') { const bk = bookOf(h.path); setMode('board'); if (bk) board.show(bk.folder); void openFile(h.path).then(() => { if (panelTab !== 'search') setTab('chapter'); }); }
      else void openAt(h.path, h.from, h.to);
    };
    group!.append(b);
  }
}

async function openAt(path: string, from: number, to: number, focus = true) {
  setMode('write');
  await openFile(path);
  if (current?.path !== path) return;
  const r = rangeOf(path);
  const a = Math.min(r.from + from, r.to);
  const b = Math.min(r.from + to, r.to);
  view.dispatch({ selection: EditorSelection.range(a, b), effects: EditorView.scrollIntoView(a, { y: 'center' }) });
  followCursor();
  if (focus) view.focus();
}

// ---------- next, previous and replace ----------
const canReplace = () => search.scope === 'chapter' || search.scope === 'book' || search.scope === 'all';
const searchShown = () => panelTab === 'search' && document.body.classList.contains('panel-open');
const chapterCount = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'chapter' : 'chapters'}`;
const matchCount = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'match' : 'matches'}`;

/** Colors the matches in the text while the Search tab is open on the manuscript. */
let findShown = '';
let findGen = -1;
function paintFind() {
  const re = searchShown() && canReplace() ? searchPattern(search.query, search.matchCase, search.whole) : null;
  const key = re ? String(re) : '';
  if (key === findShown && findGen === stateGen) return;
  findShown = key;
  findGen = stateGen;
  view.dispatch({ effects: setFind.of(re) });
}

/** Which match is selected in the text, or -1. */
function hitAt() {
  if (!current || !canReplace()) return -1;
  const r = rangeOf(current.path);
  const { from, to } = view.state.selection.main;
  return searchHits.findIndex((h) => h.path === current!.path && r.from + h.from === from && r.from + h.to === to);
}

/** The "3 of 12" counter, and which buttons can be used. */
function paintFindBar() {
  const manuscript = canReplace();
  $('find-row').hidden = !manuscript;
  const total = searchHits.length;
  const at = hitAt();
  $('find-count').textContent = !search.query.trim() ? '' : !total ? 'No matches' : at >= 0 ? `${(at + 1).toLocaleString()} of ${total.toLocaleString()}` : matchCount(total);
  for (const id of ['find-prev', 'find-next', 'replace-one', 'replace-all']) $<HTMLButtonElement>(id).disabled = !total || replacing;
  for (const b of document.querySelectorAll<HTMLElement>('#search-body .search-hit')) b.classList.toggle('on', manuscript && Number(b.dataset.hit) === at);
}

/** Makes sure the results belong to what is typed now and to the text as it is now. */
async function freshHits() {
  clearTimeout(searchTimer);
  search.query = ($('search') as HTMLInputElement).value;
  await runPanelSearch();
}

/** Goes to the match after (1) or before (-1) the cursor, on into the next chapter, and around at the ends. */
async function stepFind(dir: 1 | -1) {
  if (!canReplace()) { if (search.query !== ($('search') as HTMLInputElement).value) await freshHits(); return; }
  await freshHits();
  if (!searchHits.length) return;
  const all = [...bookDocs.values()].flatMap((b) => b.paths);
  const place = (p: string) => all.indexOf(p);
  const r = rangeOf(current?.path);
  const sel = view.state.selection.main;
  const mine = current ? place(current.path) : -1;
  const compare = (h: { path: string; from: number; to: number }) => {
    if (h.path !== current?.path) return place(h.path) - mine;
    return dir > 0 ? (r.from + h.from >= sel.to ? 1 : -1) : (r.from + h.to <= sel.from ? -1 : 1);
  };
  const pick = dir > 0 ? searchHits.find((h) => compare(h) > 0) ?? searchHits[0]
    : searchHits.filter((h) => compare(h) < 0).pop() ?? searchHits[searchHits.length - 1];
  await openAt(pick.path, pick.from, pick.to, false);
  paintFindBar();
  document.querySelector('#search-body .search-hit.on')?.scrollIntoView({ block: 'nearest' });
}

/** Replaces the selected match and goes to the next one. With none selected, it only goes to the next. */
async function replaceOne() {
  if (replacing || !canReplace()) return;
  await freshHits();
  const at = mode === 'write' ? hitAt() : -1;
  if (at >= 0 && current) {
    const h = searchHits[at];
    const text = textOf(current.path);
    const insert = fitReplacement(text.slice(h.from, h.to), search.query, $<HTMLInputElement>('replace').value, search.matchCase, /[’“”]/.test(text));
    const from = rangeOf(current.path).from + h.from;
    view.dispatch({ changes: { from, to: from + (h.to - h.from), insert }, selection: { anchor: from + insert.length }, userEvent: 'input.replace' });
    // Going on to another chapter leaves this one's Ctrl+Z behind, so the panel can undo it too.
    const edits = [{ from: h.from, to: h.to, insert }];
    const after = applyEdits(text, edits);
    lastReplace = { note: 'Replaced 1 match.', undo: [{ path: current.path, before: after, after: text, edits: reverseEdits(text, edits) }] };
  }
  await stepFind(1);
}

interface TextChange { path: string; before: string; after: string; edits: TextEdit[] }
let replacing = false;
let lastReplace: { note: string; undo: TextChange[] | null } | null = null;

/** Replaces every match in the scope. More than one chapter is asked about first, and can be undone from the panel. */
async function replaceAll() {
  if (replacing || !canReplace()) return;
  await freshHits();
  const re = searchPattern(search.query, search.matchCase, search.whole);
  if (!re || !searchHits.length) return;
  const typed = $<HTMLInputElement>('replace').value;
  const changes = (await manuscriptSources()).flatMap((s): TextChange[] => {
    const edits = replaceEdits(s.text, re, search.query, typed, search.matchCase);
    return edits.length ? [{ path: s.path, before: s.text, after: applyEdits(s.text, edits), edits }] : [];
  });
  const n = changes.reduce((sum, c) => sum + c.edits.length, 0);
  const q = search.query.trim();
  if (!n) { lastReplace = { note: 'Nothing to change: the text already reads that way.', undo: null }; paintReplaceNote(); return; }
  if ((changes.length > 1 || !typed) && !window.confirm(`${typed ? `Replace “${q}” with “${typed}”` : `Delete “${q}”`} in ${changes.length === 1 ? 'this chapter' : chapterCount(changes.length)} (${matchCount(n)})?\n\nYou can undo it from the Search panel afterward.`)) return;
  if (await changeTexts(changes, `Replace “${q}” with “${typed}”`)) {
    lastReplace = { note: `${typed ? 'Replaced' : 'Deleted'} ${matchCount(n)} in ${chapterCount(changes.length)}.`, undo: changes.map((c) => ({ path: c.path, before: c.after, after: c.before, edits: reverseEdits(c.before, c.edits) })) };
  }
  await runPanelSearch();
}

async function undoReplace() {
  const undo = lastReplace?.undo;
  if (!undo || replacing) return;
  const books = new Set(undo.map((c) => bookOf(c.path)).filter((b): b is Book => !!b));
  const now = new Map((await sourcesOf([...books], undo.map((c) => c.path))).map((s) => [s.path, s.text]));
  const same = undo.filter((c) => now.get(c.path) === c.before);
  const left = undo.length - same.length;
  if (same.length && !(await changeTexts(same, 'Undo a replace'))) return;
  lastReplace = { note: `${same.length ? `Undone in ${chapterCount(same.length)}.` : ''}${left ? ` ${chapterCount(left)} changed since, so ${left === 1 ? 'it was' : 'they were'} left alone.` : ''}`.trim(), undo: null };
  await runPanelSearch();
}

function paintReplaceNote() {
  const box = $('replace-note');
  box.hidden = !lastReplace;
  if (!lastReplace) { box.replaceChildren(); return; }
  box.replaceChildren(el('span', {}, lastReplace.note));
  if (lastReplace.undo) {
    const b = el('button', { type: 'button', className: 'link' }, 'Undo');
    b.onclick = () => void undoReplace();
    box.append(b);
  }
}

/** A closed chapter's file with new text: its pictures stay with their paragraphs, and its lists of characters and places follow. */
function fileWith(info: { text: string }, before: string, after: string) {
  const { head } = splitFile(info.text);
  const meta = new Header(head);
  const was = before.split('\n');
  const now = after.split('\n');
  const raw = meta.get('images');
  if (Array.isArray(raw) && raw.length && was.length === now.length) {
    const pics = raw.map((x) => ({ ...x, at: String(x?.at || ''), n: Number(x?.n) || 0 }));
    const lines = findAnchors(was, pics);
    meta.setValue('images', raw.map((x, i) => {
      const a = lines[i] >= 0 ? anchorAt(now, lines[i]) : null;
      if (!a) return x;
      const { n: _n, ...rest } = x;
      return { ...rest, ...a };
    }));
  }
  castInto(meta, after);
  meta.set('updated', today());
  return meta.toString() + after;
}

/**
 * Changes the text of many chapters. Closed ones are saved together, all or none, before anything open is touched.
 * Open ones change in the editor, so Ctrl+Z works there and they save as usual. False if nothing was changed.
 */
async function changeTexts(changes: TextChange[], message: string): Promise<boolean> {
  let done = false;
  replacing = true;
  paintFindBar();
  await runBookTask(async () => {
    const isOpen = (p: string) => openFiles().some((f) => f.path === p);
    const files: { path: string; content: string; sha: string }[] = [];
    for (const c of changes) {
      if (isOpen(c.path)) continue;
      const info = bookOf(c.path)?.info.get(c.path);
      if (!info || splitFile(info.text).body !== c.before) throw new Error('A chapter changed while replacing.');
      files.push({ path: c.path, content: fileWith(info, c.before, c.after), sha: info.sha });
    }
    if (files.length) {
      setStatus('Saving…', 'busy');
      const r = await api.batch(files, message);
      const sent = new Map(files.map((f) => [f.path, f.content]));
      for (const f of r.files) {
        const content = sent.get(f.path);
        if (!content || !f.sha) continue;
        bookOf(f.path)?.info.set(f.path, { path: f.path, sha: f.sha, text: content, data: splitFile(content).data });
        const t = tree.find((x) => x.path === f.path);
        if (t) { t.sha = f.sha; t.size = content.length; }
      }
      setStatus(dirtyFiles().length ? 'Unsaved changes' : 'Saved', dirtyFiles().length ? 'dirty' : 'ok');
    }
    const edits = changes.filter((c) => isOpen(c.path) && textOf(c.path) === c.before).flatMap((c) => {
      const { from } = rangeOf(c.path);
      return c.edits.map((e) => ({ from: from + e.from, to: from + e.to, insert: e.insert }));
    });
    if (edits.length) view.dispatch({ changes: edits, userEvent: 'input.replace.all' });
    done = true;
  });
  replacing = false;
  if (done) { void saveNow(); updateWords(); refreshCommentMarks(); board.render(); if (mode === 'timeline') timeline.render(); }
  paintFindBar();
  return done;
}

// ---------- scraps ----------
let scraps: Scrap[] = [];
let notes: Note[] = [];
type ScrapsKind = 'scraps' | 'notes' | 'comments';
let scrapsKind: ScrapsKind = (['scraps', 'notes', 'comments'].includes(localStorage.getItem('scraps-kind') || '') ? localStorage.getItem('scraps-kind') : 'scraps') as ScrapsKind;
let scrapsLoaded: Promise<void> | null = null;
const scrapTimers = new Map<string, number>();
let armedScrap = '';

// The file list arrives during start-up. Reading the scrapyard before it has arrived found nothing, and that
// empty result was kept, so a panel left open on Scraps showed no scraps, notes or comments (22 Dec 2026).
let treeArrived: () => void = () => {};
const treeReady = new Promise<void>((done) => { treeArrived = done; });
function loadScraps() {
  scrapsLoaded ??= (async () => {
    await treeReady;
    const files = tree.filter((f) => f.path.startsWith('scrapyard/') && f.path.endsWith('.md'));
    const out: Scrap[] = [];
    const gotNotes: Note[] = [];
    let failed = false;
    for (let i = 0; i < files.length; i += 6) {
      const got = await Promise.all(files.slice(i, i + 6).map((f) => api.read(f.path).then((r) => (isNotePath(r.path) ? parseNote(r.path, r.sha, r.content) : parseScrap(r.path, r.sha, r.content))).catch(() => null)));
      for (const s of got) { if (!s) continue; if ('kind' in s) gotNotes.push(s); else out.push(s); }
      if (got.some((x) => !x)) failed = true;
    }
    notes = gotNotes.concat(notes.filter((n) => !gotNotes.some((o) => o.path === n.path)));
    scraps = out.concat(scraps.filter((s) => !out.some((o) => o.path === s.path)));
    sortScraps();
    // Anything that could not be read is tried again the next time the scrapyard is needed.
    if (failed) { scrapsLoaded = null; setStatus('Some scraps could not be read; they will be tried again', 'warn'); }
  })();
  return scrapsLoaded;
}
let scrapSort = localStorage.getItem('scrap-sort') === 'story' ? 'story' : 'date';
const scrapDate = (s: Scrap) => (s.updated > s.created ? s.updated : s.created);
function storyRank(s: Scrap): [number, number, number] {
  const books = [...bookDocs.values()];
  const bi = books.findIndex((b) => b.paths.includes(s.from_path));
  if (bi < 0) return [books.length, Number(s.code) || 9999, s.offset];
  return [bi, books[bi].paths.indexOf(s.from_path), s.offset];
}
function sortScraps() {
  if (scrapSort === 'story') {
    scraps.sort((a, b) => {
      const [x, y] = [storyRank(a), storyRank(b)];
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a.created.localeCompare(b.created);
    });
  } else {
    scraps.sort((a, b) => scrapDate(b).localeCompare(scrapDate(a)) || b.path.localeCompare(a.path));
  }
}

const niceDay = (d: string) => {
  const t = new Date(d.length > 10 ? d : `${d}T12:00:00`);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

/** "Ch 24", "Prologue" or the saved code, for the corner tag. */
function scrapChapterTag(s: Scrap) {
  const book = bookOf(s.from_path);
  const n = book ? numbering(book, chapterData).get(s.from_path) : undefined;
  if (n) return n.chapter === 0 ? 'Prologue' : `Ch ${n.chapter}`;
  return s.code ? `#${Number(s.code)}` : '?';
}

const shortBefore = (t: string) => { const p = plainText(t).trim(); return p.length > 140 ? `…${p.slice(-140).replace(/^\S*\s/, '')}` : p; };
const shortAfter = (t: string) => { const p = plainText(t).trim(); return p.length > 140 ? `${p.slice(0, 140).replace(/\s\S*$/, '')}…` : p; };

// Cards and chapters dragged from the Plan board onto the Scraps panel become scraps.
{
  const pane = $('scraps-pane');
  pane.addEventListener('dragover', (e) => { if (!board.isDragging()) return; e.preventDefault(); pane.classList.add('drop-here'); });
  pane.addEventListener('dragleave', (e) => { if (!pane.contains(e.relatedTarget as Node)) pane.classList.remove('drop-here'); });
  pane.addEventListener('drop', (e) => {
    pane.classList.remove('drop-here');
    if (!board.isDragging()) return;
    e.preventDefault();
    const moving = board.takeDragged();
    const b = moving.length ? bookOf(moving[0]) : undefined;
    if (b) void scrapItems(b, moving.filter((p) => bookOf(p) === b)).then(() => { renderScraps(); if (mode === 'board') board.render(); });
  });
}
function renderScraps() {
  const box = $('scraps-body');
  const sortSel = $<HTMLSelectElement>('scraps-sort');
  sortSel.value = scrapSort;
  for (const b of document.querySelectorAll<HTMLButtonElement>('.scraps-kinds button')) b.setAttribute('aria-pressed', String(b.dataset.kind === scrapsKind));
  sortSel.hidden = scrapsKind !== 'scraps';
  ($('scraps-filter') as HTMLInputElement).placeholder = { scraps: 'Search the scraps', notes: 'Search the notes', comments: 'Search the comments' }[scrapsKind];
  $('plus-scraps').title = scrapsKind === 'comments' ? 'Select text in a chapter or card, then choose Comment' : 'New note';
  if (!scrapsLoaded) { box.replaceChildren(el('p', { className: 'quiet' }, 'Loading…')); void loadScraps().then(() => { if (panelTab === 'scraps') renderScraps(); }); return; }
  box.replaceChildren();
  if (scrapsKind !== 'scraps') { renderNotes(box, scrapsKind === 'notes' ? 'note' : 'comment'); return; }
  const q = ($('scraps-filter') as HTMLInputElement).value.trim().toLowerCase();
  sortScraps();
  const list = scraps.filter((s) => !q || `${s.text} ${s.note} ${s.from_title}`.toLowerCase().includes(q));
  if (!scraps.length) {
    box.append(el('p', { className: 'quiet' }, 'The Scrapyard is empty. Select some text in a chapter and choose “Send to Scrapyard” to cut it out and keep it here.'));
    return;
  }
  if (!list.length) box.append(el('p', { className: 'quiet' }, 'No scraps match.'));
  for (const s of list) box.append(scrapCard(s));
}

function openScrapSource(s: Scrap) {
  if (!tree.some((f) => f.path === s.from_path)) { banner('The chapter this came from is no longer in the book.'); return; }
  setMode('write');
  void openFile(s.from_path).then(() => {
    // Put the cursor where the scrap was cut, found from the text around it.
    const body = textOf(s.from_path);
    const tail = plainText(s.before).trim().slice(-40);
    const head = plainText(s.after).trim().slice(0, 40);
    let i = tail ? body.indexOf(tail) : -1;
    if (i >= 0) i += tail.length;
    else if (head) i = body.indexOf(head);
    if (i < 0) i = Math.min(s.offset, body.length);
    const r = rangeOf(s.from_path);
    const pos = Math.min(r.from + i, r.to);
    view.dispatch({ selection: EditorSelection.cursor(pos), effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    followCursor();
    view.focus();
  });
}

// ---------- notes and comments ----------
const noteTimers = new Map<string, number>();
let armedNote = '';
let focusNote = '';
/** + on the Scraps tab: a new note at the end of the list, ready to type in. It is saved once something is written. */
async function newNote() {
  scrapsKind = 'notes';
  localStorage.setItem('scraps-kind', scrapsKind);
  setTab('scraps');
  setPanel(true);
  await loadScraps();
  const now = new Date().toISOString().slice(0, 19);
  const n: Note = { path: notePath('note'), sha: '', kind: 'note', text: '', created: now, updated: '', tags: [], quote: '', before: '', after: '', from_path: '', from_title: '', book: '', series: '', offset: 0 };
  notes.push(n);
  focusNote = n.path;
  renderScraps();
}
async function saveNote(n: Note) {
  if (!n.text.trim() && !n.sha) return;
  try {
    setStatus('Saving…', 'busy');
    const r = await api.write(n.path, noteFile(n), n.sha || undefined);
    if (!n.sha) tree.push({ path: n.path, sha: r.sha, size: 0 });
    n.sha = r.sha;
    setStatus('Saved', 'ok');
  } catch (err) {
    setStatus('Not saved', 'warn');
    banner(err instanceof ApiError ? err.message : 'Could not save the note.');
  }
}
function scheduleNote(n: Note) {
  clearTimeout(noteTimers.get(n.path));
  setStatus('Unsaved changes', 'dirty');
  noteTimers.set(n.path, window.setTimeout(() => void saveNote(n), 1200));
}
async function deleteNote(n: Note) {
  try {
    if (n.sha) await api.batch([{ path: n.path, delete: true, sha: n.sha }], n.kind === 'comment' ? 'Delete a comment' : 'Delete a note');
    notes = notes.filter((x) => x !== n);
    refreshCommentMarks();
    tree = tree.filter((f) => f.path !== n.path);
    setStatus(n.kind === 'comment' ? 'Comment deleted' : 'Note deleted', 'ok');
  } catch (err) { banner(err instanceof ApiError ? err.message : 'Could not delete it.'); }
  renderScraps();
}
/** Tags: any book, or any codex entry (characters first). */
function tagChips(n: Note) {
  const wrap = el('div', { className: 'chips note-tags' });
  const draw = () => {
    wrap.replaceChildren();
    for (const t of n.tags) {
      const target = linkTarget(t);
      const e = entries.find((x) => x.path.endsWith(`/${target}.md`) || x.name === target);
      const chip = el('span', { className: `chip${e ? ` cx-bg-${e.folder}` : ' book-chip'}` });
      const name = el('button', { type: 'button', className: 'chip-name' }, linkLabel(t));
      if (e) { chip.style.cssText = colorStyle(e); name.onclick = () => showEntry(e.id); }
      const x = el('button', { type: 'button', className: 'chip-x', title: 'Remove' }, '×');
      x.onclick = () => { n.tags = n.tags.filter((v) => v !== t); n.updated = new Date().toISOString().slice(0, 19); scheduleNote(n); draw(); };
      chip.append(name, x);
      wrap.append(chip);
    }
    const add = el('select', { className: 'chip-add' });
    add.append(el('option', { value: '' }, '+ Tag'));
    const gb = el('optgroup', { label: 'Books' });
    for (const b of bookDocs.values()) if (!n.tags.includes(b.name)) gb.append(el('option', { value: `book:${b.name}` }, b.name));
    add.append(gb);
    for (const t of [...new Set(['characters', ...folderOrder()])]) {
      const list = entries.filter((x) => x.folder === t && !n.tags.includes(wikiLink(x.path, x.name))).sort((a, b) => a.name.localeCompare(b.name));
      if (!list.length) continue;
      const g = el('optgroup', { label: pluralLabel(t) });
      for (const e of list) g.append(el('option', { value: e.id }, e.name));
      add.append(g);
    }
    add.onchange = () => {
      const v = add.value;
      if (!v) return;
      const e = byId.get(v);
      n.tags = [...n.tags, v.startsWith('book:') ? v.slice(5) : e ? wikiLink(e.path, e.name) : v];
      n.updated = new Date().toISOString().slice(0, 19);
      scheduleNote(n);
      draw();
    };
    wrap.append(add);
  };
  draw();
  return wrap;
}
function openCommentSource(n: Note) {
  if (!tree.some((f) => f.path === n.from_path)) { banner('The chapter or card this was on is no longer there.'); return; }
  setMode('write');
  void openFile(n.from_path).then(() => {
    const body = textOf(n.from_path);
    const at = n.quote ? commentSpan(body, n) : null;
    const i = at ? at.from : Math.min(n.offset, body.length);
    const r = rangeOf(n.from_path);
    const a = Math.min(r.from + i, r.to);
    const b = Math.min(a + (at ? at.to - at.from : 0), r.to);
    view.dispatch({ selection: EditorSelection.range(a, b), effects: EditorView.scrollIntoView(a, { y: 'center' }) });
    followCursor();
    view.focus();
  });
}
function renderNotes(box: HTMLElement, kind: NoteKind) {
  const q = ($('scraps-filter') as HTMLInputElement).value.trim().toLowerCase();
  const all = notes.filter((n) => n.kind === kind).sort((a, b) => a.created.localeCompare(b.created));
  const list = all.filter((n) => !q || `${n.text} ${n.quote} ${n.from_title} ${n.tags.join(' ')}`.toLowerCase().includes(q));
  if (!all.length) {
    box.append(el('p', { className: 'quiet' }, kind === 'note'
      ? 'No notes yet. Press + on the Scraps tab to write one.'
      : 'No comments yet. Select some text in a chapter or card and choose 💬 Comment.'));
    return;
  }
  if (!list.length) box.append(el('p', { className: 'quiet' }, 'Nothing matches.'));
  for (const n of list) {
    const card = el('article', { className: `scrap note-card kind-${kind}` });
    if (kind === 'comment') {
      const where = [n.book, n.from_title].filter(Boolean).join(' · ');
      const tag = el('button', { type: 'button', className: 'scrap-corner', title: `On ${where || 'an unknown chapter'}. Click to open it there.` }, n.from_title || 'Chapter');
      tag.onclick = () => openCommentSource(n);
      card.append(tag);
      const prose = el('div', { className: 'scrap-prose' });
      if (n.before) prose.append(el('span', { className: 'scrap-ghost before' }, `${shortBefore(n.before)} `));
      prose.append(el('mark', { className: 'comment-quote' }, plainText(n.quote)));
      if (n.after) prose.append(el('span', { className: 'scrap-ghost after' }, ` ${shortAfter(n.after)}`));
      card.append(prose);
    }
    const area = el('textarea', { rows: kind === 'note' ? 3 : 2, value: n.text, placeholder: kind === 'note' ? 'Write a note. Enter saves; Shift+Enter starts a new line.' : 'Your comment. Enter saves.', className: 'note-text' });
    // Like the board's boxes: set until clicked, Enter (or clicking away) saves, Escape puts it back.
    setBox(area, (v) => { n.text = v; n.updated = new Date().toISOString().slice(0, 19); void saveNote(n); });
    card.append(area);
    card.append(tagChips(n));
    const del = el('button', { type: 'button', className: 'link danger' }, armedNote === n.path ? 'Keep it' : 'Delete');
    del.onclick = () => { armedNote = armedNote === n.path ? '' : n.path; renderScraps(); };
    const when = el('span', { className: 'scrap-date', title: n.updated ? `Written ${niceDay(n.created)}, changed ${niceDay(n.updated)}` : `Written ${niceDay(n.created)}` }, niceDay(n.created));
    card.append(el('div', { className: 'scrap-actions' }, when, del));
    if (armedNote === n.path) {
      const go = el('button', { type: 'button', className: 'danger' }, 'Delete for good');
      go.onclick = () => { armedNote = ''; void deleteNote(n); };
      card.append(el('div', { className: 'confirm-row' }, el('span', {}, kind === 'note' ? 'Delete this note?' : 'Delete this comment?'), go));
    }
    box.append(card);
    if (focusNote === n.path) { focusNote = ''; card.classList.add('flash'); setTimeout(() => { area.focus(); card.scrollIntoView({ block: 'center' }); }, 0); setTimeout(() => card.classList.remove('flash'), 1600); }
  }
}

// Highlight a passage, then 💬 Comment: the passage, the text around it and where it is are kept with the comment.
let pendingComment: Omit<Note, 'path' | 'sha' | 'text'> | null = null;
function startComment() {
  if (!current) return;
  const sel = view.state.selection.main;
  if (sel.empty) return;
  const range = rangeOf(current.path);
  if (sel.from < range.from || sel.to > range.to) { setStatus('Select text inside one chapter or card to comment on it.', 'warn'); return; }
  const doc = bodyText();
  const quote = doc.slice(sel.from - range.from, sel.to - range.from).trim();
  if (!quote) return;
  const { before, after } = contextAround(doc, sel.from - range.from, sel.to - range.from);
  const b = bookOf(current.path);
  const series = b?.head.text('series') || (b?.folder.startsWith('books/') ? standaloneLabel() : '');
  const now = new Date().toISOString().slice(0, 19);
  pendingComment = { kind: 'comment', created: now, updated: '', tags: [], quote, before, after: after.replace(/^\s+/, ''), from_path: current.path, from_title: chapterTitle(current.path), book: b?.name || '', series, offset: sel.from - range.from };
  fmtBar.hidden = true;
  $('comment-quote').textContent = plainText(quote).slice(0, 400);
  ($('comment-text') as HTMLTextAreaElement).value = '';
  $('comment-error').textContent = '';
  $<HTMLDialogElement>('comment-dialog').showModal();
  setTimeout(() => $('comment-text').focus(), 0);
}
async function saveComment() {
  if (!pendingComment) return;
  const text = ($('comment-text') as HTMLTextAreaElement).value.trim();
  const n: Note = { ...pendingComment, path: notePath('comment'), sha: '', text };
  ($('comment-save') as HTMLButtonElement).disabled = true;
  try {
    const r = await api.write(n.path, noteFile(n));
    n.sha = r.sha;
    tree.push({ path: n.path, sha: r.sha, size: 0 });
    await loadScraps();
    if (!notes.some((x) => x.path === n.path)) notes.push(n);
    pendingComment = null;
    $<HTMLDialogElement>('comment-dialog').close();
    setStatus('Comment saved', 'ok');
    const tab = $('tab-scraps');
    tab.classList.remove('pulse'); void tab.offsetWidth; tab.classList.add('pulse');
    if (panelTab === 'scraps' && scrapsKind === 'comments') renderScraps();
    refreshCommentMarks();
  } catch (err) {
    $('comment-error').textContent = err instanceof ApiError ? err.message : 'Could not save the comment.';
  } finally { ($('comment-save') as HTMLButtonElement).disabled = false; }
}

function scrapCard(s: Scrap) {
  const card = el('article', { className: 'scrap' });
  const tag = el('button', { type: 'button', className: 'scrap-corner', title: `From ${s.from_title || 'an unknown chapter'}${s.book ? ` (${s.book})` : ''}. Click to open it where this was cut.` }, scrapChapterTag(s));
  tag.onclick = () => openScrapSource(s);
  card.append(tag);
  // Drag the text onto the Plan board to bring it into a book.
  const prose = el('div', { className: 'scrap-prose', draggable: true, title: 'Drag onto the Plan board to bring it into a book' });
  prose.addEventListener('dragstart', (e) => {
    board.dragScrap(s);
    e.dataTransfer?.setData('application/x-marrekson-scrap', s.path);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
  });
  prose.addEventListener('dragend', () => board.dragScrap(null));
  if (s.before) prose.append(el('span', { className: 'scrap-ghost before' }, `${shortBefore(s.before)} `));
  const text = el('div', { className: 'scrap-text' });
  text.innerHTML = proseHtml(s.text);
  prose.append(text);
  if (s.after) prose.append(el('span', { className: 'scrap-ghost after' }, ` ${shortAfter(s.after)}`));
  card.append(prose);
  const note = el('textarea', { rows: 1, placeholder: 'Add a note', value: s.note, className: 'scrap-note' });
  note.addEventListener('input', () => {
    clearTimeout(scrapTimers.get(s.path));
    scrapTimers.set(s.path, window.setTimeout(() => void saveScrapNote(s, note.value), 1200));
  });
  card.append(note);
  const put = el('button', { type: 'button', className: 'link', title: 'Put it back into the open chapter, where the cursor is, and remove it from the Scrapyard' }, 'Insert at cursor');
  put.onclick = () => void insertScrap(s);
  const copy = el('button', { type: 'button', className: 'link' }, 'Copy');
  copy.onclick = () => { void navigator.clipboard.writeText(s.text); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); };
  const del = el('button', { type: 'button', className: 'link danger' }, armedScrap === s.path ? 'Keep it' : 'Delete');
  del.onclick = () => { armedScrap = armedScrap === s.path ? '' : s.path; renderScraps(); };
  const when = el('span', { className: 'scrap-date', title: s.updated ? `Cut ${niceDay(s.created)}, note changed ${niceDay(s.updated)}` : `Cut ${niceDay(s.created)}` }, niceDay(scrapDate(s)));
  card.append(el('div', { className: 'scrap-actions' }, put, copy, when, del));
  // Writing is never one click from gone: deleting takes a typed "delete".
  if (armedScrap === s.path) {
    const box = el('input', { type: 'text', placeholder: 'type delete', autocomplete: 'off', className: 'confirm-box' });
    const go = el('button', { type: 'button', className: 'danger', disabled: true }, 'Delete for good');
    box.oninput = () => { go.disabled = box.value.trim().toLowerCase() !== 'delete'; };
    go.onclick = () => { armedScrap = ''; void deleteScrap(s); };
    card.append(el('div', { className: 'confirm-row' }, el('span', {}, 'Type “delete” to remove this scrap:'), box, go));
    setTimeout(() => box.focus(), 0);
  }
  return card;
}

async function saveScrapNote(s: Scrap, value: string) {
  try {
    const updated = new Date().toISOString().slice(0, 19);
    const content = updateFields(scrapFile({ ...s, note: s.note }), { note: value, updated });
    const r = await api.write(s.path, content, s.sha);
    s.sha = r.sha;
    s.note = value;
    s.updated = updated;
    setStatus('Scrap note saved', 'ok');
  } catch (err) {
    banner(err instanceof ApiError ? err.message : 'Could not save the note.');
  }
}

async function removeScrapFile(s: Scrap, message: string) {
  await api.batch([{ path: s.path, delete: true, sha: s.sha }], message);
  scraps = scraps.filter((x) => x !== s);
  tree = tree.filter((f) => f.path !== s.path);
}

async function deleteScrap(s: Scrap) {
  try { await removeScrapFile(s, 'Delete a scrap'); setStatus('Scrap deleted', 'ok'); }
  catch (err) { banner(err instanceof ApiError ? err.message : 'Could not delete the scrap.'); }
  renderScraps();
}

async function insertScrap(s: Scrap) {
  if (!current) { banner('Open a chapter first, and put the cursor where the scrap should go.'); return; }
  setMode('write');
  const at = view.state.selection.main.head;
  view.dispatch({ changes: { from: at, insert: s.text }, selection: EditorSelection.range(at, at + s.text.length), scrollIntoView: true, userEvent: 'input.paste' });
  view.focus();
  try { await removeScrapFile(s, 'Put a scrap back into the manuscript'); }
  catch (err) { banner(err instanceof ApiError ? err.message : 'The scrap was inserted, but could not be removed from the Scrapyard.'); }
  renderScraps();
}

async function sendToScrapyard() {
  if (!current) return;
  const sel = view.state.selection.main;
  if (sel.empty) return;
  const range = rangeOf(current.path);
  if (sel.from < range.from || sel.to > range.to) { setStatus('Select text inside one chapter to send it to the Scrapyard.', 'warn'); return; }
  const doc = bodyText();
  const text = doc.slice(sel.from - range.from, sel.to - range.from).replace(/^\n+|\s+$/g, '');
  if (!text.trim()) return;
  const { before, after } = contextAround(doc, sel.from - range.from, sel.to - range.from);
  const chapterPath = current.path;
  const book = bookOf(chapterPath);
  const at = book ? book.paths.indexOf(chapterPath) : -1;
  const fields = {
    text, from_path: chapterPath, from_title: chapterTitle(chapterPath), code: '', book: book?.name || '',
    before, after: after.replace(/^\s+/, ''), created: new Date().toISOString().slice(0, 19), updated: '', offset: sel.from - range.from, note: '',
  };
  fmtBar.hidden = true;

  // Cut it right away, without leaving a double space or an empty paragraph behind.
  let from = sel.from;
  let to = sel.to;
  const now = view.state.doc;
  const pre = now.sliceString(Math.max(0, from - 2), from);
  const post = now.sliceString(to, to + 2);
  if (pre.endsWith(' ') && (post.startsWith(' ') || /^[.,;:!?”’"]/.test(post))) from--;
  else if (pre.endsWith('\n\n') && post.startsWith('\n\n')) to += 2;
  const removed = now.sliceString(from, to);
  const cut = view.state.update({ changes: { from, to }, selection: EditorSelection.cursor(from), userEvent: 'delete.cut' });
  view.dispatch(cut);
  if (view.state.doc.length === now.length) { setStatus('That text can’t be cut here (a chapter heading is in the way).', 'warn'); return; }
  let spot = from;
  const genAtCut = stateGen;
  const unsub = onDocChange((ch) => { spot = ch.mapPos(spot, -1); });
  view.focus();
  setStatus('Sending to the Scrapyard…', 'busy');

  const taken = new Set([...tree.map((f) => f.path), ...scraps.map((x) => x.path)]);
  const content = scrapFile(fields);
  let saved: { path: string; sha: string } | null = null;
  let problem = '';
  for (let tries = 0; tries < 4 && !saved; tries++) {
    const path = scrapName(text, taken);
    try {
      saved = await api.write(path, content);
    } catch (err) {
      problem = err instanceof ApiError ? err.message : 'Could not reach the Scrapyard.';
      if (err instanceof ApiError && err.status === 409) { taken.add(path); await new Promise((r) => setTimeout(r, 500 * (tries + 1))); continue; }
      break;
    }
  }
  unsub();
  if (!saved) {
    setStatus('Not sent', 'warn');
    // Put the text back where it was, if that chapter is still the one on screen.
    const sameView = (current?.path === chapterPath || segs.has(chapterPath)) && stateGen === genAtCut;
    if (sameView) {
      view.dispatch({ changes: { from: spot, insert: removed }, userEvent: 'input.paste' });
      banner(`${problem} The text was put back in the chapter.`);
    } else {
      void navigator.clipboard?.writeText(text).catch(() => {});
      banner(`${problem} The cut text is on your clipboard; paste it back into ${chapterTitle(chapterPath)}.`);
    }
    return;
  }
  tree.push({ path: saved.path, sha: saved.sha, size: content.length });
  scraps.unshift(parseScrap(saved.path, saved.sha, content));
  sortScraps();
  setStatus('Sent to the Scrapyard', 'ok');
  const tab = $('tab-scraps');
  tab.classList.remove('pulse');
  void tab.offsetWidth;
  tab.classList.add('pulse');
  if (panelTab === 'scraps') renderScraps();
}

// ---------- the project's own words on fixed labels ----------
function paintProjectWords() {
  $('view-chapter').textContent = W().chapter;
  $('view-book').textContent = W().book;
  $('view-chapter').title = `One ${W().chapter.toLowerCase()} at a time`;
  $('view-book').title = `Scroll through the whole ${W().book.toLowerCase()}`;
  if (index.project?.name) document.title = `${index.project.name} · Marrekson`;
}

// ---------- boot ----------
async function boot() {
  if (DEMO) mountDemoBar(saveNow);
  overlay = await store.getOverlay();
  try {
    index = await api.index();
  } catch {
    banner('Could not load the codex index. Names will not be colored until it loads.');
  }
  setWords(index.project?.words);
  paintProjectWords();
  mountSwitcher($('brand'), index.project?.name || (projectRepo ? projectRepo.split('/')[1] : 'Sample project'));
  if (index.settings) setSettings(normalizeSettings(index.settings));
  rebuildCodex();
  void loadSettingsFile();
  player.restore();
  try {
    tree = (await api.tree()).files;
  } catch (err) {
    banner(err instanceof ApiError ? err.message : 'Could not load your chapters.');
    setStatus('Not connected', 'warn');
    tree = [];
  }
  treeArrived();
  await loadBooks();
  renderNav();
  const last = await store.getLast();
  const first = last && tree.some((f) => f.path === last) ? last : books().find((b) => b.chapters.length)?.chapters[0];
  if (first) await openFile(first);
  else setStatus('Pick or create a chapter', 'ok');
  // Read every chapter of the open book in the background, for up-to-date titles and the planner.
  const first_ = current ? bookOf(current.path) : undefined;
  const order = [...bookDocs.values()].sort((x, y) => (x === first_ ? -1 : y === first_ ? 1 : 0));
  let t = 0;
  const refresh = () => { clearTimeout(t); t = window.setTimeout(() => { renderNav(); rerenderPlanner(); }, 300); };
  for (const b of order) await b.loadInfo([...b.paths, ...b.asidePaths].filter((p) => p !== current?.path && !b.info.has(p)), refresh);
  renderNav();
  rerenderPlanner();
}

// ---------- planner (board) ----------
type Mode = 'write' | 'board' | 'timeline' | 'codex' | 'family';
const MODES: Mode[] = ['write', 'board', 'timeline', 'codex', 'family'];
/** The three main views and the views under each. */
type Main = 'write' | 'plan' | 'codex';
const mainOf = (m: Mode): Main => (m === 'board' || m === 'timeline' ? 'plan' : m === 'codex' || m === 'family' ? 'codex' : 'write');
let mode: Mode = 'write';
let booted = false;
const bodyOf = (path: string) => {
  if (current?.path === path) return bodyText();
  const info = bookOf(path)?.info.get(path);
  return info ? splitFile(info.text).body : '';
};
const board: Board = createBoard($('board'), {
  body: bodyOf,
  books: () => [...bookDocs.values()],
  currentBook: () => (current ? bookOf(current.path) : undefined),
  data: chapterData,
  title: chapterTitle,
  entries: () => entries,
  applyOrder,
  runTask: runBookTask,
  openChapter: (path) => { setMode('write'); void openFile(path); },
  showChapter: (path) => { void openFile(path).then(() => { setTab('chapter'); setPanel(true); }); },
  currentPath: () => current?.path || '',
  saveCard: async (book, path, content) => {
    const info = book.info.get(path);
    setStatus('Saving…', 'busy');
    try {
      const r = await api.write(path, content, info?.sha);
      if (info) info.sha = r.sha;
      const t = tree.find((f) => f.path === path);
      if (t) t.sha = r.sha;
      setStatus('Saved', 'ok');
    } catch (err) {
      setStatus('Not saved', 'warn');
      banner(err instanceof ApiError ? err.message : 'Could not save the card.', [{ label: 'Reload', run: () => location.reload() }]);
    }
  },
  status: setStatus,
  stamp: today,
  transfer,
  scraps: () => scraps,
  scrapItems,
  restoreScrap,
  addCard: (book, index, opts) => addCard(book, index, opts),
  convert: convertItem,
  filtersChanged: () => renderNav(),
});

const timeline: Timeline = createTimeline($('timeline'), {
  books: () => [...bookDocs.values()],
  currentBook: () => (current ? bookOf(current.path) : undefined),
  data: chapterData,
  title: chapterTitle,
  body: bodyOf,
  entries: () => entries,
  applyOrder,
  runTask: runBookTask,
  openChapter: (path) => { setMode('write'); void openFile(path); },
  openCard: (path) => { void openFile(path).then(() => { setTab('chapter'); setPanel(true); }); },
  addCard: (book, index, opts) => addCard(book, index, opts),
  openEntry: (id) => showEntry(id),
});

const family: Family = createFamily($('family'), {
  entries: () => entries,
  look: (e) => lookOf(e),
  openEntry: (id) => showEntry(id),
  readFile: async (path) => (await api.read(path)).content,
  imageUrl: (image) => `${MEDIA}/${image}`,
});

function rerenderPlanner() {
  if (mode === 'board') board.render();
  if (mode === 'timeline') timeline.render();
}

function setMode(m: Mode) {
  if (m === mode) return;
  mode = m;
  for (const x of MODES) {
    document.body.classList.toggle(`mode-${x}`, x === m);
    if (x !== 'write') $(`mode-${x}`).setAttribute('aria-pressed', String(x === m));
  }
  const main = mainOf(m);
  for (const x of ['write', 'plan', 'codex'] as Main[]) {
    document.body.classList.toggle(`main-${x}`, x === main);
    $(`main-${x}`).setAttribute('aria-pressed', String(x === main));
  }
  if (main !== 'write') localStorage.setItem(`writer-sub-${main}`, m);
  localStorage.setItem('writer-mode', m);
  remember();
  placeSubs();
  const folder = current ? bookOf(current.path)?.folder : undefined;
  if (m === 'write') { view.focus(); return; }
  void saveNow();
  if (m === 'board') { board.show(folder); void loadScraps().then(() => { if (mode === 'board') board.render(); }); }
  else if (m === 'family') family.render();
  else if (m === 'codex') renderCodexView();
  else timeline.show(folder);
}
// Each view's own switch sits on that view's second bar, a little apart from the other controls:
// Chapter / Book on Write's color bar, Board / Timeline after "+ New card" or "+ Add column", Entries / Trees on the codex bars.
// Kept by reference: re-rendering a bar throws the old one away, switch and all.
const subEls: Record<string, HTMLElement> = Object.fromEntries(['#whole', '.sub-plan', '.sub-codex'].map((q) => [q, document.querySelector<HTMLElement>(`#bar ${q}`)!]));
function placeSubs() {
  const spots: Record<Mode, [string, string]> = {
    write: ['#lenses', '#whole'],
    board: ['#board .board-bar', '.sub-plan'],
    timeline: ['#timeline .board-bar', '.sub-plan'],
    codex: ['#codex-view .cv-bar', '.sub-codex'],
    family: ['#family .family-bar', '.sub-codex'],
  };
  const [where, what] = spots[mode];
  const bar = document.querySelector<HTMLElement>(where);
  const sub = subEls[what];
  if (!bar || !sub) return;
  sub.classList.add('sub-placed');
  const before = bar.querySelector(':scope > .quiet');
  if (sub.parentElement === bar && (before ? sub.nextElementSibling === before : bar.lastElementChild === sub)) return;
  bar.insertBefore(sub, before);
  alignPlanSwitch();
}
// Board / Timeline stays put when switching between the two: the timeline lines it up with where it sits on the board.
function alignPlanSwitch() {
  const sub = subEls['.sub-plan'];
  if (mode !== 'board' && mode !== 'timeline') return;
  const bar = sub.parentElement;
  if (!bar || !bar.classList.contains('board-bar')) return;
  sub.style.marginLeft = '';
  const x = sub.getBoundingClientRect().left;
  const firstRow = sub.offsetTop - bar.offsetTop < 30;
  if (mode === 'board') { if (firstRow && x > 0) localStorage.setItem('plan-switch-x', String(Math.round(x))); return; }
  const want = Number(localStorage.getItem('plan-switch-x') || 0);
  if (want > x && firstRow) sub.style.marginLeft = `${36 + want - x}px`;
}
window.addEventListener('resize', () => alignPlanSwitch());
{
  const watch = new MutationObserver(() => placeSubs());
  for (const id of ['lenses', 'board', 'timeline', 'codex-view', 'family']) watch.observe($(id), { childList: true });
}
function setMain(main: Main) {
  if (main === 'write') return setMode('write');
  const want = localStorage.getItem(`writer-sub-${main}`) as Mode | null;
  setMode(want && mainOf(want) === main ? want : main === 'plan' ? 'board' : 'codex');
}

// ---------- codex view (center) ----------
let codexOpen: string | null = localStorage.getItem('codex-open');
let codexQuery = '';
let codexType = '';
function showCodexPage(id: string | null) {
  codexOpen = id;
  if (id) localStorage.setItem('codex-open', id); else localStorage.removeItem('codex-open');
  if (mode !== 'codex') setMode('codex');
  else { renderCodexView(); remember(); }
}
function renderCodexView() {
  const root = $('codex-view');
  const keepScroll = root.querySelector('.cv-list')?.scrollTop || 0;
  root.replaceChildren();
  const q = codexQuery.trim().toLowerCase();
  const list = entries
    .filter((e) => (!codexType || e.folder === codexType) && (!q || e.name.toLowerCase().includes(q) || e.aliases.some((a) => a.toLowerCase().includes(q))))
    .sort((a, b) => a.name.localeCompare(b.name));
  const input = el('input', { type: 'search', placeholder: 'Find an entry', value: codexQuery, className: 'cv-find' });
  input.addEventListener('input', () => { codexQuery = input.value; renderCodexView(); const i = $('codex-view').querySelector<HTMLInputElement>('.cv-find'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); });
  const type = el('select', { className: 'cv-type', title: 'Which kind of entry' });
  type.append(el('option', { value: '' }, 'All kinds'));
  for (const t of getSettings().types) if (entries.some((e) => e.folder === t.type)) type.append(el('option', { value: t.type }, pluralLabel(t.type)));
  type.value = codexType;
  type.onchange = () => { codexType = type.value; renderCodexView(); };
  const add = el('button', { type: 'button', className: 'tool', title: 'New codex entry (Ctrl+Shift+E)' }, '+ New entry');
  add.onclick = () => openEntryDialog('', '');
  const side = el('div', { className: 'cv-list' });
  let letter = '';
  for (const e of list) {
    const first = e.name[0]?.toUpperCase() || '#';
    if (first !== letter) { letter = first; side.append(el('h4', { className: 'cv-letter' }, letter)); }
    const btn = el('button', { type: 'button', className: `entry-row${e.id === codexOpen ? ' on' : ''}` },
      el('span', { className: `dot cx-bg-${e.folder}`, style: colorStyle(lookOf(e)) }),
      el('span', { className: 'entry-row-text' }, el('strong', {}, e.name), el('small', {}, typeLabel(e.folder))));
    btn.onclick = () => showCodexPage(e.id);
    side.append(btn);
  }
  if (!list.length) side.append(el('p', { className: 'quiet' }, entries.length ? 'No entries match.' : 'No codex entries yet.'));
  const page = el('article', { className: 'cv-page' });
  const e = codexOpen ? byId.get(codexOpen) : undefined;
  if (e) renderEntry(page, e, true);
  else page.append(el('p', { className: 'quiet' }, `${entries.length} entries. Pick one on the left.`));
  root.append(el('div', { className: 'cv-bar' }, input, type, add, el('span', { className: 'quiet' }, `${list.length} of ${entries.length}`)), el('div', { className: 'cv-body' }, el('div', { className: 'cv-side' }, side), page));
  root.querySelector('.cv-list')!.scrollTop = keepScroll;
}

// ---------- back and forward ----------
interface Place { mode: Mode; path?: string; entry?: string | null }
const hist: Place[] = [];
let histAt = -1;
let replaying = false;
function remember() {
  if (replaying || !booted) return;
  const p: Place = { mode, path: current?.path, entry: mode === 'codex' ? codexOpen : undefined };
  const now = hist[histAt];
  if (now && now.mode === p.mode && now.path === p.path && now.entry === p.entry) return;
  hist.splice(histAt + 1);
  hist.push(p);
  if (hist.length > 100) hist.shift();
  histAt = hist.length - 1;
  paintHist();
}
function paintHist() {
  ($('go-back') as HTMLButtonElement).disabled = histAt <= 0;
  ($('go-forward') as HTMLButtonElement).disabled = histAt >= hist.length - 1;
}
async function goHist(step: number) {
  const p = hist[histAt + step];
  if (!p) return;
  histAt += step;
  replaying = true;
  try {
    if (p.path && p.path !== current?.path) await openFile(p.path);
    if (p.mode === 'codex') { codexOpen = p.entry ?? null; if (mode === 'codex') renderCodexView(); }
    setMode(p.mode);
  } finally { replaying = false; }
  paintHist();
}

// ---------- wiring ----------
$('toggle-nav').onclick = () => document.body.classList.toggle('nav-open');
$('main-write').onclick = () => setMain('write');
$('main-plan').onclick = () => setMain('plan');
$('main-codex').onclick = () => setMain('codex');
$('mode-board').onclick = () => setMode('board');
$('mode-timeline').onclick = () => setMode('timeline');
$('mode-codex').onclick = () => setMode('codex');
$('mode-family').onclick = () => setMode('family');
$('go-back').onclick = () => void goHist(-1);
$('go-forward').onclick = () => void goHist(1);
document.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  e.preventDefault();
  void goHist(e.key === 'ArrowLeft' ? -1 : 1);
});
$('toggle-panel').onclick = () => togglePanel();
$('tab-chapter').onclick = () => setTab('chapter');
$('tab-codex').onclick = () => setTab('codex');
$('close-panel').onclick = () => setPanel(false);
$('plus-chapter').onclick = () => { const b = (current && bookOf(current.path)) || [...bookDocs.values()].find((x) => x.story.length); if (b) addCard(b, b.story.length); };
$('plus-codex').onclick = () => openEntryDialog('', '');
$('plus-scraps').onclick = () => void newNote();
$('export').onclick = () => openExportDialog();
for (const r of $('export-form').querySelectorAll<HTMLInputElement>('input[name="scope"]')) {
  r.onchange = () => { ($<HTMLFormElement>('export-form').elements.namedItem('filename') as HTMLInputElement).value = exportName(r.value); };
}
$('sel-add').addEventListener('mousedown', (e) => e.preventDefault());
$('sel-add').onclick = () => openEntryDialog('', selPick);
for (const id of ['panel', 'nav']) {
  $(id).addEventListener('mouseup', () => setTimeout(showSelAdd, 0));
  $(id).addEventListener('keyup', (e) => { if (e.shiftKey) showSelAdd(); });
  $(id).addEventListener('scroll', hideSelAdd);
}
document.addEventListener('selectionchange', () => { if (!outsideSelection()) hideSelAdd(); });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'e' && !view.hasFocus && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    openEntryDialog();
  }
});
$<HTMLFormElement>('export-form').addEventListener('submit', (e) => { e.preventDefault(); void runExport(e.target as HTMLFormElement); });
$('focus').onclick = () => { if (mode !== 'write') setMode('write'); document.body.classList.toggle('focus'); };
$('view-book').setAttribute('aria-pressed', String(wholeOn));
$('view-chapter').setAttribute('aria-pressed', String(!wholeOn));
$('view-book').onclick = () => { if (!wholeOn) void setWhole(true); };
$('view-chapter').onclick = () => { if (wholeOn) void setWhole(false); };
$('theme').onclick = () => setTheme(THEMES[(THEMES.indexOf(currentTheme() as typeof THEMES[number]) + 1) % THEMES.length]);
setTheme(currentTheme());
$('tab-scraps').onclick = () => setTab('scraps');
for (const b of document.querySelectorAll<HTMLButtonElement>('.scraps-kinds button')) {
  b.onclick = () => { scrapsKind = b.dataset.kind as ScrapsKind; localStorage.setItem('scraps-kind', scrapsKind); renderScraps(); };
}
$<HTMLFormElement>('comment-form').addEventListener('submit', (e) => { e.preventDefault(); void saveComment(); });
$('comment-cancel').onclick = () => { pendingComment = null; $<HTMLDialogElement>('comment-dialog').close(); };
$('tab-search').onclick = () => setTab('search');
$('scraps-filter').addEventListener('input', () => renderScraps());
$<HTMLSelectElement>('scraps-sort').addEventListener('change', (e) => { scrapSort = (e.target as HTMLSelectElement).value === 'story' ? 'story' : 'date'; localStorage.setItem('scrap-sort', scrapSort); renderScraps(); });
$<HTMLFormElement>('search-form').addEventListener('submit', (e) => {
  e.preventDefault();
});
$('find-next').onclick = () => void stepFind(1);
$('find-prev').onclick = () => void stepFind(-1);
$('replace-one').onclick = () => void replaceOne();
$('replace-all').onclick = () => void replaceAll();
$('replace').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); void replaceOne(); }
  if (e.key === 'Escape' && mode === 'write') view.focus();
});
for (const [id, key] of [['find-case', 'matchCase'], ['find-whole', 'whole']] as const) {
  $(id).onchange = () => { search[key] = $<HTMLInputElement>(id).checked; void runPanelSearch(); };
}
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  const v = ($('search') as HTMLInputElement).value;
  if (lastReplace) { lastReplace = null; paintReplaceNote(); }
  if (v.trim().length === 1) return;
  searchTimer = window.setTimeout(() => { search.query = v; void runPanelSearch(); }, 350);
});
$('search').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void stepFind(e.shiftKey ? -1 : 1); return; } if (e.key === 'Escape' && mode === 'write') view.focus(); });
const scopeSel = $<HTMLSelectElement>('search-scope');
scopeSel.value = search.scope;
function setSearchScope(scope: SearchScope) {
  search.scope = scopeSel.value = scope;
  $('find-row').hidden = !canReplace();
  localStorage.setItem('search-scope', scope);
  void runPanelSearch();
}
scopeSel.onchange = () => setSearchScope(scopeSel.value as SearchScope);
// Ctrl+F (and Ctrl+Shift+F) open the Search panel instead of the browser's own find; Ctrl+H opens it on Replace.
// F3 and Ctrl+G go to the next match, with Shift to the one before. On a Mac, Ctrl+H deletes a letter, so it stays.
const onMac = /Mac|iP(hone|ad)/.test(navigator.platform);
window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f' && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    e.stopPropagation();
    openSearch();
    return;
  }
  if (document.querySelector('dialog[open]') || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'h' && e.ctrlKey && !e.metaKey && !onMac) {
    e.preventDefault();
    e.stopPropagation();
    openSearch($('replace') as HTMLInputElement);
  } else if (key === 'f3' || (key === 'g' && (e.ctrlKey || e.metaKey))) {
    e.preventDefault();
    e.stopPropagation();
    if (!searchShown() || !search.query.trim()) openSearch(); else void stepFind(e.shiftKey ? -1 : 1);
  }
}, true);
view.scrollDOM.addEventListener('scroll', () => { if (!fmtBar.hidden) placeFmtBar(); });
window.addEventListener('resize', () => placeFmtBar());
$('save').onclick = () => void (paneDirty() ? commitPane() : saveNow());
$('panel-search').addEventListener('input', () => { selectedEntry = null; showingSettings = false; renderPanel(); });
($<HTMLFormElement>('entry-form').elements.namedItem('name') as HTMLInputElement).addEventListener('input', (e) => {
  const dup = existingEntry([(e.target as HTMLInputElement).value]);
  if (dup) showDuplicate(dup); else $('entry-error').textContent = '';
});
$<HTMLFormElement>('entry-form').addEventListener('submit', (e) => { e.preventDefault(); void createEntry(e.target as HTMLFormElement); });

for (const id of ['entry-cancel', 'export-cancel']) {
  $(id).onclick = () => ($(id).closest('dialog') as HTMLDialogElement).close();
}
const typeSelect = $<HTMLSelectElement>('entry-type');
for (const id of ['entry-type', 'entry-role', 'entry-secondary']) $(id).addEventListener('change', paintEntryDialog);
function fillTypeSelect() {
  const was = typeSelect.value;
  typeSelect.replaceChildren(...getSettings().types.map((t) => el('option', { value: t.type }, t.label)));
  if (was && getSettings().types.some((t) => t.type === was)) typeSelect.value = was;
}
fillTypeSelect();
onSettings(() => { fillTypeSelect(); renderLenses(); applyLenses(); renderPanel(); });
$('codex-settings').onclick = () => void openSettings();

// ---------- bulk edit ----------
let gridRebuild = 0;
const grid: Grid = createGrid($('grid'), {
  entries: () => entries,
  look: (e) => lookOf(e),
  save: async (e, changes, facts) => {
    const remote = await api.read(e.path);
    await api.write(e.path, updateFields(remote.content, { ...changes, ...facts }), remote.sha);
    const now = byId.get(e.id) || e;
    const updated: Entry = { ...now, ...changes, facts: { ...now.facts, ...facts }, savedAt: Date.now() } as Entry;
    overlay = overlay.filter((o) => o.id !== e.id).concat(updated);
    entries = entries.map((x) => (x.id === e.id ? updated : x));
    byId.set(e.id, updated);
    await store.setOverlay(overlay);
    clearTimeout(gridRebuild);
    gridRebuild = window.setTimeout(() => { appearMatcher = null; applyLenses(); renderPanel(); }, 600);
    return updated;
  },
  close: () => { document.body.classList.remove('grid-open'); rebuildCodex(); },
});
$('bulk-edit').onclick = () => $<HTMLDialogElement>('grid-confirm').showModal();
$('grid-cancel').onclick = () => $<HTMLDialogElement>('grid-confirm').close();
$('grid-go').onclick = () => {
  $<HTMLDialogElement>('grid-confirm').close();
  void saveNow();
  document.body.classList.add('grid-open');
  document.body.classList.remove('panel-open');
  grid.render();
};
window.addEventListener('beforeunload', (ev) => { if (grid.busy()) ev.preventDefault(); });

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('focus') && !document.querySelector('dialog[open]')) document.body.classList.remove('focus');
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void saveNow(); });
window.addEventListener('beforeunload', (e) => {
  if (dirtyFiles().length) { void saveNow(); e.preventDefault(); }
  else if (paneDirty()) e.preventDefault();
});

onScope(() => { renderNav(); if (mode === 'board') board.render(); if (mode === 'timeline') timeline.render(); });
setTab(panelTab);
setPanel(localStorage.getItem('panel-open') === '1');
applyPanelWidth();
document.body.classList.add('main-write');
void runPanelSearch();
void boot().then(() => {
  // Comments are marked in the text, so the scrapyard (where they live) loads in the background at start.
  void loadScraps().then(() => refreshCommentMarks());
  const saved = localStorage.getItem('writer-mode') as Mode | null;
  if (saved && saved !== 'write' && MODES.includes(saved)) setMode(saved);
  booted = true;
  remember();
});

// ---------- side panel width ----------
function applyPanelWidth() {
  const w = Number(localStorage.getItem('panel-width'));
  document.body.style.setProperty('--panel-w', w ? `${w}px` : '');
}
{
  const grip = $('panel-grip');
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = $('panel').getBoundingClientRect().width;
    const max = Math.max(320, Math.round(window.innerWidth * 0.6));
    document.body.classList.add('resizing-col');
    const onMove = (ev: PointerEvent) => {
      const w = Math.min(max, Math.max(240, Math.round(startW + startX - ev.clientX)));
      document.body.style.setProperty('--panel-w', `${w}px`);
    };
    const onUp = () => {
      grip.removeEventListener('pointermove', onMove);
      document.body.classList.remove('resizing-col');
      localStorage.setItem('panel-width', String(Math.round($('panel').getBoundingClientRect().width)));
      placeFmtBar();
    };
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp, { once: true });
    grip.addEventListener('pointercancel', onUp, { once: true });
  });
  grip.addEventListener('dblclick', () => { localStorage.removeItem('panel-width'); applyPanelWidth(); });
}
