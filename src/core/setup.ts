/**
 * The receiver's own settings pages (HTTPS with a self-signed certificate). The app uses one setting,
 * Network Control: with "Off In Standby" the receiver leaves the network and cannot be woken.
 */
import type { Transport } from '../transport/types';
import type { Device } from './discovery';
import { getPath, parseSetupValue, setPath, type SetupSetting, type SetupValue } from './setupSettings';

export type NetworkControl = 'always-on' | 'off-in-standby';
/** 'locked': Setup Lock is on at the receiver. */
export type SetupResult = 'ok' | 'locked' | 'failed';

export const SETUP_PORT = 10443;
export const GET_NETWORK_CONTROL = '/ajax/network/get_config?type=5';
/** The only thing the app ever writes to the settings pages. */
export const SET_ALWAYS_ON = `/ajax/network/set_config?type=5&data=${encodeURIComponent('<Control>1</Control>')}`;

const READ_TIMEOUT_MS = 5000;
const WRITE_TIMEOUT_MS = 15_000;
const HTTP_LOCKED = 423;
const READ_BACK_TRIES = 3;
const READ_BACK_GAP_MS = 1000;

/** Plain HTTP exists only for the fake receiver on this machine. */
const base = (d: Device) =>
  d.setupPort && d.host.startsWith('127.') ? `http://${d.host}:${d.setupPort}` : `https://${d.host}:${SETUP_PORT}`;

/** Null without a recognised answer: nothing is learned, and nothing already known is replaced. */
export async function readNetworkControl(transport: Transport, device: Device): Promise<NetworkControl | null> {
  try {
    const { status, body } = await transport.httpGet(base(device) + GET_NETWORK_CONTROL, READ_TIMEOUT_MS);
    const value = status === 200 ? /<NetworkControl>\s*<Control>([12])<\/Control>/.exec(body)?.[1] : undefined;
    return value === '1' ? 'always-on' : value === '2' ? 'off-in-standby' : null;
  } catch {
    return null;
  }
}

export async function setAlwaysOn(transport: Transport, device: Device): Promise<SetupResult> {
  try {
    const { status } = await transport.httpGet(base(device) + SET_ALWAYS_ON, WRITE_TIMEOUT_MS);
    if (status === HTTP_LOCKED) return 'locked';
    if (status !== 200) return 'failed';
  } catch {
    // The answer can get lost while the receiver applies the setting; reading it back decides.
  }
  // The receiver may be busy for a moment after a change.
  for (let attempt = 1; ; attempt++) {
    if ((await readNetworkControl(transport, device)) === 'always-on') return 'ok';
    if (attempt === READ_BACK_TRIES) return 'failed';
    await new Promise((done) => setTimeout(done, READ_BACK_GAP_MS));
  }
}

/** Result of reading the receiver's page that holds a setting. */
export type SetupRead = { status: 'ok'; value: SetupValue | null } | { status: 'locked' | 'failed' };

export async function readSetupSetting(transport: Transport, device: Device, setting: SetupSetting, body?: string): Promise<SetupRead> {
  try {
    const answer = body === undefined ? await transport.httpGet(base(device) + getPath(setting), READ_TIMEOUT_MS) : { status: 200, body };
    if (answer.status === HTTP_LOCKED) return { status: 'locked' };
    if (answer.status !== 200) return { status: 'failed' };
    return { status: 'ok', value: parseSetupValue(setting, answer.body) };
  } catch {
    return { status: 'failed' };
  }
}

/** Raw read of one page (shared by every setting on it). Null if it could not be read. */
export async function readSetupPage(transport: Transport, device: Device, setting: SetupSetting): Promise<{ status: number; body: string } | null> {
  try {
    return await transport.httpGet(base(device) + getPath(setting), READ_TIMEOUT_MS);
  } catch {
    return null;
  }
}

/** Writes one value of the fixed list, then reads it back: 'ok' only if the receiver now holds it. */
export async function writeSetupSetting(transport: Transport, device: Device, setting: SetupSetting, value: string): Promise<SetupResult> {
  if (!setting.options.some((o) => o.value === value)) return 'failed';
  try {
    const { status } = await transport.httpGet(base(device) + setPath(setting, value), WRITE_TIMEOUT_MS);
    if (status === HTTP_LOCKED) return 'locked';
    if (status !== 200) return 'failed';
  } catch {
    // The answer can get lost while the receiver applies the setting; reading it back decides.
  }
  for (let attempt = 1; ; attempt++) {
    const read = await readSetupSetting(transport, device, setting);
    if (read.status === 'ok' && read.value?.value === value) return 'ok';
    if (attempt === READ_BACK_TRIES) return 'failed';
    await new Promise((done) => setTimeout(done, READ_BACK_GAP_MS));
  }
}
