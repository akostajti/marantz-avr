import type { AmpEvent } from './protocol';

export interface Input {
  code: string;
  name: string;
}

export interface AmpState {
  power: boolean | null;
  mainZone: boolean | null;
  volume: number | null;
  volumeMax: number;
  muted: boolean | null;
  source: string | null;
  soundMode: string | null;
  friendlyName: string | null;
  sourceNames: Record<string, string>;
  sourceUsed: Record<string, boolean>;
  zone2: Zone2State;
  /** Telnet settings by id (see settings.ts); absent until the receiver reports them. */
  settings: Record<string, string>;
  /** Front speakers: 'SPA', 'SPB' or 'A+B'; null until known (the receiver has no query for it). */
  speakers: string | null;
}

export interface Zone2State {
  on: boolean | null;
  muted: boolean | null;
  volume: number | null;
  source: string | null;
}

export const emptyZone2 = (): Zone2State => ({ on: null, muted: null, volume: null, source: null });

export const emptyState = (): AmpState => ({
  power: null,
  mainZone: null,
  volume: null,
  volumeMax: 98,
  muted: null,
  source: null,
  soundMode: null,
  friendlyName: null,
  sourceNames: {},
  sourceUsed: {},
  zone2: emptyZone2(),
  settings: {},
  speakers: null,
});

export const isStandby = (state: AmpState): boolean => state.power === false || state.mainZone === false;

export function reduce(state: AmpState, event: AmpEvent): AmpState {
  switch (event.type) {
    case 'power':
      // In standby Zone 2 is off too; its level and source are read again when the receiver wakes.
      return { ...state, power: event.on, zone2: event.on ? state.zone2 : { ...state.zone2, on: false } };
    case 'mainZone':
      return { ...state, mainZone: event.on };
    case 'volume':
      return { ...state, volume: event.value };
    case 'volumeMax':
      return { ...state, volumeMax: event.value };
    case 'mute':
      return { ...state, muted: event.on };
    case 'source':
      return { ...state, source: event.code };
    case 'soundMode':
      return { ...state, soundMode: event.mode };
    case 'friendlyName':
      return { ...state, friendlyName: event.name };
    case 'sourceName':
      return { ...state, sourceNames: { ...state.sourceNames, [event.code]: event.name } };
    case 'sourceUsed':
      return { ...state, sourceUsed: { ...state.sourceUsed, [event.code]: event.used } };
    case 'zone2Power':
      return { ...state, zone2: { ...state.zone2, on: event.on } };
    case 'zone2Mute':
      return { ...state, zone2: { ...state.zone2, muted: event.on } };
    case 'zone2Volume':
      return { ...state, zone2: { ...state.zone2, volume: event.value } };
    case 'zone2Source':
      return { ...state, zone2: { ...state.zone2, source: event.code } };
    case 'speakers':
      return { ...state, speakers: event.code };
    case 'setting':
      return { ...state, settings: { ...state.settings, [event.id]: event.value } };
    case 'sourceNamesEnd':
    case 'sourceUsedEnd':
      return state;
  }
}

const DEFAULT_NAMES: Record<string, string> = {
  BD: 'Blu-ray/DVD',
  TV: 'TV Audio',
  'SAT/CBL': 'CBL/SAT',
  MPLAY: 'Media Player',
  GAME: 'Game',
  AUX1: 'AUX',
  CD: 'CD',
  PHONO: 'Phono',
  TUNER: 'Tuner',
  NET: 'HEOS Music',
  SOURCE: 'Same as main',
};

/** Selectable inputs: those the receiver marks as used, under their user-given names. */
export function inputs(state: AmpState): Input[] {
  // No Bluetooth entry: on the NR1200 `SIBT` selects the network source (HEOS Music), see protocol-notes.
  const codes = Object.keys(state.sourceUsed).filter((c) => state.sourceUsed[c] && c !== 'BT');
  return codes.map((code) => ({ code, name: inputName(state, code) }));
}

export const inputName = (state: AmpState, code: string): string =>
  state.sourceNames[code] ?? DEFAULT_NAMES[code] ?? code;
