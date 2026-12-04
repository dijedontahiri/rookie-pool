import countryCodes from './countries.json' with { type: 'json' }
import collection from './finishes.json' with { type: 'json' }

export const cups = [
  {
    id: 'vardar',
    venue: 'club',
    name: 'Skopje 8-Ball Open',
    city: 'Skopje',
    country: 'mk',
    sport: 'pool',
    reward: 160,
    stations: ['guided', 'long', 'half'],
    accent: '#cfad71',
  },
  {
    id: 'sheffield',
    venue: 'arena',
    name: 'Sheffield Invitational',
    city: 'Sheffield',
    country: 'gb-eng',
    sport: 'snooker',
    reward: 220,
    stations: ['guided', 'follow', 'stop'],
    accent: '#abbdc9',
  },
  {
    id: 'osaka',
    venue: 'foundry',
    name: 'Osaka Masters',
    city: 'Osaka',
    country: 'jp',
    sport: 'pool',
    reward: 300,
    stations: ['thin', 'rail', 'draw'],
    accent: '#da9a85',
  },
] as const
export type Cup = (typeof cups)[number]
export type CupId = Cup['id']
export const finishes = collection
export type Finish = (typeof finishes)[number]
export const findFinish = (id: string) => finishes.find((item) => item.id === id) ?? finishes[0]
export const cupById = (id: CupId) => cups.find((item) => item.id === id)!
export const countries = countryCodes
const countrySet = new Set(countries)
const countryNames = new Intl.DisplayNames(['en'], { type: 'region' })
const localNames: Record<string, string> = {
  club: 'Club colours',
  'gb-eng': 'England',
  'gb-sct': 'Scotland',
  'gb-wls': 'Wales',
  'gb-nir': 'Northern Ireland',
  'gb-zet': 'Shetland',
  xk: 'Kosovo',
}
export const countryName = (code: string) =>
  localNames[code] ??
  (countrySet.has(code) ? countryNames.of(code.toUpperCase()) : undefined) ??
  'Club colours'
export const validCountry = (code: string) => code === 'club' || countrySet.has(code)
