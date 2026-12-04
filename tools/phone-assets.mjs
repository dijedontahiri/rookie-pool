import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { phoneBridge } from '../apps/server/phone/bridge.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const font = require.resolve(
  '@fontsource-variable/instrument-sans/files/instrument-sans-latin-standard-normal.woff2',
)

async function phoneAsset(name) {
  if (name === 'font.woff2') return readFile(font)
  if (name !== 'controller.js')
    return readFile(root + 'apps/web/public/handset/' + name)
  const [detectorLicense, fontLicense] = await Promise.all([
    readFile(require.resolve('js-aruco2/LICENSE.txt'), 'utf8'),
    readFile(root + 'node_modules/@fontsource-variable/instrument-sans/LICENSE', 'utf8'),
  ])
  const result = await build({
    entryPoints: [root + 'apps/handset/main.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    target: ['safari16', 'chrome100'],
    minify: true,
    banner: { js: '/*! ' + detectorLicense + '\n' + fontLicense + ' */' },
  })
  return result.outputFiles[0].contents
}

export function handset() {
  function serve(vite) {
    if (!vite.httpServer) return
    const bridge = phoneBridge({
      assets: phoneAsset,
      allowedHost: (req) =>
        /^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '') &&
        req.headers.origin === 'http://' + req.headers.host,
    })
    vite.httpServer.on('upgrade', (req, socket, head) => {
      if (req.url === '/cue/host') bridge.upgrade(req, socket, head)
    })
    vite.httpServer.once('close', () => bridge.close())
  }
  return {
    name: 'local-phone-cue',
    configureServer: serve,
    configurePreviewServer: serve,
    async generateBundle() {
      await Promise.all(
        ['controller.js', 'font.woff2'].map(async (name) => {
          this.emitFile({
            type: 'asset',
            fileName: 'handset/' + name,
            source: await phoneAsset(name),
          })
        }),
      )
    },
  }
}
