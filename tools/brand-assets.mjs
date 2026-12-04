import { readFile, writeFile } from 'node:fs/promises'
import { makerPath, makerBall, wordLetters, wordHeight, wordWidth, editionDigits } from '../packages/domain/brand-art.ts'

const dir = new URL('../apps/web/public/', import.meta.url)
const glyph = `<path d="${makerPath}"/><circle cx="${makerBall.x}" cy="${makerBall.y}" r="${makerBall.radius}"/>`
const word = wordLetters.map(([x,d]) => `<path transform="translate(${x} 0)" fill-rule="evenodd" d="${d}"/>`).join('')
const svg = (box,content) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${content}</svg>\n`
const art = {
  'mark.svg': svg('0 0 92 92', `<g fill="white">${glyph}</g>`),
  'wordmark.svg': svg(`0 0 ${wordWidth} ${wordHeight}`, `<g fill="#f7f7ef">${word}</g>`),
  'rookie27.svg': svg('0 0 354 51', `<g fill="#f7f7ef">${word}</g><path d="${editionDigits}" fill="#cbf46d"/>`),
  'club.svg': svg('0 0 112 112', `<rect x="2" y="2" width="108" height="108" rx="24" fill="#121a1a"/><g transform="translate(9 8)" fill="#cbf46d">${glyph}</g>`),
}
art['handset/badge.svg']=art['club.svg']
for (const [name, content] of Object.entries(art)) {
  const file = new URL(name,dir)
  if (process.argv.includes('--check')) {
    if (await readFile(file,'utf8') !== content) throw Error('Stale identity artwork: '+name)
  } else await writeFile(file,content)
}
// The phone's isolated Wi-Fi origin serves one document and has its own asset allowlist.
const phoneFile=new URL('handset/index.html',dir)
const handset=await readFile(phoneFile,'utf8')
const lockup=art['rookie27.svg'].trim().replace('<svg ','<svg class="brand" role="img" aria-label="ROOKIE27" ')
const marker=/<!-- rookie-wordmark -->[\s\S]*?<!-- \/rookie-wordmark -->/
if(!marker.test(handset))throw Error('Missing handset wordmark')
const finished=handset.replace(marker,'<!-- rookie-wordmark -->'+lockup+'<!-- /rookie-wordmark -->')
if(process.argv.includes('--check')){
  if(finished!==handset)throw Error('Stale handset wordmark')
}else await writeFile(phoneFile,finished)
