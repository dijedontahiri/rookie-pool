import { createRest } from './rest';
import { cueMeasurements, restTypes } from '../../club/tools';
import { cueWardrobe } from './cue-finish';
import type { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion,Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Material } from '@babylonjs/core/Materials/material';
import { TABLES,type Ball,type Sport } from '../../domain';
import type { AimState } from './pieces';
import { decal,finish,painted,shadow } from './materials';
import { tiledMap } from './surfaces';
import { face } from './geometry';
import { ribbons,type XYZ } from './ribbons';

type Wood=ReturnType<typeof finish>;
type Profile=readonly (readonly [number,number])[];

// Profile distances and diameters are metres measured from the very front of the leather crown.
function lathe(scene:Scene,parent:TransformNode,name:string,profile:Profile,material:Wood){
  const geom=new VertexData(),positions:number[]=[],normals:number[]=[],uv:number[]=[],tri:number[]=[];
  const detail=40,first=profile[0][0],span=profile.at(-1)![0]-first||1;
  for(let row=0;row<profile.length;row++){
    const [y,d]=profile[row],prev=profile[Math.max(row-1,0)],next=profile[Math.min(profile.length-1,row+1)];
    const dy=next[0]-prev[0],dr=(next[1]-prev[1])*.5,len=Math.hypot(dy,dr)||1;
    for(let i=0;i<=detail;i++){
      const u=i/detail,cos=Math.cos(u*2*Math.PI),sin=Math.sin(u*2*Math.PI);
      positions.push(cos*d*.5,y,sin*d*.5);normals.push(cos*dy/len,-dr/len,sin*dy/len);uv.push(u,(y-first)/span);
      const a=row*(detail+1)+i,b=a+detail+1;
      if(row+1<profile.length&&i<detail)tri.push(a,b,a+1,a+1,b,b+1);
    }
  }
  geom.positions=positions;geom.normals=normals;geom.uvs=uv;geom.indices=tri;
  const part=new Mesh(name,scene);geom.applyToMesh(part);part.material=material;part.parent=parent;part.isPickable=false;part.receiveShadows=true;
  return part;
}

function wood(scene:Scene,kind:'ash'|'maple'|'walnut'){
  const m=finish(scene,'cue '+kind,'#ffffff',kind==='walnut'?.36:.43);
  m.clearCoat.isEnabled=true;m.clearCoat.intensity=.12;m.clearCoat.roughness=.39;
  if(kind==='walnut'){
    const grain=tiledMap(scene,new URL('../assets/walnut-veneer-color.webp',import.meta.url).href);
    grain.uScale=.12;grain.vScale=.36;grain.uOffset=.27;grain.vOffset=.13;
    m.albedoTexture=grain;m.albedoColor=Color3.FromHexString('#be9d79').toLinearSpace();
    m.roughness=.31;
  }else{
    const ash=kind==='ash';
    m.albedoTexture=tiledMap(scene,ash?new URL('../assets/ash-turned.webp',import.meta.url).href:
      new URL('../assets/white-maple-turned.webp',import.meta.url).href);
    m.bumpTexture=tiledMap(scene,ash?new URL('../assets/ash-turned-normal.webp',import.meta.url).href:
      new URL('../assets/white-maple-turned-normal.webp',import.meta.url).href,true);
    m.bumpTexture.level=.34;m.roughness=ash?.48:.43;
    m.clearCoat.intensity=.23;m.clearCoat.roughness=.32;
  }
  return m;
}

