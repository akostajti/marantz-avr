/**
 * Settings on the receiver's own setup pages (HTTPS, port 10443), written one at a time from a fixed list.
 * Every entry was read from the receiver's page scripts and tried on the NR1200. Nothing outside this list
 * is ever requested: the web bridge allows exactly these addresses (see `setupRequests`).
 */
import { XMLParser } from 'fast-xml-parser';

export type Section = 'audio' | 'general' | 'video' | 'network' | 'speakers';

export interface SetupSetting {
  id: string;
  group: string;
  label: string;
  help?: string;
  section: Section;
  type: number;
  /** Element names from the root of the answer down to the value. */
  read: readonly string[];
  /** Elements wrapped around the value when writing. */
  write: readonly string[];
  /**
   * `cap`: the loudest volume (0-98 scale) the option allows. An option with a cap above the app's volume
   * limit is never offered, so no change here can make the receiver louder than the limit.
   */
  options: readonly { value: string; label: string; cap?: number }[];
  /** Another value on the same page that must be so for the receiver to accept a change (tried on the NR1200). */
  needs?: { read: readonly string[]; value: string; reason: string };
}

const onOff = [
  { value: '1', label: 'On' },
  { value: '2', label: 'Off' },
] as const;

/** Setup 1 = the Audyssey measurement was done. Without it the receiver answers 500 to a change (2026-12-12). */
const AUDYSSEY_SET_UP = { read: ['Audyssey', 'Setup'], value: '1', reason: 'Room correction (Audyssey) has not been set up on this receiver.' } as const;

/** Scale 1 is the 0-98 scale; in dB (2) the limit options mean other levels, so they are not offered. */
const VOLUME_IN_STEPS = { read: ['Volume', 'Scale'], value: '1', reason: 'This receiver shows volume in dB, so its limit cannot be compared with the app limit.' } as const;

export const SETUP_SETTINGS: readonly SetupSetting[] = [
  {
    id: 'multeq', group: 'Audio', label: 'Audyssey MultEQ', help: 'Room correction', section: 'audio', type: 9,
    read: ['Audyssey', 'MultEQ'], write: ['MultEQ'], needs: AUDYSSEY_SET_UP,
    options: [
      { value: '1', label: 'Reference' },
      { value: '2', label: 'L/R Bypass' },
      { value: '3', label: 'Flat' },
      { value: '4', label: 'Off' },
    ],
  },
  { id: 'dynamiceq', group: 'Audio', label: 'Dynamic EQ', help: 'Keeps the tonal balance at low volume', section: 'audio', type: 9, read: ['Audyssey', 'DynamicEQ'], write: ['DynamicEQ'], needs: AUDYSSEY_SET_UP, options: onOff },
  {
    id: 'reflevel', group: 'Audio', label: 'Reference level offset', section: 'audio', type: 9,
    read: ['Audyssey', 'ReferenceLevelOffset'], write: ['ReferenceLevelOffset'], needs: AUDYSSEY_SET_UP,
    options: ['0', '5', '10', '15'].map((v) => ({ value: v, label: `${v} dB` })),
  },
  {
    id: 'dynvol', group: 'Audio', label: 'Dynamic Volume', help: 'Evens out loud and quiet parts', section: 'audio', type: 9,
    read: ['Audyssey', 'DynamicVolume'], write: ['DynamicVolume'], needs: AUDYSSEY_SET_UP,
    options: [
      { value: '1', label: 'Heavy' },
      { value: '2', label: 'Medium' },
      { value: '3', label: 'Light' },
      { value: '4', label: 'Off' },
    ],
  },
  { id: 'lipsync', group: 'Audio', label: 'Auto lip sync', help: 'Matches sound to the TV picture', section: 'audio', type: 6, read: ['AudioDelay', 'AutoLipSync'], write: ['AutoLipSync'], options: onOff },
  {
    id: 'volumelimit', group: 'Audio', label: 'Receiver volume limit', help: 'The receiver itself stops here', section: 'audio', type: 7,
    read: ['Volume', 'Limit'], write: ['Limit'], needs: VOLUME_IN_STEPS,
    options: [
      { value: '2', label: '60', cap: 60 },
      { value: '3', label: '70', cap: 70 },
      { value: '4', label: '80', cap: 80 },
      { value: '1', label: 'Off', cap: 98 },
    ],
  },
  {
    id: 'osdvolume', group: 'Video', label: 'Volume on TV', help: 'On-screen display', section: 'video', type: 7,
    read: ['OnScreenDisplay', 'Volume'], write: ['OnScreenDisplay', 'Volume'],
    options: [
      { value: '1', label: 'Bottom' },
      { value: '2', label: 'Top' },
      { value: '3', label: 'Off' },
    ],
  },
  {
    id: 'osdinfo', group: 'Video', label: 'Input info on TV', section: 'video', type: 7,
    read: ['OnScreenDisplay', 'Info'], write: ['OnScreenDisplay', 'Info'],
    options: [
      { value: '1', label: 'On' },
      { value: '0', label: 'Off' },
    ],
  },
  {
    id: 'osdnowplaying', group: 'Video', label: 'Now playing on TV', section: 'video', type: 7,
    read: ['OnScreenDisplay', 'NowPlaying'], write: ['OnScreenDisplay', 'NowPlaying'],
    options: [
      { value: '1', label: 'Always on' },
      { value: '2', label: 'Auto off' },
    ],
  },
];

