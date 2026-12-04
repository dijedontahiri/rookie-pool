#!/bin/sh
set -eu
cd "$(dirname "$0")"
cargo build --locked --release --target wasm32-unknown-unknown
candidate="${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/rookie_billiards.wasm"
node --input-type=module - "$candidate" <<'NODE'
import {createHash, randomUUID} from 'node:crypto'
import {readFile, writeFile, rename, rm} from 'node:fs/promises'
import {PHYSICS_HASH} from '../physics/pins.ts'

const target = '../physics/rookie-billiards.wasm'
const candidate = await readFile(process.argv[2])
const digest = createHash('sha256').update(candidate).digest('hex')
if (digest !== PHYSICS_HASH) throw Error('Built physics differs from the pinned artifact: '+digest)
const current = await readFile(target).catch(error => {
  if (error.code !== 'ENOENT') throw error
})
if (!current?.equals(candidate)) {
  const temp = target+'.'+randomUUID()+'.tmp'
  try {
    await writeFile(temp,candidate,{flag:'wx'})
    await rename(temp,target)
  } finally { await rm(temp,{force:true}) }
}
console.log(digest)
NODE