/** Cut the four points and veneers into the forearm. Adjacent strips share their boundary exactly. */
function forearm(scene:Scene,parent:TransformNode,stock:Wood,veneer:Wood,ebony:Wood){
  const widths=[8,2,9,2,8],parts=[stock,veneer,ebony,veneer,stock];
  const start=.7505,end=1.098,stations=[start,.797,.815,...Array.from({length:16},(_,i)=>.815+(i+1)*(end-.815)/16)];
  for(const material of [stock,veneer,ebony]){
    const pos:number[]=[],normal:number[]=[],uv:number[]=[],indices:number[]=[];
    for(let q=0;q<4;q++)for(let band=0;band<5;band++){
      if(parts[band]!==material)continue;
      const first=pos.length/3,n=widths[band];
      for(let j=0;j<stations.length;j++){
        const y=stations[j],r=(.0217+(y-start)*(.0284-.0217)/(1.1-start))*.5;
        const edge=.62*Math.max(0,y-.797)/(end-.797),inner=.565*Math.max(0,y-.815)/(end-.815);
        const cut=[-Math.PI/4,-edge,-inner,inner,edge,Math.PI/4];
        for(let i=0;i<=n;i++){
          const angle=q*Math.PI/2+cut[band]+(cut[band+1]-cut[band])*i/n,cs=Math.cos(angle),sn=Math.sin(angle);
          pos.push(r*cs,y,r*sn); normal.push(cs,-.00958,sn); uv.push(angle/(2*Math.PI),(y-start)/(end-start));
          if(i<n&&j+1<stations.length){
            const k=first+j*(n+1)+i,next=k+n+1;
            if(cut[band+1]-cut[band]>1e-7)indices.push(k,next,k+1);
            const nextY=stations[j+1];
            if(band===0||band===4||nextY>(band===2?.815:.797))indices.push(k+1,next,next+1);
          }
        }
      }
    }
    const data=new VertexData();data.positions=pos;data.normals=normal;data.uvs=uv;data.indices=indices;
    const part=new Mesh('pool forearm '+material.name,scene);data.applyToMesh(part);part.material=material;
    part.parent=parent;part.isPickable=false;part.receiveShadows=true;
  }
}
/** Each ebony point feathers into the ash. The angular boundary meets the neighbouring
 * point at the butt, so there is no painted pattern or second cylinder over the shaft. */
function snookerSplice(scene:Scene,root:TransformNode,ash:Wood,ebony:Wood,veneer:Wood){
  const from=.884,to=1.337,stocks=[ash,veneer,ebony];
  for(const [band,material] of stocks.entries()){
    const positions:number[]=[],normals:number[]=[],uvs:number[]=[],indices:number[]=[];
    const stations=[...Array.from({length:37},(_,i)=>from+i*(to-from)/36).filter(y=>y<1.099||y>1.1133),1.099,1.1133].sort((a,b)=>a-b);
    const rows=stations.length-1,cols=9;
    for(let q=0;q<4;q++)for(const side of [-1,1]){
      const offset=positions.length/3;
      for(let j=0;j<=rows;j++){
        const y=stations[j],t=(y-from)/(to-from),r=(.0231+.0138*(y-from))*.5;
        const start=.035+.14*(q%2),spread=Math.min(1,Math.max(0,(t-start)/(.98-start)));
        const outer=Math.PI*.25*Math.pow(spread,.77),inner=Math.max(0,outer-.029*Math.sin(Math.PI*spread));
        const edge=[Math.PI/4,outer,inner,0];
        for(let i=0;i<=cols;i++){
          const angle=q*Math.PI/2+side*(edge[band]+(edge[band+1]-edge[band])*i/cols);
          const cs=Math.cos(angle),sn=Math.sin(angle);
          positions.push(r*cs,y,r*sn);normals.push(cs,-.0069,sn);uvs.push(angle/(2*Math.PI),(y-from)/(to-from));
          if(i<cols&&j<rows&&y!==1.099){const a=offset+j*(cols+1)+i,b=a+cols+1;
            if(side<0)indices.push(a,b,a+1,a+1,b,b+1);else indices.push(a,a+1,b,a+1,b+1,b);}
        }
      }
    }
    const data=new VertexData();Object.assign(data,{positions,normals,uvs,indices});
    const part=new Mesh('snooker hand splice '+material.name,scene);data.applyToMesh(part);
    part.parent=root;part.material=material;part.isPickable=false;part.receiveShadows=true;
  }
}

