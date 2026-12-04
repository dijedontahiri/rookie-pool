import { TABLES,type Sport } from '../domain'
import { makeSetup } from '../practice/drills'

/** A tactical view of the exact arrangement used when this drill opens. */
export function DrillPreview({sport,drill}:{sport:Sport;drill:string}){
  const t=TABLES[sport],{balls,zone}=makeSetup(sport,drill)
  const x=(v:number)=>4+76*(v/t.length+.5),y=(u:number)=>4+38*(u/t.width+.5)
  return <svg aria-hidden="true" className="drill-diagram" viewBox="0 0 84 46">
    <rect x="1" y="1" width="82" height="44" rx="3" fill="#554a3a"/>
    <rect x="4" y="4" width="76" height="38" rx="1" fill="#254c3d"/>
    {[-1,0,1].flatMap(v=>[-1,1].map(u=><circle key={v+' '+u} cx={x(v*t.length/2)} cy={y(u*t.width/2)} r="2" fill="#10251b"/>))}
    {zone&&<circle cx={x(zone.y)} cy={y(zone.x)} r={76*zone.radius/t.length} fill="none" stroke="#dac392" strokeWidth=".65"/>}
    {balls.filter(b=>!b.pocketed).map(b=><circle key={b.id} cx={x(b.y)} cy={y(b.x)} r={Math.max(1.45,76*t.radius/t.length)}
      fill={b.id===0?'#f6f0df':sport==='snooker'?'#cd5140':b.id===8?'#171b18':'#d8ae60'}/>)}
  </svg>
}
