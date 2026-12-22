import type { TreeFile, WriterIndex } from './types';
import { projectHeaders } from './project';
import { DEMO, DemoError, demoBackend } from './demo';

export interface ProjectInfo { repo: string; name: string }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'same-origin', ...init, headers: { ...projectHeaders(), ...(init?.headers as Record<string, string> | undefined) } });
  } catch {
    throw new ApiError(0, 'You appear to be offline.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status}).`);
  return data as T;
}

const server = {
  // Built from the project's files when the app opens; the copy made at build time is the fallback.
  index: () => call<WriterIndex>('/api/index').catch((err) => (projectHeaders()['X-Marrekson-Project'] ? Promise.reject(err) : call<WriterIndex>(`/writer-index.json?t=${Date.now()}`))),
  projects: () => call<{ current: string; home: string; projects: ProjectInfo[]; others: string[] }>('/api/projects'),
  createProject: (repo: string, files: { path: string; content: string }[]) =>
    call<{ repo: string }>('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo, files }) }),
  tree: () => call<{ files: TreeFile[] }>('/api/tree'),
  read: (path: string) => call<{ path: string; sha: string; content: string }>(`/api/file?path=${encodeURIComponent(path)}`),
  write: (path: string, content: string, sha?: string) =>
    call<{ path: string; sha: string }>('/api/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content, sha }),
    }),
  media: (key: string, body: Blob) =>
    call<{ key: string }>(`/api/media?key=${encodeURIComponent(key)}`, { method: 'PUT', headers: { 'Content-Type': body.type || 'application/octet-stream' }, body }),
  suno: (url: string) => call<{ name: string; tracks: { id: string; title: string; image: string }[] }>(`/api/suno?url=${encodeURIComponent(url)}`),
  batch: (files: { path: string; content?: string; sha?: string; delete?: boolean }[], message: string) =>
    call<{ files: { path: string; sha: string | null }[] }>('/api/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files, message }),
    }),
};

/** The demo answers the same calls from the visitor's own browser; its errors read like the server's. */
function fromDemo(): typeof server {
  return Object.fromEntries(Object.entries(demoBackend).map(([name, fn]) => [name, (...args: unknown[]) =>
    (fn as (...a: unknown[]) => Promise<unknown>)(...args).catch((err) => { throw err instanceof DemoError ? new ApiError(err.status, err.message) : err; })])) as unknown as typeof server;
}

export const api: typeof server = DEMO ? fromDemo() : server;
