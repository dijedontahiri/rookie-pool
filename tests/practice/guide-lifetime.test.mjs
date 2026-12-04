import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const bundle=await build({stdin:{resolveDir:fileURLToPath(new URL('../../',import.meta.url)),contents:`
  export {NullEngine} from '@babylonjs/core/Engines/nullEngine'
  export {Scene} from '@babylonjs/core/scene'
  export {buildGuide} from './packages/renderer/src/guide.ts'
`},bundle:true,platform:'node',format:'esm',write:false,logLevel:'error',
  define:{'import.meta.url':JSON.stringify(new URL('../../packages/renderer/src/guide.ts',import.meta.url).href)}})
const {NullEngine,Scene,buildGuide}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

test('one physical destination ring belongs to the guide, survives hidden drills and releases its GPU material on teardown',()=>{
  const engine=new NullEngine(),scene=new Scene(engine),guide=buildGuide(scene,()=>{})
  try{
    const ring=()=>scene.getMeshByName('training destination')
    guide.setZone(null);assert.equal(ring(),null)
    guide.setZone({x:0,y:0,radius:1})
    const first=ring(),material=first.material,geometry=first.geometry
    assert.equal(first.position.y,.00115)
    for(const zone of [{x:.41,y:-.34,radius:.09},{x:-.16,y:.6,radius:.17}]){
      guide.setZone(zone);guide.setZone({...zone})
      assert.equal(ring(),first);assert.equal(ring().geometry,geometry);assert.equal(ring().material,material)
      assert.deepEqual(first.position.asArray(),[zone.x,.00115,-zone.y]);assert.deepEqual(first.scaling.asArray(),[zone.radius,1,zone.radius])
      guide.setZone(null);assert.equal(first.isEnabled(),false)
      guide.setZone(zone);assert.equal(first.isEnabled(),true)
    }
    guide.dispose();assert.equal(first.isDisposed(),true);assert.equal(ring(),null)
    assert.equal(scene.materials.includes(material),false);assert.equal(scene.geometries.includes(geometry),false)
  }finally{scene.dispose();engine.dispose()}
})
