import type { Scene } from '@babylonjs/core/scene'
import type { Material } from '@babylonjs/core/Materials/material'
import { bands, box, circle, patch, rolledSection, tube, type Point } from './geometry'

type Edge = (along:number,depth:number) => Point
type Run = [number,number]

function snookerRuns(halfLength:number,long:boolean):Run[]{
  const extent=halfLength-.056
  return long?[[-extent,-.062],[.062,extent]]:[[-extent,extent]]
}

/** Six independent wooden aprons leave the pocket irons, ring nets and runners
 *  between the boards. The mortised ends have thickness even below an open rail. */
export function snookerAprons(scene:Scene,w:number,l:number,stock:Material,wood:Material,brass:Material,shadow:Material){
  const profile=[[.004,.035],[.009,-.042],[.009,-.069],[.012,-.083],
    [.045,-.177],[.067,-.200],[.072,-.208],[.135,-.208],[.135,-.030],[.068,-.020],[.068,.035]]
  for(const long of [true,false])for(const sign of [-1,1]){
    const width=(long?w:l)+.144
    const at:Edge=(along,inset)=>long?[sign*(width-inset),along]:[along,sign*(width-inset)]
    for(const [start,end] of snookerRuns(long?l:w,long)){
      const section=(mat:Material,name:string,shape:number[][])=>{
        const rows=shape.map(([inset,h])=>({p:[at(start,inset),at(end,inset)],h}))
        bands(scene,name,mat,rows,false,(run,h)=>[.45+h*1.5,.15+run*.64])
      }
      section(stock,'timber apron with open pocket mortises',profile)
      for(const u of [start,end]){
        const endGrain=profile.map(([inset,h]):[number,number,number]=>[...at(u,inset),h])
        patch(scene,'apron end grain beneath pocket iron',stock,endGrain)
      }
      const bead=[[.083,-.206],[.073,-.210],[.064,-.209],[.056,-.205],[.047,-.193],[.044,-.184],[.054,-.180]]
      section(wood,'undercut apron moulding',bead)
      for(const u of [start,end])
        patch(scene,'moulding end return',wood,bead.map(([d,h])=>[...at(u,d),h]))
      section(shadow,'cabinet shadow reveal',[[.010,-.075],[.0085,-.070]])
      section(brass,'fine side rail inlay',[[.003,.009],[.003,.012]])
    }
    // The structural bearers sit behind the removable outer aprons and clear
    // the slate's six cut-outs; the open mortises lead to timber inside the frame.
    if(long)box(scene,'longitudinal slate bearer',stock,.061,2*l-.078,.13,sign*(w-.047),0,-.111)
    else box(scene,'head and foot slate bearer',stock,2*w-.13,.064,.13,0,sign*(l-.061),-.111)
  }
}

/** Raised field panels, a separate steel-block rail face and its recessed fixing covers.
 *  All work is on the exterior of the frame, below the timber handrail. */
export function dressCabinet(scene:Scene,w:number,l:number,pool:boolean,
  wood:Material,metal:Material,edge:Material,shadow:Material){
  for(const long of [true,false]) for(const sign of [-1,1]){
    const extent=(long?l:w)+.144, width=(long?w:l)+.144
    const at:Edge=(along,inset)=>long?[sign*(width-inset),along]:[along,sign*(width-inset)]
    const v=(u:number,d:number,h:number):[number,number,number]=>[...at(u,d),h]
    const section=(name:string,mat:Material,start:number,end:number,rows:number[][])=>{
      const profile=rows.map(([d,h])=>({p:[at(start,d),at(end,d)],h}))
      rolledSection(scene,name,mat,profile,long?sign===1:sign===-1)
    }
    const sideStart=-extent+.128,sideEnd=extent-.128
    // Individual steel castings end at each saddle and sit proud of the wooden body.
    const blocks=pool?(long?[[sideStart,-.091],[.091,sideEnd]]:[[sideStart,sideEnd]]):snookerRuns(long?l:w,long)
    for(const [start,end] of blocks){
      section('rolled edge of steel cushion block',metal,start,end,
        [[.004,-.012],[-.002,-.016],[-.004,-.020],[-.004,-.053],[-.001,-.060],[.009,-.062]])
      section('dark centre rebate of cushion block',edge,start+.012,end-.012,
        [[-.0038,-.028],[-.005,-.030],[-.005,-.045],[-.0038,-.047]])
      const count=long?3:4
      for(let j=0;j<count;j++){
        const u=start+(end-start)*(j+.5)/count
        const bezel=(radius:number,depth:number)=>Array.from({length:19},(_,i)=>v(u+radius*Math.cos(i*Math.PI/9),depth,-.037+radius*Math.sin(i*Math.PI/9)))
        patch(scene,'satin rail bolt cover',metal,bezel(.009,-.006))
        tube(scene,'slot in rail bolt cover',shadow,[v(u-.003,-.0067,-.038),v(u+.003,-.0067,-.036)],.0006,5)
      }
    }
    if(pool&&!long)continue // the ball return is housed in the end panel
    const panels=pool?[[sideStart,sideEnd]]:blocks,fields=pool?3:2
    for(const [start,end] of panels)for(let i=0;i<fields;i++){
      // Mitred raised panels reveal a second plane at spectator and rail height.
      const pitch=(end-start)/fields,centre=start+(i+.5)*pitch
      const frame=(half:number,upper:number,lower:number,chamfer:number,inset:number)=>
        [[-half+chamfer,lower],[half-chamfer,lower],[half,lower+chamfer],[half,upper-chamfer],
         [half-chamfer,upper],[-half+chamfer,upper],[-half,upper-chamfer],[-half,lower+chamfer]].map(([u,h])=>v(centre+u,inset,h))
      const outside=frame(pitch/2-.022,-.084,-.183,.017,.011)
      const bead=frame(pitch/2-.032,-.093,-.170,.015,.006)
      const field=frame(pitch/2-.041,-.099,-.163,.012,.012)
      for(let j=0;j<8;j++){
        const k=(j+1)%8
        patch(scene,'mitred rail moulding',edge,[outside[j],outside[k],bead[k],bead[j]])
        patch(scene,'field panel bevel',wood,[bead[j],bead[k],field[k],field[j]])
      }
      patch(scene,'quarter sawn field panel',wood,field)
    }
  }
}

/** Twelve reeds are cut into the swelling section of each leg. They taper into the uncut collars. */
export function flutedLeg(scene:Scene,x:number,y:number,stock:Material,brass:Material,
  turned:ReadonlyArray<readonly [number,number]>){
  const rings=turned.map(([h,r])=>{
    const t=Math.max(0,Math.min(1,(h+.69)/.35)),amplitude=.0065*Math.sin(Math.PI*t)**1.25
    const p:Point[]=Array.from({length:96},(_,i)=>{
      const a=i*Math.PI/48,rad=r-amplitude*(.5+.5*Math.cos(12*a))**1.7
      return [x+rad*Math.cos(a),y+rad*Math.sin(a)]
    })
    return {p,h}
  })
  rolledSection(scene,'turned cabinet leg',stock,rings,false,true)
  for(const [h,r,height] of [[-.773,.083,.012],[-.699,.081,.008],[-.331,.099,.006]]){
    bands(scene,'spun brass turning collar',brass,[
      {p:circle(x,y,r-.002,48),h:h-.002},{p:circle(x,y,r,48),h},{p:circle(x,y,r,48),h:h+height},
      {p:circle(x,y,r-.002,48),h:h+height+.002}])
  }
}
