import {drawWorldMark} from './world-mark';
import {tableDress,type TableDress} from '../../domain/table-finish'
import {roomBounds,type VenueId} from '../../domain/club-room';
import {buildRoom} from './venue';
import { TABLES, type Sport, type Cushion, type Pocket } from '../../domain';
import type { Scene } from '@babylonjs/core/scene';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { Material } from '@babylonjs/core/Materials/material';
import {Texture} from '@babylonjs/core/Materials/Textures/texture';
import {Color3} from '@babylonjs/core/Maths/math.color';
import type {ShadowGenerator} from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { bands, box, circle, clothProfile, crownedFace, face, mergeStatic, roundedRect, rolledSection, patch, tube, world, type Point } from './geometry';
import {tiledMap} from './surfaces';
import {dressCabinet,flutedLeg,snookerAprons} from './cabinet';
import {buildReturn,gullyStation} from './ball-return';
import {stitchedFacing} from './pocket-facing';
import {pocketRailWidth,receiverFor,receiverSection} from './pocket-receiver';
import {shadePocketSurface} from './pocket-light';
import {Mesh} from '@babylonjs/core/Meshes/mesh';
import { baize, decal, finish, painted, walnut } from './materials';

// The rail cap and pocket iron share one outline. The facing follows the back of the
// throat, leaving the drop line and the bed-side mouth open.
function pocketJoin(p: Pocket,sport:Sport,w:number,l:number,outer:number,reach:number,seam:number){
  const sx=Math.sign(p.x),sy=Math.sign(p.y)||1,side=p.id.startsWith('side');
  const local=(x:number,y:number):Point=>[sx*(w+x),side?y:sy*(l+y)];
  const heel=side?.060:.042;
  const a:Point=side?[heel,-.047]:[heel,-.042];
  const b:Point=side?[heel,.047]:[-.042,heel];
  function bow(offset=0):Point[]{
    const middle=[(a[0]+b[0])/2,(a[1]+b[1])/2];
    const half=Math.hypot(a[0]-b[0],a[1]-b[1])/2;
    const dx=(a[0]-b[0])/(half*2),dy=(a[1]-b[1])/(half*2);
    const out=side?[1,0]:[Math.SQRT1_2,Math.SQRT1_2];
    return Array.from({length:33},(_,i)=>{
      const theta=Math.PI*i/32,r=half+offset*Math.sin(theta);
      return local(middle[0]+r*(dx*Math.cos(theta)+out[0]*Math.sin(theta))+out[0]*(reach-heel)*Math.sin(theta),middle[1]+r*(dy*Math.cos(theta)+out[1]*Math.sin(theta))+out[1]*(reach-heel)*Math.sin(theta));
    });
  }
  const mouth:Point[]=[local(reach,a[1]-seam),...bow(.010),side?local(reach,b[1]+seam):local(b[0]-seam,reach)];
  function back(inset:number,trim=0):Point[]{
    const edge=outer-inset,r=.083-inset,c=outer-.083;
    if(side)return [local(edge,-.047-seam+trim),local(edge,.047+seam-trim)];
    return [local(edge,-.042-seam+trim),...Array.from({length:21},(_,i)=>local(c+r*Math.cos(i*Math.PI/40),c+r*Math.sin(i*Math.PI/40))),local(-.042-seam+trim,edge)];
  }
  const [x0,y0,x1,y1]=p.drop;
  const dropCentre:Point=[(x0+x1)/2,(y0+y1)/2];
  const depth:Point=side?[sx,0]:[sx*Math.SQRT1_2,sy*Math.SQRT1_2];
  const shelf=bow(.012).map(([x,y]):Point=>[x+depth[0]*.010,y+depth[1]*.010]);
  // Include the physically pinned drop chord in the slate cut, with a smooth back under the rail.
  const near=(v:Point,point:Point)=>Math.hypot(v[0]-point[0],v[1]-point[1]);
  const dropEnds:Point[]=[[x0,y0],[x1,y1]];
  if(near(shelf[0],dropEnds[1])<near(shelf[0],dropEnds[0]))dropEnds.reverse();
  // The slate supports the ball up to the measured drop chord, including at a very
  // slow rattle. Round the two inaccessible corners under the cushion heels.
  const halfChord=near(dropEnds[0],dropEnds[1])*.5;
  const front:Point[]=Array.from({length:33},(_,i)=>{
    const angle=i*Math.PI/32,t=(1-Math.cos(angle))/2;
    const shoulder=Math.max(0,(Math.abs(2*t-1)*halfChord-.027)/(halfChord-.027));
    const turn=(side?.025:.023)*shoulder*shoulder;
    return [dropEnds[1][0]*(1-t)+dropEnds[0][0]*t+depth[0]*turn,
      dropEnds[1][1]*(1-t)+dropEnds[0][1]*t+depth[1]*turn];
  });
  function underHeel(rear:Point,end:Point):Point[]{
    const ctrl:Point=[end[0]+depth[0]*.015,end[1]+depth[1]*.015];
    return Array.from({length:7},(_,i)=>{
      const t=i/6,s=1-t;
      return [s*s*rear[0]+2*s*t*ctrl[0]+t*t*end[0],s*s*rear[1]+2*s*t*ctrl[1]+t*t*end[1]];
    });
  }
  const rim=bow();
  const lip=[...underHeel(rim.at(-1)!,front[0]).slice(0,-1),...front,
    ...underHeel(rim[0],front.at(-1)!).reverse().slice(1)];
  const opening:Point[]=[...shelf,...lip];
  return {side, mirrored: (side?sx:sx*sy)<0,sx,sy,local,bow,back,mouth,opening,lip,dropCentre,depth,receiver:receiverFor(p,sport)};
}

