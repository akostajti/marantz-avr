import { afterEach, describe, expect, it } from 'vitest';
import type { Timing } from '../src/core/connection';
import { createController, type Controller, type Snapshot } from '../src/core/controller';
import { SET_ALWAYS_ON } from '../src/core/setup';
import { acceptsSelfSigned, nodeTransport } from '../src/transport/node';
import type { Transport } from '../src/transport/types';
import { startSimulator, type Simulator } from '../tools/simulator/simulator';

const timing: Timing = { connectTimeoutMs: 300, idleMs: 150, replyMs: 150, backoffMs: [30, 60], commandGapMs: 2 };

let amp: Simulator;
let controller: Controller;
afterEach(async () => {
  controller?.stop();
  await amp?.close();
});

async function until(predicate: (s: Snapshot) => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!predicate(controller.getSnapshot())) {
    if (Date.now() > end) throw new Error('timeout: ' + JSON.stringify(controller.getSnapshot().link));
    await new Promise((r) => setTimeout(r, 10));
  }
  return controller.getSnapshot();
}

async function start(networkControl: '1' | '2', wrap: (t: Transport) => Transport = (t) => t) {
  amp = await startSimulator();
  amp.state.networkControl = networkControl;
  const stored = new Map<string, string>();
  controller = createController(
    wrap(nodeTransport((_types, onService) => {
      queueMicrotask(() =>
        onService({
          name: 'Fake',
          type: '_airplay._tcp',
          host: amp.host,
          httpPort: amp.httpPort,
          telnetPort: amp.telnetPort,
          setupPort: amp.httpPort,
        }),
      );
      return () => {};
    })),
    { get: (k) => stored.get(k) ?? null, set: (k, v) => void stored.set(k, v) },
    { allowLoopback: true, timing, verifyTimeoutMs: 200, sweepAfterMs: 60_000 },
  );
  controller.start();
  await until((s) => s.link === 'connected' && s.networkControl !== null);
}

const writes = () => amp.httpLog.filter((url) => url.includes('set_config'));

describe('Network Control', () => {
  it('is read on connect and never written by itself', async () => {
    await start('2');
    expect(controller.getSnapshot().networkControl).toBe('off-in-standby');
    expect(writes()).toEqual([]);
  });

  it('sets Always On with exactly one write, after which standby can be woken', async () => {
    await start('2');
    await expect(controller.keepReachable()).resolves.toBe('ok');
    expect(writes()).toEqual([SET_ALWAYS_ON]);
    expect(controller.getSnapshot().networkControl).toBe('always-on');

    controller.setPower(false);
    await until((s) => s.amp.power === false);
    await new Promise((r) => setTimeout(r, 250));
    expect(controller.getSnapshot().link).toBe('connected');
    expect(controller.setPower(true)).toBe(true);
    await until((s) => s.amp.mainZone === true);
  });

  it('reports Setup Lock and changes nothing', async () => {
    await start('2');
    amp.state.setupLocked = true;
    await expect(controller.keepReachable()).resolves.toBe('locked');
    expect(amp.state.networkControl).toBe('2');
  });

  it('does not write to another receiver that took over the address', async () => {
    await start('2');
    amp.state.mac = '000000000002';
    await expect(controller.keepReachable()).resolves.toBe('unreachable');
    expect(writes()).toEqual([]);
  });

  it('keeps the setting known after the receiver has left the network, and reconnects when it is switched on', async () => {
    await start('2');
    controller.setPower(false);
    const gone = await until((s) => s.link === 'reconnecting');
    expect(gone.networkControl).toBe('off-in-standby');
    await expect(controller.keepReachable()).resolves.toBe('unreachable');
    // Still explained after the app was in the background.
    controller.stop();
    controller.start();
    expect(controller.getSnapshot().amp.mainZone).toBe(false);
    amp.remoteWake();
    await until((s) => s.link === 'connected');
  });
});

it('ignores a read that a successful change has overtaken', async () => {
  let hold = false;
  let release = () => {};
  await start('2', (t) => ({
    ...t,
    async httpGet(url, ms) {
      const answer = await t.httpGet(url, ms);
      if (hold && url.includes('get_config')) {
        hold = false;
        await new Promise<void>((r) => (release = r));
      }
      return answer;
    },
  }));
  hold = true;
  const old = controller.refreshSettings();
  await new Promise((r) => setTimeout(r, 50));
  await controller.keepReachable();
  release();
  await old;
  expect(controller.getSnapshot().networkControl).toBe('always-on');
});

