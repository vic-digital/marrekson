// Local test server for the writing app: serves dist/ and fakes /api against a folder.
// Usage: node dev/server.mjs <vault-folder> [port] [projects-folder]
// Each folder inside projects-folder acts as the repository "local/<folder>" (a project when it has marrekson.md).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const VAULT = path.resolve(process.argv[2] || '.');
const PORT = Number(process.argv[3] || 4322);
const PROJECTS = process.argv[4] ? path.resolve(process.argv[4]) : '';
const DIST = path.resolve('dist');
const ALLOWED = /^((codex|series|books|templates|scrapyard)\/[A-Za-z0-9._\- /]+\.md|marrekson\.md)$/;
const HOME = 'local/home';
const { indexFromDisk } = await import(new URL('../src/lib/vault.mjs', import.meta.url));
const { splitFrontmatter } = await import(new URL('../src/lib/vault-core.mjs', import.meta.url));
const repoDir = (repo) => (!repo || repo === HOME ? VAULT : PROJECTS && /^local\/[\w.-]+$/.test(repo) ? path.join(PROJECTS, repo.slice(6)) : '');
const MEDIA_KEY = /^(projects\/[a-z0-9-]+\/)?images\/[a-z0-9-]+\/[a-z0-9-]+\.(jpg|jpeg|png|webp|gif)$/;
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
}
const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const VAULT = repoDir(req.headers['x-marrekson-project'] || '');
  if (url.pathname.startsWith('/api/') && (!VAULT || !fs.existsSync(VAULT))) return send(res, 404, { error: 'The app cannot reach that repository.' });
  if (url.pathname === '/api/index') return send(res, 200, indexFromDisk(VAULT));
  if (url.pathname === '/api/projects' && req.method === 'GET') {
    const dirs = PROJECTS && fs.existsSync(PROJECTS) ? fs.readdirSync(PROJECTS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `local/${d.name}`) : [];
    const nameOf = (repo) => { const f = path.join(repoDir(repo), 'marrekson.md'); return fs.existsSync(f) ? String(splitFrontmatter(fs.readFileSync(f, 'utf8')).data.name || repo.slice(6)) : null; };
    const projects = [{ repo: HOME, name: nameOf(HOME) || 'home' }, ...dirs.filter(nameOf).map((repo) => ({ repo, name: nameOf(repo) }))];
    return send(res, 200, { current: req.headers['x-marrekson-project'] || HOME, home: HOME, projects, others: dirs.filter((d) => !nameOf(d)) });
  }
  if (url.pathname === '/api/projects' && req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { repo, files } = JSON.parse(raw);
    const dir = repoDir(repo);
    if (!dir || !fs.existsSync(dir)) return send(res, 404, { error: 'The app cannot reach that repository.' });
    if (fs.existsSync(path.join(dir, 'marrekson.md'))) return send(res, 409, { error: 'That repository is already a Marrekson project.' });
    for (const f of files) { if (!ALLOWED.test(f.path)) return send(res, 400, { error: 'bad path' }); fs.mkdirSync(path.dirname(path.join(dir, f.path)), { recursive: true }); fs.writeFileSync(path.join(dir, f.path), f.content); }
    return send(res, 200, { repo });
  }
  if (url.pathname === '/api/tree') {
    const files = walk(VAULT).map((f) => path.relative(VAULT, f).replace(/\\/g, '/')).filter((p) => ALLOWED.test(p))
      .map((p) => { const c = fs.readFileSync(path.join(VAULT, p), 'utf8'); return { path: p, sha: sha(c), size: c.length }; });
    return send(res, 200, { files });
  }
  if (url.pathname === '/api/file' && req.method === 'GET') {
    const p = url.searchParams.get('path');
    if (!ALLOWED.test(p || '')) return send(res, 400, { error: 'bad path' });
    const f = path.join(VAULT, p);
    if (!fs.existsSync(f)) return send(res, 404, { error: 'File not found.' });
    const c = fs.readFileSync(f, 'utf8');
    return send(res, 200, { path: p, sha: sha(c), content: c });
  }
  if (url.pathname === '/api/file' && req.method === 'PUT') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { path: p, content, sha: base } = JSON.parse(raw);
    if (!ALLOWED.test(p || '')) return send(res, 400, { error: 'bad path' });
    const f = path.join(VAULT, p);
    const exists = fs.existsSync(f);
    if (exists && !base) return send(res, 409, { error: 'A file with that name already exists.' });
    if (exists && sha(fs.readFileSync(f, 'utf8')) !== base) return send(res, 409, { error: 'This file changed somewhere else since you opened it.' });
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
    return send(res, 200, { path: p, sha: sha(content) });
  }
  if (url.pathname === '/api/batch' && req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { files } = JSON.parse(raw);
    for (const f of files) {
      if (!ALLOWED.test(f.path || '')) return send(res, 400, { error: 'bad path' });
      const full = path.join(VAULT, f.path);
      const exists = fs.existsSync(full);
      if (f.sha && exists && sha(fs.readFileSync(full, 'utf8')) !== f.sha) return send(res, 409, { error: `${f.path} changed somewhere else since you opened it.` });
      if (!f.sha && exists && !f.delete) return send(res, 409, { error: `A file named ${f.path} already exists.` });
    }
    const out = [];
    for (const f of files) {
      const full = path.join(VAULT, f.path);
      if (f.delete) { fs.rmSync(full, { force: true }); out.push({ path: f.path, sha: null }); continue; }
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, f.content);
      out.push({ path: f.path, sha: sha(f.content) });
    }
    return send(res, 200, { files: out });
  }
  if (url.pathname === '/api/media' && req.method === 'PUT') {
    const VAULT = repoDir(HOME); // one picture store for every project, like the R2 bucket
    const key = url.searchParams.get('key') || '';
    if (!MEDIA_KEY.test(key)) return send(res, 400, { error: 'bad key' });
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const f = path.join(VAULT, '_media', key);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, Buffer.concat(chunks));
    return send(res, 200, { key });
  }
  if (url.pathname === '/api/suno') {
    // Fake Suno: a playlist link gives three songs.
    const link = url.searchParams.get('url') || '';
    const ids = /playlist/.test(link) ? ['a1', 'b2', 'c3'] : [(link.match(/song\/([\w-]+)/) || [])[1] || 'x'];
    return send(res, 200, { name: /playlist/.test(link) ? 'Test playlist' : '', tracks: ids.map((id, i) => ({ id, title: `Song ${i + 1} (${id})`, image: '' })) });
  }
  if (url.pathname.startsWith('/media/')) {
    const VAULT = repoDir(HOME);
    const f = path.join(VAULT, '_media', decodeURIComponent(url.pathname.slice(7)));
    if (!f.startsWith(path.join(VAULT, '_media')) || !fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': f.endsWith('.png') ? 'image/png' : f.endsWith('.mp3') ? 'audio/mpeg' : 'image/jpeg' });
    return fs.createReadStream(f).pipe(res);
  }
  let p = path.join(DIST, decodeURIComponent(url.pathname));
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(PORT, () => console.log(`writer test server on http://localhost:${PORT}, vault ${VAULT}${PROJECTS ? `, projects in ${PROJECTS}` : ''}`));
