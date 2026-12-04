import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { once } from 'node:events'

export async function releaseFixture(root) {
  const hash = (data) => createHash('sha256').update(data).digest('hex')
  const original = JSON.parse(await readFile(join(root, 'offline.json'), 'utf8'))
  const first = new Map(
    await Promise.all(
      [...original.entries.map((e) => e.url), 'offline.json', 'sw.js'].map(async (file) => [
        file,
        await readFile(join(root, file)),
      ]),
    ),
  )
  // Stage a second deployment with changed bytes at one stable URL, keeping the physics/game bundle identical.
  function edition(label) {
    const files = new Map(first),
      manifest = structuredClone(original)
    files.set(
      'club.svg',
      Buffer.from(first.get('club.svg').toString() + `<!-- recovery test ${label} edition -->`),
    )
    const signature = (key) => ({ hash: hash(files.get(key)), size: files.get(key).length })
    Object.assign(
      manifest.entries.find((e) => e.url === 'club.svg'),
      signature('club.svg'),
    )
    manifest.id = hash(JSON.stringify(manifest.entries)).slice(0, 16)
    files.set(
      'index.html',
      Buffer.from(first.get('index.html').toString().replace(original.id, manifest.id)),
    )
    Object.assign(
      manifest.entries.find((e) => e.url === 'index.html'),
      signature('index.html'),
    )
    manifest.size = manifest.entries.reduce((total, e) => total + e.size, 0)
    files.set('offline.json', Buffer.from(JSON.stringify(manifest)))
    files.set(
      'sw.js',
      Buffer.from(
        first
          .get('sw.js')
          .toString()
          .replace(original.id, manifest.id)
          .replace(hash(first.get('offline.json')), hash(files.get('offline.json'))),
      ),
    )
    return { files, manifest }
  }
  let release = first,
    failAsset = ''
  const types = {
    '.wasm': 'application/wasm',
    '.js': 'text/javascript',
    '.html': 'text/html',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.ogg': 'audio/ogg',
    '.woff2': 'font/woff2',
    '.webp': 'image/webp',
  }
  const server = createServer((req, res) => {
    const key = new URL(req.url, 'http://localhost/').pathname.slice(1) || 'index.html',
      bytes = release.get(key)
    if (failAsset === key || !bytes) {
      res.writeHead(bytes ? 503 : 404)
      res.end()
      return
    }
    res.writeHead(200, {
      'Content-Type': types[extname(key)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    })
    res.end(bytes)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    original,
    edition,
    base,
    set release(files) {
      release = files
    },
    set fail(file) {
      failAsset = file
    },
    async close() {
      server.closeAllConnections()
      await new Promise((ok) => server.close(ok))
    },
  }
}
