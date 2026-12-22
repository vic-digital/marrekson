// Reads a GitHub tarball (gzip + tar) into a Map of path -> text, keeping only the files `keep` wants.
// GitHub puts every file under one top folder ("owner-repo-sha/"); that folder is dropped from the paths.
export async function readTarball(response, keep) {
  const gz = new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
  const buf = new Uint8Array(await gz.arrayBuffer());
  const text = new TextDecoder();
  const str = (a, b) => { let end = a; while (end < b && buf[end] !== 0) end++; return text.decode(buf.subarray(a, end)); };
  const files = new Map();
  let longName = '';
  for (let off = 0; off + 512 <= buf.length;) {
    if (buf[off] === 0) break; // two empty blocks end the archive
    const size = parseInt(str(off + 124, off + 136).trim() || '0', 8);
    const type = String.fromCharCode(buf[off + 156] || 48);
    const prefix = str(off + 345, off + 500);
    let name = longName || (prefix ? `${prefix}/${str(off, off + 100)}` : str(off, off + 100));
    longName = '';
    const body = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { // pax header: the next file's long path
      const m = text.decode(body).match(/\d+ path=([^\n]*)\n/);
      if (m) longName = m[1];
      continue;
    }
    if (type === 'L') { longName = text.decode(body).replace(/\0+$/, ''); continue; }
    if (type !== '0' && type !== '\0') continue;
    name = name.split('/').slice(1).join('/');
    if (name && keep(name)) files.set(name, text.decode(body));
  }
  return files;
}
