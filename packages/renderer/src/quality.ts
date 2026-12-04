export const graphicsModes = ['auto', 'performance', 'balanced', 'high'] as const
export type PictureMode = (typeof graphicsModes)[number]
export type Detail = Exclude<PictureMode, 'auto'>
const key = 'rookie-picture-quality'
let memory: PictureMode = 'auto'
export function pictureMode(): PictureMode {
  try {
    const saved = localStorage.getItem(key)
    if (graphicsModes.includes(saved as PictureMode)) return saved as PictureMode
  } catch {
    /* private storage can be unavailable */
  }
  return memory
}
export function setPictureMode(mode: PictureMode) {
  memory = mode
  try {
    localStorage.setItem(key, mode)
  } catch {}
  window.dispatchEvent(new Event(key))
}
export function onPictureChange(callback: () => void) {
  const stored = (e: StorageEvent) => {
    if (e.key === key || e.key === null) callback()
  }
  window.addEventListener(key, callback)
  window.addEventListener('storage', stored)
  return () => {
    window.removeEventListener(key, callback)
    window.removeEventListener('storage', stored)
  }
}
export function resolveDetail(mode: PictureMode, renderer: string): Detail {
  if (mode !== 'auto') return mode
  const ram = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  if (
    /swiftshader|llvmpipe|software rasterizer/i.test(renderer) ||
    (ram !== undefined && ram <= 4) ||
    navigator.hardwareConcurrency <= 4
  )
    return 'performance'
  return matchMedia('(pointer: coarse)').matches || navigator.hardwareConcurrency <= 6
    ? 'balanced'
    : 'high'
}
export const budgets = {
  performance: { width: 1152, height: 768, dpr: 1, staticShadow: 768, movingShadow: false },
  balanced: { width: 1600, height: 1050, dpr: 1.25, staticShadow: 1024, movingShadow: true },
  high: { width: 2048, height: 1440, dpr: 1.5, staticShadow: 1536, movingShadow: true },
} as const
export function pixelSize(w: number, h: number, detail: Detail) {
  const b = budgets[detail],
    scale = Math.min(devicePixelRatio || 1, b.dpr, b.width / w, b.height / h)
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))] as const
}

let detected: string | null = null
const observers = new Set<() => void>()
// The table already validated the adapter. The equipment gallery reuses its result before opening another device.
export const graphicsDevice = {
  get: () => detected,
  subscribe(notify: () => void) {
    observers.add(notify)
    return () => {
      observers.delete(notify)
    }
  },
  report(renderer: string) {
    if (detected !== renderer) {
      detected = renderer
      for (const notify of observers) notify()
    }
  },
}
