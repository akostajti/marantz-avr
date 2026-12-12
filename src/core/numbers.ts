/** "47" -> 47, "475" -> 47.5 */
export function parseVolume(digits: string): number | null {
  if (!/^\d{2,3}$/.test(digits)) return null;
  return digits.length === 3 ? Number(digits) / 10 : Number(digits);
}