// Each footprint is centered on its own leveler or toe and merged into a single static draw.
function footOcclusion(scene:Scene,material:Material,x:number,y:number,floor:number){
  const extent=.235;
  const outline:Point[]=[[-1,-1],[1,-1],[1,1],[-1,1]];
  face(scene,'floor contact at table foot',material,outline.map(([u,v])=>[x+u*extent,y+v*extent]),floor+.0007,[],
    ([u,v])=>[.5+(u-x)/(2*extent),.5+(v-y)/(2*extent)]);
}
function poolPedestals(scene:Scene,w:number,l:number,wood:Material,trim:Material,dark:Material,shoe:Material,footShadow:Material,floor:number){
  const shell=(cx:number,cy:number,hw:number,hl:number,corner:number)=>roundedRect(hw,hl,corner).map(([x,y]):Point=>[x+cx,y+cy]);
  for(const direction of [-1,1]){
    const mid=direction*l*.66;
    // The two splayed cross-table supports carry the slate frame directly to four metal levelers.
    for(const side of [-1,1]){
      const x=side*(w-.129),y=mid+direction*.027;
      footOcclusion(scene,footShadow,x,y,floor);
      bands(scene,'loaded rubber pad beneath leveler',shoe,[{p:circle(x,y,.075,40),h:floor},{p:circle(x,y,.079,40),h:floor+.0018},{p:circle(x,y,.079,40),h:floor+.0054}]);
      bands(scene,'polished leveling foot',trim,[{p:circle(x,y,.077,40),h:floor+.0046},{p:circle(x,y,.079,40),h:floor+.0075},
        {p:circle(x,y,.076,40),h:-.760},{p:circle(x,y,.045,40),h:-.753}]);
      bands(scene,'leveler stem',dark,[{p:circle(x,y,.040,32),h:-.753},{p:circle(x,y,.043,32),h:-.706}]);
      const ankle=shell(x,y,.079,.074,.053);
      const foot=shell(x,y,.096,.086,.061);
      const waist=shell(side*(w-.211),mid-direction*.034,.102,.103,.082);
      const shoulder=shell(side*(w-.182),mid-direction*.012,.133,.130,.097);
      const head=shell(side*(w-.101),mid+direction*.012,.163,.163,.089);
      rolledSection(scene,'cast pedestal with swept knee',dark,[
        {p:ankle,h:-.712},{p:foot,h:-.701},{p:foot,h:-.682},{p:waist,h:-.542},
        {p:shoulder,h:-.394},{p:head,h:-.257},{p:head,h:-.218}],false,true);
      rolledSection(scene,'pedestal metal shoe',trim,[{p:ankle,h:-.719},{p:ankle,h:-.711},{p:foot,h:-.699}],false,true);
      // The walnut cheeks are set into the casting on its two end faces.
      for(const faceSign of [-1,1]){
        const cheek=([cx,cy,r,h]:number[]):[number,number,number]=>[side*cx,mid+cy+faceSign*r,h];
        const outline=[[w-.211,-direction*.032,.102,-.561],[w-.229,-direction*.029,.101,-.530],
          [w-.225,-direction*.011,.133,-.381],[w-.170,direction*.010,.162,-.271],
          [w-.035,direction*.010,.162,-.271],[w-.106,-direction*.014,.130,-.394]];
        patch(scene,'inset pedestal veneer',wood,outline.map(cheek));
      }
    }
    const web=[{p:shell(0,mid,.445,.067,.031),h:-.609},
      {p:shell(0,mid-direction*.005,.477,.079,.031),h:-.563},
      {p:shell(0,mid-direction*.060,.518,.106,.042),h:-.226}];
    bands(scene,'recessed structural web',dark,web,true,(u,v)=>[v*.9,u*1.2]);
    face(scene,'pedestal underside',dark,web[0].p,-.61);
  }
  box(scene,'recessed slate support',dark,2*w-.08,2*l-.18,.12,0,0,-.205);
  box(scene,'central longitudinal stretcher',wood,.24,l*1.42,.16,0,0,-.383);
}

function plaque(scene:Scene, text:string, m:Material, width:number,height:number,x:number,y:number,z:number,rotation:number) {
  const plane=CreatePlane(text,{width,height},scene);plane.material=m;plane.position=world(x,y,z);plane.rotation.y=rotation;plane.isPickable=false;
}

function makerPlate(scene:Scene){
  const plate=finish(scene,'engraved and inked bronze', '#fff6e7',.38,.36);
  plate.albedoTexture=painted(scene,'etched ROOKIE27 plate',768,128,ctx=>{
    ctx.fillStyle='#534f46';ctx.fillRect(0,0,768,128);
    // The hairline passes continue across the perimeter; lettering is filled after brushing.
    for(let y=0;y<128;y+=2){
      ctx.fillStyle='rgba(222,200,162,'+(.025+.024*Math.sin(2.7*y))+')';
      ctx.fillRect(0,y,768,1);
    }
    ctx.lineWidth=1.8;ctx.strokeStyle='#a28b65';ctx.strokeRect(10,9,748,110);
    drawWorldMark(ctx,384,64,495,'#f8edd3','#d7b373');
  });
  return plate;
}

