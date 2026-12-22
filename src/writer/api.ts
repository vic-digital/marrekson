import type { TreeFile, WriterIndex } from './types';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiError(0, 'You appear to be offline.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status}).`);
  return data as T;
}

export const api = {
  index: () => call<WriterIndex>(`/writer-index.json?t=${Date.now()}`),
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
