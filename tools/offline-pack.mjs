import { readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = process.argv[2] ? path.resolve(process.argv[2]) : fileURLToPath(new URL('../apps/web/dist/', import.meta.url))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
async function walk(relative = '') {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true })
  return (await Promise.all(entries.map(e => {
    const name = path.posix.join(relative, e.name)
    return e.isDirectory() ? walk(name) : name
  }))).flat()
}
const entries = []
const indexPath=path.join(root,'index.html')
const shell=(await readFile(indexPath,'utf8')).replace(/<meta name="rookie-build" content="[a-f0-9]{16}">/g,'')
for (const url of (await walk()).sort()) {
  if (['sw.js','offline.json','_headers'].includes(url)) continue
  const bytes = url==='index.html'?Buffer.from(shell):await readFile(path.join(root,url))
  entries.push({url,size:bytes.length,hash:hash(bytes)})
}
// The release fingerprint covers the unstamped shell, avoiding a circular dependency on its own hash.
const id=hash(JSON.stringify(entries)).slice(0,16)
const stamped=Buffer.from(shell.replace('</head>',`<meta name="rookie-build" content="${id}"></head>`))
await writeFile(indexPath,stamped)
Object.assign(entries.find(e=>e.url==='index.html'),{size:stamped.length,hash:hash(stamped)})
const manifest={id,size:entries.reduce((n,e)=>n+e.size,0),entries}
const encoded=JSON.stringify(manifest)
await writeFile(path.join(root,'offline.json'),encoded)
const template=await readFile(new URL('./worker.template.js',import.meta.url),'utf8')
await writeFile(path.join(root,'sw.js'),template.replace('"__BUILD_ID__"',JSON.stringify(id)).replace('"__MANIFEST_HASH__"',JSON.stringify(hash(encoded))))
console.log('Offline pack',id,entries.length,'resources,',manifest.size,'bytes')
