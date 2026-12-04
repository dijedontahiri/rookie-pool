import { useSyncExternalStore } from 'react'

const defaults = { films: true, contrast: false, largeScore: false, powerMeter: true }
type Preference = keyof typeof defaults
const values = { ...defaults }
for (const key of Object.keys(defaults) as Preference[]) {
  try {
    const stored = localStorage.getItem('rookie-ui-' + key)
    if (stored !== null) values[key] = stored === 'on'
  } catch {}
}
const event = 'rookie-interface-change'
function apply() {
  document.documentElement.toggleAttribute('data-solid-hud', values.contrast)
  document.documentElement.toggleAttribute('data-large-score', values.largeScore)
}
apply()
function subscribe(listener: () => void) {
  window.addEventListener(event, listener)
  return () => window.removeEventListener(event, listener)
}
export function useInterfacePreference(key: Preference) {
  const value = useSyncExternalStore(subscribe, () => values[key])
  return [value, (next: boolean) => {
    values[key] = next
    try { localStorage.setItem('rookie-ui-' + key, next ? 'on' : 'off') } catch {}
    apply()
    window.dispatchEvent(new Event(event))
  }] as const
}
