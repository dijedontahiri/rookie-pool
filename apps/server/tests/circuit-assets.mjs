import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {webAssets} from '../web-assets.mjs'

test('a direct trophy-film request finds the new local release before a document navigation',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'rookie-cup-files-'))
  try{
    const write=(id,entries)=>writeFile(path.join(dir,'offline.json'),JSON.stringify({id,entries:entries.map(url=>({url}))}))
    await write('a'.repeat(16),['index.html'])
    const assets=webAssets(dir);await assets.refresh()
    await write('b'.repeat(16),['index.html','circuit/osaka-reveal.mp4'])
    assert.equal(await assets.has('/circuit/osaka-reveal.mp4'),true)
    assert.equal(await assets.has('/circuit/unlisted.mp4'),false)
  }finally{await rm(dir,{force:true,recursive:true})}
})
