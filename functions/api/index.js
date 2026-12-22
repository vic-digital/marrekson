// The writing app's index for the open project, built from its repository when the app opens:
// codex entries, chapter titles, books, templates, settings and the project's own words.
import { config, json, fail, isAllowedPath, HttpError } from '../_lib/github.js';
import { readTarball } from '../_lib/tar.js';
import { buildIndex } from '../../src/lib/vault-core.mjs';

export async function onRequestGet({ request, env }) {
  try {
    const cfg = config(env, request);
    const res = await fetch(`https://api.github.com/repos/${cfg.repo}/tarball/${encodeURIComponent(cfg.branch)}`, {
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'marrekson' },
    });
    // An empty repository (a project just started) has nothing to read yet.
    if (res.status === 404 || res.status === 409) return json(buildIndex(new Map()));
    if (!res.ok) throw new HttpError(502, `GitHub could not send the project's files (${res.status}).`);
    const files = await readTarball(res, (p) => isAllowedPath(p) && !p.startsWith('scrapyard/'));
    return json(buildIndex(files));
  } catch (err) {
    return fail(err);
  }
}
