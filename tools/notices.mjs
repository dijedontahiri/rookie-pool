import { readFile, writeFile } from 'node:fs/promises'
const libs=[['@babylonjs/core','license.md','NOTICE.md'],['@babylonjs/loaders','license.md'],['@fontsource-variable/instrument-sans','LICENSE'],['@fontsource/barlow-condensed','LICENSE'],['react','LICENSE'],['react-dom','LICENSE'],['earcut','LICENSE'],['lucide-react','LICENSE'],['js-aruco2','LICENSE.txt']]
const text=[]
libs.push(['@noble/hashes','LICENSE'])
for(const [name,...licenses] of libs){
  const folder=new URL('../node_modules/'+name+'/',import.meta.url)
  const {version}=JSON.parse(await readFile(new URL('package.json',folder),'utf8'))
  text.push(name+' '+version)
  for(const license of licenses)text.push(await readFile(new URL(license,folder),'utf8'))
}
text.push('flag-icons 7.6.0 · country and region flag artwork',await readFile(new URL('../packages/club/FLAG_LICENSE.txt',import.meta.url),'utf8'))
text.push('qrcode-generator 2.0.4', await readFile(new URL('../packages/phone/QR_LICENSE.txt',import.meta.url),'utf8'))
text.push(await readFile(new URL('../packages/renderer/AREA_LIGHT_LICENSE.txt',import.meta.url),'utf8'))
text.push('Venue textures and furnishings include CC0 assets from Poly Haven. Asset and artist credits follow.')
for(const item of JSON.parse(await readFile(new URL('../packages/renderer/authoring/venue-props.json',import.meta.url),'utf8')))text.push([item.title??item.asset??item.name,item.author??item.authors,item.sourceUrl??item.source??item.url,item.licenseUrl].filter(Boolean).join(' — '))
const surfaces=JSON.parse(await readFile(new URL('../packages/renderer/authoring/venue-surfaces.json',import.meta.url),'utf8'))
for(const source of [...surfaces.materials,surfaces.foundryExterior]){
  text.push([source.asset??'Overcast Industrial Courtyard',Object.keys(source.authors).join(', '),source.source,surfaces.licence].join(' — '))
}
const finishes=JSON.parse(await readFile(new URL('../packages/renderer/assets-manifest.json',import.meta.url),'utf8'))
const noted=new Set()
for(const material of finishes.shipped){
  if(!material.sourceFile||noted.has(material.source)||!material.source?.startsWith('https://'))continue
  noted.add(material.source)
  text.push([material.source,material.license,material.licenseUrl].filter(Boolean).join(' — '))
}
text.push('Rookie Pool code and original effects', await readFile(new URL('../LICENSE', import.meta.url), 'utf8'))
text.push('Match commentary rendered using Flite 2.2 and the CMU US AWB voice.', await readFile(new URL('../packages/audio/FLITE_LICENSE.txt', import.meta.url), 'utf8'))
await writeFile(new URL('../apps/web/public/NOTICE.txt',import.meta.url),text.join('\n\n').replace(/\r\n/g,'\n').replace(/[ \t]+$/gm,''))
