import type {VenueId} from '../../domain/club-room';
import {ambientBounce,receiveBounce} from './bounce';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import {surfaceResponse,tiledMap} from './surfaces';
import { reflections } from './reflections';
import { TABLES, type Sport } from '../../domain';
import '@babylonjs/core/Misc/HighDynamicRange/cubemapToSphericalPolynomial';
import type { Scene } from '@babylonjs/core/scene';

export const color = (hex: string) => Color3.FromHexString(hex);
export function finish(scene: Scene, name: string, hex: string, roughness: number, metallic = 0) {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = color(hex).toLinearSpace();
  m.roughness = roughness; m.metallic = metallic; m.backFaceCulling = false;
  m.maxSimultaneousLights = 4;
  return m;
}

export function painted(scene: Scene, name: string, width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void, mipmaps = true) {
  const t = new DynamicTexture(name,{width,height},scene,mipmaps,Texture.TRILINEAR_SAMPLINGMODE);
  paint(t.getContext() as CanvasRenderingContext2D);
  t.update(); t.anisotropicFilteringLevel=4;
  return t;
}

export function decal(scene: Scene, name: string, texture: DynamicTexture) {
  const m = new StandardMaterial(name,scene);
  texture.hasAlpha=true; m.diffuseTexture=texture; m.emissiveColor=Color3.White();
  m.disableLighting=true; m.backFaceCulling=false; m.useAlphaFromDiffuseTexture=true;
  return m;
}

export function lightRig(scene:Scene,sport:Sport,venue:VenueId='club') {
  const env=reflections(scene,sport,'room',venue);
  scene.environmentTexture=env;scene.environmentIntensity=venue==='club'?.57:venue==='arena'?.58:.64;return env;
}

/** The ambient receiver spans the entire slate. The separate textile maps repeat in metres. */
export function baize(scene: Scene, sport: Sport,venue:VenueId,cushion=false) {
  const snooker=sport==='snooker',table=TABLES[sport];
  const m=finish(scene,cushion?'upholstered cushion':'playing cloth',snooker?(cushion?'#307327':'#357c28'):(cushion?'#22677e':'#2b83a0'),snooker?.86:.93);
  if(!cushion)receiveBounce(m,ambientBounce(scene,snooker,'cloth',venue));
  m.metallicF0Factor=snooker?.12:.18;m.sheen.isEnabled=true;m.sheen.intensity=snooker?.12:.13;
  m.sheen.roughness=snooker?.73:.89;
  m.sheen.color=color(snooker?'#679854':'#81aeb9').toLinearSpace();
  const yarn=tiledMap(scene,snooker?new URL('../assets/championship-nap.webp',import.meta.url).href:
    new URL('../assets/worsted-wool.webp',import.meta.url).href);
  const weave=tiledMap(scene,snooker?new URL('../assets/championship-nap-normal.webp',import.meta.url).href:
    new URL('../assets/caban-normal.webp',import.meta.url).href,true);
  for(const map of [yarn,weave]){
    const repeat=snooker?.235:.185;
    map.uScale=(cushion?.25:table.length+.282)/repeat;
    map.vScale=(cushion?.25:table.width+.282)/repeat;
  }
  weave.level=snooker?.35:.24;m.albedoTexture=yarn;m.bumpTexture=weave;
  return m;
}

export function walnut(scene: Scene, pool=false) {
  const m=finish(scene,'oiled walnut',pool?'#f1e5d4':'#d3bca2',.69);
  m.clearCoat.isEnabled=true;m.clearCoat.intensity=.77;m.clearCoat.roughness=pool?.19:.245;m.clearCoat.indexOfRefraction=1.48;
  m.albedoTexture=tiledMap(scene,new URL('../assets/tournament-wood-color.webp',import.meta.url).href);
  surfaceResponse(scene,m,new URL('../assets/tournament-wood-orm.webp',import.meta.url).href,
    new URL('../assets/tournament-wood-normal.webp',import.meta.url).href,.29);
  return m;
}

export function shadow(scene: Scene, name: string, opacity: number, stretch=false) {
  return decal(scene,name,painted(scene,name+' falloff',128,128,ctx=>{
    const gradient=ctx.createRadialGradient(64,64,1,64,64,63);
    gradient.addColorStop(0,'rgba(3, 9, 7,'+opacity+')');
    gradient.addColorStop(stretch?.54:.29,'rgba(3, 9, 7,'+opacity*.63+')');
    gradient.addColorStop(.76,'rgba(3, 9, 7,'+opacity*.16+')');
    gradient.addColorStop(1,'rgba(3, 9, 7,0)');
    ctx.fillStyle=gradient;ctx.fillRect(0,0,128,128);
  }));
}
