import { config, readFile, writeFile, isAllowedPath, json, fail, HttpError } from '../_lib/github.js';

export async function onRequestGet({ request, env }) {
  try {
    const path = new URL(request.url).searchParams.get('path');
    if (!isAllowedPath(path)) throw new HttpError(400, 'That file path is not allowed.');
    return json(await readFile(config(env, request), path));
  } catch (err) {
    return fail(err);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || !isAllowedPath(body.path) || typeof body.content !== 'string') throw new HttpError(400, 'That save request was not valid.');
    if (body.content.length > 900_000) throw new HttpError(413, 'This file is too large to save in one piece. Split it into smaller files.');
    return json(await writeFile(config(env, request), body.path, body.content, body.sha || undefined));
  } catch (err) {
    return fail(err);
  }
}
