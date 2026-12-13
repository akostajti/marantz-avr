import { describe, expect, it } from 'vitest';
import { capacitorTransport, type MarantzNetPlugin } from '../src/transport/capacitor';
import { phoneStorage, preloadedStorage } from '../src/transport/storage';

/** Stands in for the Swift plugin: an event reaches only listeners that are already registered. */
function fakePlugin() {
  const listeners = new Map<string, (e: any) => void>();
  const calls: string[] = [];
  const emit = (event: string, data: object) => listeners.get(event)?.(data);
  let onConnect: (id: number) => void = () => {};
  const plugin = {
    reset: async () => void calls.push('reset'),
    addListener: async (event: string, fn: (e: any) => void) => void listeners.set(event, fn),
    browse: async (o: { id: number }) => void calls.push(`browse ${o.id}`),
    stopBrowse: async (o: { id: number }) => void calls.push(`stopBrowse ${o.id}`),
    connect: async (o: { id: number }) => onConnect(o.id),
    send: async (o: { id: number; text: string }) => void calls.push(`send ${o.text}`),
    close: async (o: { id: number }) => void calls.push(`close ${o.id}`),
    httpGet: async () => ({ status: 200, body: 'ok' }),
    subnet: async () => ({}),
  } as unknown as MarantzNetPlugin;
  return { plugin, emit, calls, whenConnecting: (fn: (id: number) => void) => (onConnect = fn) };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('capacitor transport', () => {
  it('holds data and a close that arrive before the caller has the socket', async () => {
    const fake = fakePlugin();
    fake.whenConnecting((id) => {
      fake.emit('data', { id, text: 'PWON\r' });
      fake.emit('closed', { id });
    });
    const seen: string[] = [];
    const socket = await capacitorTransport(fake.plugin).connectTcp(
      '192.168.1.10',
      23,
      { onData: (t) => seen.push(t), onClose: () => seen.push('closed') },
      100,
    );
    expect(seen).toEqual([]);
    seen.push('socket taken');
    socket.send('PW?\r');
    await tick();
    expect(seen).toEqual(['socket taken', 'PWON\r', 'closed']);
  });

  it('reports nothing for a socket the app has closed', async () => {
    const fake = fakePlugin();
    let id = 0;
    fake.whenConnecting((n) => (id = n));
    const seen: string[] = [];
    const socket = await capacitorTransport(fake.plugin).connectTcp(
      '192.168.1.10',
      23,
      { onData: (t) => seen.push(t), onClose: () => seen.push('closed') },
      100,
    );
    await tick();
    socket.close();
    fake.emit('data', { id, text: 'PWON\r' });
    fake.emit('closed', { id });
    expect(seen).toEqual([]);
    expect(fake.calls).toContain(`close ${id}`);
  });

  it('forgets a socket that did not connect', async () => {
    const fake = fakePlugin();
    fake.whenConnecting(() => {
      throw new Error('refused');
    });
    await expect(
      capacitorTransport(fake.plugin).connectTcp('192.168.1.10', 23, { onData() {}, onClose() {} }, 100),
    ).rejects.toThrow('refused');
  });

  it('routes services to their browse and stops reporting once stopped', async () => {
    const fake = fakePlugin();
    const transport = capacitorTransport(fake.plugin);
    const found: string[] = [];
    const stop = transport.browse(['_http._tcp'], (s) => found.push(s.host), () => {});
    await tick();
    const service = { id: 1, name: 'Marantz NR1200', type: '_http._tcp', host: '192.168.1.10' };
    fake.emit('service', service);
    stop();
    fake.emit('service', service);
    await tick();
    expect(found).toEqual(['192.168.1.10']);
    expect(fake.calls).toEqual(['reset', 'browse 1', 'stopBrowse 1']);
  });

  it('never starts a browse that was stopped at once', async () => {
    const fake = fakePlugin();
    capacitorTransport(fake.plugin).browse(['_http._tcp'], () => {}, () => {})();
    await tick();
    expect(fake.calls).toEqual(['reset', 'stopBrowse 1']);
  });

  it('clears a browse error once browsing works', async () => {
    const fake = fakePlugin();
    const errors: (string | null)[] = [];
    capacitorTransport(fake.plugin).browse(['_http._tcp'], () => {}, (e) => errors.push(e));
    await tick();
    fake.emit('browseError', { id: 1, error: 'permission-denied' });
    fake.emit('browseReady', { id: 1 });
    expect(errors).toEqual(['permission-denied', null]);
  });

  it('tries its start again after a failure', async () => {
    const fake = fakePlugin();
    let fail = true;
    fake.plugin.reset = async () => {
      if (fail) throw new Error('not ready');
    };
    const transport = capacitorTransport(fake.plugin);
    const connect = () => transport.connectTcp('192.168.1.10', 23, { onData() {}, onClose() {} }, 100);
    await expect(connect()).rejects.toThrow('not ready');
    fail = false;
    await expect(connect()).resolves.toBeDefined();
  });

  it('answers null without a subnet', async () => {
    expect(await capacitorTransport(fakePlugin().plugin).localSubnet()).toBeNull();
  });
});

describe('preloaded storage', () => {
  it('reads what was stored and writes through', async () => {
    const stored = new Map([['device', 'a']]);
    const storage = await preloadedStorage({
      keys: async () => ({ keys: [...stored.keys()] }),
      get: async ({ key }) => ({ value: stored.get(key) ?? null }),
      set: async ({ key, value }) => void stored.set(key, value),
    });
    expect(storage.get('device')).toBe('a');
    storage.set('ceiling', '50');
    expect(storage.get('ceiling')).toBe('50');
    expect(stored.get('ceiling')).toBe('50');
  });
});

describe('phone storage', () => {
  it('takes the lowest volume limit when Preferences cannot be read, and still writes to it', async () => {
    const written = new Map<string, string>();
    let tries = 0;
    const storage = await phoneStorage({
      keys: async () => {
        tries++;
        throw new Error('unavailable');
      },
      get: async () => ({ value: null }),
      set: async ({ key, value }) => void written.set(key, value),
    });
    expect(tries).toBe(3);
    expect(storage.get('ceiling')).toBe('30');
    expect(storage.get('device')).toBeNull();
    storage.set('device', 'a');
    expect(written.get('device')).toBe('a');
  });
});
