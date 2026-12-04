// An official room is created only by the event desk after explicit approval.
export const eventPreset = 'club-grounded-supervised-v1'
export function reviewedConfig(base, releaseSha256) {
  return {
    ...base,
    eventPreset,
    releaseSha256,
    assistance: 'none',
    ranked: true,
    turnSeconds: 0,
    breakPolicy: 'seeded-opening-alternate-frames',
    refereePolicy: 'objective-strokes-supervised-result-review',
    equipment: 'standard-identical',
    noShowGraceSeconds: 90,
  }
}
