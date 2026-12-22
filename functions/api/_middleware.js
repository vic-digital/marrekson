import { verifyAccess } from '../_lib/access.js';
import { json } from '../_lib/github.js';

export async function onRequest(context) {
  let ok = false;
  try { ok = await verifyAccess(context.request, context.env); } catch { ok = false; }
  if (!ok) return json({ error: 'Please sign in through the codex login first.' }, 401);
  return context.next();
}
