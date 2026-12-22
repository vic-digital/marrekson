import { get, set, del } from 'idb-keyval';
import type { Entry } from './types';
import { projectPrefix as P } from './project';

// Everything here lives only in this browser, as a safety net between saves.
export interface Draft { content: string; baseSha: string; updated: number }

const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try { return await fn(); } catch { return fallback; }
};

export const store = {
  getDraft: (path: string) => safe(() => get<Draft>(`${P}draft:${path}`), undefined),
  setDraft: (path: string, d: Draft) => safe(() => set(`${P}draft:${path}`, d), undefined),
  delDraft: (path: string) => safe(() => del(`${P}draft:${path}`), undefined),
  getOverlay: () => safe(async () => (await get<Entry[]>(`${P}overlay`)) || [], [] as Entry[]),
  setOverlay: (entries: Entry[]) => safe(() => set(`${P}overlay`, entries), undefined),
  getLast: () => safe(() => get<string>(`${P}last-file`), undefined),
  setLast: (path: string) => safe(() => set(`${P}last-file`, path), undefined),
};
