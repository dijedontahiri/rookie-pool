/** Updated by the input gesture on integer power changes. No per-frame React state. */
export function StrokeMeter() {
  return <div className="draw-meter" role="meter" aria-label="Cue backswing" aria-valuemin={1}
    aria-valuemax={100} aria-valuenow={1} hidden><i/><b/></div>
}
