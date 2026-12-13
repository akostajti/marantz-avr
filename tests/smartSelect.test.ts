import { afterEach, describe, expect, it } from 'vitest';
import { createController, type Controller, type Snapshot } from '../src/core/controller';
import { nodeTransport } from '../src/transport/node';
import { startSimulator, type Simulator } from '../tools/simulator/simulator';

describe('Smart Select recall', () => {
  let amp: Simulator;
  let c: Controller;
  afterEach(async () => {
    c?.stop();
    await amp?.close();
  });
  const until = async (p: (s: Snapshot) => boolean) => {
    const end = Date.now() + 5000;
    while (!p(c.getSnapshot())) {
      if (Date.now() > end) throw new Error('timeout ' + JSON.stringify(c.getSnapshot().amp));
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  async function start() {
    amp = await startSimulator();
    c = createController(
      nodeTransport((_t, onService) => {
        queueMicrotask(() => onService({ name: 'Fake', type: '_airplay._tcp', host: amp.host, httpPort: amp.httpPort, telnetPort: amp.telnetPort, setupPort: amp.httpPort }));
        return () => {};
      }),
      { get: () => null, set() {} },
      { allowLoopback: true, timing: { connectTimeoutMs: 300, idleMs: 150, replyMs: 150, backoffMs: [30, 60], commandGapMs: 2 }, verifyTimeoutMs: 200, sweepAfterMs: 60_000 },
      
    );
    c.start();
    await until((s) => s.link === 'connected' && s.amp.volume !== null && s.amp.muted !== null);
  }

  it('mutes, recalls, and unmutes again when the volume is within the limit', async () => {
    await start();
    expect(await c.recallSmartSelect(1)).toBe('restored');
    await until((s) => s.amp.source === 'SAT/CBL' && s.amp.muted === false);
    // Mute was on during the recall: MUON before MSSMART1, MUOFF after.
    const log = amp.log.filter((l) => /^(MUON|MUOFF|MSSMART1)$/.test(l));
    expect(log).toEqual(['MUON', 'MSSMART1', 'MUOFF']);
  }, 15_000);

  it('refuses a step above the limit while the mute state is unknown', async () => {
    amp = await startSimulator();
    amp.state.muteUnanswered = true;
    amp.state.volume = 75;
    c = createController(
      nodeTransport((_t, onService) => {
        queueMicrotask(() => onService({ name: 'Fake', type: '_airplay._tcp', host: amp.host, httpPort: amp.httpPort, telnetPort: amp.telnetPort, setupPort: amp.httpPort }));
        return () => {};
      }),
      { get: () => null, set() {} },
      { allowLoopback: true, timing: { connectTimeoutMs: 300, idleMs: 150, replyMs: 150, backoffMs: [30, 60], commandGapMs: 2 }, verifyTimeoutMs: 200, sweepAfterMs: 60_000 },
    );
    c.start();
    await until((s) => s.link === 'connected' && s.amp.volume === 75);
    expect(c.getSnapshot().amp.muted).toBeNull();
    expect(c.stepVolume(-1)).toBe('muted');
    expect(amp.log).not.toContain('MVDOWN');
    // Once the receiver says it is not muted, lowering works.
    amp.state.muteUnanswered = false;
    await until((s) => s.amp.muted === false);
    expect(c.stepVolume(-1)).toBe('send');
  }, 15_000);

  it('ignores volume keys and mute while a recall is running', async () => {
    await start();
    // Preset 1 leaves the level alone, so only the recall itself can be what refuses.
    const recall = c.recallSmartSelect(1);
    await until((s) => s.amp.muted === true);
    // The old, quiet level may still be shown: a step or unmute now would play whatever the preset brings.
    expect(c.stepVolume(-1)).toBe('unavailable'); // ends a held key too
    expect(c.toggleMute()).toBe(false);
    expect(amp.log).not.toContain('MUOFF');
    expect(await recall).toBe('restored');
    expect(amp.log).not.toContain('MVDOWN');
  }, 15_000);

  it('stays muted when the preset sets a volume above the limit', async () => {
    await start();
    expect(await c.recallSmartSelect(2)).toBe('muted-loud'); // the fake preset 2 sets 80, the limit is 60
    await until((s) => s.amp.volume === 80 && s.amp.muted === true);
    expect(amp.log).not.toContain('MUOFF');
    // One tap on mute must not bring it back above the limit either.
    expect(c.toggleMute()).toBe(false);
    expect(c.stepVolume(-1)).toBe('muted'); // a step would unmute it too
    expect(amp.log).not.toContain('MUOFF');
  }, 15_000);

  it('leaves a receiver that was muted muted, and refuses bad numbers and standby', async () => {
    await start();
    c.toggleMute();
    await until((s) => s.amp.muted === true);
    expect(await c.recallSmartSelect(3)).toBe('restored');
    expect(c.getSnapshot().amp.muted).toBe(true);
    amp.log.length = 0;
    expect(await c.recallSmartSelect(0)).toBe('unavailable');
    expect(await c.recallSmartSelect(5)).toBe('unavailable');
    amp.remoteStandby();
    await until((s) => s.amp.power === false);
    expect(await c.recallSmartSelect(1)).toBe('unavailable');
    expect(amp.log.filter((l) => !l.endsWith('?'))).toEqual([]);
  }, 20_000);
});
