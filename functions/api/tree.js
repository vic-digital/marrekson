import { config, listTree, json, fail } from '../_lib/github.js';

export async function onRequestGet({ env }) {
  try {
    return json({ files: await listTree(config(env)) });
  } catch (err) {
    return fail(err);
  }
}
