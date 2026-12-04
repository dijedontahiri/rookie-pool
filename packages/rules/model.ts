import type { Ball, PocketId, Sport } from '../domain/index.ts';
export type Side = 'A' | 'B';
export type Seat = 'A1' | 'A2' | 'B1' | 'B2';
export type Group = 'solids' | 'stripes';
export type Region = 'D' | 'kitchen' | 'playing_surface';
export type SnookerOn = 'red' | 'colour' | number;
export type Choice = 'TAKE_TABLE' | 'TAKE_WITH_FREE_BALL' | 'OPPONENT_PLAYS_LEFT' | 'REPLACE_AND_REPLAY' |
  'RERACK_SELF_BREAK' | 'RERACK_OPPONENT_BREAK' | 'SPOT_EIGHT_AND_CONTINUE' |
  'SPOT_EIGHT_WITH_BALL_IN_HAND_KITCHEN' | 'BALL_IN_HAND_KITCHEN' |
  'BALL_IN_HAND_PLAYING_SURFACE' | 'START_A1' | 'START_A2' | 'START_B1' | 'START_B2';
export interface Declaration {
  call?: { ball: number; pocket: PocketId };
  safety?: boolean;
  temporaryClaim?: Group;
  nomination?: number;
  freeBall?: number;
}
export interface Match {
  sport: Sport;
  doubles: boolean;
  sixRed: boolean;
  revision: number;
  frame: number;
  openingSide: Side;
  openingSeats: Record<Side, Seat>;
  side: Side;
  active: Seat;
  nextSeats: Record<Side, Seat>;
  ring: Seat[];
  ringIndex: number;
  score: Record<Side, number>;
  breakPoints: number;
  isBreak: boolean;
  groups: Record<Side, Group | null>;
  removed: number[];
  reds: number;
  ballOn: SnookerOn;
  freeBall: boolean;
  inHand: Region | null;
  pending: Choice[];
  winner: Side | null;
  foul: boolean;
  penaltyPoints: number;
  miss: boolean;
  reasons: string[];
  respots: number[];
  resetLayout: boolean;
  restoreLayout?: Ball[];
  offender?: Seat;
  replacement?: { state: Match; balls: Ball[] };
  missCount: number;
  warning: boolean;
}
export interface ShotFacts {
  first: number[];
  pots: {ball: number; pocket?: PocketId}[];
  offTable: number[];
  railAfterContact: boolean;
  distinctObjectRails: number[];
  fouls?: string[];
  touchingLegalPlayedAway?: boolean;
  pushedBall?: number;
  freeBallAvailable?: boolean;
  snookeredByNominee?: boolean;
  // Trusted referee findings for unranked adjudication or reviewed event adapters.
  refereeMiss?: boolean;
  fullBallPreviouslyAvailable?: boolean;
  penaltyPointsException?: boolean;
  initialBalls?: Ball[];
}
export const otherSide = (s: Side): Side => s === 'A' ? 'B' : 'A';
export const seatSide = (seat: Seat): Side => seat.startsWith('A') ? 'A' : 'B';
export const partner = (seat: Seat): Seat => (seat[0] + (seat[1] === '1' ? '2' : '1')) as Seat;
export const groupOf = (b: number): Group | null => b >= 1 && b <= 7 ? 'solids' : b >= 9 && b <= 15 ? 'stripes' : null;
export const colourName = (id: number): string => ['Yellow','Green','Brown','Blue','Pink','Black'][id-16] ?? (id === 0 ? 'Cue ball' : 'Red');
export const ballValue = (id: number): number => id >= 16 && id <= 21 ? id - 14 : id > 0 && id <= 15 ? 1 : 0;
export const isRed = (id: number): boolean => id > 0 && id <= 15;
export const unique = (ids: number[]): number[] => [...new Set(ids)];
export function initialMatch(sport: Sport, doubles = false, sixRed = false): Match {
  const ring: Seat[] = doubles ? ['A1','B1','A2','B2'] : ['A1','B1'];
  return {
    sport, doubles, sixRed: sport === 'snooker' && sixRed, revision: 0, frame: 1,
    openingSide: 'A', openingSeats: {A:'A1', B:'B1'}, side: 'A', active: 'A1', nextSeats:{A:'A1',B:'B1'}, ring, ringIndex: 0,
    score:{A:0,B:0}, breakPoints:0, isBreak:true, groups:{A:null,B:null}, removed:[],
    reds: sixRed ? 6 : 15, ballOn:'red', freeBall:false, inHand:sport === 'pool' ? 'kitchen' : 'D', pending:[], winner:null,
    foul:false, penaltyPoints:0, miss:false, reasons:[], respots:[], resetLayout:false, missCount:0, warning:false,
  };
}
/** Create a new transition, sharing no mutable collections a reducer will write. */
export function begin(state: Match): Match {
  return { ...state, revision: state.revision+1, nextSeats:{...state.nextSeats}, score:{...state.score}, groups:{...state.groups},
    reasons:[], respots:[], pending:[], removed:[...state.removed], foul:false, penaltyPoints:0, miss:false, resetLayout:false,
    inHand:null, freeBall:false, restoreLayout:undefined, replacement:undefined, offender:undefined };
}
export function setSeat(state: Match, seat: Seat): void {
  state.active = seat;
  state.side = seatSide(seat);
  state.ringIndex = state.ring.indexOf(seat);
}
export function visitEnds(state: Match): void {
  setSeat(state, state.ring[(state.ringIndex + 1) % state.ring.length]);
  state.breakPoints = 0;
}
export function assertAvailable(state: Match): void {
  if (state.winner || state.pending.length) throw new Error('SHOT_UNAVAILABLE');
}
