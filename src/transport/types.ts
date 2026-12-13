/** Everything the core needs from the platform. Implemented by Node (tests, devbridge), the browser bridge, and later Capacitor. */
export interface BrowseResult {
  /** Instance name, e.g. "Marantz NR1200". */
  name: string;
  type: string;
  host: string;
  /** Only the fake receiver sets these; real receivers use the default ports. */
  httpPort?: number;
  telnetPort?: number;
  setupPort?: number;
}

export type BrowseError = 'permission-denied' | 'unavailable';

export interface TcpHandlers {
  onData(text: string): void;
  onClose(): void;
}

export interface TcpSocket {
  send(text: string): void;
  close(): void;
}

export interface Transport {
  /** Continuous browse; returns a stop function. */
  browse(types: readonly string[], onService: (s: BrowseResult) => void, onError: (e: BrowseError | null) => void): () => void;
  connectTcp(host: string, port: number, handlers: TcpHandlers, timeoutMs: number): Promise<TcpSocket>;
  httpGet(url: string, timeoutMs: number): Promise<{ status: number; body: string }>;
  /** First three octets of the local IPv4 network ("192.168.1"), or null if not on a LAN / sweep not allowed. */
  localSubnet(): Promise<string | null>;
}
