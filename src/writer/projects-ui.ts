// The project switcher beside the logo: lists the projects, opens one, starts a new one, and edits the
// open project's settings (its name, the words it uses for Chapter / Book / Series, and its own look).
import { api, ApiError, type ProjectInfo } from './api';
import { DEMO, sampleIndex } from './demo';
import { makeFile, splitFile, slugify } from './frontmatter';
import { projectRepo, switchProject, ownLook, setOwnLook, DEFAULT_WORDS, W, type Words } from './project';
import { normalizeSettings, settingsData, SETTINGS_PATH, SETTINGS_NOTE } from './settings';
import type { WriterIndex } from './types';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role' || k.startsWith('aria-') || k.startsWith('data-')) { if (v !== undefined && v !== '') node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}

const WORD_FIELDS: [keyof Words, string][] = [
  ['chapter', 'Chapter'], ['chapters', 'Chapters'], ['ch', 'Short label (CH)'],
  ['book', 'Book'], ['books', 'Books'], ['series', 'Series'], ['seriesPlural', 'Series, more than one'],
];

let list: { home: string; projects: ProjectInfo[]; others: string[] } | null = null;
let pop: HTMLElement | null = null;
const closePop = () => { pop?.remove(); pop = null; };
document.addEventListener('mousedown', (e) => { if (pop && !pop.contains(e.target as Node) && !(e.target as HTMLElement).closest('#project-btn')) closePop(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });

/** Puts the switcher after the logo. `name` is the open project's name. */
export function mountSwitcher(after: HTMLElement, name: string) {
  const btn = el('button', { type: 'button', id: 'project-btn', className: 'project-btn', title: 'Switch project' }, el('span', { className: 'project-name' }, name), ' ▾');
  after.after(btn);
  btn.onclick = async () => {
    if (pop) { closePop(); return; }
    pop = el('div', { className: 'project-pop', role: 'menu' }, el('p', { className: 'quiet' }, 'Loading projects…'));
    document.body.append(pop);
    const r = btn.getBoundingClientRect();
    pop.style.top = `${r.bottom + 6}px`;
    pop.style.left = `${r.left}px`;
    try { list = await api.projects(); } catch (err) { pop.replaceChildren(el('p', { className: 'error' }, err instanceof ApiError ? err.message : 'Could not load the projects.')); return; }
    drawPop();
  };
}

function drawPop() {
  if (!pop || !list) return;
  const current = projectRepo || list.home;
  pop.replaceChildren(el('div', { className: 'project-pop-h' }, 'Projects'));
  for (const p of list.projects) {
    const b = el('button', { type: 'button', className: `project-item${p.repo === current ? ' on' : ''}`, role: 'menuitem', title: p.repo },
      el('span', {}, p.repo === current ? '✓ ' : ''), el('strong', {}, p.name), el('small', {}, DEMO ? (p.repo === list.home ? 'The sample' : 'In this browser') : p.repo));
    b.onclick = () => { if (p.repo !== current) switchProject(p.repo === list!.home ? '' : p.repo); else closePop(); };
    pop.append(b);
  }
  const settings = el('button', { type: 'button', className: 'project-item link' }, 'Project settings…');
  settings.onclick = () => { closePop(); openSettings(); };
  const add = el('button', { type: 'button', className: 'project-item link' }, '+ New project…');
  add.onclick = () => { closePop(); openNew(); };
  pop.append(el('hr'), settings, add);
}

function dialog(title: string, ...body: Node[]) {
  const d = el('dialog', { className: 'project-dialog' });
  d.append(el('h2', {}, title), ...body);
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

// ---------- the open project's settings (marrekson.md) ----------
async function openSettings() {
  const err = el('p', { className: 'error', role: 'alert' });
  let sha = '';
  let head: Record<string, unknown> = {};
  let body = '\n# Project settings\n\nThe writing app changes this file from Project settings in the project menu.\n';
  try {
    const f = await api.read('marrekson.md');
    sha = f.sha;
    const s = splitFile(f.content);
    head = s.data;
    body = s.body;
  } catch { /* not made yet: saving creates it */ }
  const nameIn = el('input', { value: String(head.name || document.querySelector('.project-name')?.textContent || '') });
  const words = W();
  const wordIns = WORD_FIELDS.map(([k, label]) => [k, el('input', { value: words[k], placeholder: DEFAULT_WORDS[k] }), label] as const);
  const look = el('input', { type: 'checkbox', checked: ownLook() });
  const save = el('button', { type: 'submit', className: 'primary' }, 'Save');
  const cancel = el('button', { type: 'button' }, 'Cancel');
  const form = el('form', { method: 'dialog' },
    el('label', { className: 'pd-row' }, el('span', {}, 'Project name'), nameIn),
    el('h3', {}, 'Words this project uses'),
    el('p', { className: 'quiet' }, 'For a comic, say Issue, Volume and Universe. Blank uses the usual word.'),
    el('div', { className: 'pd-words' }, ...wordIns.map(([, input, label]) => el('label', { className: 'pd-row' }, el('span', {}, label), input))),
    el('label', { className: 'check pd-look' }, look, ' This project keeps its own look (theme, font and Graphics) on this computer'),
    err, el('div', { className: 'pd-buttons' }, cancel, save));
  const d = dialog('Project settings', form);
  cancel.onclick = () => d.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const w: Record<string, string> = {};
    for (const [k, input] of wordIns) if (input.value.trim() && input.value.trim() !== DEFAULT_WORDS[k]) w[k] = input.value.trim();
    const data = { ...head, type: 'project', name: nameIn.value.trim() || 'Untitled project', words: w };
    save.disabled = true;
    try {
      await api.write('marrekson.md', makeFile(data, body), sha || undefined);
      setOwnLook(look.checked);
      d.close();
      location.reload(); // the new words and look apply everywhere
    } catch (x) { err.textContent = x instanceof ApiError ? x.message : 'Could not save.'; save.disabled = false; }
  };
}

// ---------- a new project ----------
async function openNew() {
  const err = el('p', { className: 'error', role: 'alert' });
  const others = list?.others || [];
  const repoSel = el('select', {});
  for (const r of others) repoSel.append(el('option', { value: r }, r));
  const nameIn = el('input', { placeholder: 'The name of your book', required: true });
  const start = el('button', { type: 'submit', className: 'primary', disabled: !DEMO && !others.length }, 'Start the project');
  const cancel = el('button', { type: 'button' }, 'Cancel');
  const nameRow = el('label', { className: 'pd-row' }, el('span', {}, 'Project name'), nameIn);
  const buttons = el('div', { className: 'pd-buttons' }, cancel, start);
  const form = DEMO ? el('form', { method: 'dialog' },
    el('p', {}, 'Start a book of your own. It opens on an empty Chapter 1 and is kept in this browser, on this computer only.'),
    nameRow, err, buttons) : el('form', { method: 'dialog' },
    el('p', {}, 'Each project lives in its own GitHub repository, so its writing and codex stay apart from every other project.'),
    el('ol', { className: 'pd-steps' },
      el('li', {}, 'On GitHub, create a new empty private repository (no README).'),
      el('li', {}, 'Give the app’s GitHub token access to it (GitHub → Settings → Developer settings → Fine-grained tokens → your token → Repository access).'),
      el('li', {}, 'Pick it below and name the project.')),
    others.length ? el('label', { className: 'pd-row' }, el('span', {}, 'Repository'), repoSel) : el('p', { className: 'quiet' }, 'No free repository yet. Once you’ve made one and given the token access, close this and open it again.'),
    nameRow, err, buttons);
  const d = dialog('New project', form);
  cancel.onclick = () => d.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const name = nameIn.value.trim();
    if (!name || (!DEMO && !repoSel.value)) return;
    start.disabled = true;
    start.textContent = 'Starting…';
    try {
      const { repo } = await api.createProject(DEMO ? name : repoSel.value, await starterFiles(name));
      switchProject(repo);
    } catch (x) { err.textContent = x instanceof ApiError ? x.message : 'Could not start the project.'; start.disabled = false; start.textContent = 'Start the project'; }
  };
}

