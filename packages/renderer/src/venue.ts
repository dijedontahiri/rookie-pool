import {wallIllumination} from './wall-light'
import {ambientBounce,floorUV,receiveBounce} from './bounce'
import {VertexBuffer} from '@babylonjs/core/Buffers/buffer'
import {Color3} from '@babylonjs/core/Maths/math.color'
import {Texture} from '@babylonjs/core/Materials/Textures/texture'
import {StandardMaterial} from '@babylonjs/core/Materials/standardMaterial'
import {CreatePlane} from '@babylonjs/core/Meshes/Builders/planeBuilder'
import { displayGallery, playersBench, readingLamp } from './gallery'
import {courtyard,courtyardBay,curtain} from './window'
import type {Scene} from '@babylonjs/core/scene'
import type {Material} from '@babylonjs/core/Materials/material'
import {bands,box,circle,face,roundedRect,tube,world,type Point} from './geometry'
import {decal,finish,painted,shadow} from './materials'

import { roomBounds, type VenueId } from '../../domain/club-room'
import { buildMatchHall } from './match-halls'
import { surfaceResponse, tiledMap as tile } from './surfaces'
function opal(scene:Scene,name:string,hex:string){
  const m=new StandardMaterial(name,scene);m.diffuseColor=Color3.FromHexString(hex)
  m.emissiveColor=Color3.FromHexString(hex).scale(.91);m.specularColor=Color3.White().scale(.16)
  return m
}
export function buildRoom(scene:Scene,w:number,l:number,snooker=false,venue:VenueId='club'){
  if(venue!=='club')return buildMatchHall(scene,w,l,venue,snooker)
  const firstRoomMesh=scene.meshes.length
  const {width:rw,length:rl,floor,ceiling}=roomBounds(w,l)
  const walnut=finish(scene,'smoked oak wall joinery','#a28769',.44)
  walnut.albedoTexture=tile(scene,new URL('../assets/grey-oak-veneer-01-color.webp',import.meta.url).href)
  walnut.bumpTexture=tile(scene,new URL('../assets/grey-oak-veneer-01-normal.webp',import.meta.url).href,true)
  walnut.bumpTexture.level=.22
  walnut.clearCoat.isEnabled=true;walnut.clearCoat.intensity=.18;walnut.clearCoat.roughness=.36
  const black=finish(scene,'recessed shadow gaps','#29231d',.70)
  const brass=finish(scene,'aged brass wall hardware','#a38c61',.30,.73)
  const bead=finish(scene,'oiled moulding','#74604b',.45)
  const stone=finish(scene,'trowelled lime plaster','#9b9983',.93)
  const plaster=tile(scene,new URL('../assets/lime-plaster.jpg',import.meta.url).href)
  const relief=tile(scene,new URL('../assets/plaster-normal.jpg',import.meta.url).href,true)
  plaster.uScale=relief.uScale=3;plaster.vScale=relief.vScale=1.55
  stone.albedoTexture=plaster;stone.bumpTexture=relief
  stone.bumpTexture.level=.32
  const plasterResponse=surfaceResponse(scene,stone,new URL('../assets/club-plaster-orm.webp',import.meta.url).href)
  plasterResponse.uScale=plaster.uScale;plasterResponse.vScale=plaster.vScale
  const parquet=finish(scene,'satin smoked herringbone oak','#c6a68b',.52)
  parquet.albedoTexture=tile(scene,new URL('../assets/oak-parquet.jpg',import.meta.url).href)
  surfaceResponse(scene,parquet,new URL('../assets/club-parquet-orm.webp',import.meta.url).href,new URL('../assets/club-parquet-normal.webp',import.meta.url).href,.44)
  parquet.roughness=.98;parquet.metallicF0Factor=.38;parquet.environmentIntensity=.58
  const indirect=ambientBounce(scene,snooker,'floor')
  receiveBounce(parquet,indirect)
  const floorMesh=face(scene,'herringbone parquet',parquet,[[-rw-.2,-rl-.2],[rw+.2,-rl-.2],[rw+.2,rl+.2],[-rw-.2,rl+.2]],floor,[],([x,y])=>[x*.69,y*.69])
  floorUV(floorMesh,rw*2+.4,rl*2+.4)
  const carpet=finish(scene,'woven olive wool','#606b67',.97)
  carpet.metallicF0Factor=.42;carpet.directIntensity=.72
  const wool=painted(scene,'olive and umber herringbone yarn',256,256,ctx=>{
    const im=ctx.createImageData(256,256);let seed=5373
    for(let y=0,i=0;y<256;y++)for(let x=0;x<256;x++,i+=4){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      const column=Math.floor(x/32),spine=x%32
      const twill=Math.cos(2*Math.PI*(y+(column%2?31-spine:spine)*.68)/6.4)
      const weft=Math.cos(2*Math.PI*y/3.2),warp=Math.cos(2*Math.PI*x/4)
      const slub=Math.sin(2*Math.PI*x/64+.6*Math.sin(2*Math.PI*y/128))
      const dye=(column%2?5:-5)+6*slub
      const loop=185+10*twill+4*weft+3*warp+(seed/4294967296-.5)*17
      im.data[i]=loop+dye;im.data[i+1]=loop+2;im.data[i+2]=loop-7-dye*.35;im.data[i+3]=255
    }
    ctx.putImageData(im,0,0)
  })
  wool.wrapU=wool.wrapV=Texture.WRAP_ADDRESSMODE;wool.anisotropicFilteringLevel=8;carpet.albedoTexture=wool
  const rug=roundedRect(w+.64,l+.69,.055)
  receiveBounce(carpet,indirect)
  const rugMesh=face(scene,'fitted wool rug',carpet,rug,floor+.005,[],([x,y])=>[x*1.75,y*1.75])
  floorUV(rugMesh,rw*2+.4,rl*2+.4)
  const binding=finish(scene,'woven rug selvedge','#6c6456',.96)
  for(const [inset,width] of [[.010,.011],[.038,.0038]])face(scene,'rug binding',binding,roundedRect(w+.64-inset,l+.69-inset,.045),floor+.006,[roundedRect(w+.64-inset-width,l+.69-inset-width,.041)])
  const contact=shadow(scene,'slate frame occlusion on wool',.29,true)
  const fw=w+.47,fl=l+.41
  face(scene,'cabinet floor contact',contact,[[-fw,-fl],[fw,-fl],[fw,fl],[-fw,fl]],floor+.0054,[],([x,y])=>[.5+x/(2*fw),.5+y/(2*fl)])
  const lampGlass=opal(scene,'opal lamp glass','#ffe4ac')
  const windowGlass=courtyard(scene)
  const bayWindow={half:1.30,sill:-.31,head:1.71}
  const windowShade=finish(scene,'window well','#504d3f',.83)
  const linen=finish(scene,'heavy olive drapery','#58574a',.90)
  linen.bumpTexture=tile(scene,new URL('../assets/caban-normal.webp',import.meta.url).href,true);linen.bumpTexture.level=.23
  linen.sheen.isEnabled=true;linen.sheen.intensity=.32;linen.sheen.color=Color3.FromHexString('#a8a18a')
  const wash=decal(scene,'sconce wall illumination',painted(scene,'lamp light falloff',192,256,ctx=>{
    const im=ctx.createImageData(192,256)
    for(let y=0,i=0;y<256;y++)for(let x=0;x<192;x++,i+=4){
      const dx=(x-96)/96,dy=(y-128)/128,spread=.14+.64*Math.abs(dy)
      const level=.36*Math.exp(-2.7*(dx/spread)**2-2.9*dy*dy)+.14*Math.exp(-5*(dx*dx+dy*dy))
      im.data[i]=234;im.data[i+1]=172;im.data[i+2]=88;im.data[i+3]=Math.round(135*level*(1-Math.abs(dy)))
    }ctx.putImageData(im,0,0)
  }))
  function lathe(name:string,mat:Material,x:number,y:number,levels:[number,number][]){
    return bands(scene,name,mat,levels.map(([h,r])=>({p:circle(x,y,r,32),h})))
  }
  for(const wall of ['back','front','head','foot'] as const){
    const first=scene.meshes.length,long=wall==='back'||wall==='front',sign=wall==='back'||wall==='head'?-1:1,extent=long?rl:rw
    const at=(u:number,depth:number):Point=>long?[sign*(rw-depth),u]:[u,sign*(rl-depth)]
    function stock(name:string,mat:Material,u:number,h:number,width:number,height:number,depth:number,reveal:number){
      const [x,y]=at(u,reveal)
      const part=box(scene,name,mat,long?depth:width,long?width:depth,height,x,y,h)
      if(mat===walnut||mat===stone){
        const xyz=part.getVerticesData(VertexBuffer.PositionKind)!,normals=part.getVerticesData(VertexBuffer.NormalKind)!,uv:number[]=[]
        for(let i=0;i<xyz.length;i+=3){
          const run=long?-xyz[i+2]:xyz[i],deep=long?xyz[i]:-xyz[i+2],up=xyz[i+1]
          if(mat===stone)uv.push(.50+(u+run)/(extent*2),(h+up-floor)/(ceiling-floor))
          else{
            // A real board runs its grain along the long dimension. End grain uses the narrow edge.
            const sideFace=Math.abs(normals[i+(long?2:0)])>.8,flat=Math.abs(normals[i+1])>.8
            const a=sideFace?deep:run,b=flat?deep:up,vertical=height>width
            uv.push((vertical?b:a)*.90+.37+u*.47,(vertical?a:b)*.90+.28+h*.63)
          }
        }
        part.setVerticesData(VertexBuffer.UVKind,uv)
      }
      return part
    }
    function panel(name:string,mat:Material,u:number,h:number,width:number,height:number,depth:number){
      const [x,y]=at(u,depth),m=CreatePlane(name,{width,height,sideOrientation:2},scene)
      m.position=world(x,y,h);m.rotation.y=long?(sign<0?Math.PI/2:-Math.PI/2):(sign<0?Math.PI:0);m.material=mat;m.isPickable=false
      return m
    }
    // Each wall has a solid base, recessed field and continuous projecting picture rail.
    const centre=wall==='head'?.18:-.20,ww=1.62,hh=1.31,zc=.91
    if(wall==='back'){
      displayGallery(scene,-rw,extent,floor,ceiling,stone,walnut,bead,brass,bayWindow)
      courtyardBay(scene,-rw,bayWindow.half,bayWindow.sill,bayWindow.head,walnut,bead,brass,windowGlass)
    }
    else if(long){stock('wall substrate',stone,0,(ceiling+floor)/2,2*extent+.13,ceiling-floor,.15,-.078)}
    else{
      const min=-extent-.065,max=extent+.065,left=centre-ww/2,right=centre+ww/2
      stock('window pier',stone,(min+left)/2,(ceiling+floor)/2,left-min,ceiling-floor,.15,-.078)
      stock('window pier',stone,(max+right)/2,(ceiling+floor)/2,max-right,ceiling-floor,.15,-.078)
      stock('window head',stone,centre,(ceiling+zc+hh/2)/2,ww,ceiling-zc-hh/2,.15,-.078)
      stock('window apron',stone,centre,(floor+zc-hh/2)/2,ww,zc-hh/2-floor,.15,-.078)
    }
    // The low bay sill interrupts the dado. Every piece of joinery ends at its jamb.
    const spans=wall==='back'?[[-extent,-bayWindow.half],[bayWindow.half,extent]]:[[-extent,extent]]
    for(const [left,right] of spans){
      const span=right-left,mid=(left+right)/2
      stock('recessed oak dado',walnut,mid,-.297,span,.98,.047,.012)
      const divisions=Math.max(2,Math.round(span/.53)),bay=span/divisions
      for(let i=0;i<divisions;i++){
        const centre=left+bay*(i+.5)
        stock('raised panel',walnut,centre,-.292,bay-.102,.674,.022,.045)
        for(const side of [-1,1]){
          stock('panel moulding',bead,centre+side*(bay/2-.048),-.289,.012,.706,.016,.054)
          stock('panel moulding',bead,centre,-.289+side*.351,bay-.087,.013,.017,.054)
        }
        stock('frame stile',walnut,centre-bay/2,-.282,.047,.90,.044,.047)
      }
      stock('skirting',walnut,mid,floor+.071,span,.142,.085,.046)
      stock('skirting cap',bead,mid,floor+.147,span,.018,.079,.052)
      stock('dado upper rail',walnut,mid,.13,span,.117,.068,.045)
      stock('dado chair rail',bead,mid,.197,span,.032,.088,.053)
      stock('picture rail',walnut,mid,1.58,span,.032,.041,.026)
    }
    stock('coffer cornice lower',walnut,0,ceiling-.12,2*extent,.09,.140,.055)
    stock('coffer cornice upper',bead,0,ceiling-.051,2*extent,.065,.194,.079)
    const sconce=(u:number)=>{
      const z=.72
      panel('light spread on plaster',wash,u,z,.87,1.00,.004)
      stock('sconce backplate',brass,u,z,.095,.25,.024,.028)
      const [x,y]=at(u,.144),[a,b]=at(u,.047)
      tube(scene,'sconce arm',brass,[[a,b,z-.085],[x,y,z-.085],[x,y,z-.038]],.014,16)
      lathe('lamp socket',brass,x,y,[[z-.055,.045],[z-.043,.047],[z-.038,.031],[z+.007,.031]])
      lathe('tapered opal shade',lampGlass,x,y,[[z,.049],[z+.009,.051],[z+.174,.080],[z+.18,.079]])
      face(scene,'lamp lid',lampGlass,circle(x,y,.079),z+.18)
      lathe('shade rim',brass,x,y,[[z+.17,.080],[z+.178,.081]])
    }
    if(wall==='back'){
      sconce(-2.65);sconce(2.65)
      for(const side of [-1,1]){
        stock('bay casing',walnut,side*(bayWindow.half+.028),.70,.055,2.10,.084,.041)
        stock('bay casing bead',bead,side*(bayWindow.half+.061),.70,.016,2.10,.064,.051)
      }
    }else if(wall==='front'){
      sconce(-extent*.52);sconce(extent*.52)
      const rack=-extent*.73
      stock('house cue rack',walnut,rack,-.699,.392,.038,.120,.083)
      stock('house cue clip bar',walnut,rack,.26,.392,.038,.073,.062)
      const maple=finish(scene,'house cue maple','#c4a375',.37)
      for(let i=0;i<4;i++){const [x,y]=at(rack+(i-1.5)*.082,.10)
        lathe('house cue butt',walnut,x,y,[[-.675,.014],[-.29,.013],[-.03,.011]])
        lathe('house cue shaft',maple,x,y,[[-.03,.011],[.70,.0058]])
      }
    }else if(wall==='head'||wall==='foot'){
      if(wall==='foot'){
        const coaching=finish(scene,'club coaching plate','#eee7c9',.86)
        coaching.albedoTexture=painted(scene,'printed cut-shot study',512,436,c=>{
          c.fillStyle='#ded5b8';c.fillRect(0,0,512,436)
          c.strokeStyle='#778877';c.lineWidth=2;c.strokeRect(18,18,476,400)
          c.fillStyle='#223a37';c.font='italic 38px Georgia';c.fillText('The cut shot',38,68)
          c.lineWidth=5;c.strokeStyle='#344b42';c.strokeRect(47,98,418,260)
          c.fillStyle='#344b42';c.beginPath();c.arc(456,108,13,0,2*Math.PI);c.fill()
          c.lineWidth=2;c.setLineDash([8,7]);c.beginPath();c.moveTo(96,284);c.lineTo(254,226);c.lineTo(452,111);c.stroke();c.setLineDash([])
          for(const [x,y,ink] of [[96,284,'#f5efda'],[281,210,'#a95139']] as const){
            c.beginPath();c.arc(x,y,16,0,2*Math.PI);c.fillStyle=ink;c.fill();c.stroke()
          }
          c.setLineDash([3,3]);c.beginPath();c.arc(254,226,16,0,2*Math.PI);c.stroke()
          c.fillStyle='#405549';c.font='15px Georgia';c.fillText('ROOKIE CLUB     /     COACHING COLLECTION',42,393)
        })
        stock('brass coaching print frame',brass,-1.76,.84,.78,.673,.044,.048)
        panel('club coaching print',coaching,-1.76,.84,.752,.645,.072)
        const x=1.51,z=.84,fw=.80,fh=.696
        const paper=finish(scene,'rag paper window mount','#beaf94',.94)
        const print=finish(scene,'silver gelatin club print','#d7cbb4',.84)
        print.albedoTexture=tile(scene,new URL('../assets/waldorf-billiard-room-1902.webp',import.meta.url).href)
        print.metallicF0Factor=.26
        stock('framed billiard room photograph',bead,x,z,fw,fh,.041,.038)
        stock('archival window mount',paper,x,z,fw-.035,fh-.035,.003,.060)
        panel('Waldorf billiard room, circa 1902',print,x,z+.008,.661,.541,.063)
        for(const dir of [-1,1]){
          stock('framing fillet',brass,x+dir*(fw/2-.015),z,.003,fh-.026,.003,.064)
          stock('framing fillet',brass,x,z+dir*(fh/2-.015),fw-.026,.003,.003,.064)
        }
      }
      // The sash projects into the room. Structural mullions, glass, sill and curtains each occlude it.
      const u=centre
      panel('clear end window',windowGlass,u,zc,ww+.01,hh+.01,-.135)
      const leftMount=at(u-ww*.5-.19,.21),rightMount=at(u+ww*.5+.19,.21),rodHeight=zc+hh*.5+.16
      tube(scene,'brass curtain pole',brass,[[...leftMount,rodHeight],[...rightMount,rodHeight]],.010,16)
      for(const side of [-1,1]){
        const bracket=at(u+side*(ww*.5+.13),.045),end=at(u+side*(ww*.5+.13),.21)
        tube(scene,'curtain pole bracket',brass,[[...bracket,rodHeight-.05],[...end,rodHeight-.05],[...end,rodHeight]],.006,12)
        stock('window jamb return',windowShade,u+side*(ww/2-.015),zc,.031,hh,.234,-.020)
        stock('window head return',windowShade,u,zc+side*(hh/2-.013),ww,.026,.234,-.020)
        stock('window casing',walnut,u+side*(ww/2+.033),zc,.073,hh+.19,.092,.047)
        stock('window casing',bead,u,zc+side*(hh/2+.039),ww+.17,.075,.095,.048)
        curtain(scene,linen,at,u,zc,ww,hh,side)
      }
      // Blades have a distinct top, edge and shadow below, with actual space between each one.
      for(let j=0;j<6;j++){
        const blade=stock('tilted timber blind',bead,u,zc+hh/2-.037-j*.038,ww-.048,.0038,.044,.023)
        blade.rotation.x=sign*.32
      }
      for(const offset of [-.58,.58]){
        const [x,y]=at(u+offset,.04)
        tube(scene,'woven ladder cord',linen,[[x,y,zc+hh*.5-.222],[x,y,zc+hh*.5]],.0023,6)
      }
      for(let i=-2;i<=2;i++)stock('wood glazing bar',walnut,u+i*(ww/6),zc,.016,hh,.032,-.086)
      for(const h of [zc-.225,zc+.225])stock('sash crossbar',walnut,u,h,ww,.023,.036,-.083)
      stock('window sill',walnut,u,zc-hh/2-.065,ww+.22,.059,.20,.118)
    }
    const cut=wall==='front'?'x':wall==='head'?'z':null
    if(cut)for(const mesh of scene.meshes.slice(first))mesh.metadata={cutaway:cut}
  }
  playersBench(scene,-rw,2.03,floor,walnut,brass)
  playersBench(scene,-rw,-2.03,floor,walnut,brass)
  readingLamp(scene,rw-.64,-.84,floor,walnut,brass)
  // Physical overhead light visible from inside the room; broadcast cameras look past the rig.
  const fixtures=scene.meshes.length
  box(scene,'coffered plaster ceiling',stone,rw*2+.14,rl*2+.14,.083,0,0,ceiling+.042)
  for(const side of [-1,1])box(scene,'long ceiling beam',walnut,.11,rl*2,.113,side*rw*.48,0,ceiling-.041)
  for(let i=-2;i<=2;i++)box(scene,'cross ceiling beam',walnut,2*rw,.095,.087,0,i*rl*.37,ceiling-.034)
  const lower=1.27,spacing=l*.59
  const enamel=finish(scene,'bottle green enamel over spun brass','#355149',.28,.22)
  enamel.clearCoat.isEnabled=true;enamel.clearCoat.intensity=.61;enamel.clearCoat.roughness=.18
  const enamelInside=finish(scene,'ivory reflector enamel','#e8ddc2',.42,.08)
  tube(scene,'billiard lantern brass gallery',brass,[[0,-spacing-.055,lower+.44],[0,spacing+.055,lower+.44]],.020,16)
  for(const side of [-1,1]){
    const y=side*spacing*.70
    tube(scene,'rigid lantern suspension',brass,[[0,y,lower+.435],[0,y,ceiling-.035]],.007,12)
    lathe('stepped suspension rose',brass,0,y,[[ceiling-.06,.014],[ceiling-.038,.027],[ceiling-.026,.043],[ceiling-.006,.053]])
  }
  const shadeRadius=snooker?.29:.255
  for(const y of [-spacing,0,spacing]){
    tube(scene,'lampholder drop',brass,[[0,y,lower+.27],[0,y,lower+.45]],.012,12)
    const section=[[0,1],[.012,1.012],[.023,.99],[.083,.77],[.159,.52],[.203,.39],[.220,.34],[.244,.335],[.251,.285]]
    lathe('spun enamel billiard shade',enamel,0,y,section.map(([h,r])=>[lower+h,shadeRadius*r]))
    lathe('cream enamel inside shade',enamelInside,0,y,section.slice(0,6).map(([h,r])=>[lower+h+.0009,shadeRadius*r-.003]))
    lathe('brass hem on enamel shade',brass,0,y,[[lower-.003,shadeRadius-.003],[lower-.002,shadeRadius+.002],[lower+.006,shadeRadius+.005],[lower+.011,shadeRadius+.001]])
    lathe('vented brass lamp socket',brass,0,y,[[lower+.25,.07],[lower+.264,.074],[lower+.277,.047],[lower+.294,.041]])
    const lens=circle(0,y,shadeRadius*.78,48)
    face(scene,'opal diffuser',lampGlass,lens,lower+.047)
  }
  for(const mesh of scene.meshes.slice(fixtures))mesh.metadata={cutaway:'ceiling'}
  wallIllumination(scene,firstRoomMesh,snooker,rw,rl,floor,ceiling)
  for(const mesh of scene.meshes.slice(firstRoomMesh))mesh.metadata={...mesh.metadata,room:true}
}
