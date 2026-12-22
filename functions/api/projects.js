// Projects: every repository the GitHub token can reach that has a marrekson.md at its root.
// GET lists them (and the repositories that could become one). POST starts a project in an empty
// repository: { repo, files: [{ path, content }] } with marrekson.md among the files.
import { config, gh, json, fail, isAllowedPath, writeBatch, encodeBase64, decodeBase64, HttpError } from '../_lib/github.js';
import { splitFrontmatter } from '../../src/lib/vault-core.mjs';

const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

async function marker(cfg, repo) {
  const r = await gh(cfg, 'GET', `/repos/${repo}/contents/marrekson.md`);
  if (r.status !== 200 || typeof r.data.content !== 'string') return null;
  const { data } = splitFrontmatter(decodeBase64(r.data.content));
  return { repo, name: String(data.name || repo.split('/')[1]) };
}

export async function onRequestGet({ request, env }) {
  try {
    const cfg = config(env);
    const home = env.GITHUB_REPO;
    const list = await gh(cfg, 'GET', '/user/repos?per_page=100&sort=updated');
    const repos = list.status === 200 ? list.data.map((r) => r.full_name) : [];
    if (!repos.includes(home)) repos.unshift(home);
    const found = await Promise.all(repos.map((r) => marker(cfg, r).catch(() => null)));
    const projects = found.filter(Boolean);
    // The app's own repository always counts, with or without a marrekson.md.
    if (!projects.some((p) => p.repo === home)) projects.unshift({ repo: home, name: home.split('/')[1] });
    const others = repos.filter((r) => !projects.some((p) => p.repo === r));
    return json({ current: request.headers.get('X-Marrekson-Project') || home, home, projects, others });
  } catch (err) {
    return fail(err);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => null);
    const repo = String(body?.repo || '');
    const files = Array.isArray(body?.files) ? body.files : [];
    if (!REPO.test(repo)) throw new HttpError(400, 'Choose a repository for the project.');
    if (!files.length || files.length > 100 || files.some((f) => !isAllowedPath(f.path) || typeof f.content !== 'string')) throw new HttpError(400, 'That request was not valid.');
    const cfg = { ...config(env), repo };
    if (await marker(cfg, repo)) throw new HttpError(409, 'That repository is already a Marrekson project.');
    // The first file also creates the repository's main branch when it is empty.
    const first = files.find((f) => f.path === 'marrekson.md') || files[0];
    // No branch named: in an empty repository GitHub then makes the default branch.
    const made = await gh(cfg, 'PUT', `/repos/${repo}/contents/${first.path}`, { message: 'Start a Marrekson project', content: encodeBase64(first.content) });
    if (made.status !== 201 && made.status !== 200) throw new HttpError(made.status === 404 ? 404 : 502, made.status === 404 ? 'The app cannot reach that repository. Give its GitHub token access to it first.' : `GitHub could not start the project (${made.status}).`);
    const info = await gh(cfg, 'GET', `/repos/${repo}`);
    if (info.status === 200 && info.data.default_branch) cfg.branch = info.data.default_branch;
    const rest = files.filter((f) => f !== first);
    if (rest.length) await writeBatch(cfg, rest.map((f) => ({ path: f.path, content: f.content })), 'Start the project from the writing app');
    return json({ repo });
  } catch (err) {
    return fail(err);
  }
}
