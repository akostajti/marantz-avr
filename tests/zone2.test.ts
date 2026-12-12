import { afterEach, describe, expect, it } from 'vitest';
import type { Timing } from '../src/core/connection';
import { createController, type Controller, type Snapshot, type Storage } from '../src/core/controller';
import { parseLine } from '../src/core/protocol';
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

async function connected(setup?: (s: Simulator) => void) {
  const amp = await startSimulator();
  sims.push(amp);
  setup?.(amp);
  const browse: Parameters<typeof nodeTransport>[0] = (_t, onService) => {
    queueMicrotask(() => onService({ name: 'Marantz NR1200', type: '_airplay._tcp', host: amp.host, httpPort: amp.httpPort, telnetPort: amp.telnetPort }));
    return () => {};
  };
  const c = createController(nodeTransport(browse), memory(), { allowLoopback: true, timing, verifyTimeoutMs: 200, sweepAfterMs: 60_000 });
  controllers.push(c);
  c.start();
  await until(c, (s) => s.link === 'connected' && s.amp.volume !== null && s.amp.zone2.volume !== null && s.amp.zone2.muted !== null);
  return { amp, c };
}

function until(c: Controller, predicate: (s: Snapshot) => boolean, ms = 3000): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (!predicate(c.getSnapshot())) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(c.getSnapshot());
    };
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error(`timed out: ${JSON.stringify(c.getSnapshot().amp)}`));
    }, ms);
    const unsubscribe = c.subscribe(check);
    check();
  });
}

describe('Zone 2 lines', () => {
  it('parses power, mute, volume and source', () => {
    expect(parseLine('Z2ON')).toEqual({ type: 'zone2Power', on: true });
    expect(parseLine('Z2OFF')).toEqual({ type: 'zone2Power', on: false });
    expect(parseLine('Z2MUON')).toEqual({ type: 'zone2Mute', on: true });
    expect(parseLine('Z2MUOFF')).toEqual({ type: 'zone2Mute', on: false });
    expect(parseLine('Z216')).toEqual({ type: 'zone2Volume', value: 16 });
    expect(parseLine('Z2165')).toEqual({ type: 'zone2Volume', value: 16.5 });
    expect(parseLine('Z2SAT/CBL')).toEqual({ type: 'zone2Source', code: 'SAT/CBL' });
    expect(parseLine('Z2SOURCE')).toEqual({ type: 'zone2Source', code: 'SOURCE' });
  });
});

describe('Zone 2 against the fake receiver', () => {
  it('reads its state even while it is off', async () => {
    const { c } = await connected();
    expect(c.getSnapshot().amp.zone2).toEqual({ on: false, muted: false, volume: 16, source: 'SAT/CBL' });
  });

  it('turns on, steps by one, unmutes with a step, and changes source', async () => {
    const { amp, c } = await connected();
    expect(c.stepZone2Volume(1)).toBe('unavailable'); // off
    expect(await c.setZone2Power(true)).toBe('sent');
    await until(c, (s) => s.amp.zone2.on === true);
    expect(c.toggleZone2Mute()).toBe(true);
    await until(c, (s) => s.amp.zone2.muted === true);
    expect(c.stepZone2Volume(-1)).toBe('send');
    await until(c, (s) => s.amp.zone2.volume === 15 && s.amp.zone2.muted === false);
    expect(c.setZone2Source('TV')).toBe(false); // refused by the receiver, never sent
    expect(c.setZone2Source('CD')).toBe(true);
    await until(c, (s) => s.amp.zone2.source === 'CD');
    expect(amp.log).not.toContain('Z2TV');
    expect(await c.setZone2Power(false)).toBe('sent');
    await until(c, (s) => s.amp.zone2.on === false);
  });

  it('does not turn Zone 2 on when it was left louder than the limit', async () => {
    const { amp, c } = await connected((s) => (s.state.zone2.volume = 70));
    amp.log.length = 0;
    expect(await c.setZone2Power(true)).toBe('loud');
    expect(amp.log).not.toContain('Z2ON');
    c.setCeiling(80);
    expect(await c.setZone2Power(true)).toBe('sent');
  });

  it('stops at the limit like the main zone, and goes on with a separate tap', async () => {
    const { amp, c } = await connected((s) => (s.state.zone2.volume = 59));
    await c.setZone2Power(true);
    await until(c, (s) => s.amp.zone2.on === true);
    expect(c.stepZone2Volume(1)).toBe('send'); // 60 is within the limit
    await until(c, (s) => s.amp.zone2.volume === 60);
    expect(c.stepZone2Volume(1)).toBe('limit');
    expect(amp.state.zone2.volume).toBe(60);
  });

  it('stays usable while only the main zone is off, but not in standby', async () => {
    const { amp, c } = await connected();
    await c.setZone2Power(true);
    await until(c, (s) => s.amp.zone2.on === true);
    c.setPower(false);
    await until(c, (s) => s.amp.mainZone === false);
    expect(c.getSnapshot().amp.power).toBe(true);
    expect(c.stepZone2Volume(-1)).toBe('send');
    await until(c, (s) => s.amp.zone2.volume === 15);
    amp.remoteStandby();
    await until(c, (s) => s.amp.power === false);
    amp.log.length = 0;
    expect(c.stepZone2Volume(-1)).toBe('unavailable');
    expect(await c.setZone2Power(true)).toBe('unavailable');
    expect(amp.log).toEqual([]);
  });
});

