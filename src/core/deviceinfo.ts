import { XMLParser } from 'fast-xml-parser';

export interface DeviceInfo {
  /** Identity of a receiver. Never compare it with a MAC from Bonjour or HEOS: those report another interface. */
  mac: string;
  model: string;
  zones: number;
  /** Input names from the capability list (informational; the source list comes from the used-sources reply). */
  capabilityInputs: string[];
}

const MAX_BODY = 512 * 1024;

type Node = Record<string, unknown>;
const asNode = (v: unknown): Node => (v && typeof v === 'object' ? (v as Node) : {});
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Returns null unless the body is a receiver's Deviceinfo.xml. Input is untrusted. */
export function parseDeviceInfo(body: string): DeviceInfo | null {
  if (body.length > MAX_BODY) return null;
  let root: Node;
  try {
    const parsed = new XMLParser({ parseTagValue: false, processEntities: false }).parse(body) as unknown;
    root = asNode(asNode(parsed)['Device_Info']);
  } catch {
    return null;
  }
  const mac = text(root['MacAddress']).toUpperCase().replace(/[^0-9A-F]/g, '');
  const model = text(root['ModelName']).slice(0, 40);
  if (mac.length !== 12 || !model) return null;

  const inputs: string[] = [];
  for (const zone of asList(root['DeviceZoneCapabilities'])) {
    if (text(asNode(asNode(zone)['Zone'])['No']) !== '0') continue;
    const list = asNode(asNode(asNode(zone)['InputSource'])['List']);
    for (const source of asList(list['Source'])) inputs.push(text(asNode(source)['FuncName']).slice(0, 40));
  }
  return { mac, model, zones: Number(text(root['DeviceZones'])) || 1, capabilityInputs: inputs };
}
