import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createController, type Controller } from '../src/core/controller';
import type { Transport } from '../src/transport/types';

const fixture = readFileSync(new URL('../tools/simulator/fixtures/Deviceinfo.xml', import.meta.url), 'utf8');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let controller: Controller;
afterEach(() => controller.stop());

/** Bonjour is silent; receivers are only found by the sweep, each after its own delay. */
function start(receivers: Record<string, { mac: string; after: number }>, stored = new Map<string, string>()) {
  const transport: Transport = {
    browse: () => () => {},
    localSubnet: async () => '192.168.1',
    connectTcp: async (_host, _port, handlers) => ({
      send: () => queueMicrotask(() => handlers.onData('PWON\r')),
      close() {},
    }),
    async httpGet(url) {
      const receiver = receivers[new URL(url).hostname];
      if (!receiver || !url.includes('Deviceinfo')) return { status: 404, body: '' };
      await wait(receiver.after);
      return { status: 200, body: fixture.replace('000000000001', receiver.mac) };
    },
  };
  controller = createController(
    transport,
    { get: (k) => stored.get(k) ?? null, set: (k, v) => void stored.set(k, v) },
    { sweepAfterMs: 10, sweepEveryMs: 60_000 },
  );
  controller.start();
  return controller;
}

describe('receivers found by sweeping the network', () => {
  it('are offered as a choice, however far apart they answer', async () => {
    start({ '192.168.1.20': { mac: '000000000001', after: 0 }, '192.168.1.200': { mac: '000000000002', after: 1200 } });
    await wait(1600);
    expect(controller.getSnapshot().devices).toHaveLength(2);
    expect(controller.getSnapshot().device).toBeNull();
  });

  it('is chosen alone once the sweep has finished', async () => {
    start({ '192.168.1.20': { mac: '000000000001', after: 0 } });
    await wait(300);
    expect(controller.getSnapshot().device?.host).toBe('192.168.1.20');
  });

  it('are searched for while the list is open, with the connected one listed', async () => {
    const receivers: Parameters<typeof start>[0] = { '192.168.1.20': { mac: '000000000001', after: 0 } };
    start(receivers);
    await wait(300);
    expect(controller.getSnapshot().link).toBe('connected');
    expect(controller.getSnapshot().devices).toHaveLength(1);
    receivers['192.168.1.30'] = { mac: '000000000002', after: 0 };
    controller.setChoosing(true);
    await wait(300);
    expect(controller.getSnapshot().devices).toHaveLength(2);
    expect(controller.getSnapshot().device?.host).toBe('192.168.1.20');
  });

  it('are searched for again when the list is reopened while the last pass is winding down', async () => {
    const receivers: Parameters<typeof start>[0] = { '192.168.1.20': { mac: '000000000001', after: 0 } };
    start(receivers);
    await wait(300);
    // A slow address keeps one worker of this pass busy after the list is closed again.
    receivers['192.168.1.1'] = { mac: '000000000003', after: 400 };
    controller.setChoosing(true);
    await wait(20);
    controller.setChoosing(false);
    await wait(20);
    receivers['192.168.1.30'] = { mac: '000000000002', after: 0 };
    controller.setChoosing(true);
    await wait(1000);
    expect(controller.getSnapshot().devices.map((d) => d.mac)).toContain('000000000002');
  });
});
