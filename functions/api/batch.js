import { config, writeBatch, isAllowedPath, json, fail, HttpError } from '../_lib/github.js';

// Saves several files in one commit. Body: { message, files: [{ path, content?, sha?, delete? }] }
export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => null);
    const files = body?.files;
    if (!Array.isArray(files) || !files.length || files.length > 200) throw new HttpError(400, 'That save request was not valid.');
    let total = 0;
    for (const f of files) {
      if (!isAllowedPath(f.path) || (!f.delete && typeof f.content !== 'string')) throw new HttpError(400, `That save request was not valid (${f.path}).`);
      total += f.content?.length || 0;
    }
    if (total > 5_000_000) throw new HttpError(413, 'That is too much to save at once.');
    const message = `${String(body.message || 'Update the book').slice(0, 200)} from the writing app${files.every((f) => !/^(codex|templates)\//.test(f.path)) ? ' [skip ci]' : ''}`;
    return json(await writeBatch(config(env, request), files, message));
  } catch (err) {
    return fail(err);
  }
}