export function createCueModel(scene:Scene){
  const maple=wood(scene,'maple'),ash=wood(scene,'ash'),splice=finish(scene,'spliced ebony grain','#332e29',.33),walnut=wood(scene,'walnut');
  const spliceGrain=tiledMap(scene,new URL('../assets/walnut-veneer-color.webp',import.meta.url).href);
  spliceGrain.uScale=.18;spliceGrain.vScale=.58;splice.albedoTexture=spliceGrain;
  const ebony=finish(scene,'cue ebonised heel','#342c25',.43),brass=finish(scene,'cue brass joint','#9b8a65',.32,.66);
  const ivory=finish(scene,'aged pool ferrule','#ffffff',.54),leather=finish(scene,'compressed leather tip','#ffffff',.83);
  const chalk=finish(scene,'chalk on leather crown','#ffffff',.95),bumper=finish(scene,'cue heel bumper','#24231e',.86);
  for(const [kind,mat] of [['ferrule',ivory],['leather',leather],['chalk',chalk]] as const){
    mat.albedoTexture=painted(scene,'cue '+kind+' surface',128,64,ctx=>{
      const pixels=ctx.createImageData(128,64);let seed=981;
      for(let y=0,i=0;y<64;y++)for(let x=0;x<128;x++,i+=4){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const grain=seed/4294967296-.5;
        const ply=Math.cos(y*2*Math.PI/13)*2.4,tooling=Math.sin(x*.72+.20*Math.sin(y*.14))*1.7;
        const base=kind==='chalk'?[77,103,110]:kind==='leather'?[73,58,48]:[219,207,178];
        const texture=kind==='chalk'?grain*33:kind==='leather'?grain*16+ply:grain*3+tooling;
        const residue=kind==='leather'?Math.max(0,.34-y/64+grain*.28):0;
        for(let c=0;c<3;c++)pixels.data[i+c]=base[c]+texture+residue*[-10,41,56][c];
        pixels.data[i+3]=255;
      }
      ctx.putImageData(pixels,0,0);
    });
  }
  const veneer=finish(scene,'boxwood splice veneer','#d8b984',.35);
  const points=finish(scene,'ebony splice points','#302720',.29);
  const wrap=finish(scene,'pressed Irish linen grip','#3a3c37',.82);
  const linen=painted(scene,'twisted linen filaments',128,128,ctx=>{
    const tex=ctx.createImageData(128,128);
    for(let y=0,i=0;y<128;y++)for(let x=0;x<128;x++,i+=4){
      const thread=2*Math.PI*(y*8/128+x/128),strand=Math.cos(thread+.23*Math.sin(x*Math.PI/4));
      const fleck=Math.max(0,Math.cos(x*Math.PI/8+Math.sin(thread)*1.6))**5;
      const value=174+18*strand+fleck*44;
      tex.data[i]=tex.data[i+1]=tex.data[i+2]=value;tex.data[i+3]=255;
    }ctx.putImageData(tex,0,0);
  });
  linen.vScale=35;wrap.albedoTexture=linen;
  const wardrobe=cueWardrobe({maple,ash,walnut,splice,ebony,brass,wrap,veneer});
  const materials=[maple,ash,splice,walnut,ebony,brass,ivory,leather,chalk,bumper,veneer,points,wrap];
  const node=new TransformNode('playing cue',scene);node.rotationQuaternion=Quaternion.Identity();
  function make(sport:Sport){
    const root=new TransformNode(sport+' measured cue',scene);root.parent=node;
    const add=(name:string,points:Profile,m:Wood)=>lathe(scene,root,sport+' '+name,points,m);
    const d=cueMeasurements[sport].tip;
    add('chalked crown',[[0,.0003],[.00045,d*.48],[.00115,d*.80],[.0022,d]],chalk);
    add('pressed tip sides',[[.00218,d],[.0046,d]],leather);
    if(sport==='pool'){
      add('ivorine ferrule',[[.0046,d-.00022],[.00495,d],[.0188,.0125],[.0196,.01255]],ivory);
      add('conditioned maple pro taper',[[.0196,.01255],[.19,.0128],[.34,.0133],[.51,.0156],[.64,.0184],[.745,.0216]],maple);
      add('pinned joint',[[.745,.0216],[.749,.0217]],ebony);
      add('joint washer',[[.749,.0217],[.7505,.0217]],brass);
      forearm(scene,root,walnut,veneer,points);
      add('forearm collar',[[1.098,.0284],[1.105,.0285]],ebony);
      add('fine joint ring',[[1.103,.02860],[1.1045,.02861]],brass);
      add('spiral linen wrap',[[1.105,.0285],[1.113,.02865],[1.357,.0308],[1.365,.0308]],wrap);
      add('butt sleeve',[[1.365,.0308],[1.447,.0311]],walnut);
      add('sleeve collar',[[1.365,.03089],[1.374,.03093]],ebony);
      add('sleeve ring',[[1.368,.03102],[1.37,.03102]],brass);
      add('heel ring',[[1.447,.0311],[1.449,.0311]],brass);
      add('butt plate',[[1.449,.0311],[1.464,.0304]],walnut);
      add('butt bumper',[[1.464,.0304],[1.470,.0258],[1.472,.001]],bumper);
    }else{
      add('polished brass ferrule',[[.0046,d-.00015],[.00485,d],[.0109,.00967],[.01145,.00970]],brass);
      add('straight ash taper',[[.01145,.00970],[.21,.0126],[.50,.0167],[.79,.0218],[.884,.0231]],ash);
      snookerSplice(scene,root,ash,splice,veneer);
      add('three quarter joint sleeves',[[1.099,.02612],[1.0994,.02618],[1.106,.02625],[1.10624,.02616],[1.10655,.02625],[1.1129,.02632],[1.1133,.02626]],brass);
      add('joint mating line',[[1.10597,.02626],[1.10633,.02627]],bumper);
      add('hand finished ebony heel',[[1.337,.029351],[1.453,.03045],[1.466,.03022]],splice);
      add('heel collar',[[1.466,.03022],[1.4705,.02985],[1.473,.0268],[1.473,.014]],ebony);
      add('recessed extension bushing',[[1.473,.014],[1.4718,.013],[1.4718,.0082],[1.462,.0075]],brass);
      add('extension socket depth',[[1.4619,.0075],[1.4619,.0001]],bumper);
    }
    for(const [name,station] of Object.entries({tip_contact:0,shaft_axis:.24,joint_anchor:cueMeasurements[sport].joint,grip_anchor:cueMeasurements[sport].grip,extension_anchor:cueMeasurements[sport].length})){
      const marker=new TransformNode(name,scene);marker.position.y=station;marker.parent=root;
    }
    return root;
  }
  const rods={pool:make('pool'),snooker:make('snooker')};
  function show(sport:Sport){rods.pool.setEnabled(sport==='pool');rods.snooker.setEnabled(sport==='snooker');}
  return {node,show,setFinish:wardrobe.apply,dispose(){wardrobe.dispose();node.dispose();for(const m of materials)m.dispose(false,true);}};
}

