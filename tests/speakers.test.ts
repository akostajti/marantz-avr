import { afterEach, describe, expect, it } from 'vitest';
import { createController, type Controller, type Snapshot } from '../src/core/controller';
import { parseLine } from '../src/core/protocol';
import { nodeTransport } from '../src/transport/node';
import { startSimulator, type Simulator } from '../tools/simulator/simulator';

describe('speaker lines', () => {
  it('parses the speakers the receiver reports', () => {
    expect(parseLine('PSFRONT SPA')).toEqual({ type: 'speakers', code: 'SPA' });
    expect(parseLine('PSFRONT SPB')).toEqual({ type: 'speakers', code: 'SPB' });
    expect(parseLine('PSFRONT A+B')).toEqual({ type: 'speakers', code: 'A+B' });
    expect(parseLine('PSFRONT XYZ')).toBeNull();
    expect(parseLine('SSFRSDST SPB')).toBeNull();
  });
});

describe('speakers against the fake receiver', () => {
  let amp: Simulator;
  let c: Controller;
  afterEach(async () => {
    c?.stop();
    await amp?.close();
  });
  const until = async (p: (s: Snapshot) => boolean) => {
    const end = Date.now() + 3000;
    while (!p(c.getSnapshot())) {
      if (Date.now() > end) throw new Error('timeout ' + JSON.stringify(c.getSnapshot().amp.speakers));
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  async function start(speakers = 'SPA') {
    amp = await startSimulator();
    amp.state.speakers = speakers;
    c = createController(
      nodeTransport((_t, onService) => {
        queueMicrotask(() => onService({ name: 'Fake', type: '_airplay._tcp', host: amp.host, httpPort: amp.httpPort, telnetPort: amp.telnetPort, setupPort: amp.httpPort }));
        return () => {};
      }),
      { get: () => null, set() {} },
      { allowLoopback: true, timing: { connectTimeoutMs: 300, idleMs: 150, replyMs: 150, backoffMs: [30, 60], commandGapMs: 2 }, verifyTimeoutMs: 200, sweepAfterMs: 60_000 },
    );
    c.start();
    await until((s) => s.link === 'connected');
  }

  it('reads which speakers are on once, from the setup page, and follows pushes', async () => {
    await start('SPB');
    await until((s) => s.amp.speakers === 'SPB');
    expect(amp.httpLog.filter((u) => u.includes('type=8'))).toHaveLength(1);
    expect(c.setSpeakers('A+B')).toBe(true);
    await until((s) => s.amp.speakers === 'A+B');
    expect(amp.state.speakers).toBe('A+B');
  });

  it('sends only known speaker codes, and nothing in standby', async () => {
    await start();
    await until((s) => s.amp.speakers === 'SPA');
    expect(c.setSpeakers('SPC')).toBe(false);
    expect(c.setSpeakers('PSFRONT SPB')).toBe(false);
    amp.remoteStandby();
    await until((s) => s.amp.power === false);
    amp.log.length = 0;
    expect(c.setSpeakers('SPB')).toBe(false);
    expect(amp.log).toEqual([]);
  });
});
