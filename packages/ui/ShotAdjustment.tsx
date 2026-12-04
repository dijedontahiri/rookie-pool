import { useEffect, useRef, useState } from 'react'
import type { Draft } from '../practice/session'

/** Give a keyboard adjustment the same visible feedback as moving the pointer dial. */
export function ShotAdjustment({ draft, active }: { draft: Draft; active: boolean }) {
  const {power, side, top} = draft
  const last = useRef({power,side,top})
  const [visible,setVisible] = useState(false)
  useEffect(() => {
    const changed = power !== last.current.power || side !== last.current.side || top !== last.current.top
    last.current = {power,side,top}
    if (!active || !changed) { setVisible(false); return }
    setVisible(true)
    const timer = setTimeout(()=>setVisible(false),1500)
    return ()=>clearTimeout(timer)
  },[power,side,top,active])
  if (!visible || !active) return null
  return <div className="shot-adjustment" aria-label="Shot setting">
    <span className="tip-readout" aria-hidden="true"><i style={{left:(50+side*43)+'%',top:(50-top*43)+'%'}}/></span>
    <span>Power<strong>{power}<small>%</small></strong></span>
  </div>
}
