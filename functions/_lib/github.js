// Small GitHub REST client for the writing app. Runs inside Cloudflare Pages Functions.
// Needs two settings in Cloudflare: GITHUB_TOKEN (secret) and GITHUB_REPO ("owner/name", the app's own
// repository). Each project is its own repository; the app names it in the X-Marrekson-Project header.

const API = 'https://api.github.com';

// Only Markdown files inside the vault folders the app works with, and the project's own marrekson.md.
const ALLOWED = /^((codex|series|books|templates|scrapyard)\/[A-Za-z0-9._\- /]+\.md|marrekson\.md)$/;
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

export function isAllowedPath(path) {
  return typeof path === 'string' && ALLOWED.test(path) && !path.split('/').some((p) => p === '..' || p === '.' || p === '');
}

// Changes to the manuscript and plans skip the site rebuild; codex changes rebuild it.
export function commitMessage(path, created) {
  const verb = created ? 'Add' : 'Update';
  const skip = path.startsWith('codex/') || path.startsWith('templates/') || path === 'marrekson.md' ? '' : ' [skip ci]';
  return `${verb} ${path} from the writing app${skip}`;
}

export function encodeBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function decodeBase64(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** The repository for this request: the project the app names, else the app's own (GITHUB_REPO). */
export function config(env, request) {
  const token = env.GITHUB_TOKEN;
  const asked = request?.headers.get('X-Marrekson-Project') || '';
  if (asked && !REPO.test(asked)) throw new HttpError(400, 'That project name is not valid.');
  const repo = asked || env.GITHUB_REPO;
  const branch = env.GITHUB_BRANCH || 'main';
  if (!token || !repo) throw new HttpError(500, 'The writing app is not connected to GitHub yet (GITHUB_TOKEN and GITHUB_REPO are missing).');
  return { token, repo, branch };
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function gh(cfg, method, url, body) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'marrekson',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  // A brand-new, empty repository has no files yet: list it as empty rather than failing.
  if (res.status === 409 && /empty/i.test(String(data.message || ''))) return { status: 404, data, empty: true };
  return { status: res.status, data };
}

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

export async function listTree(cfg) {
  const { status, data, empty } = await gh(cfg, 'GET', `/repos/${cfg.repo}/git/trees/${encodeURIComponent(cfg.branch)}?recursive=1`);
  if (empty) return [];
  if (status !== 200) throw new HttpError(502, `GitHub could not list the files (${status}).`);
  return (data.tree || [])
    .filter((t) => t.type === 'blob' && isAllowedPath(t.path))
    .map((t) => ({ path: t.path, sha: t.sha, size: t.size }));
}

export async function readFile(cfg, path) {
  const { status, data } = await gh(cfg, 'GET', `/repos/${cfg.repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(cfg.branch)}`);
  if (status === 404) throw new HttpError(404, 'File not found.');
  if (status !== 200 || typeof data.content !== 'string') throw new HttpError(502, `GitHub could not read the file (${status}).`);
  return { path, sha: data.sha, content: decodeBase64(data.content) };
}

// sha = the version the writer started from; leave it out to create a new file.
export async function writeFile(cfg, path, content, sha) {
  const put = () => gh(cfg, 'PUT', `/repos/${cfg.repo}/contents/${encodePath(path)}`, {
    message: commitMessage(path, !sha),
    content: encodeBase64(content),
    branch: cfg.branch,
    ...(sha ? { sha } : {}),
  });
  let { status, data } = await put();
  // Two saves landing at the same moment (a chapter autosave and a new scrap, say) make GitHub
  // answer 409 for the second one. For a new file that is safe to try again.
  for (let i = 0; !sha && status === 409 && i < 3; i++) {
    await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    ({ status, data } = await put());
  }
  if (status === 200 || status === 201) return { path, sha: data.content.sha };
  if (status === 409 || (status === 422 && !sha)) {
    throw new HttpError(409, sha ? 'This file changed somewhere else since you opened it.' : 'A file with that name already exists.');
  }
  throw new HttpError(502, `GitHub could not save the file (${status}${data.message ? `: ${data.message}` : ''}).`);
}

// Git's own id for a file's content, so the app can match versions without another request.
export async function blobSha(content) {
  const bytes = new TextEncoder().encode(content);
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head, 0);
  all.set(bytes, head.length);
  const hash = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Saves several files in one commit (reordering chapters, renumbering titles).
// Each file: { path, content } to write, or { path, delete: true }; sha = the version the app started from.
export async function writeBatch(cfg, files, message) {
  const ref = await gh(cfg, 'GET', `/repos/${cfg.repo}/git/ref/heads/${encodeURIComponent(cfg.branch)}`);
  if (ref.status !== 200) throw new HttpError(502, `GitHub could not find the branch (${ref.status}).`);
  const parent = ref.data.object.sha;
  const commit = await gh(cfg, 'GET', `/repos/${cfg.repo}/git/commits/${parent}`);
  if (commit.status !== 200) throw new HttpError(502, `GitHub could not read the latest version (${commit.status}).`);
  const baseTree = commit.data.tree.sha;
  const tree = await gh(cfg, 'GET', `/repos/${cfg.repo}/git/trees/${baseTree}?recursive=1`);
  const current = new Map((tree.data.tree || []).filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]));
  for (const f of files) {
    const now = current.get(f.path);
    if (f.sha && now && now !== f.sha) throw new HttpError(409, `${f.path} changed somewhere else since you opened it.`);
    if (f.sha && !now && !f.delete) throw new HttpError(409, `${f.path} was moved or deleted somewhere else.`);
    if (!f.sha && now && !f.delete) throw new HttpError(409, `A file named ${f.path} already exists.`);
  }
  const entries = files.map((f) => (f.delete
    ? { path: f.path, mode: '100644', type: 'blob', sha: null }
    : { path: f.path, mode: '100644', type: 'blob', content: f.content }));
  const made = await gh(cfg, 'POST', `/repos/${cfg.repo}/git/trees`, { base_tree: baseTree, tree: entries });
  if (made.status !== 201) throw new HttpError(502, `GitHub could not prepare the save (${made.status}).`);
  const next = await gh(cfg, 'POST', `/repos/${cfg.repo}/git/commits`, { message, tree: made.data.sha, parents: [parent] });
  if (next.status !== 201) throw new HttpError(502, `GitHub could not save (${next.status}).`);
  const moved = await gh(cfg, 'PATCH', `/repos/${cfg.repo}/git/refs/heads/${encodeURIComponent(cfg.branch)}`, { sha: next.data.sha });
  if (moved.status === 422) throw new HttpError(409, 'Something else saved at the same moment. Try again.');
  if (moved.status !== 200) throw new HttpError(502, `GitHub could not finish the save (${moved.status}).`);
  return { files: await Promise.all(files.map(async (f) => ({ path: f.path, sha: f.delete ? null : await blobSha(f.content) }))) };
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export function fail(err) {
  const status = err instanceof HttpError ? err.status : 500;
  return json({ error: err.message || 'Something went wrong.' }, status);
}