export function buildVenue(scene:Scene,sport:Sport,shadowMap:ShadowGenerator,venue:VenueId='club'){
  const first=scene.meshes.length,initialMaterials=scene.materials.length;
  const t=TABLES[sport], w=t.width/2,l=t.length/2,outer=pocketRailWidth;
  const wood=walnut(scene,sport==='pool'),cloth=baize(scene,sport,venue);
  const rubber=baize(scene,sport,venue,true);
  const black=finish(scene,'oiled pocket leather','#443c34',.58);black.metallicF0Factor=.38;black.environmentIntensity=.49;
  const leatherNormal=new Texture(new URL('../assets/leather-normal.jpg',import.meta.url).href,scene);leatherNormal.gammaSpace=false;leatherNormal.level=.26;leatherNormal.uScale=leatherNormal.vScale=1.6;black.bumpTexture=leatherNormal;
  const dark=finish(scene,'matte pocket well',sport==='pool'?'#414343':'#52463a',.76);dark.metallicF0Factor=.38;dark.environmentIntensity=.60;
  dark.bumpTexture=leatherNormal;
  const brass=finish(scene,'brushed champagne brass','#ad9b7d',.31,.71);
  const satin=finish(scene,'blackened brass','#53483b',.41,.32);
  const ivory=finish(scene,'mother of pearl sights','#e2ceb0',.27,.04);
  const apron=finish(scene,'espresso finish on cabinet walnut',sport==='pool'?'#c9b9a7':'#bda58c',.48);
  apron.albedoTexture=wood.albedoTexture;apron.bumpTexture=wood.bumpTexture;
  apron.environmentIntensity=.53;apron.clearCoat.isEnabled=true;apron.clearCoat.intensity=.27;apron.clearCoat.roughness=.36;
  const reach=.067,seam=sport==='pool'?.015:.012;
  const pockets=t.pockets.map(p=>pocketJoin(p,sport,w,l,outer,reach,seam));
  const wells=pockets.map(p=>p.opening);
  const casting=finish(scene,'brushed nickel rail casting','#d8e0e3',.30,.89);
  casting.anisotropy.isEnabled=true;casting.anisotropy.intensity=.41;casting.environmentIntensity=.96;
  const nickel=painted(scene,'nickel brushed finish',256,128,ctx=>{
    let seed=31;
    for(let y=0;y<128;y++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const gray=205+Math.round((seed/4294967296-.5)*5.0+Math.sin(y*.073)*1.2);
      ctx.fillStyle='rgb('+[gray,gray+1,gray-2].join(',')+')';ctx.fillRect(0,y,256,1);
    }
  });
  nickel.uScale=nickel.vScale=3;casting.albedoTexture=nickel;
  const brushed=painted(scene,'fine linear brushed casting',128,128,ctx=>{
    const pixels=ctx.createImageData(128,128);
    let seed=157;
    for(let y=0;y<128;y++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const relief=(seed/4294967296-.5)*5;
      for(let x=0;x<128;x++){const i=(y*128+x)*4;pixels.data[i]=128;pixels.data[i+1]=128+relief;pixels.data[i+2]=255;pixels.data[i+3]=255;}
    }
    ctx.putImageData(pixels,0,0);
  });
  brushed.gammaSpace=false;brushed.level=.16;brushed.uScale=brushed.vScale=11;casting.bumpTexture=brushed;
  const hide=finish(scene,'waxed pocket iron hide',sport==='pool'?'#504a40':'#aa8159',sport==='pool'?.42:.53);
  const leatherColor=tiledMap(scene,new URL('../assets/brown-leather-color.webp',import.meta.url).href);
  const leatherRough=tiledMap(scene,new URL('../assets/brown-leather-orm.webp',import.meta.url).href,true);
  for(const map of [leatherRough,leatherColor])map.uScale=map.vScale=4;
  for(const skin of [hide,black]){
    skin.albedoTexture=leatherColor;skin.metallicTexture=leatherRough;
    skin.useRoughnessFromMetallicTextureAlpha=false;skin.useRoughnessFromMetallicTextureGreen=true;
    skin.useMetallnessFromMetallicTextureBlue=true;
  }
  if(sport==='pool'){
    // The resilient flange is charcoal moulded rubber. Keep the small surface
    // grain; the oil-dyed brown scan belongs to the leather equipment.
    hide.albedoTexture=null;hide.albedoColor=Color3.FromHexString('#484b49').toLinearSpace();
  }
  else{
    // Tournament snooker irons are capped in pale vegetable-tanned hide. The oil-dyed
    // colour scan belongs to the pool cup. Keep the measured leather pore and roughness here.
    const undyed=tiledMap(scene,new URL('../assets/snooker-pocket-hide.webp',import.meta.url).href);
    undyed.uScale=undyed.vScale=4;hide.albedoTexture=undyed;hide.albedoColor=Color3.FromHexString('#f3d4ae').toLinearSpace();
  }
  hide.roughness=sport==='pool'?.88:.91;black.roughness=.94;hide.metallicF0Factor=.48;
  black.albedoColor.copyFromFloats(.53,.50,.47);
  hide.bumpTexture=leatherNormal;hide.clearCoat.isEnabled=true;hide.clearCoat.intensity=sport==='snooker'?.14:.09;hide.clearCoat.roughness=.48;
  const polished=finish(scene,'polished steel edge of pocket casting','#e2e9ee',.13,.92);polished.environmentIntensity=1.04;
  const turnedLip=sport==='pool'?finish(scene,'moulded rubber pocket boot','#383c3c',.58):null;
  if(turnedLip){
    turnedLip.bumpTexture=leatherNormal;
    turnedLip.metallicF0Factor=.61;turnedLip.clearCoat.isEnabled=true;
    turnedLip.clearCoat.intensity=.12;turnedLip.clearCoat.roughness=.43;
  }
  buildRoom(scene,w,l,sport==='snooker',venue);
  const tableStart=scene.meshes.length;
  const outside=(delta:number)=>roundedRect(w+outer+delta,l+outer+delta,.087+delta);
  const pool=sport==='pool',apronDepth=pool?.242:.208;
  const lacquer=finish(scene,'graphite enamel on table iron','#403e38',.37,.35);
  lacquer.clearCoat.isEnabled=true;lacquer.clearCoat.intensity=.36;lacquer.clearCoat.roughness=.29;
  if(pool){
    bands(scene,'carved cabinet apron',apron,[{p:outside(-.072),h:-apronDepth},{p:outside(-.067),h:-apronDepth+.008},{p:outside(-.045),h:-apronDepth+.031},{p:outside(-.012),h:-.083},{p:outside(-.009),h:-.069},{p:outside(-.009),h:-.042},{p:outside(-.004),h:.035}],true,(run,h)=>[.45+h*1.5,.15+run*.64]);
    bands(scene,'undercut lower cabinet moulding',lacquer,[
    {p:outside(-.067),h:-apronDepth-.003},{p:outside(-.056),h:-apronDepth+.002},
    {p:outside(-.045),h:-apronDepth+.016},{p:outside(-.044),h:-apronDepth+.024}],true,(u,v)=>[v,u]);
    // A separate rolled alloy belt follows the radiused cabinet. Its black gasket stays visible at grazing incidence.
    rolledSection(scene,'satin belt under the playing rail',casting,[
      {p:outside(-.009),h:-.047},{p:outside(-.003),h:-.042},
      {p:outside(-.001),h:-.038},{p:outside(-.001),h:-.026},{p:outside(-.005),h:-.023}],false,true);
    bands(scene,'rail compression gasket',lacquer,[{p:outside(-.005),h:-.023},{p:outside(-.004),h:-.018}]);
    bands(scene,'cabinet shadow reveal',satin,[{p:outside(-.010),h:-.075},{p:outside(-.0085),h:-.070}]);
    bands(scene,'fine side rail inlay',casting,[{p:outside(-.003),h:.009},{p:outside(-.003),h:.012}]);
  }else snookerAprons(scene,w,l,apron,wood,brass,satin);
  dressCabinet(scene,w,l,pool,apron,pool?casting:brass,pool?lacquer:apron,satin);
  face(scene,'slate cabinet underside',dark,outside(pool?-.062:-.125),-apronDepth+.001);
  const net=sport==='snooker'?finish(scene,'waxed linen pocket net','#c1b8a1',.94):undefined;
  const binding=net?finish(scene,'dyed rolled saddle binding','#764c34',.69):null;
  const cord=net?finish(scene,'waxed saddle stitching','#bfb29c',.79):null;
  const runner=net?finish(scene,'antiqued pocket runner','#827650',.34,.68):undefined;
  // The side liner extends 126 mm behind the cushion. Every cut must sit strictly inside the slate contour.
  const bedWidth=w+.141,bedLength=l+.141;
  face(scene,'playing surface',cloth,roundedRect(bedWidth,bedLength,.065),0,wells,([x,y])=>[.5+y/(2*bedLength),.5+x/(2*bedWidth)]);
  if(pool){
    const spot=finish(scene,'foot spot cloth','#163e42',.98);
    face(scene,'reinforced foot spot',spot,circle(0,l/2,.0094,32),.00012);
  }
  for(const p of pockets){
    const rim=p.bow();
    const upper=p.back(pool?.005:.011),edge=p.back(-.0015);
    const shell=pool?casting:hide;
    if(pool){
      const collar=p.bow(.023);
      const seamLine=[p.mouth[0],...collar,p.mouth.at(-1)!];
      // A resilient lip folds over the boot and sits in a shallow countersink
      // in the casting. Both shoulder and flange finish flush to the wooden rails.
      crownedFace(scene,'moulded flange on pocket boot',hide,p.mouth,seamLine,.051,.0020);
      crownedFace(scene,'brushed shoulder of pocket saddle',casting,seamLine,upper,.051,.0015);
      const bead=p.back(.0085,.002).map(([x,y])=>[x,y,.052] as [number,number,number]);
      tube(scene,'polished radius on the nickel pocket casting',polished,bead,.0019,8);
    }else{
      // Vegetable-tanned hide draws into shallow fan creases where it wraps the iron.
      // Fade the embossing at both joins to retain the pinned lip and outside contour.
      const leather=(u:number,v:number)=>{
        const stretch=Math.sin(Math.PI*u)**.7,weight=stretch*(1-v)**1.8;
        const folds=Math.max(0,Math.cos(2*Math.PI*(11*u+.49*v+.23*Math.sin(16*u))))**5;
        return {relief:-.00064*weight*folds*Math.sin(Math.PI*v),shade:1-.14*weight*folds-.17*(1-v)**5};
      };
      crownedFace(scene,'hand formed hide over pocket iron',hide,p.mouth,upper,.051,.0032,
        ([x,y])=>[3.2*x+p.sx*.16,3.2*y+p.sy*.21],leather);
      const hem=p.back(.0011);
      tube(scene,'welt on outside of leather saddle',binding!,hem.map(([x,y])=>[x,y,.042]),.0015,8);
    }
    rolledSection(scene,'outer crown of pocket iron',shell,pool?
      [{p:upper,h:.051},{p:p.back(.0016),h:.050},{p:edge,h:.046},{p:edge,h:.035}]:
      [{p:upper,h:.051,light:1},{p:p.back(.0062),h:.0506,light:.99},{p:p.back(.0022),h:.0491,light:.97},
       {p:p.back(-.0004),h:.0465,light:.92},{p:edge,h:.0430,light:.84},{p:edge,h:.035,light:.75}],!p.mirrored);
    if(pool){
      const endRing=p.back(-.0015,.014);
      rolledSection(scene,'pocket iron outer return',shell,[{p:edge,h:.035},{p:p.back(-.0035,.002),h:.012},
        {p:p.back(-.003,.006),h:-.010},{p:endRing,h:-.054}],!p.mirrored);
      rolledSection(scene,'raised return moulding',shell,[{p:endRing,h:-.054},{p:p.back(.0005,.019),h:-.057}],!p.mirrored);
    }else stitchedFacing(scene,p.back,p.side,!p.mirrored,hide,binding!,cord!);
    // Tapering depth and an occluded floor create a real recess at cue-eye height.
    const throat=(inset:number,depth:number):Point[]=>rim.map(([x,y],i)=>{
      // The liner is captured under the two cushion ends. Only its free span bellies inward.
      const free=Math.sin(Math.PI*i/(rim.length-1));
      return [x+free*((p.dropCentre[0]-x)*inset+p.depth[0]*depth),y+free*((p.dropCentre[1]-y)*inset+p.depth[1]*depth)];
    });
    const inlet=throat(.122,.0041);
    // One continuous leather return from the top roll to the receiving cup. A
    // material change halfway down the throat makes a horizontal band in grazing views.
    const lining=[
      {p:p.bow(.010),h:.0511,light:1},{p:p.bow(.0068),h:pool?.0531:.0524,light:1},
      {p:p.bow(.0040),h:pool?.0535:.0527,light:1},{p:p.bow(.0019),h:pool?.0527:.0521,light:.99},
      {p:rim,h:.0504,light:.97},{p:throat(.024,0),h:.0472,light:.94},
      {p:throat(.055,.0024),h:.041,light:.86},{p:throat(.096,.0037),h:.030,light:.74},
      {p:throat(.111,.0042),h:.017,light:.62},{p:throat(.119,.0042),h:.003,light:.51},
      {p:inlet,h:-.009,light:.44}];
    const turnover=turnedLip??hide;
    rolledSection(scene,'leather turnover to pocket receiver',turnover,lining,p.mirrored);
    for(const i of [0,rim.length-1]){
      const wide=p.mouth[i===0?0:p.mouth.length-1];
      const rows=lining.map(row=>({h:row.h,p:[row.p[i],wide],light:row.light}));
      rolledSection(scene,'return cheek behind cushion heel',turnover,rows,i===0?p.mirrored:!p.mirrored);
      // The heel is backed to the depth of the slate even where the return bends under the rail.
      rolledSection(scene,'lined cheek below cushion heel',dark,[{h:-.009,p:[inlet[i],wide],light:.37},
        {h:-.066,p:[inlet[i],wide],light:.22}],i===0?p.mirrored:!p.mirrored);
    }
    // The felt turns over the real slate shelf. Below the lip the cup narrows into the return.
    const turnCloth=(scale:number):Point[]=>p.lip.map(([x,y],i)=>{
      // The slate and leather share both heel points throughout the fold.
      const fraction=scale*Math.min(1,i/6,(p.lip.length-1-i)/6);
      return [x+(p.dropCentre[0]-x)*fraction,y+(p.dropCentre[1]-y)*fraction];
    });
    const foldedCloth=rolledSection(scene,'cloth wrapped slate nose',rubber,[
      {p:p.lip,h:.00003,light:.91},{p:turnCloth(.014),h:-.0004,light:.82},{p:turnCloth(.036),h:-.0021,light:.55},
      {p:turnCloth(.046),h:-.0048,light:.27},{p:turnCloth(.048),h:-.0090,light:.11}],p.mirrored);
    const pile=foldedCloth.getVerticesData('color')!;
    for(let index=0;index<pile.length;index+=4){
      const knot=(index/4)%p.lip.length;
      // Both free edges pass beneath the cushion heels. Neither can see the
      // overhead diffuser until it clears the rubber and reaches the open span.
      const open=Math.max(0,Math.min(1,(Math.min(knot,p.lip.length-1-knot)-4)/10));
      const field=.035+.965*open*open*(3-2*open);
      pile[index]*=field;pile[index+1]*=field;pile[index+2]*=field;
    }
    foldedCloth.setVerticesData('color',pile);
    // The unexposed slate continues behind both cushion heels. Close its side edges at
    // every fold of the cloth so an oblique view into the cup terminates on the liner.
    const back=p.opening.slice(0,p.opening.length-p.lip.length);
    const slateEdge:Point[]=[p.lip.at(-1)!,...back,p.lip[0]];
    rolledSection(scene,'dark lined slate return',dark,[
      {p:slateEdge,h:.00003,light:.71},{p:slateEdge,h:-.0090,light:.64}],p.mirrored);
    // A hemispherical receiver at increasing depth sees a progressively smaller patch of room.
    const cup=[...inlet,...turnCloth(.048).slice(1,-1)];
    const cx=cup.reduce((sum,v)=>sum+v[0],0)/cup.length,cy=cup.reduce((sum,v)=>sum+v[1],0)/cup.length;
    const side:Point=[-p.depth[1],p.depth[0]];
    const receiverRing=(height:number):Point[]=>{
      const section=receiverSection(t.radius,height,p.receiver);
      return cup.map(([x,y])=>{
        const angle=Math.atan2((x-cx)*side[0]+(y-cy)*side[1],(x-cx)*p.depth[0]+(y-cy)*p.depth[1]);
        const d=section.depth+section.radial*Math.cos(angle),u=section.across*Math.sin(angle);
        return [p.receiver.x+d*p.depth[0]+u*side[0],p.receiver.y+d*p.depth[1]+u*side[1]];
      });
    };
    const sleeve=[{p:cup,h:-.009,light:.58},...[-.017,-.027,-.041,-.057,-.077,-.098,-.11523].map(h=>
      ({p:receiverRing(h),h,light:Math.max(.16,.55+3.4*h)}))];
    if(pool){
      const feed=gullyStation(w,l,p.receiver.x,p.receiver.y),tail=receiverRing(-.19);
      const centre=receiverSection(t.radius,-.19,p.receiver).depth;
      const dx=feed.x-p.receiver.x-p.depth[0]*centre,dy=feed.y-p.receiver.y-p.depth[1]*centre;
      const outlet=(t:number):Point[]=>tail.map(([x,y])=>[x+t*dx,y+t*dy]);
      rolledSection(scene,'curved pocket chute into enclosed ball return',dark,[
        ...sleeve,{p:receiverRing(-.144),h:-.144,light:.12},{p:tail,h:-.19,light:.10},
        {p:outlet(.5),h:(-.19+feed.h+t.radius)*.5,light:.08},
        {p:outlet(1),h:feed.h+t.radius,light:.08}],p.mirrored,true);
    }
    if(net&&runner){
      const sling=(h:number,angle:number,thickness=0):[number,number,number]=>{
        const section=receiverSection(t.radius,h,p.receiver);
        const d=section.depth+(section.radial+thickness)*Math.cos(angle),u=(section.across+thickness)*Math.sin(angle);
        return [p.receiver.x+p.depth[0]*d+side[0]*u,p.receiver.y+p.depth[1]*d+side[1]*u,h];
      };
      const circleAt=(h:number,thickness=0)=>Array.from({length:33},(_,j)=>sling(h,Math.PI*j/16,thickness));
      // A hide ferrule, sewn beneath the iron, protects the top stitched edge of
      // the ring net. Leave the mesh open down to its wire runner.
      const bootEnd=-.11523,attachment=-.048,foot=-.249;
      rolledSection(scene,'leather socket lining',dark,sleeve,p.mirrored,true);
      const exterior=[[-.017,.0020],[-.023,.0032],[-.041,.0038],[-.057,.0036],
        [-.077,.0033],[-.098,.0028],[bootEnd,.0026]].map(([h,wall])=>
        ({p:circleAt(h,wall).slice(0,-1).map(([x,y]):Point=>[x,y]),h}));
      rolledSection(scene,'dressed hide outside the pocket boot',hide,exterior,!p.mirrored,true);
      const welt=exterior.map(({h})=>sling(h,Math.PI*.34,.0037));
      tube(scene,'closed seam on the curved leather boot',binding!,welt,.0009,6);
      tube(scene,'sewn lower hem on the pocket iron',binding!,circleAt(bootEnd,.0025),.0018,7);
      const pairs=14,diamonds=8;
      for(let j=0;j<pairs;j++)for(const twist of [-1,1]){
        const cords:[number,number,number][]=[];
        for(let i=0;i<=diamonds*4;i++){
          const row=i/4,k=Math.floor(row),phase=row-k;
          const along=k+phase*phase*(3-2*phase),h=attachment+(foot-attachment)*row/diamonds;
          const theta=(j+.5*twist*along)*Math.PI*2/pairs;
          // At each mesh junction one strand passes over and its partner under.
          // The two plies stay paired briefly before they open into the next diamond.
          const overHide=Math.min(1,Math.max(0,(h-bootEnd+.015)/.037));
          cords.push(sling(h,theta,.0016+.0044*overHide+twist*.00115*Math.cos(row*Math.PI)));
        }
        tube(scene,'interlaced cotton pocket net',net,cords,.00122,5);
      }
      tube(scene,'draw cord through pocket iron',net,circleAt(attachment,.0054),.0019,7);
      tube(scene,'bound outlet of the cotton net',net,circleAt(foot,.0015),.0021,7);
      const centre=receiverSection(t.radius,foot,p.receiver).depth;
      const exitX=p.receiver.x+p.depth[0]*centre,exitY=p.receiver.y+p.depth[1]*centre;
      // Parallel runner wires catch the falling ball. Their centre spacing and
      // vertical clearance support its sphere from the first cross-section.
      const sx=p.sx,sign=p.side?1:-p.sy,x=sx*(w+outer+.015),y=p.side?0:p.sy*(l+outer-.035);
      const railH=foot-Math.sqrt((t.radius+.0039)**2-.0195**2);
      tube(scene,'net retaining wire above runner cradle',runner,circleAt(foot-.003,.0030),.0030,8);
      for(const wall of [-1,1]){
        const start=exitX+sx*wall*.0195,wire=x+sx*(wall+1)*.0195;
        const heel=exitX+sx*wall*(t.radius+.009);
        tube(scene,'runner cradle to net ring',runner,[[heel,exitY,foot-.003],
          [heel,exitY,railH+.006],[start,exitY,railH]],.0027,7);
        const path:[number,number,number][]=[[start,exitY-sign*.030,railH+.012],[start,exitY-sign*.022,railH+.004],
          [start,exitY,railH],[start,exitY+sign*.022,railH-.002],[wire,y+sign*.085,railH-.011],
          [wire,y+sign*.27,railH-.040],[wire,y+sign*.303,railH-.028]];
        tube(scene,'bent bronze return runner',runner,path,.0039);
      }
      tube(scene,'return cradle heel',runner,[[exitX-.0195,exitY-sign*.030,railH+.012],
        [exitX,exitY-sign*.034,railH+.015],[exitX+.0195,exitY-sign*.030,railH+.012]],.0039);
      for(const distance of [p.side?.13:.205,.29]){
        const yy=y+sign*distance,height=railH-.011-(Math.min(distance,.27)-.085)*.157;
        tube(scene,'runner mounting stirrup',runner,[[x+sx*.04,yy,height+.002],[x+sx*.04,yy,height-.008],[x-sx*.003,yy,height-.009],[x-sx*.016,yy,height+.001],[x-sx*.034,yy,-.105]],.0026);
        box(scene,'runner mounting lug',satin,.012,.021,.026,x-sx*.034,yy,-.105);
      }

    }
    const mounts=p.side?[p.local(outer-.023,-.048),p.local(outer-.023,.048)]:[p.local(outer-.026,-.028),p.local(-.028,outer-.026)];
    for(const [x,y] of mounts){
      face(scene,'recessed iron fixing',satin,circle(x,y,.0032,14),pool?.0527:.0521);
      face(scene,'countersunk head',pool?casting:brass,circle(x,y,.00252,14),pool?.0528:.0522);
      const slot:Point[]=[[-.0017,-.00039],[.0017,-.00039],[.0017,.00039],[-.0017,.00039]].map(([u,v])=>[x+.79*u-.61*v,y+.61*u+.79*v]);
      face(scene,'fixing slot',satin,slot,pool?.05285:.05225);
    }
  }
  // Recover the two connected jaw chains belonging to each physical cushion. Each top is one
  // continuous polygon, including its facings, so a close camera cannot see through a corner.
  const jaws=t.cushions.filter(c=>c.kind==='jaw');
  const near=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1])<.00001;
  function chain(start:Point){
    let p=start;const used=new Set<Cushion>(),path:Point[]=[];
    while(true){
      const adjacent=jaws.find(c=>!used.has(c)&&(near(p,[c.ax,c.ay])||near(p,[c.bx,c.by])));
      if(!adjacent)break;
      used.add(adjacent);
      p=near(p,[adjacent.ax,adjacent.ay])?[adjacent.bx,adjacent.by]:[adjacent.ax,adjacent.ay];path.push(p);
    }
    return path;
  }
  for(const c of t.cushions.filter(c=>c.kind==='rail')) {
    const a:Point=[c.ax,c.ay],b:Point=[c.bx,c.by];
    const length=Math.hypot(c.bx-c.ax,c.by-c.ay),tx=(c.bx-c.ax)/length,ty=(c.by-c.ay)/length,nx=ty,ny=-tx;
    // Samples along the straight run keep light at the mouth local to the facing.
    const stations=[.018,.042,.078,.13,length*.5,length-.13,length-.078,length-.042,length-.018];
    const nose:Point[]=[...chain(a).reverse(),a,...stations.map((d):Point=>[a[0]+tx*d,a[1]+ty*d]),b,...chain(b)];
    const projected=(p:Point,offset:number):Point=>{
      const along=(p[0]-a[0])*tx+(p[1]-a[1])*ty;
      return [a[0]+tx*along+nx*offset,a[1]+ty*along+ny*offset];
    };
    const capEnds=[projected(nose[0],reach),projected(nose.at(-1)!,reach)];
    const deck=(offset:number):Point[]=>capEnds.map(([x,y],i):Point=>[x+(i===0?1:-1)*tx*seam+nx*(offset-reach),y+(i===0?1:-1)*ty*seam+ny*(offset-reach)]);
    const start=deck(reach),outerTop=deck(outer-.005),rim=deck(outer-.0005);
    const shifted=(distance:number):Point[]=>nose.map(([x,y],i)=>{
      if(i===0||i===nose.length-1){
        const rear=start[i===0?0:1],t=Math.min(.86,distance/Math.max(.01,Math.hypot(rear[0]-x,rear[1]-y)));
        return [x+(rear[0]-x)*t,y+(rear[1]-y)*t];
      }
      const previous=nose[Math.max(0,i-1)],next=nose[Math.min(nose.length-1,i+1)];
      const dx=next[0]-previous[0],dy=next[1]-previous[1],length=Math.hypot(dx,dy);
      return [x+distance*dy/length,y-distance*dx/length];
    });
    const innerTop=shifted(.010);
    // The core resolves the ball centre against a 2-D nose. A 3-D ball is narrower
    // at the raised striking band. Roll the fabric over the band to meet its sphere.
    const tangentOffset=t.radius*(1-Math.sqrt(1-.25*.25));
    const bevel=[{p:shifted(.022),h:.001},{p:shifted(.009),h:t.radius*.86},{p:shifted(.0014),h:t.radius*1.18},
      {p:shifted(-tangentOffset),h:t.radius*1.25},{p:nose,h:t.radius*1.30},
      {p:shifted(.0013),h:t.radius*1.398},{p:shifted(.004),h:t.radius*1.48},{p:innerTop,h:t.radius*1.54}];
    const positions=nose.map(p=>projected(p,reach));
    // Both sides of the folded heel terminate on the casting seam. Projecting only along
    // the cushion normal extends the nap 12–15 mm into the iron and the two surfaces flicker.
    positions[0]=start[0];positions[positions.length-1]=start[1];
    const lerp=(u:number):Point[]=>innerTop.map(([x,y],i)=>[x+(positions[i][0]-x)*u,y+(positions[i][1]-y)*u]);
    clothProfile(scene,'crowned baize cushion',rubber,[{p:positions,h:.051},{p:lerp(.78),h:.0517},{p:lerp(.42),h:.0509},{p:lerp(.17),h:t.radius*1.58},...[...bevel].reverse()]);
    for(const index of [0,innerTop.length-1]){
      const cut=bevel.map(({p,h}):[number,number,number]=>[p[index][0],p[index][1],h]);
      const tail=positions[index];
      cut.push([tail[0],tail[1],.051],[tail[0],tail[1],.001]);
      patch(scene,'cloth covered end of cushion heel',rubber,cut);
    }
    const board=.17*c.ax+.31*c.ay;
    const grain=([x,y]:Point):Point=>[(x*nx+y*ny)*3.35+.24+board,(x*tx+y*ty)*.71+.38+board];
    const crown=pool?.0019:.00095;
    crownedFace(scene,'bookmatched walnut rail cap',wood,start,outerTop,.051,crown,grain);
    const [gu,gv]=grain(outerTop[0]),grainSign=Math.sign((outerTop[1][0]-outerTop[0][0])*tx+(outerTop[1][1]-outerTop[0][1])*ty);
    bands(scene,'lacquer roundover',wood,[{p:outerTop,h:.051},{p:deck(outer-.0023),h:.0502},{p:rim,h:.046},{p:rim,h:.036},{p:deck(outer-.003),h:.028}],false,
      (run,h)=>[gu+(.051-h)*3.35,gv+run*grainSign*.69]);
    face(scene,'rail join',satin,[start[0],deck(reach+.0011)[0],deck(reach+.0011)[1],start[1]],.0512);
    if(pool){
      for(let n=1;n<=3;n++) {
        const u=n/4;
        const x=start[0][0]*(1-u)+start[1][0]*u,y=start[0][1]*(1-u)+start[1][1]*u;
        const dx=c.bx-c.ax,dy=c.by-c.ay,mag=Math.hypot(dx,dy),tx=dx/mag,ty=dy/mag,nx=ty,ny=-tx;
        const mx=x+nx*.033,my=y+ny*.033;
        const diamond=(a:number,b:number):Point[]=>[[mx+nx*a,my+ny*a],[mx+tx*b,my+ty*b],[mx-nx*a,my-ny*a],[mx-tx*b,my-ty*b]];
        const height=.051+crown*Math.sin(Math.PI*u)*Math.sin(Math.PI*.033/(outer-.005-reach));
        face(scene,'sight bezel',satin,diamond(.012,.0073),height+.00035);
        face(scene,'pearl diamond',ivory,diamond(.0095,.0056),height+.00065);
      }
    }
  }
  const floor=roomBounds(w,l,venue).floor+(venue==='club'?.005:0);
  const footShadow=decal(scene,'contact beneath table feet',painted(scene,'foot contact penumbra',128,128,ctx=>{
    // The first 79 mm are covered by the loaded foot. Skylight progressively
    // reaches the carpet outside that contact patch.
    const gradient=ctx.createRadialGradient(64,64,0,64,64,64);
    for(const [radius,alpha] of [[0,.91],[.33,.89],[.36,.77],[.43,.42],[.64,.13],[1,0]])
      gradient.addColorStop(radius,'rgba(3,6,7,'+alpha+')');
    ctx.fillStyle=gradient;ctx.fillRect(0,0,128,128);
  }));
  footShadow.disableDepthWrite=true;
  if(pool){
    poolPedestals(scene,w,l,apron,casting,lacquer,dark,footShadow,floor);
    buildReturn(scene,w,l,t.radius,lacquer,black,casting);
  }
  else{
    const turned:ReadonlyArray<readonly [number,number]>=[
      [floor,.072],[-.776,.081],[-.757,.083],[-.746,.073],[-.728,.064],[-.711,.064],
      [-.696,.080],[-.675,.084],[-.657,.078],[-.639,.069],[-.611,.060],[-.572,.056],
      [-.515,.065],[-.463,.080],[-.421,.094],[-.390,.097],[-.369,.089],[-.353,.079],
      [-.339,.079],[-.333,.096],[-.313,.099],[-.302,.091],[-.218,.093],[-.197,.107]];
  for(const sx of [-1,1])for(const row of [-1,-1/3,1/3,1]){
    const x=sx*(w-.135),y=row*(l-.18);
    footOcclusion(scene,footShadow,x,y,floor);
    box(scene,'upper snooker leg socket',apron,.196,.197,.105,x,y,-.234);
    flutedLeg(scene,x,y,apron,brass,turned);
    bands(scene,'recessed bronze foot ring',satin,[{p:circle(x,y,.0733,32),h:-.769},{p:circle(x,y,.0733,32),h:-.763}]);
  }
  }
  // Spent chalk on the wooden rail is a set dressing mesh and has no simulation collider.
  const chalkX=-w-.104,chalkY=l*.41;
  const wrap=finish(scene,'chalk paper wrapper','#63523a',.85),chalk=finish(scene,'worn blue chalk','#668c96',.98);
  const cube=(r:number)=>roundedRect(r,r,.0023).map(([x,y]):Point=>[x+chalkX,y+chalkY]);
  bands(scene,'chalk wrapper',wrap,[{p:cube(.0104),h:.0512},{p:cube(.011),h:.0524},{p:cube(.011),h:.0668}]);
  const top=cube(.0103),well=circle(chalkX+.0007,chalkY-.0008,.0056,20);
  bands(scene,'chalk shoulder',chalk,[{p:cube(.0109),h:.0667},{p:top,h:.071}]);
  face(scene,'chalk rim',chalk,top,.071,[well]);
  const centre=circle(chalkX+.0007,chalkY-.0008,.0010,20);
  bands(scene,'chalk tip hollow',chalk,[{p:well,h:.071},{p:centre,h:.0672}]);face(scene,'chalk hollow centre',chalk,centre,.0672);
  const label=makerPlate(scene);
  for(const sx of [-1,1]){
    const makerY=pool?0:(l+.016)/4,height=-.131,edge=w+outer-.012;
    box(scene,'bronze maker badge mounting',brass,.0034,.237,.041,sx*(edge+.0017),makerY,height);
    plaque(scene,'engraved makers badge',label,.233,.037,sx*(edge+.00355),makerY,height,sx*Math.PI/2);
    for(const end of [-1,1]){
      const y=makerY+end*.105;
      const fixing=Array.from({length:13},(_,i):[number,number,number]=>[sx*(edge+.00375),y+.0018*Math.cos(i*Math.PI/6),height+.0018*Math.sin(i*Math.PI/6)]);
      patch(scene,'maker badge flush brass rivet',brass,fixing);
    }
  }
  if(sport==='snooker'){
    const mark=finish(scene,'chalk baulk markings','#91af83',.96);
    const by=-l+.737;
    face(scene,'baulk line',mark,[[-w,by-.001],[w,by-.001],[w,by+.001],[-w,by+.001]],.0005);
    const a:Point[]=[],b:Point[]=[];
    for(let i=0;i<=48;i++){const phi=Math.PI+i*Math.PI/48;
      a.push([.292*Math.cos(phi),by+.292*Math.sin(phi)]);b.push([.2904*Math.cos(phi),by+.2904*Math.sin(phi)]);}
    face(scene,'baulk D',mark,[...a,...b.reverse()],.00055);
  }
  for(const mesh of scene.meshes.slice(tableStart))if(mesh instanceof Mesh)shadePocketSurface(mesh,sport,venue);
  const meshes=mergeStatic(scene,first), materials=scene.materials.slice(initialMaterials);
  // PBR creates a scene-wide BRDF lookup on first use. Only release texture slots owned by the venue.
  const textures=new Set<BaseTexture>();
  for(const m of materials){
    const slots=m as Material & {albedoTexture?:BaseTexture;diffuseTexture?:BaseTexture;bumpTexture?:BaseTexture;emissiveTexture?:BaseTexture;ambientTexture?:BaseTexture;lightmapTexture?:BaseTexture;metallicTexture?:BaseTexture};
    for(const t of [slots.albedoTexture,slots.diffuseTexture,slots.bumpTexture,slots.emissiveTexture,slots.ambientTexture,slots.lightmapTexture,slots.metallicTexture])if(t)textures.add(t);
  }
  const map=shadowMap.getShadowMap();
  if(map){
    map.refreshRate=0;
    map.renderList=meshes.filter(m=>!m.metadata?.cutaway&&m.material?.getClassName()==='PBRMaterial'&&!m.material.needAlphaBlending()&&!['woven olive wool','satin smoked herringbone oak','woven rug selvedge'].includes(m.material.name));
    for(const m of meshes)m.receiveShadows=m.material?.getClassName()==='PBRMaterial';
    map.resetRefreshCounter();
  }
  const boundaries=roomBounds(w,l,venue);
  const cutaways=meshes.filter(m=>m.metadata?.cutaway);
  const rigBottom=Math.min(boundaries.ceiling,...cutaways.filter(m=>m.metadata.cutaway==='ceiling')
    .map(m=>m.getBoundingInfo().boundingBox.minimumWorld.y));
  let interior=false,wide=true,mask=-1;
  let eye:{x:number;y:number;z:number}|undefined;
  function showCutaways(){
    const roof=interior&&(!eye||eye.y<rigBottom-.07);
    const nearSide=(interior||!wide)&&(!eye||eye.x<boundaries.width-.25);
    const head=(interior||wide)&&(!eye||eye.z<boundaries.length-.25);
    const next=Number(roof)+2*Number(nearSide)+4*Number(head);
    if(next===mask)return;
    mask=next;
    for(const m of cutaways)m.setEnabled(m.metadata.cutaway==='ceiling'?roof:m.metadata.cutaway==='x'?nearSide:head);
  }
  function dress(d:TableDress){
    const tone=(hex:string)=>Color3.FromHexString(hex).toLinearSpace();
    const timber=d.timber==='espresso'?'#9c8375':d.timber==='honey'?'#ffdfab':pool?'#e7d3b9':'#c9af93';
    wood.albedoColor=tone(timber);apron.albedoColor=tone(timber).scale(.76);
    wood.clearCoat.roughness=d.timber==='honey'?.18:d.timber==='espresso'?.25:pool?.205:.235;
    const ink=d.cloth==='petrol'?'#226f79':d.cloth==='sage'?'#43794d':pool?'#388fa2':'#32794a';
    cloth.albedoColor=tone(ink);rubber.albedoColor=tone(ink).scale(.83);
  }
  dress(tableDress());
  return {
    dress,
    showCamera(mode:string,landscape:boolean){interior=mode==='cue';wide=landscape;showCutaways();},
    updateCameraPosition(position:{x:number;y:number;z:number}){eye=position;showCutaways();},
    dispose(){for(const m of meshes)m.dispose();for(const m of materials)m.dispose();for(const tex of textures)tex.dispose();}
  };
}
