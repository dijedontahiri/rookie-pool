import { stored, updateStored } from '../practice/storage'
import { newCareer, type Career } from './career'
import { cueAppearance } from './appearance'

const key = 'club-career-v1'
let current = newCareer(),
  loaded = false
const listeners = new Set<() => void>()
let channel: BroadcastChannel | undefined
function check(saved: Career | undefined) {
  if (saved && saved.schema !== 1)
    throw Error('This player profile needs a newer version of ROOKIE.')
  return saved ?? newCareer()
}
function publish(profile: Career) {
  if (loaded && profile.revision < current.revision) return
  current = profile
  loaded = true
  cueAppearance.set(profile.equipped)
  for (const fn of listeners) fn()
}
async function refresh() {
  publish(check(await stored<Career>(key)))
}
let ready: Promise<void> | undefined
export const club = {
  get: () => current,
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
  load() {
    if (!ready)
      ready = refresh()
        .then(() => {
          if (typeof BroadcastChannel !== 'undefined') {
            channel = new BroadcastChannel('rookie-club-career')
            channel.onmessage = () => void refresh().catch(() => {})
          }
          window.addEventListener('focus', () => void refresh().catch(() => {}))
        })
        .catch((error) => {
          ready = undefined
          throw error
        })
    return ready
  },
  async update(change: (career: Career) => void) {
    await this.load()
    const saved = await updateStored<Career>(key, (previous) => {
      const career = check(previous)
      change(career)
      career.revision++
      return career
    })
    publish(saved)
    channel?.postMessage(saved.revision)
    return saved
  },
}
