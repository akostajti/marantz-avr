import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { GET_NETWORK_CONTROL, SET_ALWAYS_ON } from '../src/core/setup';
import { startBridge } from '../tools/devbridge/bridge';

const PORT = 5199;
let bridge: Awaited<ReturnType<typeof startBridge>>;
beforeAll(async () => void (bridge = await startBridge({ sim: true, port: PORT })));
afterAll(() => bridge.close());

const open = (origin: string) =>
  new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin });
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });

const ask = (ws: WebSocket, request: object) =>
  new Promise<{ error?: string }>((resolve) => {
    ws.once('message', (m) => resolve(JSON.parse(String(m))));
    ws.send(JSON.stringify(request));
  });

describe('devbridge', () => {
  it('refuses other web pages', async () => {
    await expect(open('http://evil.example')).rejects.toThrow();
  });

  it('cannot reach a real receiver while using the fake', async () => {
    const ws = await open('http://localhost:5173');
    const tcp = await ask(ws, { id: 1, op: 'connect', host: '192.168.1.50', port: 23, timeoutMs: 100 });
    const http = await ask(ws, { id: 2, op: 'httpGet', url: 'http://192.168.1.50:8080/goform/Deviceinfo.xml', timeoutMs: 100 });
    expect([tcp.error, http.error]).toEqual(['address not allowed', 'address not allowed']);
    ws.close();
  });

  it('forwards only the two settings requests', async () => {
    const ws = await open('http://localhost:5173');
    const base = `http://127.0.0.1:${bridge.simulator!.httpPort}`;
    const other = [
      '/ajax/network/set_config?type=5&data=%3CControl%3E2%3C%2FControl%3E',
      `${SET_ALWAYS_ON}&type=6`,
      '/ajax/network/get_config?type=4',
      '/ajax/general/set_config?type=5',
    ];
    for (const [i, path] of other.entries()) {
      const reply = await ask(ws, { id: i, op: 'httpGet', url: base + path, timeoutMs: 100 });
      expect(reply.error).toBe('address not allowed');
    }
    const read = await ask(ws, { id: 9, op: 'httpGet', url: base + GET_NETWORK_CONTROL, timeoutMs: 500 });
    expect(read.error).toBeUndefined();
    ws.close();
  });
});
