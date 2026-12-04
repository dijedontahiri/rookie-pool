import { ShaderStore } from '@babylonjs/core/Engines/shaderStore'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import { PostProcess } from '@babylonjs/core/PostProcesses/postProcess'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { Matrix,Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import type { Scene } from '@babylonjs/core/scene'
import type { Ball,ShotTrace } from '../../domain'
import { trackPosition } from '../../physics/sample'
import { world } from './geometry'
import {inReceiver} from './pocket-receiver'

export type Exposure={trace:ShotTrace;seconds:number;rate:number;live?:boolean}
const capacity=22
const name='matchShutter'
const glsl=`
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform vec2 film;
uniform int count;
uniform vec4 subjects[22];
uniform vec4 paths[22];
void main(){
  vec4 color=texture2D(textureSampler,vUV);
  vec2 pixel=vUV*film;
  for(int i=0;i<22;i++){
    if(i>=count)break;
    vec4 s=subjects[i]; vec2 travel=paths[i].xy;
    vec2 delta=pixel-s.xy;
    if(any(greaterThan(abs(delta),s.zw+.5*abs(travel)+vec2(1.))))continue;
    if(length(delta/s.zw)>1.+.5*length(travel/s.zw))continue;
    vec3 integral=vec3(0.);
    for(int j=0;j<9;j++){
      float phase=(float(j)-4.)/8.;
      integral+=texture2D(textureSampler,vUV+phase*travel/film).rgb;
    }
    color.rgb=integral/9.;break;
  }
  gl_FragColor=color;
}`
const wgsl=`
varying vUV:vec2f;
var textureSamplerSampler:sampler;
var textureSampler:texture_2d<f32>;
uniform film:vec2f;
uniform count:i32;
uniform subjects:array<vec4f,22>;
uniform paths:array<vec4f,22>;
@fragment
fn main(input:FragmentInputs)->FragmentOutputs{
  var color=textureSampleLevel(textureSampler,textureSamplerSampler,input.vUV,0.);
  let pixel=input.vUV*uniforms.film;
  for(var i=0;i<22;i++){
    if(i>=uniforms.count){break;}
    let s=uniforms.subjects[i]; let travel=uniforms.paths[i].xy;
    let delta=pixel-s.xy;
    if(any(abs(delta)>s.zw+.5*abs(travel)+vec2f(1.))){continue;}
    if(length(delta/s.zw)>1.+.5*length(travel/s.zw)){continue;}
    var integral=vec3f(0.);
    for(var j=0;j<9;j++){
      let phase=(f32(j)-4.)/8.;
      integral+=textureSampleLevel(textureSampler,textureSamplerSampler,input.vUV+phase*travel/uniforms.film,0.).rgb;
    }
    color=vec4f(integral/9.,color.a);break;
  }
  fragmentOutputs.color=color;
}`
ShaderStore.ShadersStore[name+'PixelShader']=glsl
ShaderStore.ShadersStoreWGSL[name+'PixelShader']=wgsl

/** Nine taps across a 1/160 second exposure. The optical path is projected with the current
 * camera for both endpoints, so camera cuts cannot create a false ball velocity. */
export function createShutter(scene:Scene,camera:FreeCamera){
  const engine=scene.getEngine()
  const pass=new PostProcess('Ball shutter',name,{
    engine,size:1,samplingMode:Texture.BILINEAR_SAMPLINGMODE,uniforms:['film','count','subjects','paths'],
    shaderLanguage:engine.isWebGPU?ShaderLanguage.WGSL:ShaderLanguage.GLSL
  })
  pass.samples=Math.min(4,engine.getCaps().maxMSAASamples)
  const subjects=new Float32Array(capacity*4),paths=new Float32Array(capacity*4)
  let count=0,longest=0,attached=false
  pass.onApply=effect=>{
    effect.setFloat2('film',engine.getRenderWidth(true),engine.getRenderHeight(true))
    effect.setInt('count',count);effect.setFloatArray4('subjects',subjects);effect.setFloatArray4('paths',paths)
  }
  function attach(next:boolean){
    if(next===attached)return
    if(next)camera.attachPostProcess(pass)
    else camera.detachPostProcess(pass)
    attached=next
  }
  function update(balls:readonly Ball[],radius:number,exposure:Exposure|null,enabled:boolean){
    count=0;longest=0
    const ready=enabled&&pass.isReady();
    if(exposure&&ready){
      const {trace,seconds,rate}=exposure
      const open=Math.max(0,seconds-Math.min(1,rate)/160)
      const width=engine.getRenderWidth(true),height=engine.getRenderHeight(true)
      const viewport=camera.viewport.toGlobal(width,height)
      const matrix=camera.getTransformationMatrix()
      const project=(p:Vector3)=>Vector3.Project(p,Matrix.IdentityReadOnly,matrix,viewport)
      for(let i=0;i<trace.frames.length&&count<capacity;i++){
        const ball=balls[i],track=trace.frames[i]
        if(!ball||ball.id!==track.id||ball.pocketed||(ball.z??0)<-.001)continue
        const earlier=trackPosition(track,open)
        if(Math.hypot(earlier.x-ball.x,earlier.y-ball.y,earlier.z-(ball.z??radius))<.00020)continue
        const height=ball.z??radius
        const now=height<radius?inReceiver(trace.sport,ball.x,ball.y,height):ball
        const past=earlier.z<radius?inReceiver(trace.sport,earlier.x,earlier.y,earlier.z):earlier
        const centre=world(now.x,now.y,height),pixel=project(centre)
        if(pixel.z<0||pixel.z>=1)continue
        const before=project(world(past.x,past.y,earlier.z))
        const dx=pixel.x-before.x,dy=before.y-pixel.y,travel=Math.hypot(dx,dy)
        if(travel<.70)continue
        const right=camera.getDirection(Vector3.Right()).scale(radius)
        const disc=Math.max(1,Vector3.Distance(pixel,project(centre.add(right))))
        const limit=Math.min(1,Math.min(24,disc*.9)/travel),j=count*4
        subjects.set([pixel.x,height-pixel.y,disc,disc],j)
        paths.set([dx*limit,dy*limit,0,0],j)
        longest=Math.max(longest,travel*limit);count++
      }
    }
    // Retaining the same multisample resolve also on the sharp frame prevents rail edges
    // changing at impact. A resting scene schedules no frames.
    attach(ready)
  }
  return {update,read:()=>({balls:count,pixels:longest}),dispose(){attach(false);pass.dispose()}}
}
