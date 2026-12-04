import {WebGPUEngine} from '@babylonjs/core/Engines/webgpuEngine'
import type {IPipelineContext} from '@babylonjs/core/Engines/IPipelineContext'
import {WebGPUCacheBindGroups} from '@babylonjs/core/Engines/WebGPU/webgpuCacheBindGroups'
import {WebGPUCacheRenderPipelineTree} from '@babylonjs/core/Engines/WebGPU/webgpuCacheRenderPipelineTree'

export class TableWebGPUEngine extends WebGPUEngine {
  override _deletePipelineContext(context:IPipelineContext){
    super._deletePipelineContext(context)
    // In Babylon 9.37.1 the inherited path only disposes contexts in the GL
    // shader cache. A WebGPU context owns the uniform buffer for its loose uniforms.
    context?.dispose()
  }

  retireBindings(retiring:'venue'|'match'){
    // Both Babylon tries retain native handles by resource ID, even after the
    // venue owning those buffers, textures and shaders has been removed.
    WebGPUCacheBindGroups.ResetCache()
    if(retiring==='match')return
    WebGPUCacheRenderPipelineTree.ResetCache()
    // The tree drops its cached path, but 9.37.1's reset does not rewind the
    // dirty index. Changing the first key makes the next draw start at its root.
    // reset() restores the default 0xff read mask before any commands are encoded.
    this._cacheRenderPipeline.setStencilReadMask(0)
    this._cacheRenderPipeline.reset()
    this.wipeCaches(true)
  }
}
