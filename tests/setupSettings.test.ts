import { afterEach, describe, expect, it } from 'vitest';
import type { Timing } from '../src/core/connection';
import { createController, type Controller, type Snapshot } from '../src/core/controller';
import { getPath, parseSetupValue, setPath, setupRequests, settingByKey, SETUP_SETTINGS } from '../src/core/setupSettings';
import { nodeTransport } from '../src/transport/node';
import { startSimulator, type Simulator } from '../tools/simulator/simulator';

const timing: Timing = { connectTimeoutMs: 300, idleMs: 150, replyMs: 150, backoffMs: [30, 60], commandGapMs: 2 };
const must = (id: string) => {
  const s = settingByKey(id);
  if (!s) throw new Error(id);
  return s;
};

/** What the NR1200 answered for the Audyssey page while MultEQ was off (read 2026-12-12). */
const AUDYSSEY_OFF =
  '<?xml version="1.0" encoding="utf-8"?><Audyssey><Setup>2</Setup><MultEQ group="3" display="3">4</MultEQ><LRBypass>2</LRBypass><DynamicEQ display="2">2</DynamicEQ><ReferenceLevelOffset display="1">0</ReferenceLevelOffset><DynamicVolume display="2">4</DynamicVolume><AudysseyLFC display="1">0</AudysseyLFC></Audyssey>';

describe('setup answers', () => {
  it('reads values with the access the receiver gives', () => {
    const done = AUDYSSEY_OFF.replace('<Setup>2</Setup>', '<Setup>1</Setup>');
    expect(parseSetupValue(must('multeq'), done)).toEqual({ value: '4', access: 'edit' });
    expect(parseSetupValue(must('dynamiceq'), done)).toMatchObject({ value: '2', access: 'read-only' });
    expect(parseSetupValue(must('dynvol'), done)).toMatchObject({ value: '4', access: 'read-only' });
    // display 1: not available.
    expect(parseSetupValue(must('reflevel'), AUDYSSEY_OFF)).toBeNull();
    expect(
      parseSetupValue(must('lipsync'), '<AudioDelay><AutoLipSync>1</AutoLipSync><Adjust>0</Adjust><LipSyncDisplay>2</LipSyncDisplay></AudioDelay>'),
    ).toEqual({ value: '1', access: 'edit' });
  });

  it('does not offer room correction settings before Audyssey has been run', () => {
    // As read from the NR1200: Setup 2, and it answers 500 to a change.
    for (const id of ['multeq', 'dynamiceq', 'dynvol'])
      expect(parseSetupValue(must(id), AUDYSSEY_OFF), id).toMatchObject({ access: 'read-only', reason: expect.stringContaining('not been set up') });
  });

  it('ignores answers that are not what was asked for', () => {
    for (const body of ['', 'not xml', '<Other/>', '<Audyssey><MultEQ>9</MultEQ></Audyssey>', '<Audyssey><MultEQ><b>1</b></MultEQ></Audyssey>'])
      expect(parseSetupValue(must('multeq'), body), body).toBeNull();
  });

  it('builds the exact requests, and the bridge list holds only those', () => {
    expect(getPath(must('multeq'))).toBe('/ajax/audio/get_config?type=9');
    expect(setPath(must('multeq'), '3')).toBe('/ajax/audio/set_config?type=9&data=%3CMultEQ%3E3%3C%2FMultEQ%3E');
    const list = setupRequests();
    expect(list.has(setPath(must('multeq'), '3'))).toBe(true);
    expect(list.has(setPath(must('multeq'), '5'))).toBe(false);
    expect(list.has('/ajax/general/set_config?type=16&data=%3CReset%3E1%3C%2FReset%3E')).toBe(false);
    expect([...list].every((p) => p.startsWith('/ajax/'))).toBe(true);
  });

  it('never lists a setting that is on the never-written list', () => {
    const blocked = new Set(['general:13', 'general:15', 'general:16', 'network:3', 'network:4', 'network:5', 'speakers:2', 'speakers:3']);
    for (const s of SETUP_SETTINGS) expect(blocked.has(`${s.section}:${s.type}`)).toBe(false);
  });
});

