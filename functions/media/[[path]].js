// Serves images from the R2 bucket bound as MEDIA, behind the same Cloudflare Access login as the rest of the site.
export async function onRequestGet({ params, env }) {
  const key = (Array.isArray(params.path) ? params.path : [params.path]).join('/');
  if (!env.MEDIA || !/^(projects\/[a-z0-9-]+\/)?images\/[a-z0-9-]+\/[a-z0-9-]+\.(jpg|jpeg|png|webp|gif)$/.test(key)) return new Response('Not found', { status: 404 });
  const obj = await env.MEDIA.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('Cache-Control', 'private, max-age=86400');
  headers.set('ETag', obj.httpEtag);
  return new Response(obj.body, { headers });
}
