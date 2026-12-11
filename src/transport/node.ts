import { connect as netConnect } from 'node:net';
import { request } from 'node:http';
import { request as secureRequest } from 'node:https';
import { networkInterfaces } from 'node:os';
import { isLanHost } from '../core/net';
import { SETUP_PORT } from '../core/setup';
import type { TcpSocket, Transport } from './types';

const MAX_BODY = 512 * 1024;

export function connectTcp(
  host: string,
  port: number,
  handlers: { onData(text: string): void; onClose(): void },
  timeoutMs: number,
): Promise<TcpSocket> {
  return new Promise((resolve, reject) => {
    const socket = netConnect({ host, port });
    let opened = false;
    const timer = setTimeout(() => socket.destroy(new Error('connect timeout')), timeoutMs);
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      opened = true;
      clearTimeout(timer);
      resolve({ send: (t) => void socket.write(t), close: () => socket.destroy() });
    });
    socket.on('data', (d) => handlers.onData(String(d)));
    socket.on('error', (e) => !opened && reject(e));
    socket.on('close', () => {
      clearTimeout(timer);
      if (opened) handlers.onClose();
      else reject(new Error('closed'));
    });
  });
}

/** The receiver's settings pages use a self-signed certificate. It is accepted there and nowhere else. */
export const acceptsSelfSigned = (url: URL) => Number(url.port) === SETUP_PORT && isLanHost(url.hostname);

export function httpGet(url: string, timeoutMs: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const send = target.protocol === 'https:' ? secureRequest : request;
    const req = send(target, { signal: AbortSignal.timeout(timeoutMs), rejectUnauthorized: !acceptsSelfSigned(target) }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy(new Error('body too large'));
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

export function localSubnet(): string | null {
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    if (!/^(en|eth|wlan)/.test(name)) continue;
    const v4 = addresses?.find((a) => a.family === 'IPv4' && !a.internal && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(a.address));
    if (v4) return v4.address.split('.').slice(0, 3).join('.');
  }
  return null;
}

/** Node transport without Bonjour; callers supply `browse`. */
export function nodeTransport(browse: Transport['browse'], subnet: () => string | null = () => null): Transport {
  return { browse, connectTcp, httpGet, localSubnet: async () => subnet() };
}