describe('setup settings against the fake receiver', () => {
  let amp: Simulator;
  let controller: Controller;
  afterEach(async () => {
    controller?.stop();
    await amp?.close();
  });

  async function until(predicate: (s: Snapshot) => boolean, ms = 3000) {
    const end = Date.now() + ms;
    while (!predicate(controller.getSnapshot())) {
      if (Date.now() > end) throw new Error('timeout: ' + JSON.stringify(controller.getSnapshot().setup));
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  async function start() {
    amp = await startSimulator();
    controller = createController(
      nodeTransport((_t, onService) => {
        queueMicrotask(() => onService({ name: 'Fake', type: '_airplay._tcp', host: amp.host, httpPort: amp.httpPort, telnetPort: amp.telnetPort, setupPort: amp.httpPort }));
        return () => {};
      }),
      { get: () => null, set() {} },
      { allowLoopback: true, timing, verifyTimeoutMs: 200, sweepAfterMs: 60_000 },
    );
    controller.start();
    await until((s) => s.link === 'connected' && s.amp.volume !== null);
  }

  it('reads nothing until asked, then reads each page once', async () => {
    await start();
    expect(amp.httpLog.filter((u) => u.includes('type=9'))).toEqual([]);
    await controller.refreshSetup();
    expect(amp.httpLog.filter((u) => u.includes('get_config?type=9'))).toHaveLength(1);
    expect(controller.getSnapshot().setup.values).toMatchObject({
      multeq: { value: '4', access: 'edit' },
      dynamiceq: { value: '2', access: 'read-only' },
      dynvol: { value: '4', access: 'read-only' },
      lipsync: { value: '1', access: 'edit' },
    });
  });

  it('changes a setting, reads it back, and then shows what the change unlocked', async () => {
    await start();
    await controller.refreshSetup();
    expect(await controller.changeSetup('multeq', '3')).toBe('ok');
    expect(amp.state.setup.multeq).toBe('3');
    await until((s) => s.setup.values.dynamiceq?.access === 'edit');
    expect(controller.getSnapshot().setup.values.reflevel).toBeDefined();
  });

  it('refuses read-only settings, unknown values and unknown settings without sending anything', async () => {
    await start();
    await controller.refreshSetup();
    amp.httpLog.length = 0;
    expect(await controller.changeSetup('dynamiceq', '1')).toBe('unavailable'); // greyed out
    expect(await controller.changeSetup('multeq', '9')).toBe('unavailable');
    expect(await controller.changeSetup('reset', '1')).toBe('unavailable');
    expect(amp.httpLog.filter((u) => u.includes('set_config'))).toEqual([]);
  });

  it('refuses while the receiver is in standby', async () => {
    await start();
    await controller.refreshSetup();
    amp.remoteStandby();
    await until((s) => s.amp.power === false);
    amp.httpLog.length = 0;
    expect(await controller.changeSetup('lipsync', '2')).toBe('unavailable');
    expect(amp.httpLog).toEqual([]);
  });

  it('shows the lock and changes nothing when Setup Lock is on', async () => {
    await start();
    amp.state.setupLocked = true;
    await controller.refreshSetup();
    expect(controller.getSnapshot().setup).toMatchObject({ locked: true, values: {} });
    expect(await controller.changeSetup('multeq', '3')).toBe('unavailable');
  });
});

describe('setup reads that fail', () => {
  it('keeps what was known when a page cannot be read, and says nothing is missing only when it was answered', async () => {
    const amp = await startSimulator();
    const controller = createController(
      nodeTransport((_t, onService) => {
        queueMicrotask(() => onService({ name: 'Fake', type: '_airplay._tcp', host: amp.host, httpPort: amp.httpPort, telnetPort: amp.telnetPort, setupPort: amp.httpPort }));
        return () => {};
      }),
      { get: () => null, set() {} },
      { allowLoopback: true, timing, verifyTimeoutMs: 200, sweepAfterMs: 60_000 },
    );
    try {
      controller.start();
      const end = Date.now() + 3000;
      while (controller.getSnapshot().link !== 'connected') {
        if (Date.now() > end) throw new Error('not connected');
        await new Promise((r) => setTimeout(r, 10));
      }
      await controller.refreshSetup();
      expect(controller.getSnapshot().setup.values.lipsync?.value).toBe('1');
      amp.setHttpSilent(true);
      await controller.refreshSetup();
      const after = controller.getSnapshot().setup;
      expect(after.failed).toBe(true);
      expect(after.values.lipsync?.value).toBe('1');
    } finally {
      controller.stop();
      await amp.close();
    }
  }, 30_000);
});

describe('volume limit setting', () => {
  it('is only ever offered at or below the app limit', async () => {
    const amp = await startSimulator();
    const controller = createController(
      nodeTransport((_t, onService) => {
        queueMicrotask(() => onService({ name: 'Fake', type: '_airplay._tcp', host: amp.host, httpPort: amp.httpPort, telnetPort: amp.telnetPort, setupPort: amp.httpPort }));
        return () => {};
      }),
      { get: () => null, set() {} },
      { allowLoopback: true, timing, verifyTimeoutMs: 200, sweepAfterMs: 60_000 },
    );
    try {
      controller.start();
      const end = Date.now() + 3000;
      while (controller.getSnapshot().link !== 'connected') {
        if (Date.now() > end) throw new Error('not connected');
        await new Promise((r) => setTimeout(r, 10));
      }
      await controller.refreshSetup();
      expect(controller.getSnapshot().setup.values.volumelimit?.value).toBe('1'); // Off, as on the real amp
      amp.httpLog.length = 0;
      // The app limit is 60: 70, 80 and Off would let the receiver go louder.
      expect(await controller.changeSetup('volumelimit', '3')).toBe('unavailable');
      expect(await controller.changeSetup('volumelimit', '1')).toBe('unavailable');
      expect(amp.httpLog.filter((u) => u.includes('set_config'))).toEqual([]);
      expect(await controller.changeSetup('volumelimit', '2')).toBe('ok');
      expect(amp.state.setup.volumelimit).toBe('2');
      controller.setCeiling(80);
      expect(await controller.changeSetup('volumelimit', '3')).toBe('ok');
      // Nested elements: the on-screen display.
      expect(await controller.changeSetup('osdvolume', '2')).toBe('ok');
      expect(amp.state.setup.osdvolume).toBe('2');
      expect(await controller.changeSetup('osdinfo', '0')).toBe('ok');
      expect(await controller.changeSetup('osdnowplaying', '2')).toBe('ok');
      expect(amp.state.setup).toMatchObject({ osdinfo: '0', osdnowplaying: '2', volumelimit: '3' });
    } finally {
      controller.stop();
      await amp.close();
    }
  }, 30_000);
});

describe('volume limit scale', () => {
  it('is not offered when the receiver shows volume in dB', () => {
    const limit = must('volumelimit');
    const body = '<Volume><Scale>2</Scale><Limit>1</Limit><PowerOnLevel>99</PowerOnLevel><MuteLevel>1</MuteLevel></Volume>';
    expect(parseSetupValue(limit, body)).toMatchObject({ access: 'read-only' });
    expect(parseSetupValue(limit, body.replace('<Scale>2', '<Scale>1'))).toEqual({ value: '1', access: 'edit' });
  });
});
