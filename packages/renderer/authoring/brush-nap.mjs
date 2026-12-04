import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Lay the photographed, undyed wool fibres down the table. All taps wrap so neither
// colour nor slope develops a seam when cut for the slate or folded round a jaw.
const asset = (name) => fileURLToPath(new URL('../assets/' + name, import.meta.url))
const n = 512
const yarn = execFileSync('ffmpeg', ['-v','error','-i',asset('worsted-wool.webp'),'-vf',
  'scale=512:512:flags=lanczos','-pix_fmt','gray','-f','rawvideo','-'])
const height = new Float32Array(n*n)
const dye = Buffer.alloc(n*n*3), normal = Buffer.alloc(n*n*3)
const index = (x,y) => (y & (n-1))*n + (x & (n-1))
const wave = t => Math.sin(t*Math.PI*2/n)
for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
  const bend = Math.round(1.7*wave(x+2*y)+1.3*wave(3*x-y))
  let thread = 0
  for (let tap=0;tap<12;tap++)
    thread += (12-tap)*yarn[index(x-tap,y+bend)]/78
  height[index(x,y)] = thread*.84 + yarn[index(x,y)]*.16
}
for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
  const i = index(x,y), h = height[i]
  // Low-frequency dressing marks vary across the nap; individual threads resolve at cue height.
  const dressed = .42*wave(y+3*wave(x)*8) + .22*wave(3*y+x+.5*wave(2*x)*42)
  dye.fill(Math.max(0,Math.min(255,211+(h-215)*1.88+1.5*dressed)),i*3,i*3+3)
  const du=(height[index(x+1,y)]-height[index(x-1,y)])*.027-.055
  const dv=(height[index(x,y+1)]-height[index(x,y-1)])*.036
  const length=Math.hypot(du,dv,1)
  normal[i*3]=Math.round(127.5*(1-du/length))
  normal[i*3+1]=Math.round(127.5*(1-dv/length))
  normal[i*3+2]=Math.round(127.5*(1+1/length))
}
for (const [name,data] of [['championship-nap',dye],['championship-nap-normal',normal]])
  execFileSync('cwebp',['-quiet','-q','94','-m','6','-o',asset(name+'.webp'),'--','-'],{
    input:Buffer.concat([Buffer.from(`P6\n${n} ${n}\n255\n`),data]),
  })
