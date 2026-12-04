import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Remove the source dye in linear light. The wool's photographed fibre variation is shared
// by both disciplines; dye and the direction of brushing belong to the individual cut.
const source = process.argv[2]
if (createHash('md5').update(readFileSync(source)).digest('hex') !== '4b9ff6f1c315df49e04b24ea5ad73975')
  throw Error('Expected the 1K Poly Haven Caban diffuse photograph')
const size = 768
const pixels = execFileSync('ffmpeg', ['-v','error','-i',source,'-vf',`scale=${size}:${size}:flags=lanczos`,
  '-pix_fmt','rgb24','-f','rawvideo','-'], {maxBuffer:4*size*size})
const intensity = Array.from({length:256},(_,c)=>c<=10?c/3294.6:((c/255+.055)/1.055)**2.4)
const yarn = new Float32Array(size*size)
let mean = 0
for(let i=0;i<yarn.length;i++){
  yarn[i]=.2126*intensity[pixels[3*i]]+.7152*intensity[pixels[3*i+1]]+.0722*intensity[pixels[3*i+2]]
  mean+=yarn[i]/yarn.length
}
const rgb = Buffer.alloc(size*size*3)
for(let i=0;i<yarn.length;i++){
  const thread = Math.min(1.40, Math.max(.54, yarn[i]/mean))
  const tone = Math.round(255*(1.055*(.68*thread)**(1/2.4)-.055))
  rgb.fill(tone,3*i,3*i+3)
}
const output=fileURLToPath(new URL('../assets/worsted-wool.webp',import.meta.url))
execFileSync('cwebp',['-quiet','-q','90','-m','6','-o',output,'--','-'],{
  input:Buffer.concat([Buffer.from(`P6\n${size} ${size}\n255\n`),rgb]),
})
