// No leading zeros: some resolvers read "010" as octal, which is a different address.
const OCTET = '(0|[1-9]\\d{0,2})';
const IPV4 = new RegExp(`^${OCTET}\\.${OCTET}\\.${OCTET}\\.${OCTET}$`);

/** The receiver's interfaces are unauthenticated cleartext, so the app only ever talks to LAN addresses. */
export function isLanHost(host: string, allowLoopback = false): boolean {
  const m = IPV4.exec(host);
  if (!m) return /^[a-z0-9-]+\.local\.?$/i.test(host);
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  if (a === 127) return allowLoopback;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}
