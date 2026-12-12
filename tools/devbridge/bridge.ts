import { createServer } from 'node:http';
import { Bonjour } from 'bonjour-service';
import { WebSocketServer, type WebSocket } from 'ws';
import { isLanHost } from '../../src/core/net';
import { GET_NETWORK_CONTROL, SET_ALWAYS_ON, SETUP_PORT } from '../../src/core/setup';
import { setupRequests } from '../../src/core/setupSettings';
import { BRIDGE_PORT, type BridgeMessage, type BridgeRequest } from '../../src/transport/bridgeProtocol';
import { connectTcp, httpGet, localSubnet } from '../../src/transport/node';
import type { TcpSocket } from '../../src/transport/types';
import { startSimulator, type Simulator } from '../simulator/simulator';

const ORIGINS = new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);

export async function startBridge({ sim = false, port = BRIDGE_PORT } = {}) {
  const simulator: Simulator | null = sim ? await startSimulator() : null;

  /**
   * Only what the app needs: the receiver's capability file, its control port, Network Control and the exact
   * requests of the setup settings list (the controller decides whether a change is allowed).
   */
  const SETUP_REQUESTS = setupRequests();
  const allowedHost = (host: string) => (simulator ? host === '127.0.0.1' : isLanHost(host));
  const allowedTcp = (p: number) => (simulator ? p === simulator.telnetPort : p === 23);
  const allowedUrl = (raw: string) => {
    const url = new URL(raw);
    if (!allowedHost(url.hostname)) return false;
    const path = url.pathname + url.search;
    if (path === GET_NETWORK_CONTROL || path === SET_ALWAYS_ON || SETUP_REQUESTS.has(path)) {
      return simulator
        ? url.protocol === 'http:' && Number(url.port) === simulator.httpPort
        : url.protocol === 'https:' && Number(url.port) === SETUP_PORT;
    }
    const portOk = simulator ? Number(url.port) === simulator.httpPort : ['', '8080'].includes(url.port);
    return url.protocol === 'http:' && portOk && url.pathname === '/goform/Deviceinfo.xml';
  };

  const server = createServer((req, res) => {
    // Fault controls for the fake receiver, e.g. curl 127.0.0.1:8765/sim/standby
    const [, root, action, value] = (req.url ?? '').split('/');
    if (!simulator || root !== 'sim' || req.headers.origin) return void res.writeHead(404).end();
    if (action === 'volume') simulator.remoteVolume(Number(value));
    else if (action === 'standby') simulator.remoteStandby();
    else if (action === 'wake') simulator.remoteWake();
    else if (action === 'netcontrol') simulator.state.networkControl = value === '2' ? '2' : '1';
    else if (action === 'drop') simulator.dropClients();
    else if (action === 'silent') simulator.setSilent(value === 'on');
    else if (action !== 'log') return void res.writeHead(404).end();
    res.end(JSON.stringify(action === 'log' ? simulator.log.slice(-50) : simulator.state));
  });

  const wss = new WebSocketServer({
    server,
    // Any web page can open a socket to localhost, so check who is asking.
    verifyClient: ({ origin }: { origin: string }) => ORIGINS.has(origin),
  });

  wss.on('connection', (ws: WebSocket) => {
    const sockets = new Map<number, TcpSocket>();
    const browses = new Map<number, () => void>();
    const post = (m: BridgeMessage) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));

    function browse(id: number, types: string[]) {
      if (simulator) {
        const announce = () =>
          post({
            kind: 'service',
            id,
            service: {
              name: 'Marantz NR1200 (fake)',
              type: '_airplay._tcp',
              host: '127.0.0.1',
              httpPort: simulator.httpPort,
              telnetPort: simulator.telnetPort,
              setupPort: simulator.httpPort,
            },
          });
        const timer = setInterval(announce, 3000);
        setTimeout(announce, 300);
        return () => clearInterval(timer);
      }
      const bonjour = new Bonjour({}, () => post({ kind: 'browseError', id, error: 'unavailable' }));
      const browsers = types.map((type) => {
        const [name, protocol] = type.replace(/^_/, '').split('._') as [string, 'tcp'];
        return bonjour.find({ type: name, protocol }, (s) => {
          const host = s.addresses?.find((a) => isLanHost(a));
          if (host) post({ kind: 'service', id, service: { name: s.name.replace(/^[0-9A-F]{12}@/i, ''), type, host } });
        });
      });
      const timer = setInterval(() => browsers.forEach((b) => b.update()), 10_000);
      return () => {
        clearInterval(timer);
        bonjour.destroy();
      };
    }

    async function handle(r: BridgeRequest): Promise<unknown> {
      switch (r.op) {
        case 'browse':
          browses.get(r.id)?.();
          browses.set(r.id, browse(r.id, r.types.filter((t) => /^_[a-z0-9-]+\._tcp$/.test(t))));
          return;
        case 'connect': {
          if (!allowedHost(r.host) || !allowedTcp(r.port)) throw new Error('address not allowed');
          const socket = await connectTcp(
            r.host,
            r.port,
            {
              onData: (text) => post({ kind: 'data', id: r.id, text }),
              onClose: () => post({ kind: 'closed', id: r.id }),
            },
            r.timeoutMs,
          );
          if (ws.readyState !== ws.OPEN) socket.close();
          else sockets.set(r.id, socket);
          return;
        }
        case 'send':
          sockets.get(r.target)?.send(r.text);
          return;
        case 'close':
          sockets.get(r.target)?.close();
          sockets.delete(r.target);
          browses.get(r.target)?.();
          browses.delete(r.target);
          return;
        case 'httpGet':
          if (!allowedUrl(r.url)) throw new Error('address not allowed');
          return httpGet(r.url, r.timeoutMs);
        case 'subnet':
          return simulator ? null : localSubnet();
      }
    }

    ws.on('message', (data) => {
      let request: BridgeRequest;
      try {
        request = JSON.parse(String(data)) as BridgeRequest;
      } catch {
        return;
      }
      handle(request).then(
        (result) => post({ kind: 'reply', id: request.id, result }),
        (e: Error) => post({ kind: 'reply', id: request.id, error: e.message }),
      );
    });
    ws.on('close', () => {
      sockets.forEach((s) => s.close());
      browses.forEach((stop) => stop());
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  return {
    simulator,
    async close() {
      wss.clients.forEach((c) => c.terminate());
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await simulator?.close();
    },
  };
}