describe('Zone 2 level read before turning on', () => {
  it('uses the level the receiver has now, not the one read at connect', async () => {
    const { amp, c } = await connected();
    amp.state.zone2.volume = 80; // changed at the receiver while Zone 2 was off
    amp.log.length = 0;
    expect(await c.setZone2Power(true)).toBe('loud');
    expect(amp.log).toContain('Z2?');
    expect(amp.log).not.toContain('Z2ON');
    expect(amp.state.zone2.on).toBe(false);
  });

  it('forgets Zone 2 when the receiver goes to standby, and reads it again on waking', async () => {
    const { amp, c } = await connected();
    await c.setZone2Power(true);
    await until(c, (s) => s.amp.zone2.on === true);
    amp.remoteStandby();
    await until(c, (s) => s.amp.power === false && s.amp.zone2.on === false);
    amp.state.zone2.volume = 20;
    amp.log.length = 0;
    amp.remoteWake();
    await until(c, (s) => s.amp.zone2.volume === 20);
    expect(amp.log).toContain('Z2?');
  });
});

describe('Zone 2 turn-on safety', () => {
  it('shares one read between two quick taps, and sends Z2ON once', async () => {
    const { amp, c } = await connected();
    amp.log.length = 0;
    const [a, b] = await Promise.all([c.setZone2Power(true), c.setZone2Power(true)]);
    expect([a, b]).toEqual(['sent', 'sent']);
    await until(c, (s) => s.amp.zone2.on === true);
    expect(amp.log.filter((l) => l === 'Z2ON')).toHaveLength(1);
  });

  it('does not unmute a Zone 2 that was left above the limit', async () => {
    const { amp, c } = await connected();
    await c.setZone2Power(true);
    await until(c, (s) => s.amp.zone2.on === true);
    c.toggleZone2Mute();
    await until(c, (s) => s.amp.zone2.muted === true);
    amp.state.zone2.volume = 70;
    c.setCeiling(60);
    amp.remoteZone2Volume?.(70);
    await until(c, (s) => s.amp.zone2.volume === 70);
    amp.log.length = 0;
    expect(c.toggleZone2Mute()).toBe(false);
    expect(amp.log).toEqual([]);
  });
});

describe('Zone 2 turn-on failures', () => {
  it('does not turn Zone 2 on when the receiver does not answer the read', async () => {
    const { amp, c } = await connected();
    amp.setSilent(true);
    expect(await c.setZone2Power(true)).toBe('unavailable');
    expect(amp.state.zone2.on).toBe(false);
  });
});

describe('Zone 2 muted above the limit', () => {
  it('is not unmuted by a volume step either', async () => {
    const { amp, c } = await connected();
    await c.setZone2Power(true);
    await until(c, (s) => s.amp.zone2.on === true);
    c.toggleZone2Mute();
    await until(c, (s) => s.amp.zone2.muted === true);
    amp.remoteZone2Volume(70);
    await until(c, (s) => s.amp.zone2.volume === 70);
    amp.log.length = 0;
    expect(c.stepZone2Volume(-1)).toBe('unavailable');
    expect(amp.log).toEqual([]);
  });
});
