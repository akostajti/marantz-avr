/**
 * Receiver settings controlled over telnet, which the receiver also pushes when they change.
 * Every command here was tried on the NR1200 (see docs/protocol-notes.md). Tone and level settings
 * only move by one step at a time, so nothing can jump.
 */
import { parseVolume } from './numbers';

export type SettingKind = 'stepper' | 'choice';

interface Base {
  id: string;
  label: string;
  /** Query that makes the receiver report this setting. */
  query: string;
}

export interface Stepper extends Base {
  kind: 'stepper';
  up: string;
  down: string;
  min: number;
  max: number;
  step: number;
  /** The receiver's value for 0 dB. */
  zero: number;
}

export interface Choice extends Base {
  kind: 'choice';
  options: readonly { value: string; label: string; command: string }[];
}

export type SettingDef = Stepper | Choice;

const SLEEP = [10, 20, 30, 60, 90, 120];

export const SETTINGS: readonly SettingDef[] = [
  { id: 'bass', kind: 'stepper', label: 'Bass', query: 'PSBAS ?', up: 'PSBAS UP', down: 'PSBAS DOWN', min: 44, max: 56, step: 1, zero: 50 },
  { id: 'treble', kind: 'stepper', label: 'Treble', query: 'PSTRE ?', up: 'PSTRE UP', down: 'PSTRE DOWN', min: 44, max: 56, step: 1, zero: 50 },
  { id: 'sub', kind: 'stepper', label: 'Subwoofer level', query: 'CV?', up: 'CVSW UP', down: 'CVSW DOWN', min: 38, max: 62, step: 0.5, zero: 50 },
  {
    id: 'mdax', kind: 'choice', label: 'M-DAX', query: 'PSMDAX ?',
    options: [
      { value: 'OFF', label: 'Off', command: 'PSMDAX OFF' },
      { value: 'LOW', label: 'Low', command: 'PSMDAX LOW' },
      { value: 'MED', label: 'Medium', command: 'PSMDAX MED' },
      { value: 'HI', label: 'High', command: 'PSMDAX HI' },
    ],
  },
  {
    id: 'sleep', kind: 'choice', label: 'Sleep timer', query: 'SLP?',
    options: [
      { value: 'OFF', label: 'Off', command: 'SLPOFF' },
      ...SLEEP.map((m) => ({ value: String(m).padStart(3, '0'), label: `${m} min`, command: `SLP${String(m).padStart(3, '0')}` })),
    ],
  },
  {
    id: 'dimmer', kind: 'choice', label: 'Display', query: 'DIM ?',
    options: [
      { value: 'BRI', label: 'Bright', command: 'DIM BRI' },
      { value: 'DIM', label: 'Dim', command: 'DIM DIM' },
      { value: 'DAR', label: 'Dark', command: 'DIM DAR' },
      { value: 'OFF', label: 'Off', command: 'DIM OFF' },
    ],
  },
  {
    id: 'eco', kind: 'choice', label: 'ECO mode', query: 'ECO?',
    options: [
      { value: 'OFF', label: 'Off', command: 'ECOOFF' },
      { value: 'ON', label: 'On', command: 'ECOON' },
      { value: 'AUTO', label: 'Auto', command: 'ECOAUTO' },
    ],
  },
  {
    id: 'autostandby', kind: 'choice', label: 'Auto standby', query: 'STBY?',
    options: [
      { value: 'OFF', label: 'Off', command: 'STBYOFF' },
      { value: '15M', label: '15 min', command: 'STBY15M' },
      { value: '30M', label: '30 min', command: 'STBY30M' },
      { value: '60M', label: '60 min', command: 'STBY60M' },
    ],
  },
];

export const settingById = (id: string) => SETTINGS.find((s) => s.id === id);
export const SETTING_QUERIES = [...new Set(SETTINGS.map((s) => s.query))];

/** Recognises a reported setting. The value is the receiver's own text: a level or an option code. */
export function parseSetting(line: string): { id: string; value: string } | null {
  const level = (prefix: string, id: string) => {
    if (!line.startsWith(prefix)) return null;
    const value = parseVolume(line.slice(prefix.length).trim());
    return value === null ? null : { id, value: String(value) };
  };
  const choice = (prefix: string, id: string) => {
    if (!line.startsWith(prefix)) return null;
    const value = line.slice(prefix.length).trim();
    const def = settingById(id);
    return def?.kind === 'choice' && def.options.some((o) => o.value === value) ? { id, value } : null;
  };
  return (
    level('PSBAS ', 'bass') ??
    level('PSTRE ', 'treble') ??
    level('CVSW ', 'sub') ??
    choice('PSMDAX ', 'mdax') ??
    choice('SLP', 'sleep') ??
    choice('DIM ', 'dimmer') ??
    choice('ECO', 'eco') ??
    choice('STBY', 'autostandby')
  );
}

/** "+1 dB" for a stepper's value. */
export function formatDb(def: Stepper, value: string | undefined): string {
  if (value === undefined) return '––';
  const db = Number(value) - def.zero;
  return `${db > 0 ? '+' : ''}${db} dB`;
}
