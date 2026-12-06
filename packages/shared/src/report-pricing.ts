import { CITIES, type City } from './constants/cities';

export interface CityPrice {
  /** False: reports for cars serviced here are free (the city hasn't met the coverage gate). */
  paid: boolean;
  /** The price when `paid`; ignored while free. */
  pricePkr: number;
}

/**
 * Report price per city (api/16). Every city starts free: reports are sold only once searches in
 * a city usually find a history (product doc, Gate 3). Turning a city paid is this one change;
 * orders already made keep the price they were made at.
 */
export const REPORT_PRICING: Record<City, CityPrice> = Object.fromEntries(
  CITIES.map((city) => [city, { paid: false, pricePkr: 0 }]),
) as Record<City, CityPrice>;

/** Cars with no approved job (no city yet), or a city not in the list: free. */
const FREE: CityPrice = { paid: false, pricePkr: 0 };

/** What a report for a car last serviced in this city costs, in rupees; 0 means free. */
export function reportPrice(
  city: string | null | undefined,
  pricing: Record<string, CityPrice> = REPORT_PRICING,
): number {
  const rule = (city && pricing[city]) || FREE;
  return rule.paid ? rule.pricePkr : 0;
}
