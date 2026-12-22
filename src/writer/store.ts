import { get, set, del } from 'idb-keyval';
import type { Entry } from './types';

// Everything here lives only in this browser, as a safety net between saves.
export interface Draft { content: string; baseSha: string; updated: number }

const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try { return await fn(); } catch { return fallback; }
};

export const store = {
  getDraft: (path: string) => safe(() => get<Draft>(`draft:${path}`), undefined),
  setDraft: (path: string, d: Draft) => safe(() => set(`draft:${path}`, d), undefined),
  delDraft: (path: string) => safe(() => del(`draft:${path}`), undefined),
  getOverlay: () => safe(async () => (await get<Entry[]>('overlay')) || [], [] as Entry[]),
  setOverlay: (entries: Entry[]) => safe(() => set('overlay', entries), undefined),
  getLast: () => safe(() => get<string>('last-file'), undefined),
  setLast: (path: string) => safe(() => set('last-file', path), undefined),
};
