import { ApiRequestError } from '@carfax/api-client';
import { GARAGE_SPECIALTIES, GarageApplicationSchema } from '@carfax/shared';
import { describe, expect, it } from 'vitest';
import { errorMessage } from '@/components/GarageSignupForm';
import { signupTexts } from '@/lib/garage-signup';
import { PUBLIC_PAGES } from '@/lib/site';

describe('garage sign-up (web/05)', () => {
  it('sends the form every string it needs, in Urdu too', () => {
    const ur = signupTexts('ur');
    for (const [key, value] of Object.entries(ur)) {
      if (typeof value === 'string') expect(value, key).toBeTruthy();
    }
    expect(ur.codeSent).toContain('{phone}');
    expect(Object.keys(ur.specialtyNames)).toEqual([...GARAGE_SPECIALTIES]);
    expect(ur.cityNames.Lahore).toBeTruthy();
    expect(ur.sendCode).not.toBe(signupTexts('en').sendCode);
  });

  it('checks the application with the shared schema', () => {
    const good = {
      ownerName: 'Ahmed',
      phone: '0300 1234567',
      garageName: 'Raza Autos',
      city: 'Lahore',
      area: 'Montgomery Road',
      specialties: ['engine'],
    };
    expect(GarageApplicationSchema.parse(good).phone).toBe('+923001234567');
    expect(GarageApplicationSchema.safeParse({ ...good, specialties: [] }).success).toBe(false);
    expect(GarageApplicationSchema.safeParse({ ...good, city: 'Atlantis' }).success).toBe(false);
  });

  it('tells a second application from the same phone apart from a wrong code', () => {
    const errors = signupTexts('en').errors;
    expect(errorMessage(new ApiRequestError(409, 'CONFLICT', 'x'), errors)).toBe(
      errors.alreadyApplied,
    );
    expect(errorMessage(new ApiRequestError(400, 'OTP_INVALID', 'x'), errors)).toBe(
      errors.wrongCode,
    );
    expect(errorMessage(new ApiRequestError(0, 'NETWORK', 'x'), errors)).toBe(errors.network);
    expect(errorMessage(new ApiRequestError(429, 'RATE_LIMITED', 'x'), errors)).toBe(
      errors.tooMany,
    );
  });

  it('is in the sitemap', () => {
    expect(PUBLIC_PAGES).toContain('/garages');
  });
});
