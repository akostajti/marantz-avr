import { afterEach, describe, expect, it } from 'vitest';
import type { Timing } from '../src/core/connection';
import { createController, type Controller, type Snapshot, type Storage } from '../src/core/controller';
import type { BrowseResult, Transport } from '../src/transport/types';
import { nodeTransport } from '../src/transport/node';
import { startSimulator, type Simulator } from '../tools/simulator/simulator';

const timing: Timing = { connectTimeoutMs: 300, idleMs: 150, replyMs: 150, backoffMs: [30, 60], commandGapMs: 2 };

const memory = (): Storage => {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
};

const sims: Simulator[] = [];
const controllers: Controller[] = [];
afterEach(async () => {
  controllers.splice(0).forEach((c) => c.stop());
  await Promise.all(sims.splice(0).map((s) => s.close()));
});

async function sim(options?: Parameters<typeof startSimulator>[0]) {
  const s = await startSimulator(options);
  sims.push(s);
  return s;
}

/** A Bonjour browse the test can feed. */
function fakeBrowse() {
  let emit: ((r: BrowseResult) => void) | null = null;
  const known: BrowseResult[] = [];
  const browse: Transport['browse'] = (_types, onService) => {
    emit = onService;
    queueMicrotask(() => known.forEach(onService));
    return () => (emit = null);
  };
  return {
    browse,
    announce(s: Simulator) {
      const r = { name: 'Marantz NR1200', type: '_airplay._tcp', host: s.host, httpPort: s.httpPort, telnetPort: s.telnetPort };
      known.push(r);
      emit?.(r);
    },
  };
}

function start(browse: Transport['browse'], storage = memory()) {
  const c = createController(nodeTransport(browse), storage, {
    allowLoopback: true,
    timing,
    verifyTimeoutMs: 200,
    sweepAfterMs: 60_000,
  });
  controllers.push(c);
  c.start();
  return c;
}

function until(c: Controller, predicate: (s: Snapshot) => boolean, ms = 3000): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (!predicate(c.getSnapshot())) return false;
      clearTimeout(timer);
      unsubscribe();
      resolve(c.getSnapshot());
      return true;
    };
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error(`timed out: ${JSON.stringify(c.getSnapshot())}`));
    }, ms);
    const unsubscribe = c.subscribe(() => void check());
    check();
  });
}

const ready = (s: Snapshot) => s.link === 'connected' && s.amp.volume !== null && s.inputs.length > 5;

