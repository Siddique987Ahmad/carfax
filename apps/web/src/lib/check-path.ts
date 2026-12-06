import {
  detectVehicleNumberKind,
  normaliseVehicleNumber,
  type VehicleNumberKind,
} from '@carfax/shared';

/**
 * Where a search goes (web/06): `/check/LEA1234`. `?type=` only when the buyer overrode the guess,
 * so the usual URL stays short and shareable.
 */
export function checkPath(input: string, kind?: VehicleNumberKind): string | null {
  const found = normaliseVehicleNumber(input, kind);
  if (!found) return null;
  const guessed = detectVehicleNumberKind(found.key);
  return `/check/${found.key}${found.kind === guessed ? '' : `?type=${found.kind}`}`;
}