export function buildCue(scene:Scene){
  const model=createCueModel(scene),node=model.node;
  const rest=createRest(scene,'cross');rest.root.setEnabled(false);
  const restCasters=rest.root.getChildMeshes();
  const underFoot=shadow(scene,'rest shoe contact',.83),radius=.014;
  for(const side of [-1,1]){
    const patch=face(scene,'cloth under rest shoe',underFoot,[[-radius,-radius],[radius,-radius],[radius,radius],[-radius,radius]],
      .00032,[],([x,y])=>[.5+x/(2*radius),.5+y/(2*radius)]);
    patch.parent=rest.root;patch.position.x=side*(restTypes.cross.span/2000-.005);
  }
  let lastSport:Sport|undefined,lastOpacity=1,bridgeSlope=.048;
  const shade=decal(scene,'cue penumbra',painted(scene,'soft width of cue shadow',64,8,ctx=>{
    for(let x=0;x<64;x++){const d=(x-31.5)/31.5;ctx.fillStyle='rgba(8,12,9,'+Math.exp(-d*d*4.5)+')';ctx.fillRect(x,0,1,8);}
  }));
  shade.backFaceCulling=false;shade.diffuseColor=Color3.White();
  const cast=ribbons(scene,'cue shadow across bed and rails',shade,55);
  const up=Vector3.Up(),heading=Vector3.Zero();
  const cueSections=node.getChildMeshes();
  // The playing cue fades as the butt withdraws. Use the same depth-writing
  // material variant from address onward so the first stroke never compiles it.
  for(const material of new Set(cueSections.map(section=>section.material))){
    if(!material)continue;
    material.transparencyMode=Material.MATERIAL_ALPHABLEND;
    material.forceDepthWrite=true;
  }
  return {setFinish:model.setFinish,slope:()=>bridgeSlope,restCasters,restVisible:()=>rest.root.isEnabled(),
    shaftPoint(distance:number){
      // Geometry runs along local +Y from the actual leather crown, including the rail bridge angle.
      const stopped=node.isEnabled()&&lastSport!==undefined;
      return stopped?Vector3.TransformCoordinates(new Vector3(0,distance,0),node.computeWorldMatrix(true)):null;
    },
    place(ball:Ball|undefined,r:number,a:AimState,sport:Sport,balls:readonly Ball[]=[]){
    const visible=!!ball&&a.visible&&!ball.pocketed;
    node.setEnabled(visible);rest.root.setEnabled(false);cast.begin();
    if(!visible||!ball){cast.finish();return;}
    if(lastSport!==sport){model.show(sport);lastSport=sport;}
    const opacity=a.opacity??1;
    if(opacity!==lastOpacity){for(const m of cueSections)m.visibility=opacity;lastOpacity=opacity;}
    const dx=-Math.sin(a.angle),dy=Math.cos(a.angle),bx=-dx,by=-dy;
    const lateral=a.side*r,vertical=a.elevation?r*Math.sin(a.elevation):a.top*r,along=Math.sqrt(Math.max(.06*r*r,r*r-lateral*lateral-vertical*vertical));
    const tipX=ball.x-dx*along+dy*lateral,tipY=ball.y-dy*along-dx*lateral,tipH=r+vertical;
    const table=TABLES[sport],w=table.width/2,l=table.length/2,reach=cueMeasurements[sport].length;
    const shaftR=(length:number)=>sport==='pool'?.00615+.0084*Math.max(0,length-.29)/1.18:.0047+.0102*length/1.45;
    let slope=a.elevation?Math.tan(a.elevation):.048;
    for(const [start,dir,edge] of [[tipX,bx,w],[tipY,by,l]]){
      if(Math.abs(dir)<.0001)continue;
      for(const [offset,h] of [[0,r*1.38],[.012,r*1.54],[.051,.052]]){
        const distance=((dir>0?1:-1)*(edge+offset)-start)/dir;
        if(distance<-.018||distance>reach)continue;
        const x=tipX+distance*bx,y=tipY+distance*by;
        if(table.pockets.some(p=>Math.hypot(x-p.x,y-p.y)<.045))continue;
        slope=Math.max(slope,(h+shaftR(distance)+.002-tipH)/Math.max(.006,distance));
      }
    }
    for(const obstacle of balls){
      if(!obstacle.id||obstacle.pocketed)continue;
      const x=obstacle.x-tipX,y=obstacle.y-tipY,d=x*bx+y*by,side=x*by-y*bx,rr=r+shaftR(d);
      if(d>.018&&d<reach&&Math.abs(side)<rr)slope=Math.max(slope,(r+Math.sqrt(rr*rr-side*side)+.001-tipH)/d);
    }
    slope=Math.min(slope,2.90);bridgeSlope=slope;
    // Both shoes must land on the bed. Test the complete handle against balls and rail tops.
    if(sport==='snooker'&&!(a.lift??0)&&(a.opacity??1)===1&&slope<.19){
      const edge=Math.min(...([[tipX,bx,w],[tipY,by,l]] as const).map(([v,d,limit])=>
        Math.abs(d)<.00001?Infinity:((d<0?-limit:limit)-v)/d));
      // Solve for both sloping contact faces of the V around the shaft's actual radius.
      const gap=a.pullback??.025;
      const sideSlope=1.0,faceOffset=Math.hypot(1,sideSlope);
      let station=.38;
      for(let i=0;i<4;i++){
        const distance=Math.max(0,(station-gap)*Math.hypot(1,slope));
        const shaft=distance<=.21?.00485+(distance-.01145)*(.0063-.00485)/(.21-.01145):
          .0063+(distance-.21)*(.00835-.0063)/(.50-.21);
        station=(restTypes.cross.support-.006+faceOffset*(.0045+shaft)-tipH)/slope;
      }
      if(edge>.99&&station>.14&&station<.65){
        const rx=tipX+bx*station,ry=tipY+by*station;
        const clear=(x:number,y:number,h:number,radius:number)=>
          !balls.some(b=>!b.pocketed&&Math.hypot(b.x-x,b.y-y,(b.z??r)-h)<r+radius+.003);
        const onBed=(x:number,y:number)=>Math.abs(x)<w-.015&&Math.abs(y)<l-.015&&
          !table.pockets.some(p=>Math.hypot(p.x-x,p.y-y)<.105);
        let safe=onBed(rx,ry)&&clear(rx,ry,.034,.043);
        for(const offset of [-.042,.042])safe&&=onBed(rx-by*offset,ry+bx*offset);
        for(let d=0;d<=1.46&&safe;d+=.022){
          const side=.076*d,h=.027+.074*d,x=rx+bx*d-by*side,y=ry+by*d+bx*side;
          const border=Math.max(Math.abs(x)-w,Math.abs(y)-l);
          safe=(border<-.013||border>.156||h>.070)&&clear(x,y,h,.020);
        }
        if(safe){rest.root.position.set(rx,0,-ry);rest.root.rotation.y=Math.atan2(bx,-by);rest.root.setEnabled(true);}
      }
    }
    const gap=a.pullback??.025,lift=a.lift??0,x=tipX+bx*gap,y=tipY+by*gap,h=tipH+gap*slope+lift;
    node.position.copyFromFloats(x,h,-y);heading.copyFromFloats(bx,slope,-by).normalize();
    Quaternion.FromUnitVectorsToRef(up,heading,node.rotationQuaternion!);
    const horizontal=reach/Math.sqrt(1+slope*slope);
    const project=(d:number,surface:number):XYZ=>{
      const height=Math.max(0,h+d*slope-surface);
      return [x+bx*d+.26*height,y+by*d-.22*height,surface+.00085];
    };
    const cuts=new Set<number>([0,horizontal]);
    for(let d=.036;d<horizontal;d+=.036)cuts.add(d);
    // Split at exact rail boundaries so no shadow quad hangs between cloth and timber.
    for(const surface of [0,.051]){const a=project(0,surface),b=project(horizontal,surface);
      for(const [i,bound] of [[0,w],[1,l]])for(const sign of [-1,1])for(const off of [0,.143]){
        const t=(sign*(bound+off)-a[i])/(b[i]-a[i]);if(t>0&&t<1)cuts.add(t*horizontal);
      }
    }
    const ds=[...cuts].sort((a,b)=>a-b);
    for(let i=0;i<ds.length-1;i++){
      const lo=ds[i],hi=ds[i+1],d=(lo+hi)*.5,mid=project(d,0);
      let outside=Math.max(Math.abs(mid[0])-w,Math.abs(mid[1])-l);
      let surface=outside>0?.051:0;
      const q=project(d,surface);outside=Math.max(Math.abs(q[0])-w,Math.abs(q[1])-l);
      if(outside>.142||table.pockets.some(p=>Math.hypot(q[0]-p.x,q[1]-p.y)<.055))continue;
      if(surface&&outside<.057)surface=r*1.5+Math.max(0,outside/.057)*(.052-r*1.5);
      const p0=project(lo,surface),p1=project(hi,surface);
      const pen=(t:number)=>shaftR(t)+.37*Math.max(0,h+t*slope-surface)+.002;
      const width=(t:number):XYZ=>[by*pen(t),-bx*pen(t),0];
      const alpha=(t:number)=>.26*opacity*Math.min(1,t/.022,(horizontal-t)/.045)*Math.exp(-Math.max(0,h+t*slope-surface)*5.5);
      cast.strip(p0,p1,width(lo),width(hi),[1,1,1],alpha(lo),alpha(hi));
    }
    cast.finish();
  },dispose(){rest.dispose();underFoot.dispose(false,true);cast.dispose();shade.dispose(false,true);model.dispose();}};
}