describe('controller against the fake receiver', () => {
  it('finds a receiver, connects and reads its state', async () => {
    const amp = await sim();
    const browse = fakeBrowse();
    const c = start(browse.browse);
    browse.announce(amp);
    const s = await until(c, ready);
    expect(s.device).toMatchObject({ model: 'NR1200', mac: '000000000001' });
    expect(s.amp).toMatchObject({ volume: 47, muted: false, source: 'TV' });
    expect(s.inputs).toContainEqual({ code: 'SAT/CBL', name: 'Streamer' });
  });

  it('reconnects to the saved receiver without any browse result', async () => {
    const amp = await sim();
    const storage = memory();
    const browse = fakeBrowse();
    const first = start(browse.browse, storage);
    browse.announce(amp);
    await until(first, ready);
    first.stop();
    const second = start(fakeBrowse().browse, storage);
    await until(second, ready);
  });

  it('sends commands and follows changes made elsewhere', async () => {
    const amp = await sim();
    const browse = fakeBrowse();
    const c = start(browse.browse);
    browse.announce(amp);
    await until(c, ready);
    expect(c.stepVolume(1)).toBe('send');
    await until(c, (s) => s.amp.volume === 47.5);
    c.toggleMute();
    await until(c, (s) => s.amp.muted === true);
    c.setSource('SAT/CBL');
    await until(c, (s) => s.amp.source === 'SAT/CBL');
    c.setSoundMode('PURE DIRECT');
    await until(c, (s) => s.amp.soundMode === 'PURE DIRECT');
    amp.remoteVolume(30);
    await until(c, (s) => s.amp.volume === 30);
    amp.remoteStandby();
    await until(c, (s) => s.amp.power === false);
    amp.log.length = 0;
    expect(c.stepVolume(1)).toBe('unavailable');
    expect(c.setSource('TV')).toBe(false);
    expect(c.setSoundMode('STEREO')).toBe(false);
    expect(c.toggleMute()).toBe(false);
    expect(amp.log).toEqual([]);
    c.setPower(true);
    await until(c, (s) => s.amp.power === true);
  });

  it('recovers from a dropped socket and from one that goes silent', async () => {
    const amp = await sim();
    const browse = fakeBrowse();
    const c = start(browse.browse);
    browse.announce(amp);
    await until(c, ready);
    amp.dropClients();
    await until(c, (s) => s.link === 'reconnecting');
    await until(c, ready);
    amp.setSilent(true);
    await until(c, (s) => s.link === 'reconnecting');
    amp.setSilent(false);
    await until(c, ready);
  });

  it('never queues commands while disconnected', async () => {
    const amp = await sim();
    const browse = fakeBrowse();
    const c = start(browse.browse);
    browse.announce(amp);
    await until(c, ready);
    amp.setSilent(true);
    await until(c, (s) => s.link === 'reconnecting');
    amp.log.length = 0;
    expect(c.stepVolume(1)).toBe('unavailable');
    expect(c.setPower(false)).toBe(false);
    amp.setSilent(false);
    await until(c, ready);
    expect(amp.log.filter((l) => l === 'MVUP' || l === 'ZMOFF')).toEqual([]);
  });

  it('survives garbage and split replies', async () => {
    const amp = await sim();
    amp.setSplitWrites(true);
    const browse = fakeBrowse();
    const c = start(browse.browse);
    browse.announce(amp);
    await until(c, ready);
    amp.setSplitWrites(false);
    amp.garbage();
    await new Promise((r) => setTimeout(r, 20));
    amp.remoteVolume(33);
    amp.remoteVolume(34);
    await until(c, (s) => s.amp.volume === 34);
  });

  it('follows its receiver to a new address and ignores a stranger at the old one', async () => {
    const original = await sim();
    const storage = memory();
    const browse = fakeBrowse();
    const c = start(browse.browse, storage);
    browse.announce(original);
    await until(c, ready);
    const ports = { httpPort: original.httpPort, telnetPort: original.telnetPort };
    await original.close();
    sims.splice(sims.indexOf(original), 1);
    const stranger = await sim({ ...ports, mac: '0000000000FF' });
    await until(c, (s) => s.link === 'searching');
    browse.announce(stranger);
    const moved = await sim();
    browse.announce(moved);
    const s = await until(c, ready);
    expect(s.device).toMatchObject({ mac: '000000000001', telnetPort: moved.telnetPort });
    expect(stranger.log).toEqual([]);
  });

  it('does not talk to a device at the saved address until its identity is confirmed', async () => {
    const original = await sim();
    const storage = memory();
    const browse = fakeBrowse();
    const first = start(browse.browse, storage);
    browse.announce(original);
    await until(first, ready);
    first.stop();
    const ports = { httpPort: original.httpPort, telnetPort: original.telnetPort };
    await original.close();
    sims.splice(sims.indexOf(original), 1);
    const stranger = await sim({ ...ports, mac: '0000000000FF' });
    stranger.setHttpSilent(true);
    const c = start(fakeBrowse().browse, storage);
    await new Promise((r) => setTimeout(r, 700));
    expect(c.getSnapshot().link).not.toBe('connected');
    expect(stranger.log).toEqual([]);
    stranger.setHttpSilent(false);
    await until(c, (s) => s.link === 'searching');
    expect(stranger.log).toEqual([]);
  });

  it('comes back by itself once its receiver has the address again', async () => {
    const original = await sim();
    const browse = fakeBrowse();
    const storage = memory();
    const first = start(browse.browse, storage);
    browse.announce(original);
    await until(first, ready);
    first.stop();
    const ports = { httpPort: original.httpPort, telnetPort: original.telnetPort };
    await original.close();
    sims.splice(sims.indexOf(original), 1);
    const stranger = await sim({ ...ports, mac: '0000000000FF' });
    const c = start(fakeBrowse().browse, storage);
    await until(c, (s) => s.link === 'searching');
    await stranger.close();
    sims.splice(sims.indexOf(stranger), 1);
    await sim(ports);
    await until(c, ready);
  });

  it('forgets the level when the link drops, and says reconnecting only after a connection', async () => {
    const amp = await sim();
    const browse = fakeBrowse();
    const c = start(browse.browse);
    const seen: string[] = [];
    c.subscribe(() => seen.push(c.getSnapshot().link));
    browse.announce(amp);
    await until(c, ready);
    expect(seen).not.toContain('reconnecting');
    amp.dropClients();
    const s = await until(c, (x) => x.link === 'reconnecting');
    expect([s.amp.volume, s.amp.muted]).toEqual([null, null]);
  });

  it('reads the level again when a raise was never confirmed', async () => {
    const amp = await sim();
    const browse = fakeBrowse();
    // Slow heartbeat, so that only the stale handling can ask.
    const c = createController(nodeTransport(browse.browse), memory(), {
      allowLoopback: true,
      timing: { ...timing, idleMs: 60_000 },
      sweepAfterMs: 60_000,
    });
    controllers.push(c);
    c.start();
    browse.announce(amp);
    await until(c, ready);
    amp.setSilent(true);
    expect(c.stepVolume(1)).toBe('send');
    await new Promise((r) => setTimeout(r, 1100));
    amp.setSilent(false);
    amp.log.length = 0;
    expect(c.stepVolume(1)).toBe('stale');
    await new Promise((r) => setTimeout(r, 100));
    expect(amp.log).toEqual(['MV?']);
    expect(c.stepVolume(1)).toBe('send');
  });

  it('asks instead of choosing when there are two receivers', async () => {
    const browse = fakeBrowse();
    const c = start(browse.browse);
    browse.announce(await sim());
    browse.announce(await sim({ mac: '000000000002' }));
    await until(c, (s) => s.devices.length === 2);
    await new Promise((r) => setTimeout(r, 1000));
    expect(c.getSnapshot().device).toBeNull();
  });

  it('keeps the volume limit within bounds and remembers it', () => {
    const storage = memory();
    const c = start(fakeBrowse().browse, storage);
    c.setCeiling(200);
    expect(c.getSnapshot().ceiling).toBe(98);
    c.setCeiling(5);
    expect(c.getSnapshot().ceiling).toBe(30);
    expect(start(fakeBrowse().browse, storage).getSnapshot().ceiling).toBe(30);
  });

  it('accepts a manual address only if a receiver answers there', async () => {
    const c = start(fakeBrowse().browse);
    expect(await c.addByAddress('8.8.8.8')).toBe(false);
    expect(await c.addByAddress('127.0.0.1')).toBe(false);
    expect(c.getSnapshot().device).toBeNull();
  });
});
