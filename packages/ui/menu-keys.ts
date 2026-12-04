export function menuArrows(e: KeyboardEvent, root: Element | null) {
  const tile=e.target instanceof Element?e.target.closest<HTMLButtonElement>('[data-match-tiles] button'):null
  if(tile&&root?.contains(tile)&&!e.defaultPrevented&&!e.altKey&&!e.metaKey&&!e.ctrlKey&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
    const horizontal=e.key==='ArrowLeft'||e.key==='ArrowRight'
    const sign=e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:1
    const box=tile.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2
    const cards=tile.closest('[data-match-tiles]')!.querySelectorAll<HTMLButtonElement>('button:enabled')
    let next:HTMLButtonElement|null=null, distance=Infinity
    for(const candidate of cards){
      if(candidate===tile||!candidate.getClientRects().length)continue
      const r=candidate.getBoundingClientRect(),dx=r.left+r.width/2-x,dy=r.top+r.height/2-y
      const travel=(horizontal?dx:dy)*sign,offset=Math.abs(horizontal?dy:dx)
      if(travel<=1)continue
      const rank=travel+offset*3
      if(rank<distance){distance=rank;next=candidate}
    }
    e.preventDefault();next?.focus();return true
  }
  if (
    !root ||
    e.defaultPrevented ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    !['ArrowDown', 'ArrowUp'].includes(e.key)
  )
    return false
  if (
    e.target instanceof Element &&
    e.target.closest('input:not([type=checkbox]):not([readonly]),select,textarea,[contenteditable=true],[role=slider]')
  )
    return false
  const items = [
    ...root.querySelectorAll<HTMLElement>('button:enabled,a[href],input:enabled,select:enabled,summary'),
  ].filter((x) => x.getClientRects().length &&
    !x.closest('[inert],[hidden],details:not([open]) > :not(summary),details:not([open]) > summary:not(:first-of-type)'))
  if (!items.length) return false
  e.preventDefault()
  const i = items.indexOf(document.activeElement as HTMLElement),
    d = e.key === 'ArrowDown' ? 1 : -1
  items[i < 0 ? (d > 0 ? 0 : items.length - 1) : (i + d + items.length) % items.length].focus({
    preventScroll: false,
  })
  return true
}
