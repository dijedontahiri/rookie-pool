/** Original ROOKIE artwork in maker's-mark and wordmark coordinates. */
export const makerPath = 'M12 17H52C68 17 78 25 78 38C78 50 70 58 57 61L68 72H48L34 56L36 48H50C57 48 62 45 62 39C62 34 58 31 51 31H10ZM18 37H34L24 77H8Z'
export const makerBall = { x: 75, y: 73, radius: 8 }

// The open leg, angled cross cuts and octagonal counters repeat across the six letters.
const round = 'M13 0H35L45 10V39L33 51H11L1 41V13ZM18 11L13 16V36L17 40H28L33 35V15L29 11Z'
export const wordWidth = 258
export const wordHeight = 51
// Open counters and diagonal terminals match the hand-drawn letterforms above.
export const editionDigits = 'M270 0H298L307 9V19L299 27L282 37L279 40H305L302 51H266V37L275 29L291 20L295 16V12L292 10H269ZM314 0H354L351 12L329 51H314L337 12H311Z'
export const wordLetters = [
  [0, 'M1 0H33L43 10V24L34 33H29L43 51H27L12 31V51H0V17H12V22H27L31 18V14L27 10H0Z'],
  [47, round], [96, round],
  [146, 'M0 0H13V22L31 0H47L26 25L48 51H31L13 29V51H0Z'],
  [197, 'M0 0H13V51H0Z'],
  [216, 'M0 0H42L39 11H13V20H36L33 30H13V40H42L39 51H0Z'],
] as const
