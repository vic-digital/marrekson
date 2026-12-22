// Last step of `npm run build:demo`: keeps only the writing app in dist/. The codex site and its index are
// built from this repository's own files, so they never belong in a public demo.
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.resolve('dist');
const KEEP = new Set(['_astro', 'brand', 'favicon.ico', 'writer.css', 'write']);

for (const name of fs.readdirSync(DIST)) if (!KEEP.has(name)) fs.rmSync(path.join(DIST, name), { recursive: true });

fs.writeFileSync(path.join(DIST, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Marrekson</title><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=/write/"><a href="/write/">Open Marrekson</a>\n');
// Cloudflare picks up functions/ from the repository. The demo needs none of them, so no real address reaches one.
fs.writeFileSync(path.join(DIST, '_routes.json'), `${JSON.stringify({ version: 1, include: ['/no-functions-in-the-demo'], exclude: [] })}\n`);
console.log(`Demo ready: ${fs.readdirSync(DIST).join(', ')}`);