it('accepts a self-signed certificate only for the settings pages on the LAN', () => {
  const accepts = (url: string) => acceptsSelfSigned(new URL(url));
  expect(accepts('https://192.168.1.20:10443/ajax/network/get_config?type=5')).toBe(true);
  expect(accepts('https://192.168.1.20/')).toBe(false);
  expect(accepts('https://192.168.1.20:8443/')).toBe(false);
  expect(accepts('https://8.8.8.8:10443/')).toBe(false);
  expect(accepts('https://example.com:10443/')).toBe(false);
});

/** Lets a test delay, fail or lose answers from the settings pages. */
function intercept() {
  const hooks: { get?(answer: { status: number; body: string }): Promise<{ status: number; body: string }>; loseWrite?: boolean; failedReads: number } = { failedReads: 0 };
  const wrap = (t: Transport): Transport => ({
    ...t,
    async httpGet(url, ms) {
      if (url.includes('get_config') && hooks.failedReads > 0) {
        hooks.failedReads--;
        throw new Error('busy');
      }
      const answer = await t.httpGet(url, ms);
      if (url.includes('set_config') && hooks.loseWrite) throw new Error('reset');
      return url.includes('get_config') && hooks.get ? hooks.get(answer) : answer;
    },
  });
  return { hooks, wrap };
}

it('reads the setting back again when the receiver is busy after the change', async () => {
  const { hooks, wrap } = intercept();
  await start('2', wrap);
  hooks.loseWrite = true;
  hooks.failedReads = 1;
  await expect(controller.keepReachable()).resolves.toBe('ok');
}, 8000);

describe('turning off', () => {
  const sent = () => amp.log.includes('ZMOFF');

  it('goes ahead when the receiver stays reachable', async () => {
    await start('1');
    await expect(controller.turnOff()).resolves.toBe('sent');
  });

  it('asks when the setting was changed on the receiver since connecting', async () => {
    await start('1');
    amp.state.networkControl = '2';
    await expect(controller.turnOff()).resolves.toBe('ask');
    expect(sent()).toBe(false);
  });

  it('sends nothing into a later connection', async () => {
    const { hooks, wrap } = intercept();
    await start('1', wrap);
    let release = () => {};
    hooks.get = async (answer) => {
      hooks.get = undefined;
      await new Promise<void>((r) => (release = r));
      return answer;
    };
    const result = controller.turnOff();
    await new Promise((r) => setTimeout(r, 50));
    amp.dropClients();
    await until((s) => s.link !== 'connected');
    await until((s) => s.link === 'connected');
    release();
    await expect(result).resolves.toBe('dropped');
    expect(sent()).toBe(false);
  });

  it('does not trust an older answer when the setting cannot be read now', async () => {
    const { hooks, wrap } = intercept();
    await start('1', wrap);
    hooks.failedReads = 1;
    await expect(controller.turnOff()).resolves.toBe('ask-unknown');
    expect(sent()).toBe(false);
  });

  it('does not let an unreadable page replace what is known', async () => {
    const { hooks, wrap } = intercept();
    await start('2', wrap);
    hooks.get = async () => ({ status: 200, body: '<html>busy</html>' });
    await expect(controller.turnOff()).resolves.toBe('ask');
    expect(controller.getSnapshot().networkControl).toBe('off-in-standby');
    expect(sent()).toBe(false);
  });

  it('can tell that the connection was replaced', async () => {
    await start('1');
    const same = controller.sameConnection();
    expect(same()).toBe(true);
    amp.dropClients();
    await until((s) => s.link !== 'connected');
    expect(same()).toBe(false);
  });

  it('asks when the settings page is gone, whatever was known before', async () => {
    const { hooks, wrap } = intercept();
    await start('1', wrap);
    hooks.get = async () => ({ status: 404, body: '' });
    await expect(controller.turnOff()).resolves.toBe('ask-unknown');
    expect(sent()).toBe(false);
  });
});
