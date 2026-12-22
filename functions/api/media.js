// Uploads an image to the R2 bucket bound as MEDIA (Pages settings → Bindings → R2 bucket, variable name MEDIA).
import { json, fail, HttpError } from '../_lib/github.js';

const KEY = /^(projects\/[a-z0-9-]+\/)?images\/[a-z0-9-]+\/[a-z0-9-]+\.(jpg|jpeg|png|webp|gif)$/;
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

export async function onRequestPut({ request, env }) {
  try {
    if (!env.MEDIA) throw new HttpError(501, 'Image storage is not connected yet. In Cloudflare, add an R2 bucket binding named MEDIA to this Pages project.');
    const key = new URL(request.url).searchParams.get('key') || '';
    if (!KEY.test(key)) throw new HttpError(400, 'That image name is not allowed.');
    const body = await request.arrayBuffer();
    if (!body.byteLength) throw new HttpError(400, 'The image was empty.');
    if (body.byteLength > 8_000_000) throw new HttpError(413, 'That image is too large (8 MB at most).');
    await env.MEDIA.put(key, body, { httpMetadata: { contentType: TYPES[key.split('.').pop()] } });
    return json({ key });
  } catch (err) {
    return fail(err);
  }
}
