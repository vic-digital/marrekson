// Projects: each project is its own GitHub repository (with marrekson.md at its root), so its writing,
// codex, timeline and scraps never mix with another's. This module must load before any other app module:
// it picks the project and makes this browser's saved preferences per project.

const PROJECT_KEY = 'marrekson-project';
/** Personal comfort settings, shared by every project unless a project keeps its own look. */
const COMFORT = new Set(['writer-theme', 'ms-font', 'ms-indent', 'book-art', 'panel-width', 'music-shuffle', 'music-follow']);
/** Never per project. */
const ALWAYS_GLOBAL = new Set([PROJECT_KEY]);

const raw = window.localStorage;
const rawGet = Storage.prototype.getItem;
const rawSet = Storage.prototype.setItem;
const rawRemove = Storage.prototype.removeItem;

/** The open project's repository ("owner/name"), or '' for the app's own repository. */
export const projectRepo = (rawGet.call(raw, PROJECT_KEY) || '').trim();
const ownLookKey = (repo: string) => `project-own-look:${repo}`;
export const ownLook = (repo = projectRepo) => rawGet.call(raw, ownLookKey(repo)) === 'on';
export function setOwnLook(on: boolean, repo = projectRepo) { if (on) rawSet.call(raw, ownLookKey(repo), 'on'); else rawRemove.call(raw, ownLookKey(repo)); }

// The app's own repository keeps the plain names, so nothing saved before projects existed is lost.
const scoped = (key: string) => {
  if (!projectRepo || ALWAYS_GLOBAL.has(key) || key.startsWith('project-own-look:')) return key;
  if (COMFORT.has(key) && !ownLook()) return key;
  return `p:${projectRepo}:${key}`;
};
Storage.prototype.getItem = function (this: Storage, key: string) { return rawGet.call(this, this === raw ? scoped(key) : key); };
Storage.prototype.setItem = function (this: Storage, key: string, value: string) { rawSet.call(this, this === raw ? scoped(key) : key, value); };
Storage.prototype.removeItem = function (this: Storage, key: string) { rawRemove.call(this, this === raw ? scoped(key) : key); };

/** A prefix for anything else kept in this browser per project (unsaved drafts). */
export const projectPrefix = projectRepo ? `p:${projectRepo}:` : '';
/** Headers that tell the save functions which repository to use. */
export const projectHeaders = (): Record<string, string> => (projectRepo ? { 'X-Marrekson-Project': projectRepo } : {});
/** Pictures are kept in a folder per project. */
export const mediaPrefix = projectRepo ? `projects/${projectRepo.toLowerCase().replace(/[^a-z0-9]+/g, '-')}/` : '';

/** Opens another project: the page reloads so nothing from this one carries over. */
export function switchProject(repo: string) {
  if (repo) rawSet.call(raw, PROJECT_KEY, repo); else rawRemove.call(raw, PROJECT_KEY);
  location.reload();
}

// ---------- the words a project uses: Chapter / Book / Series ----------
export interface Words { chapter: string; chapters: string; ch: string; book: string; books: string; series: string; seriesPlural: string }
export const DEFAULT_WORDS: Words = { chapter: 'Chapter', chapters: 'Chapters', ch: 'CH', book: 'Book', books: 'Books', series: 'Series', seriesPlural: 'Series' };
const words: Words = { ...DEFAULT_WORDS };
export const W = (): Words => words;
/** Called once the project's marrekson.md has been read. */
export function setWords(w: Partial<Record<keyof Words, unknown>> | undefined) {
  for (const k of Object.keys(DEFAULT_WORDS) as (keyof Words)[]) {
    const v = typeof w?.[k] === 'string' ? String(w[k]).trim() : '';
    words[k] = v || DEFAULT_WORDS[k];
  }
}
/** "Chapter 12: Anna 3" → "CH 12: Anna 3", in the project's own words. */
export const shortTitle = (title: string) => {
  const re = new RegExp(`^(?:${words.chapter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|Chapter)\\s+`, 'i');
  return title.replace(re, `${words.ch} `);
};
/** The heading for books that belong to no series. */
export const standaloneLabel = () => `Standalone ${words.books.toLowerCase()}`;
