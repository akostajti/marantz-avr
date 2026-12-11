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
}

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
});

export const isStandby = (state: AmpState): boolean => state.power === false || state.mainZone === false;

export function reduce(state: AmpState, event: AmpEvent): AmpState {
  switch (event.type) {
    case 'power':
      return { ...state, power: event.on };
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
  BT: 'Bluetooth',
};

/** Selectable inputs: those the receiver marks as used, under their user-given names. */
export function inputs(state: AmpState, capabilityInputs: readonly string[]): Input[] {
  const codes = Object.keys(state.sourceUsed).filter((c) => state.sourceUsed[c]);
  // Bluetooth is in the capability list but not in the used-sources reply.
  if (capabilityInputs.includes('Bluetooth') && !('BT' in state.sourceUsed)) codes.push('BT');
  return codes.map((code) => ({ code, name: inputName(state, code) }));
}

export const inputName = (state: AmpState, code: string): string =>
  state.sourceNames[code] ?? DEFAULT_NAMES[code] ?? code;
