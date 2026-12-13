/** The phone's transport: the native plugin in plugins/marantz-net does the networking. */
import type { BrowseError, BrowseResult, TcpHandlers, Transport } from './types';

export interface MarantzNetPlugin {
  reset(): Promise<void>;
  browse(o: { id: number; types: string[] }): Promise<void>;
  stopBrowse(o: { id: number }): Promise<void>;
  connect(o: { id: number; host: string; port: number; timeoutMs: number }): Promise<void>;
  send(o: { id: number; text: string }): Promise<void>;
  close(o: { id: number }): Promise<void>;
  httpGet(o: { url: string; timeoutMs: number }): Promise<{ status: number; body: string }>;
  subnet(): Promise<{ subnet?: string }>;
  addListener(event: 'data', fn: (e: { id: number; text: string }) => void): Promise<unknown>;
  addListener(event: 'closed', fn: (e: { id: number }) => void): Promise<unknown>;
  addListener(event: 'service', fn: (e: BrowseResult & { id: number }) => void): Promise<unknown>;
  addListener(event: 'browseError', fn: (e: { id: number; error: BrowseError }) => void): Promise<unknown>;
  addListener(event: 'browseReady', fn: (e: { id: number }) => void): Promise<unknown>;
}

export function capacitorTransport(plugin: MarantzNetPlugin): Transport {
  let nextId = 1;
  const sockets = new Map<number, { handlers: TcpHandlers; held: (() => void)[] | null }>();
  const browses = new Map<number, { service(s: BrowseResult): void; error(e: BrowseError | null): void }>();

  /**
   * Until `connectTcp` has returned, the caller has no socket to answer with, so events wait.
   * A reply handled before that would leave the connection's timers in disorder.
   */
  const deliver = (id: number, event: (h: TcpHandlers) => void) => {
    const socket = sockets.get(id);
    if (!socket) return;
    if (socket.held) socket.held.push(() => event(socket.handlers));
    else event(socket.handlers);
  };

  // Whatever an earlier page left open is closed first. An event sent while nobody listens is
  // lost, so every call waits for all of this.
  const prepare = () =>
    Promise.all([
      plugin.reset(),
      plugin.addListener('data', (e) => deliver(e.id, (h) => h.onData(e.text))),
      plugin.addListener('closed', (e) =>
        deliver(e.id, (h) => {
          sockets.delete(e.id);
          h.onClose();
        }),
      ),
      plugin.addListener('service', ({ id, ...service }) => browses.get(id)?.service(service)),
      plugin.addListener('browseError', (e) => browses.get(e.id)?.error(e.error)),
      plugin.addListener('browseReady', (e) => browses.get(e.id)?.error(null)),
    ]);
  let preparing: Promise<unknown> | null = null;
  const ready = () =>
    (preparing ??= prepare().catch((e) => {
      // Not kept: the connection's next attempt tries again.
      preparing = null;
      throw e;
    }));
  ready().catch(() => {});

  return {
    browse(types, service, error) {
      const id = nextId++;
      browses.set(id, { service, error });
      ready()
        .then(() => (browses.has(id) ? plugin.browse({ id, types: [...types] }) : undefined))
        .catch(() => browses.get(id)?.error('unavailable'));
      return () => {
        browses.delete(id);
        void ready().then(() => plugin.stopBrowse({ id })).catch(() => {});
      };
    },
    async connectTcp(host, port, handlers, timeoutMs) {
      const id = nextId++;
      const socket = { handlers, held: [] as (() => void)[] | null };
      sockets.set(id, socket);
      try {
        await ready();
        await plugin.connect({ id, host, port, timeoutMs });
      } catch (e) {
        sockets.delete(id);
        throw e;
      }
      // A timer, not a microtask: the caller must have taken the socket first.
      setTimeout(() => {
        // Delivering may close the socket; what was held after that is dropped by the caller.
        const held = socket.held ?? [];
        socket.held = null;
        held.forEach((event) => event());
      }, 0);
      return {
        send: (text) => void plugin.send({ id, text }).catch(() => {}),
        close: () => {
          sockets.delete(id);
          void plugin.close({ id }).catch(() => {});
        },
      };
    },
    httpGet: (url, timeoutMs) => plugin.httpGet({ url, timeoutMs }),
    localSubnet: async () => (await plugin.subnet()).subnet ?? null,
  };
}
