import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { Scene } from '@babylonjs/core/scene'
import { TABLES, type Sport } from '../../domain'
import type { Region } from '../../rules/model'
import { ribbons, type XYZ } from './ribbons'

/** The ghost and baulk marks are presentation only. The game validates the proposed centre on commit. */
export function placementGuide(scene: Scene) {
  const ink=new StandardMaterial('placement boundary ink',scene)
  ink.disableLighting=true;ink.emissiveColor=Color3.White();ink.backFaceCulling=false;ink.disableDepthWrite=true
  ink.transparencyMode=StandardMaterial.MATERIAL_ALPHABLEND
  const line=ribbons(scene,'ball in hand boundary',ink,72)
  const glass=new StandardMaterial('ball in hand preview',scene)
  glass.alpha=.57;glass.specularPower=74;glass.specularColor=new Color3(.75,.77,.72)
  const ghost=CreateSphere('placement preview',{diameter:2,segments:24},scene)
  ghost.material=glass;ghost.isPickable=false;ghost.setEnabled(false)
  const clear=Color3.FromHexString('#e7ecd6'),blocked=Color3.FromHexString('#e7957f')
  let radius=.028575, visible=false
  return {
    region(sport:Sport,region:Region|null){
      visible=region!==null;ghost.setEnabled(false);line.begin()
      const t=TABLES[sport];radius=t.radius
      ghost.scaling.setAll(radius)
      function segment(x:number,y:number,xx:number,yy:number){
        const d=Math.hypot(xx-x,yy-y),size=.0018
        const n:XYZ=[(yy-y)/d*size,(x-xx)/d*size,0]
        line.strip([x,y,.002],[xx,yy,.002],n,n,[.94,.81,.55],.85)
      }
      if(region==='kitchen') segment(-t.width/2,-t.length/4,t.width/2,-t.length/4)
      if(region==='D'){
        const baulk=-t.length/2+.737
        segment(-.292,baulk,.292,baulk)
        for(let i=0;i<56;i++){
          const a=i*Math.PI/56,b=(i+1)*Math.PI/56
          segment(.292*Math.cos(a),baulk-.292*Math.sin(a),.292*Math.cos(b),baulk-.292*Math.sin(b))
        }
      }
      line.finish()
    },
    preview(at:{x:number;y:number}|null,valid:boolean){
      ghost.setEnabled(visible&&!!at)
      if(visible&&at){
        ghost.position.set(at.x,radius+.001,-at.y)
        glass.diffuseColor.copyFrom(valid?clear:blocked)
        glass.emissiveColor.copyFrom(glass.diffuseColor).scaleInPlace(.23)
      }
    },
    dispose(){line.dispose();ghost.dispose();glass.dispose();ink.dispose()},
  }
}
