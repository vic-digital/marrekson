// Turns a Suno link (a song or a playlist) into a list of songs (id, title, cover) for the music
// player, which plays each one in Suno's own embedded player. Suno has no official public API,
// so this reads the same data its web pages use, and falls back to reading song ids from the page.
import { json, fail, HttpError } from '../_lib/github.js';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const STUDIO = 'https://studio-api.prod.suno.com/api';
const HEADERS = { 'user-agent': 'Mozilla/5.0 (writing app music player)', accept: 'application/json, text/html' };

const track = (c) => ({
  id: c.id,
  title: c.title || 'Untitled song',
  image: c.image_url || '',
});

async function getJson(url) {
  const r = await fetch(url, { headers: HEADERS });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

// Short share links (suno.com/s/abc123) redirect to the full song or playlist address.
async function expand(link) {
  if (!/suno\.com\/s\//.test(link)) return link;
  const r = await fetch(link, { headers: HEADERS, redirect: 'manual' });
  const to = r.headers.get('location');
  if (to) return new URL(to, link).href;
  const page = await r.text();
  const m = page.match(new RegExp(`/(song|playlist|album)/(${UUID})`));
  if (m) return `https://suno.com/${m[1]}/${m[2]}`;
  throw new HttpError(404, 'Could not follow that Suno share link. Try the full song or playlist address.');
}

async function song(id) {
  try { return [track(await getJson(`${STUDIO}/clip/${id}`))]; } catch { return [track({ id })]; }
}

async function playlist(id, link) {
  try {
    const out = [];
    let name = '';
    for (let page = 1; page <= 20; page++) {
      const data = await getJson(`${STUDIO}/playlist/${id}/?page=${page}`);
      name ||= data.name || '';
      const clips = (data.playlist_clips || []).map((p) => p.clip).filter((c) => c?.id);
      out.push(...clips.map(track));
      if (!clips.length || out.length >= (data.num_total_results || 0)) break;
    }
    if (out.length) return { name, tracks: out };
  } catch { /* fall through to reading the page */ }
  const r = await fetch(link, { headers: HEADERS });
  if (!r.ok) throw new HttpError(502, 'Suno did not answer. Try again in a minute.');
  const page = await r.text();
  const name = (page.match(/<title>([^<]*)<\/title>/)?.[1] || '').replace(/\s*\|\s*Suno.*$/i, '');
  const ids = [...new Set([...page.matchAll(new RegExp(`(?:song|clip)[\\\\"/:_ ]+(?:id[\\\\":]+)?(${UUID})`, 'g'))].map((m) => m[1]))].filter((x) => x !== id);
  if (!ids.length) throw new HttpError(404, 'Could not read the songs in that playlist. Make sure the playlist is public.');
  return { name, tracks: ids.map((x) => track({ id: x })) };
}

export async function onRequestGet({ request }) {
  try {
    let link = new URL(request.url).searchParams.get('url') || '';
    if (!/^https:\/\/(www\.)?suno\.(com|ai)\//.test(link)) throw new HttpError(400, 'That is not a Suno link.');
    link = await expand(link);
    const p = link.match(new RegExp(`/(?:playlist|album)/(${UUID})`));
    if (p) return json(await playlist(p[1], link));
    const s = link.match(new RegExp(`/(?:song|embed)/(${UUID})`));
    if (s) return json({ name: '', tracks: await song(s[1]) });
    throw new HttpError(400, 'Use a Suno song, playlist or album link.');
  } catch (err) {
    return fail(err);
  }
}
