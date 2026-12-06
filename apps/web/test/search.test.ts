import { describe, expect, it } from 'vitest';
import { checkPath } from '@/lib/check-path';
import { searchBoxProps } from '@/lib/search';

describe('search box (web/06)', () => {
  it('every spelling of a plate goes to the same result page', () => {
    for (const q of ['LEA-1234', 'lea 1234', 'LEA1234', ' lea-۱۲۳۴ ']) {
      expect(checkPath(q)).toBe('/check/LEA1234');
    }
  });

  it('a chassis number is detected as one', () => {
    expect(checkPath('NZE161-0123456')).toBe('/check/NZE1610123456');
    expect(checkPath('JTDBR32E520012345')).toBe('/check/JTDBR32E520012345');
  });

  it('keeps the switch in the URL only when it overrides the guess', () => {
    expect(checkPath('ABC123', 'chassis')).toBe('/check/ABC123?type=chassis');
    expect(checkPath('LEA1234', 'plate')).toBe('/check/LEA1234');
  });

  it('refuses what cannot be a plate or chassis number', () => {
    expect(checkPath('hello')).toBeNull();
    expect(checkPath('12')).toBeNull();
  });

  it('points at the right language', () => {
    expect(searchBoxProps('en')).toMatchObject({ action: '/search', localise: '' });
    expect(searchBoxProps('ur')).toMatchObject({ action: '/ur/search', localise: '/ur' });
    expect(searchBoxProps('ur').texts.invalidPlate).not.toBe(
      searchBoxProps('en').texts.invalidPlate,
    );
  });
});
