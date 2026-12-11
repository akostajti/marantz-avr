import type { TcpSocket, Transport } from '../transport/types';
import { createLineSplitter, HEARTBEAT, parseLine, QUERIES, type AmpEvent } from './protocol';

export interface Timing {
  connectTimeoutMs: number;
  /** Silence after which the heartbeat queries are sent. */
  idleMs: number;
  /** How long a heartbeat may go unanswered before the socket is considered dead. */
  replyMs: number;
  backoffMs: readonly number[];
  commandGapMs: number;
}

export const DEFAULT_TIMING: Timing = {
  connectTimeoutMs: 3000,
  idleMs: 5000,
  replyMs: 2000,
  backoffMs: [250, 500, 1000, 2000, 4000],
  commandGapMs: 60,
};

export type LinkStatus = 'connecting' | 'connected' | 'reconnecting';

export interface Connection {
  /** Sends only while connected. Nothing is ever kept for later. */
  send(command: string): boolean;
  close(): void;
}

export function connect(
  transport: Transport,
  host: string,
  port: number,
  on: {
    status(s: LinkStatus): void;
    event(e: AmpEvent): void;
    /** Asked before every attempt, reconnects included. No socket is opened unless it answers true. */
    authorize(): Promise<boolean>;
  },
  timing: Timing = DEFAULT_TIMING,
): Connection {
  let socket: TcpSocket | null = null;
  let closed = false;
  let live = false;
  let attempt = 0;
  /** Guards against callbacks from a socket that has already been replaced. */
  let generation = 0;
  let queue: string[] = [];
  let pacer: ReturnType<typeof setTimeout> | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const clear = (t: ReturnType<typeof setTimeout> | null) => t && clearTimeout(t);

  function pump() {
    if (pacer || !socket) return;
    const next = queue.shift();
    if (next === undefined) return;
    socket.send(next + '\r');
    pacer = setTimeout(() => {
      pacer = null;
      pump();
    }, timing.commandGapMs);
  }

  function armIdle(gen: number) {
    clear(idle);
    idle = setTimeout(() => {
      queue.push(...HEARTBEAT);
      pump();
      idle = setTimeout(() => drop(gen), timing.replyMs);
    }, timing.idleMs);
  }

  function teardown() {
    generation++;
    clear(pacer);
    clear(idle);
    clear(retry);
    pacer = idle = retry = null;
    queue = [];
    socket?.close();
    socket = null;
    live = false;
  }

  function drop(gen: number) {
    if (closed || gen !== generation) return;
    teardown();
    on.status('reconnecting');
    const delay = timing.backoffMs[Math.min(attempt, timing.backoffMs.length - 1)]!;
    attempt++;
    retry = setTimeout(open, delay);
  }

  async function open() {
    const gen = ++generation;
    const split = createLineSplitter((line) => {
      if (gen !== generation) return;
      const event = parseLine(line);
      if (!event) return;
      // Only a recognised reply proves this is a working receiver.
      if (!live) {
        live = true;
        attempt = 0;
        on.status('connected');
      }
      on.event(event);
    });
    try {
      const allowed = await on.authorize();
      if (gen !== generation) return;
      if (!allowed) return drop(gen);
      const opened = await transport.connectTcp(
        host,
        port,
        {
          onData: (data) => {
            if (gen !== generation) return;
            split(data);
            // Until a recognised reply, the first-reply timeout stays in force.
            if (live) armIdle(gen);
          },
          onClose: () => drop(gen),
        },
        timing.connectTimeoutMs,
      );
      if (gen !== generation) return opened.close();
      socket = opened;
      queue.push(...QUERIES);
      // Expect a first reply within replyMs.
      idle = setTimeout(() => drop(gen), timing.replyMs);
      pump();
    } catch {
      drop(gen);
    }
  }

  on.status('connecting');
  void open();

  return {
    send(command) {
      if (!live || !socket) return false;
      queue.push(command);
      pump();
      return true;
    },
    close() {
      closed = true;
      teardown();
    },
  };
}
