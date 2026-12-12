/** Denon/Marantz control protocol: ASCII lines ending in CR. Pure functions only. */
import { parseVolume } from './numbers';
import { parseSetting, SETTING_QUERIES } from './settings';

export type AmpEvent =
  | { type: 'power'; on: boolean }
  | { type: 'mainZone'; on: boolean }
  | { type: 'volume'; value: number }
  | { type: 'volumeMax'; value: number }
  | { type: 'mute'; on: boolean }
  | { type: 'source'; code: string }
  | { type: 'soundMode'; mode: string }
  | { type: 'friendlyName'; name: string }
  | { type: 'sourceName'; code: string; name: string }
  | { type: 'sourceUsed'; code: string; used: boolean }
  | { type: 'sourceNamesEnd' }
  | { type: 'sourceUsedEnd' }
  | { type: 'zone2Power'; on: boolean }
  | { type: 'zone2Mute'; on: boolean }
  | { type: 'zone2Volume'; value: number }
  | { type: 'zone2Source'; code: string }
  | { type: 'setting'; id: string; value: string }
  | { type: 'speakers'; code: string };


const SOURCE_CODE = /^[A-Z0-9/.]{1,12}$/;
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);

/** Zone 2 lines that look like a source but are other settings (tone, channel levels, timers...). */
const ZONE2_OTHER = /^(ON|OFF|MU|CS|CV|HPF|PS|QUICK|SMART|SLP|STBY|HDA|SV|ECO|AUTO|DIM|BAS|TRE)/;

function parseZone2(rest: string): AmpEvent | null {
  if (rest === 'ON') return { type: 'zone2Power', on: true };
  if (rest === 'OFF') return { type: 'zone2Power', on: false };
  if (rest === 'MUON') return { type: 'zone2Mute', on: true };
  if (rest === 'MUOFF') return { type: 'zone2Mute', on: false };
  if (/^\d/.test(rest)) {
    const value = parseVolume(rest);
    return value === null ? null : { type: 'zone2Volume', value };
  }
  return SOURCE_CODE.test(rest) && !ZONE2_OTHER.test(rest) ? { type: 'zone2Source', code: rest } : null;
}

export function parseLine(line: string): AmpEvent | null {
  if (line.startsWith('Z2')) return parseZone2(line.slice(2).trim());
  if (line.startsWith('PSFRONT ')) {
    const code = line.slice(8).trim();
    return code === 'SPA' || code === 'SPB' || code === 'A+B' ? { type: 'speakers', code } : null;
  }
  const setting = parseSetting(line);
  if (setting) return { type: 'setting', ...setting };
  if (line === 'PWON') return { type: 'power', on: true };
  if (line === 'PWSTANDBY') return { type: 'power', on: false };
  if (line === 'ZMON') return { type: 'mainZone', on: true };
  if (line === 'ZMOFF') return { type: 'mainZone', on: false };
  if (line === 'MUON') return { type: 'mute', on: true };
  if (line === 'MUOFF') return { type: 'mute', on: false };

  if (line.startsWith('MVMAX')) {
    const value = parseVolume(line.slice(5).trim());
    return value === null ? null : { type: 'volumeMax', value };
  }
  if (line.startsWith('MV')) {
    const value = parseVolume(line.slice(2));
    return value === null ? null : { type: 'volume', value };
  }
  if (line.startsWith('SSFUN')) {
    const rest = line.slice(5);
    if (rest.trim() === 'END') return { type: 'sourceNamesEnd' };
    const space = rest.indexOf(' ');
    if (space < 1) return null;
    const code = rest.slice(0, space);
    const name = clean(rest.slice(space + 1));
    return SOURCE_CODE.test(code) && name ? { type: 'sourceName', code, name } : null;
  }
  if (line.startsWith('SSSOD')) {
    const [code = '', flag] = line.slice(5).trim().split(/\s+/);
    if (code === 'END') return { type: 'sourceUsedEnd' };
    if (!SOURCE_CODE.test(code) || (flag !== 'USE' && flag !== 'DEL')) return null;
    return { type: 'sourceUsed', code, used: flag === 'USE' };
  }
  if (line.startsWith('NSFRN ')) {
    const name = clean(line.slice(6));
    return name ? { type: 'friendlyName', name } : null;
  }
  if (line.startsWith('SI')) {
    const code = line.slice(2).trim();
    return SOURCE_CODE.test(code) ? { type: 'source', code } : null;
  }
  // MSSMARTn is the Smart Select slot, not a sound mode.
  if (line.startsWith('MS') && !line.startsWith('MSSMART') && !line.startsWith('MSQUICK')) {
    const mode = clean(line.slice(2));
    return mode ? { type: 'soundMode', mode } : null;
  }
  return null;
}

const MAX_PARTIAL = 4096;

/** Splits a TCP stream into lines. A runaway line without CR is discarded. */
export function createLineSplitter(onLine: (line: string) => void): (chunk: string) => void {
  let buffer = '';
  let discarding = false;
  return (chunk) => {
    const parts = (buffer + chunk).split('\r');
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      if (discarding) discarding = false;
      else if (part) onLine(part.replace(/^\n/, ''));
    }
    if (buffer.length > MAX_PARTIAL) {
      buffer = '';
      discarding = true;
    }
  };
}

export const QUERIES = ['PW?', 'ZM?', 'MV?', 'MU?', 'Z2?', 'Z2MU?', 'SI?', 'MS?', ...SETTING_QUERIES, 'NSFRN ?', 'SSFUN ?', 'SSSOD ?'];
/** Short refresh used as heartbeat. */
export const HEARTBEAT = ['PW?', 'ZM?', 'MV?', 'MU?'] as const;

/**
 * Sources the NR1200 accepts for Zone 2 (tried on the amp; it ignores TV, AUX1, Media Player and Game).
 * 'SOURCE' follows the main zone.
 */
export const ZONE2_SOURCES = ['SAT/CBL', 'BD', 'CD', 'PHONO', 'TUNER', 'NET', 'SOURCE'] as const;

/** Sound modes of the NR1200, observed on the device. The capability XML does not list them. */
export const SOUND_MODES = [
  { code: 'STEREO', label: 'Stereo' },
  { code: 'DIRECT', label: 'Direct' },
  { code: 'PURE DIRECT', label: 'Pure Direct' },
] as const;