/**
 * Front speakers (Speaker A, B or both). Changed over telnet (`PSFRONT SPA|SPB|A+B`, which the receiver also
 * pushes) and only read here, once, because the receiver has no query for it. Not in the settings list.
 */
export const SPEAKER_SETTING: SetupSetting = {
  id: 'speakers', group: 'Speakers', label: 'Front speakers', section: 'speakers', type: 8,
  read: ['FrontSpeaker'], write: ['FrontSpeaker'],
  options: [
    { value: '1', label: 'Speaker A' },
    { value: '2', label: 'Speaker B' },
    { value: '3', label: 'Speakers A+B' },
  ],
};
/** Telnet code for each page value. */
export const SPEAKER_CODES = { '1': 'SPA', '2': 'SPB', '3': 'A+B' } as const;
export const SPEAKER_CHOICES = [
  { code: 'SPA', label: 'Speaker A' },
  { code: 'SPB', label: 'Speaker B' },
  { code: 'A+B', label: 'Speakers A+B' },
] as const;

export const settingByKey = (id: string) => SETUP_SETTINGS.find((s) => s.id === id);

const wrap = (tags: readonly string[], value: string) => tags.reduceRight((inner, tag) => `<${tag}>${inner}</${tag}>`, value);

export const getPath = (s: SetupSetting) => `/ajax/${s.section}/get_config?type=${s.type}`;
export const setPath = (s: SetupSetting, value: string) =>
  `/ajax/${s.section}/set_config?type=${s.type}&data=${encodeURIComponent(wrap(s.write, value))}`;

/** Every address the settings list can request: what the bridge allows, and nothing else. */
export function setupRequests(): Set<string> {
  const all = new Set<string>([getPath(SPEAKER_SETTING)]);
  for (const s of SETUP_SETTINGS) {
    all.add(getPath(s));
    for (const o of s.options) all.add(setPath(s, o.value));
  }
  return all;
}

/** 'edit': can be changed; 'read-only': greyed out by the receiver; absent: not on this model. */
export type Access = 'edit' | 'read-only';
export interface SetupValue {
  value: string;
  access: Access;
  /** Why it cannot be changed, when it cannot. */
  reason?: string;
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false, processEntities: false });

/** The element or text at a path, or undefined. */
function walk(root: unknown, path: readonly string[]): unknown {
  let node = root;
  for (const tag of path) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[tag];
  }
  return node;
}

const textOf = (node: unknown): string | null => {
  const text = typeof node === 'object' && node !== null ? (node as Record<string, unknown>)['#text'] : node;
  return typeof text === 'string' || typeof text === 'number' ? String(text).trim() : null;
};

/** The value and whether it may be changed, or null if the answer does not hold it. */
export function parseSetupValue(s: SetupSetting, body: string): SetupValue | null {
  let root: unknown;
  try {
    root = parser.parse(body);
  } catch {
    return null;
  }
  const node = walk(root, s.read);
  const value = textOf(node);
  if (value === null || !s.options.some((o) => o.value === value)) return null;
  const display = typeof node === 'object' && node !== null ? String((node as Record<string, unknown>)['@_display'] ?? '3') : '3';
  // 1: not available on this model or in this state.
  if (display === '1') return null;
  if (s.needs && textOf(walk(root, s.needs.read)) !== s.needs.value) return { value, access: 'read-only', reason: s.needs.reason };
  return display === '2' ? { value, access: 'read-only', reason: 'Greyed out by the receiver in its current state.' } : { value, access: 'edit' };
}
