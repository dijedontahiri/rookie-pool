import { chromium } from 'playwright-core'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
const src = process.argv[2]
if (!src) throw Error('Supply the extracted flag-icons 7.6.0 directory')
const pack = JSON.parse(await readFile(path.join(src, 'package.json'), 'utf8'))
if (pack.version !== '7.6.0') throw Error('Use flag-icons 7.6.0')
const countries = JSON.parse(await readFile(path.join(src, 'country.json'), 'utf8'))
  .filter((c) => c.iso || c.code.startsWith('gb-') || c.code === 'xk')
  .sort((a, b) => a.code.localeCompare(b.code, 'en'))
const images = await Promise.all(
  countries.map(
    async (c) =>
      'data:image/svg+xml;base64,' +
      (await readFile(path.join(src, c.flag_4x3))).toString('base64'),
  ),
)
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  const url = await page.evaluate(async (urls) => {
    const atlas = document.createElement('canvas')
    atlas.width = 16 * 64
    atlas.height = Math.ceil(urls.length / 16) * 48
    const c = atlas.getContext('2d')
    await Promise.all(
      urls.map(async (src, i) => {
        const img = new Image()
        img.src = src
        await img.decode()
        c.drawImage(img, (i % 16) * 64, Math.floor(i / 16) * 48, 64, 48)
      }),
    )
    return atlas.toDataURL('image/png')
  }, images)
  await writeFile('apps/web/public/circuit/flags.png', Buffer.from(url.split(',')[1], 'base64'))
  await writeFile(
    'packages/club/countries.json',
    JSON.stringify(countries.map((c) => c.code)) + '\n',
  )
  await writeFile('packages/club/FLAG_LICENSE.txt', await readFile(path.join(src, 'LICENSE')))
} finally {
  await browser.close()
}
