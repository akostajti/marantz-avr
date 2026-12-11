import type { BrowseError, BrowseResult } from './types';

export const BRIDGE_PORT = 8765;

export type BridgeRequest =
  | { id: number; op: 'browse'; types: string[] }
  | { id: number; op: 'connect'; host: string; port: number; timeoutMs: number }
  | { id: number; op: 'send'; target: number; text: string }
  | { id: number; op: 'close'; target: number }
  | { id: number; op: 'httpGet'; url: string; timeoutMs: number }
  | { id: number; op: 'subnet' };

export type BridgeMessage =
  | { kind: 'reply'; id: number; result?: unknown; error?: string }
  | { kind: 'service'; id: number; service: BrowseResult }
  | { kind: 'browseError'; id: number; error: BrowseError }
  | { kind: 'data'; id: number; text: string }
  | { kind: 'closed'; id: number };
