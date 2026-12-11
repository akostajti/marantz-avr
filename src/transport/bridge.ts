/** Browser side of the devbridge. Development only: the app on a phone uses a native transport. */
import { BRIDGE_PORT, type BridgeMessage, type BridgeRequest } from './bridgeProtocol';
import type { BrowseError, BrowseResult, TcpHandlers, Transport } from './types';

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never;

export function bridgeTransport(url = `ws://127.0.0.1:${BRIDGE_PORT}`): Transport {
  let ws: WebSocket | null = null;
  let opening: Promise<WebSocket> | null = null;
  let nextId = 1;
  let resumeTimer: ReturnType<typeof setTimeout> | undefined;
  const replies = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  const sockets = new Map<number, TcpHandlers>();
  const browses = new Map<number, { types: string[]; service(s: BrowseResult): void; error(e: BrowseError): void }>();

  function open(): Promise<WebSocket> {
    if (ws?.readyState === WebSocket.OPEN) return Promise.resolve(ws);
    opening ??= new Promise((resolve, reject) => {
      const next = new WebSocket(url);
      next.onopen = () => {
        ws = next;
        opening = null;
        resolve(next);
      };
      next.onmessage = (e) => receive(JSON.parse(String(e.data)) as BridgeMessage);
      next.onclose = () => {
        ws = null;
        opening = null;
        reject(new Error('bridge unavailable'));
        replies.forEach((r) => r.reject(new Error('bridge closed')));
        replies.clear();
        const lost = [...sockets.values()];
        sockets.clear();
        lost.forEach((s) => s.onClose());
        clearTimeout(resumeTimer);
        if (browses.size) resumeTimer = setTimeout(resumeBrowses, 1000);
      };
    });
    return opening;
  }

  function resumeBrowses() {
    open().then(
      (socket) => browses.forEach((b, id) => socket.send(JSON.stringify({ id, op: 'browse', types: b.types }))),
      () => {},
    );
  }

  function receive(m: BridgeMessage) {
    if (m.kind === 'data') sockets.get(m.id)?.onData(m.text);
    else if (m.kind === 'closed') {
      const s = sockets.get(m.id);
      sockets.delete(m.id);
      s?.onClose();
    } else if (m.kind === 'service') browses.get(m.id)?.service(m.service);
    else if (m.kind === 'browseError') browses.get(m.id)?.error(m.error);
    else {
      const r = replies.get(m.id);
      replies.delete(m.id);
      if (m.error) r?.reject(new Error(m.error));
      else r?.resolve(m.result);
    }
  }

  async function call(request: Distribute<BridgeRequest>, id = nextId++): Promise<unknown> {
    const socket = await open();
    return new Promise((resolve, reject) => {
      replies.set(id, { resolve, reject });
      socket.send(JSON.stringify({ ...request, id }));
    });
  }

  return {
    browse(types, service, error) {
      const id = nextId++;
      browses.set(id, { types: [...types], service, error });
      resumeBrowses();
      return () => {
        browses.delete(id);
        if (ws) void call({ op: 'close', target: id }).catch(() => {});
      };
    },
    async connectTcp(host, port, handlers, timeoutMs) {
      const id = nextId++;
      sockets.set(id, handlers);
      try {
        await call({ op: 'connect', host, port, timeoutMs }, id);
      } catch (e) {
        sockets.delete(id);
        throw e;
      }
      return {
        send: (text) => void call({ op: 'send', target: id, text }).catch(() => {}),
        close: () => {
          sockets.delete(id);
          void call({ op: 'close', target: id }).catch(() => {});
        },
      };
    },
    httpGet: (target, timeoutMs) =>
      call({ op: 'httpGet', url: target, timeoutMs }) as Promise<{ status: number; body: string }>,
    localSubnet: () => call({ op: 'subnet' }) as Promise<string | null>,
  };
}
