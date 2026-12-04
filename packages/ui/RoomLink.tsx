import { Check, ChevronDown, Copy } from 'lucide-react'
import { useRef, useState } from 'react'
import {PairCode} from './PairCode'

export function RoomLink({ title, label, copyLabel, field, value, reveal = false }: {
  title: string; label: string; copyLabel: string; field: string; value: string; reveal?: boolean
}) {
  const details = useRef<HTMLDetailsElement>(null), input = useRef<HTMLInputElement>(null)
  const [copied,setCopied] = useState(false),[expanded,setExpanded]=useState(reveal)
  const reachable=!['127.0.0.1','localhost','[::1]'].includes(new URL(value,location.href).hostname)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      if (details.current) details.current.open = true
      input.current?.focus()
      input.current?.select()
    }
  }
  return <div className="share-pass">
    <button className="pass-copy" aria-label={copyLabel} onClick={()=>void copy()}>
      {copied ? <Check/> : <Copy/>}<span role="status">{copied ? 'Link copied' : title}</span>
    </button>
    <details ref={details} open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}>
      <summary aria-label={'Show ' + label.toLowerCase()}>View link<ChevronDown/></summary>
      <label>{label}<input className={field} ref={input} readOnly value={value} onFocus={e=>e.currentTarget.select()}/></label>
      {expanded&&reachable&&<PairCode url={value} alt="Scan to open the invitation"/>}
    </details>
  </div>
}
