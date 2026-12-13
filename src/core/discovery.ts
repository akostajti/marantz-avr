import type { BrowseError, BrowseResult, Transport } from '../transport/types';
import { parseDeviceInfo, type DeviceInfo } from './deviceinfo';
import { isLanHost } from './net';

export const BROWSE_TYPES = ['_airplay._tcp', '_http._tcp', '_raop._tcp', '_spotify-connect._tcp'] as const;
export const DEFAULT_HTTP_PORT = 8080;
export const DEFAULT_TELNET_PORT = 23;

export interface Device extends DeviceInfo {
  host: string;
  httpPort: number;
  telnetPort: number;
  name: string;
  /** Only for the fake receiver: settings pages over plain HTTP. */
  setupPort?: number;
}

export interface DiscoveryOptions {
  allowLoopback?: boolean;
  verifyTimeoutMs?: number;
  sweepAfterMs?: number;
  sweepEveryMs?: number;
  sweepConcurrency?: number;
}

/** A candidate is a receiver only if it serves Deviceinfo.xml. HEOS speakers and other AirPlay devices do not. */
export async function verify(
  transport: Transport,
  candidate: { host: string; name?: string; httpPort?: number; telnetPort?: number; setupPort?: number },
  { allowLoopback = false, verifyTimeoutMs = 2500 }: DiscoveryOptions = {},
): Promise<Device | null> {
  const { host } = candidate;
  if (!isLanHost(host, allowLoopback)) return null;
  const httpPort = candidate.httpPort ?? DEFAULT_HTTP_PORT;
  try {
    const { status, body } = await transport.httpGet(`http://${host}:${httpPort}/goform/Deviceinfo.xml`, verifyTimeoutMs);
    const info = status === 200 ? parseDeviceInfo(body) : null;
    if (!info) return null;
    return {
      ...info,
      host,
      httpPort,
      telnetPort: candidate.telnetPort ?? DEFAULT_TELNET_PORT,
      name: candidate.name?.slice(0, 40) || `Marantz ${info.model}`,
      ...(candidate.setupPort && { setupPort: candidate.setupPort }),
    };
  } catch {
    return null;
  }
}

/**
 * Bonjour browse plus, while `needsSweep()` is true, a periodic sweep of the local /24.
 * `device` may be called repeatedly for the same receiver; `sweepDone` after each pass over the network.
 */
export function discover(
  transport: Transport,
  on: {
    device(d: Device, via: 'bonjour' | 'sweep'): void;
    sweepDone(): void;
    /** Null once browsing works again. */
    error(e: BrowseError | null): void;
    needsSweep(): boolean;
  },
  options: DiscoveryOptions = {},
): { stop(): void; sweepNow(): void } {
  const { sweepAfterMs = 4000, sweepEveryMs = 20000, sweepConcurrency = 48 } = options;
  let stopped = false;
  const inFlight = new Set<string>();

  async function check(candidate: Partial<BrowseResult> & { host: string }, via: 'bonjour' | 'sweep') {
    const key = `${candidate.host}:${candidate.httpPort ?? DEFAULT_HTTP_PORT}`;
    if (inFlight.has(key)) return;
    inFlight.add(key);
    const device = await verify(transport, candidate, options);
    inFlight.delete(key);
    if (device && !stopped) on.device(device, via);
  }

  const stopBrowse = transport.browse(
    BROWSE_TYPES,
    (service) => void check(service, 'bonjour'),
    (error) => !stopped && on.error(error),
  );

  let sweeping = false;
  /** A sweep was asked for while one was running, which may be on its way out. */
  let again = false;
  async function sweep() {
    if (stopped) return;
    if (sweeping) {
      again = true;
      return;
    }
    sweeping = true;
    try {
      do {
        again = false;
        await pass();
      } while (again && !stopped && on.needsSweep());
    } finally {
      sweeping = false;
    }
  }

  async function pass() {
    const subnet = await transport.localSubnet().catch(() => null);
    if (!subnet) return;
    let next = 1;
    /** Once no longer needed, the whole pass ends: a few leftover workers would take minutes. */
    let abandoned = false;
    const worker = async () => {
      while (!stopped && !abandoned && next < 255) {
        if (on.needsSweep()) await check({ host: `${subnet}.${next++}` }, 'sweep');
        else abandoned = true;
      }
    };
    await Promise.all(Array.from({ length: sweepConcurrency }, worker));
    if (!stopped && !abandoned) on.sweepDone();
  }

  let timer: ReturnType<typeof setTimeout>;
  const schedule = (delay: number) => {
    timer = setTimeout(async () => {
      if (!sweeping && on.needsSweep()) await sweep();
      if (!stopped) schedule(sweepEveryMs);
    }, delay);
  };
  schedule(sweepAfterMs);

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      stopBrowse();
    },
    sweepNow: () => void sweep(),
  };
}
