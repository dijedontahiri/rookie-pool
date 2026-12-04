export const restTypes = {
  cross: {
    name: 'Cross rest',
    description: 'A low brass cross for a long reach across open cloth.',
    span: 84,
    support: 0.038,
    reach: 0,
  },
  spider: {
    name: 'Spider rest',
    description: 'Two raised legs carry the crown over an intervening ball.',
    span: 105,
    support: 0.083,
    reach: 0,
  },
  extended: {
    name: 'Extended spider',
    description: 'A projecting neck carries the crown ahead of its feet.',
    span: 106,
    support: 0.093,
    reach: 0.088,
  },
  swan: {
    name: 'Swan neck',
    description: 'A long arched spine brings the fork down beyond an obstruction.',
    span: 114,
    support: 0.073,
    reach: 0.153,
  },
} as const
export type RestId = keyof typeof restTypes
export const restIds = Object.keys(restTypes) as RestId[]

export const cueMeasurements = {
  snooker: { length: 1.473, tip: 0.0096, joint: 1.106, grip: 1.3, splice: 1.035 },
  pool: { length: 1.472, tip: 0.0125, joint: 0.748, grip: 1.235, splice: 0.986 },
} as const

export const cueViews = ['Splice', 'Joint', 'Tip', 'Full cue'] as const
export type Inspection = (typeof cueViews)[number]
