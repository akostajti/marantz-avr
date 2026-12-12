import { afterEach, describe, expect, it } from 'vitest';
import { createController, type Controller, type Snapshot } from '../src/core/controller';
import { parseLine } from '../src/core/protocol';
import { formatDb, SETTINGS, settingById } from '../src/core/settings';
import { nodeTransport } from '../src/transport/node';
import { startSimulator, type Simulator } from '../tools/simulator/simulator';

describe('setting lines', () => {
  it('parses levels and choices', () => {
    expect(parseLine('PSBAS 51')).toEqual({ type: 'setting', id: 'bass', value: '51' });
    expect(parseLine('PSTRE 49')).toEqual({ type: 'setting', id: 'treble', value: '49' });
    expect(parseLine('CVSW 505')).toEqual({ type: 'setting', id: 'sub', value: '50.5' });
    expect(parseLine('PSMDAX HI')).toEqual({ type: 'setting', id: 'mdax', value: 'HI' });
    expect(parseLine('SLP010')).toEqual({ type: 'setting', id: 'sleep', value: '010' });
    expect(parseLine('SLPOFF')).toEqual({ type: 'setting', id: 'sleep', value: 'OFF' });
    expect(parseLine('DIM BRI')).toEqual({ type: 'setting', id: 'dimmer', value: 'BRI' });
    expect(parseLine('ECOAUTO')).toEqual({ type: 'setting', id: 'eco', value: 'AUTO' });
    expect(parseLine('STBY30M')).toEqual({ type: 'setting', id: 'autostandby', value: '30M' });
  });

  it('ignores values it does not know and the level lines of other settings', () => {
    for (const line of ['CVSW ON', 'CVEND', 'PSMDAX', 'SLP999', 'DIM XYZ', 'ECOMAYBE', 'STBY2M', 'PSBAS abc', 'PSDELAY 000'])
      expect(parseLine(line), line).toBeNull();
  });

  it('shows tone as dB around the receiver zero', () => {
    const bass = settingById('bass');
    if (bass?.kind !== 'stepper') throw new Error('bass');
    expect(formatDb(bass, '51')).toBe('+1 dB');
    expect(formatDb(bass, '44')).toBe('-6 dB');
    expect(formatDb(bass, '50')).toBe('0 dB');
    expect(formatDb(bass, undefined)).toBe('––');
  });

  it('keeps every command in the catalog distinct', () => {
    const commands = SETTINGS.flatMap((s) => (s.kind === 'choice' ? s.options.map((o) => o.command) : [s.up, s.down]));
    expect(new Set(commands).size).toBe(commands.length);
  });
});

describe('settings against the fake receiver', () => {
  const sims: Simulator[] = [];
  const controllers: Controller[] = [];
  afterEach(async () => {
    controllers.splice(0).forEach((c) => c.stop());
    await Promise.all(sims.splice(0).map((s) => s.close()));
  });

  async function connected() {
    const amp = await startSimulator();
    sims.push(amp);
    const browse: Parameters<typeof nodeTransport>[0] = (_t, onService) => {
      queueMicrotask(() => onService({ name: 'Marantz NR1200', type: '_airplay._tcp', host: amp.host, httpPort: amp.httpPort, telnetPort: amp.telnetPort }));
      return () => {};
    };
    const c = createController(nodeTransport(browse), { get: () => null, set() {} }, {
      allowLoopback: true,
      timing: { connectTimeoutMs: 300, idleMs: 150, replyMs: 150, backoffMs: [30, 60], commandGapMs: 2 },
      verifyTimeoutMs: 200,
      sweepAfterMs: 60_000,
    });
    controllers.push(c);
    c.start();
    await until(c, (s) => s.link === 'connected' && Object.keys(s.amp.settings).length === SETTINGS.length);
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
        reject(new Error(`timed out: ${JSON.stringify(c.getSnapshot().amp.settings)}`));
      }, ms);
      const unsubscribe = c.subscribe(check);
      check();
    });
  }

  it('reads every setting on connect', async () => {
    const { c } = await connected();
    expect(c.getSnapshot().amp.settings).toEqual({ bass: '50', treble: '50', sub: '50', mdax: 'OFF', sleep: 'OFF', dimmer: 'BRI', eco: 'OFF', autostandby: '15M' });
  });

  it('steps tone by one and the subwoofer by half a step, and stops at the limits', async () => {
    const { amp, c } = await connected();
    expect(c.stepSetting('bass', 1)).toBe(true);
    await until(c, (s) => s.amp.settings.bass === '51');
    expect(c.stepSetting('sub', -1)).toBe(true);
    await until(c, (s) => s.amp.settings.sub === '49.5');
    for (let level = 51; level <= 56; level++) {
      expect(c.stepSetting('treble', 1)).toBe(true);
      await until(c, (s) => s.amp.settings.treble === String(level));
    }
    amp.log.length = 0;
    // At the limit nothing is sent.
    expect(c.stepSetting('treble', 1)).toBe(false);
    expect(amp.log).toEqual([]);
  });

  it('chooses an option, and refuses unknown ones and any change in standby', async () => {
    const { amp, c } = await connected();
    expect(c.chooseSetting('sleep', '030')).toBe(true);
    await until(c, (s) => s.amp.settings.sleep === '030');
    expect(c.chooseSetting('sleep', '999')).toBe(false);
    expect(c.chooseSetting('nothing', 'x')).toBe(false);
    expect(c.stepSetting('mdax', 1)).toBe(false);
    amp.remoteStandby();
    await until(c, (s) => s.amp.power === false);
    amp.log.length = 0;
    expect(c.chooseSetting('dimmer', 'DAR')).toBe(false);
    expect(c.stepSetting('bass', 1)).toBe(false);
    expect(amp.log).toEqual([]);
  });
});
