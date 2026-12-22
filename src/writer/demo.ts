// The demo (`npm run build:demo`): the same app with nothing behind it. It opens on the sample story in
// demo/sample/, visitors can start projects of their own, and every save stays in their own browser.
// Regular builds leave this file out.
import { get, set, clear } from 'idb-keyval';
import { buildIndex, slugify, splitFrontmatter } from '../lib/vault-core.mjs';
import { projectRepo } from './project';
import type { TreeFile } from './types';

/** True in the demo build. */
export const DEMO = import.meta.env.PUBLIC_DEMO === '1';
export const DEMO_REPO = 'demo';

/** The visitor's own projects are "demo/<name>"; the sample is the app's home project. */
const PROJECTS_KEY = 'demo-projects';
const filesKey = (repo: string) => (repo && repo !== DEMO_REPO ? `demo-files:${repo}` : 'demo-files');
const FILES_KEY = filesKey(projectRepo);
const RESET_KEY = 'demo-start-over';

/** An error the way the save functions report one: a status and a plain message. */
export class DemoError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Files = Record<string, string>;

function sample(): Files {
  const raw = import.meta.glob('../../demo/sample/**/*.md', { query: '?raw', import: 'default', eager: true }) as Files;
  return Object.fromEntries(Object.entries(raw).map(([p, text]) => [p.replace(/^.*\/demo\/sample\//, ''), text]));
}

const fresh = (): Files => (projectRepo ? {} : sample());

// "Start over" reloads first and clears here, so a last save on the way out cannot bring old text back.
let ready: Promise<void> | null = null;
const started = () => (ready ||= (async () => {
  if (sessionStorage.getItem(RESET_KEY)) {
    await clear();
    sessionStorage.removeItem(RESET_KEY);
  }
})());

// Read fresh each time, so two tabs notice each other's changes. Without browser storage (some private
// windows) the changes last until the page closes.
let memory: Files | null = null;
async function load(): Promise<Files> {
  await started();
  try { return (await get<Files>(FILES_KEY)) || memory || fresh(); } catch { return memory || fresh(); }
}
async function save(files: Files) {
  memory = files;
  try { await set(FILES_KEY, files); } catch { /* kept in memory */ }
}

/** A short fingerprint of a file's text, used to notice a change made in another tab. */
function fingerprint(text: string) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}${text.length.toString(16)}`;
}

// One change at a time.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

interface Change { path: string; content?: string; sha?: string; delete?: boolean }

const change = (changes: Change[]) => inTurn(async () => {
  const files = { ...(await load()) };
  for (const f of changes) {
    const now = files[f.path];
    if (now !== undefined && f.sha && fingerprint(now) !== f.sha) throw new DemoError(409, 'This file changed in another tab since you opened it.');
    if (now !== undefined && !f.sha && !f.delete) throw new DemoError(409, 'A file with that name already exists.');
  }
  const out = changes.map((f) => {
    if (f.delete) { delete files[f.path]; return { path: f.path, sha: null }; }
    files[f.path] = f.content || '';
    return { path: f.path, sha: fingerprint(files[f.path]) };
  });
  await save(files);
  return out;
});

const off = (what: string) => Promise.reject(new DemoError(403, `${what} is turned off in the demo.`));

/** The same calls as the real app's save functions (api.ts), answered from this browser. */
export const demoBackend = {
  index: async () => buildIndex(new Map(Object.entries(await load()))),
  projects: async () => {
    await started();
    const projects = [];
    for (const repo of [DEMO_REPO, ...((await get<string[]>(PROJECTS_KEY)) || [])]) {
      const files = (await get<Files>(filesKey(repo))) || (repo === DEMO_REPO ? sample() : {});
      projects.push({ repo, name: String(splitFrontmatter(files['marrekson.md'] || '').data.name || repo.split('/').at(-1)) });
    }
    return { current: projectRepo || DEMO_REPO, home: DEMO_REPO, projects, others: [] as string[] };
  },
  /** `name` picks the project's place in this browser; a name used before gets a number. */
  createProject: (name: string, files: Change[]) => inTurn(async () => {
    await started();
    try {
      const mine = (await get<string[]>(PROJECTS_KEY)) || [];
      const base = `demo/${slugify(name) || 'book'}`;
      let repo = base;
      for (let i = 2; mine.includes(repo); i++) repo = `${base}-${i}`;
      await set(filesKey(repo), Object.fromEntries(files.map((f) => [f.path, f.content || ''])));
      await set(PROJECTS_KEY, [...mine, repo]);
      return { repo };
    } catch { throw new DemoError(507, 'This browser is not letting the demo save. A private window can cause that.'); }
  }),
  tree: async () => ({ files: Object.entries(await load()).map(([path, text]): TreeFile => ({ path, sha: fingerprint(text), size: text.length })) }),
  read: async (path: string) => {
    const content = (await load())[path];
    if (content === undefined) throw new DemoError(404, 'File not found.');
    return { path, sha: fingerprint(content), content };
  },
  write: async (path: string, content: string, sha?: string) => {
    const [f] = await change([{ path, content, sha }]);
    return { path, sha: f.sha as string };
  },
  media: () => off('Adding pictures') as Promise<{ key: string }>,
  suno: () => off('Music') as Promise<{ name: string; tracks: { id: string; title: string; image: string }[] }>,
  batch: async (files: Change[], _message?: string) => ({ files: await change(files) }),
};

/** The sample's codex types and blank entries, for a new project to start with. */
export const sampleIndex = () => buildIndex(new Map(Object.entries(sample())));

let leaving = false;
// Registered before the app's own listeners: "Start over" already asked, so skip the "unsaved changes" question.
if (DEMO) window.addEventListener('beforeunload', (e) => { if (leaving) e.stopImmediatePropagation(); });

/** Every file of the open project in one .zip. Put in an empty repository, they are a project in the full app. */
async function downloadProject() {
  const files = await load();
  const { zipSync, strToU8 } = await import('fflate');
  const name = slugify(splitFrontmatter(files['marrekson.md'] || '').data.name) || 'marrekson-project';
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([p, text]) => [p, strToU8(text)])));
  const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${name}.zip` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** The strip across the top: what the demo is, Download project and Start over. */
export function mountDemoBar(saveNow: () => Promise<void>) {
  // Asks the browser not to clear this work when it tidies up. It may say no.
  void navigator.storage?.persist?.().catch(() => false);
  const down = document.getElementById('demo-download');
  if (down) down.onclick = async () => { await saveNow(); await downloadProject(); };
  const btn = document.getElementById('demo-reset');
  if (!btn) return;
  btn.onclick = () => {
    if (!window.confirm('Start over? Everything you wrote or changed in this demo is erased, your own projects included, and the sample story comes back.')) return;
    leaving = true;
    localStorage.clear();
    sessionStorage.setItem(RESET_KEY, '1');
    location.reload();
  };
}
