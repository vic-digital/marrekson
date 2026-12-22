import { config, listTree, json, fail } from '../_lib/github.js';

export async function onRequestGet({ request, env }) {
  try {
    return json({ files: await listTree(config(env, request)) });
  } catch (err) {
    return fail(err);
  }
}
