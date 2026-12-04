import { build } from 'esbuild'
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.argv[2]
if (!root || !path.isAbsolute(root)) throw Error('Expected native staging directory')
const buildOne = (entry, outfile) =>
  build({
    entryPoints: [entry],
    outfile: path.join(root, outfile),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: ['pg-native', 'bufferutil', 'utf-8-validate'],
    banner: {
      js: "import {createRequire as makeNodeRequire} from 'node:module';const require=makeNodeRequire(import.meta.url);",
    },
    legalComments: 'eof',
    logLevel: 'warning',
  })
await buildOne('apps/server/phone/native.mjs','apps/server/phone/native.mjs')
await buildOne('apps/server/native.mjs', 'apps/server/native.mjs')
await buildOne('packages/physics/node-worker.mjs', 'packages/physics/node-worker.mjs')
await mkdir(path.join(root, 'packages/rules'), { recursive: true })
for (const name of ['model.ts', 'pool.ts', 'snooker.ts', 'geometry.ts', 'index.ts','club.ts','snooker-frame.ts'])
  await copyFile('packages/rules/' + name, path.join(root, 'packages/rules', name))
await copyFile(
  'packages/physics/rookie-billiards.wasm',
  path.join(root, 'packages/physics/rookie-billiards.wasm'),
)
await copyFile('packages/physics/legacy-grounded.wasm',path.join(root,'packages/physics/legacy-grounded.wasm'))
// Include the dependency notices from the installed server distribution.
import { createRequire } from 'node:module'
const resolveServer = createRequire(new URL('../apps/server/package.json', import.meta.url))
const seen = new Set(),
  licenses = []
async function notices(name, from) {
  const res = createRequire(from),
    entry = res.resolve(name)
  let dir = path.dirname(entry),
    pkg
  while (dir !== path.dirname(dir)) {
    try {
      pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
      if (pkg.name === name) break
    } catch {}
    dir = path.dirname(dir)
  }
  if (!pkg || seen.has(pkg.name)) return
  seen.add(pkg.name)
  for (const file of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING', 'license']) {
    try {
      licenses.push(
        pkg.name + ' ' + pkg.version + '\n' + (await readFile(path.join(dir, file), 'utf8')),
      )
      break
    } catch {}
  }
  for (const child of Object.keys(pkg.dependencies ?? {}))
    await notices(child, path.join(dir, 'package.json'))
}
for (const name of ['pg', 'ws']) await notices(name, resolveServer.resolve(name))
await writeFile(path.join(root, 'NOTICE.txt'), licenses.join('\n\n'))