/** A new project starts with the app's own codex types and blank entries, and one book with an empty Chapter 1. */
async function starterFiles(name: string) {
  const base = DEMO ? sampleIndex() : await fetch(`/writer-index.json?t=${Date.now()}`).then((r) => r.json() as Promise<WriterIndex>);
  const book = `books/${slugify(name) || 'book'}`;
  const today = new Date().toISOString().slice(0, 10);
  const files = [
    { path: 'marrekson.md', content: makeFile({ type: 'project', name, words: {} }, '\n# Project settings\n\nThe writing app changes this file from Project settings in the project menu.\n') },
    { path: SETTINGS_PATH, content: makeFile(settingsData(normalizeSettings(base.settings || {})), SETTINGS_NOTE) },
    ...Object.entries(base.templates || {}).map(([t, content]) => ({ path: `templates/${t}.md`, content })),
    { path: `${book}/book.md`, content: makeFile({ type: 'book', name, author: '', abbr: name.replace(/[^A-Za-z ]/g, '').split(/\s+/).map((x) => x[0] || '').join('').slice(0, 3).toUpperCase(), story: ['chapters/01-chapter-1.md'] }, '\n## Premise\n\n## Notes\n') },
    { path: `${book}/chapters/01-chapter-1.md`, content: makeFile({ chapter: 1, title: 'Chapter 1', created: today }, '\n') },
  ];
  return files;
}
