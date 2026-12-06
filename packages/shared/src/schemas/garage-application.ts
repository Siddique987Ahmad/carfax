import { z } from 'zod';
import { CitySchema, PakistanMobileSchema } from './common';

/** What a workshop mainly does (web/05). Collected at sign-up so ops know who they're calling. */
export const GARAGE_SPECIALTIES = [
  'general',
  'engine',
  'electrical',
  'ac',
  'body_paint',
  'tyres',
  'oil_change',
] as const;
export type GarageSpecialty = (typeof GARAGE_SPECIALTIES)[number];

/**
 * The website's garage sign-up form (web/05), checked the same way in the browser and the API.
 * Everything else is collected in person when the team installs the app.
 */
export const GarageApplicationSchema = z.object({
  ownerName: z.string().trim().min(2).max(80),
  phone: PakistanMobileSchema,
  garageName: z.string().trim().min(2).max(80),
  city: CitySchema,
  /** The area or market, e.g. "Montgomery Road". Stored as the garage's address. */
  area: z.string().trim().min(2).max(120),
  specialties: z.array(z.enum(GARAGE_SPECIALTIES)).min(1).max(GARAGE_SPECIALTIES.length),
});
export type GarageApplicationInput = z.input<typeof GarageApplicationSchema>;
export type GarageApplication = z.output<typeof GarageApplicationSchema>;
