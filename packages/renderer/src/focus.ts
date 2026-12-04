import { DepthOfFieldEffect, DepthOfFieldEffectBlurLevel } from '@babylonjs/core/PostProcesses/depthOfFieldEffect'
import { PostProcessRenderPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipeline'
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent'
import '@babylonjs/core/Rendering/depthRendererSceneComponent'
import type { Camera } from '@babylonjs/core/Cameras/camera'
import type { Scene } from '@babylonjs/core/scene'

/** The close lens is focussed in physical metres. The tactical wide and overhead cameras use the deep field. */
export function broadcastFocus(scene: Scene, camera: Camera) {
  const depth=scene.enableDepthRenderer(camera)
  depth.enabled=false
  const effect=new DepthOfFieldEffect(scene,depth.getDepthMap(),DepthOfFieldEffectBlurLevel.Low)
  effect.focalLength=46;effect.lensSize=46;effect.fStop=3.2
  const name='ROOKIE match lens'
  const pipeline=new PostProcessRenderPipeline(scene.getEngine(),name)
  pipeline.addEffect(effect)
  const manager=scene.postProcessRenderPipelineManager
  manager.addPipeline(pipeline)
  let active=false,closed=false
  // On WebGL a cold merge shader can otherwise present an empty paused replay until the next input.
  // Compile the optional optical passes once, with the playable camera detached throughout.
  const ready=(async()=>{
    const deadline=performance.now()+1400
    while(!closed&&!effect._isReady()&&performance.now()<deadline)await new Promise<void>(ok=>setTimeout(ok,20))
  })()
  // Reuse the opaque architecture for the far depth instead of drawing every chair,
  // handrail and leaf twice. At cue height the exact ball, cue, cushion and jaw depths
  // still drive the foreground circle of confusion.
  function fit(){
    const shell=/plaster|parquet|playing cloth|wool rug|arena carpet|concrete floor|acoustic wall|facebrick|opal lamp glass|frosted linear luminaire/
    depth.getDepthMap().renderList=scene.meshes.filter(mesh=>mesh.getTotalVertices()>0&&mesh.material&&
      !mesh.material.needAlphaBlending()&&(!mesh.metadata?.room||shell.test(mesh.material.name)))
  }
  return {ready,fit,get distance(){return active?effect.focusDistance/1000:null},
    set(distance:number|null){
      if(distance!==null)effect.focusDistance=Math.max(180,1000*distance)
      const next=distance!==null&&!closed&&effect._isReady()
      if(next===active)return
      active=next;depth.enabled=next
      if(next)manager.attachCamerasToRenderPipeline(name,camera)
      else manager.detachCamerasFromRenderPipeline(name,camera)
    },
    dispose(){
      closed=true
      if(active)manager.detachCamerasFromRenderPipeline(name,camera)
      manager.removePipeline(name);effect.disposeEffects(camera);pipeline.dispose();scene.disableDepthRenderer(camera)
    },
  }
}
