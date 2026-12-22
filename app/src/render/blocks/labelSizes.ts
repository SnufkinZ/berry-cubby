/**
 * Label sizes measured on any page, by everything that decides them (the key
 * BlockPage makes). A page opened again lays out at once instead of measuring
 * all its text first.
 */
import type { Size } from './pageLayout';

const LIMIT = 1_000;
const known = new Map<string, Size>();

export const knownSize = (key: string): Size | undefined => known.get(key);

export function rememberSize(key: string, size: Size) {
  known.delete(key);
  known.set(key, size);
  if (known.size > LIMIT) known.delete(known.keys().next().value!);
}
