import { describe, expect, it } from 'vitest';
import {
  detectVehicleNumberKind,
  normaliseChassisNo,
  normaliseVehicleNumber,
  normalisePakistanMobile,
  identifierSearchKey,
  normaliseRegNo,
  redactPhoneNumbers,
  PAKISTAN_MOBILE_PATTERN,
} from './identifiers';

describe('normaliseRegNo', () => {
  it.each([
    ['LEA-1234', 'LEA1234'],
    ['lea 1234', 'LEA1234'],
    ['  LEA   1234 ', 'LEA1234'],
    ['LEA–1234', 'LEA1234'], // en dash, common when copied from documents
    ['L.E.A-1234', 'LEA1234'],
    ['LEA-۱۲۳۴', 'LEA1234'], // Urdu digits
    ['LEA-١٢٣٤', 'LEA1234'], // Arabic-Indic digits
    ['AFR-123', 'AFR123'],
    ['ict 9876', 'ICT9876'],
    ['A-1234 PSR', 'A1234PSR'],
  ])('%s -> %s', (input, expected) => {
    expect(normaliseRegNo(input)).toBe(expected);
  });

  it.each([[''], ['   '], ['1234'], ['LEA'], ['--'], ['A1'], ['ABCDEFGH12345678']])(
    'rejects %j',
    (input) => {
      expect(normaliseRegNo(input)).toBeNull();
    },
  );
});

describe('normaliseChassisNo', () => {
  it.each([
    ['NZE161-0123456', 'NZE1610123456'],
    ['nze161 0123456', 'NZE1610123456'],
    ['JTDBR32E720123456', 'JTDBR32E720123456'],
    ['ZRE172-۰۰۱۲۳۴', 'ZRE172001234'],
  ])('%s -> %s', (input, expected) => {
    expect(normaliseChassisNo(input)).toBe(expected);
  });

  it.each([[''], ['ABC12'], ['ABCDEFGH'], ['X'.repeat(29) + '12']])('rejects %j', (input) => {
    expect(normaliseChassisNo(input)).toBeNull();
  });
});

describe('normalisePakistanMobile', () => {
  it.each([
    ['03001234567', '+923001234567'],
    ['0300-1234567', '+923001234567'],
    ['0300 123 4567', '+923001234567'],
    ['+92 300 1234567', '+923001234567'],
    ['+92-300-1234567', '+923001234567'],
    ['923001234567', '+923001234567'],
    ['00923001234567', '+923001234567'],
    ['3001234567', '+923001234567'],
    ['۰۳۰۰۱۲۳۴۵۶۷', '+923001234567'],
  ])('%s -> %s', (input, expected) => {
    const result = normalisePakistanMobile(input);
    expect(result).toBe(expected);
    expect(result).toMatch(PAKISTAN_MOBILE_PATTERN);
  });

  it.each([
    [''],
    ['042-35761234'], // Lahore landline
    ['0300123456'], // one digit short
    ['030012345678'], // one digit long
    ['+44 7700 900123'], // UK
    ['abc'],
  ])('rejects %j', (input) => {
    expect(normalisePakistanMobile(input)).toBeNull();
  });
});

describe('redactPhoneNumbers', () => {
  it.each([
    ['Key (phone)=(+923001234567) already exists.', 'Key (phone)=([phone]) already exists.'],
    ['call 0300-1234567 or 0300 1234567', 'call [phone] or [phone]'],
    ['00923001234567 and 923001234567', '[phone] and [phone]'],
    ['+92 300 1234567', '[phone]'],
    ['{"phone":"03211234567"}', '{"phone":"[phone]"}'],
  ])('%s', (input, expected) => {
    expect(redactPhoneNumbers(input)).toBe(expected);
  });

  it.each([
    ['request test-req-12345678'],
    ['odometer 84250 km, total Rs. 12500'],
    ['plate LEA1234, chassis NZE1610123456'],
    ['id 52f60290-6b19-45b0-a43c-e9c8d6fc2df2'],
  ])('leaves other numbers alone: %s', (input) => {
    expect(redactPhoneNumbers(input)).toBe(input);
  });
});

describe('identifierSearchKey', () => {
  it('cleans a partial plate or chassis the same way, without requiring a full one', () => {
    expect(identifierSearchKey('lea-12')).toBe('LEA12');
    expect(identifierSearchKey(' nze161 ')).toBe('NZE161');
    expect(identifierSearchKey('لیا ۱۲')).toBe('12');
    for (const spelling of ['LEA-1234', 'lea 1234', 'Lea.1234', 'LEA–۱۲۳۴'])
      expect(identifierSearchKey(spelling)).toBe(normaliseRegNo('LEA1234'));
  });
});

describe('normaliseVehicleNumber (web/06)', () => {
  it.each(['LEA-1234', 'lea 1234', 'LEA1234', 'LEA–۱۲۳۴'])('%s is the plate LEA1234', (input) => {
    expect(normaliseVehicleNumber(input)).toEqual({ kind: 'plate', key: 'LEA1234' });
  });

  it.each([
    ['NZE161-0123456', 'NZE1610123456'],
    ['JTDBR32E520012345', 'JTDBR32E520012345'],
    ['zre142 1234567', 'ZRE1421234567'],
  ])('%s is a chassis number', (input, key) => {
    expect(detectVehicleNumberKind(input)).toBe('chassis');
    expect(normaliseVehicleNumber(input)).toEqual({ kind: 'chassis', key });
  });

  it.each(['LEA-12-1234', 'ICT AB 123', 'LE 1234', 'ABC 123'])('%s is a plate', (input) => {
    expect(detectVehicleNumberKind(input)).toBe('plate');
  });

  it('follows the switch when the guess is wrong, and refuses nonsense', () => {
    expect(normaliseVehicleNumber('ABC123', 'chassis')).toEqual({ kind: 'chassis', key: 'ABC123' });
    expect(normaliseVehicleNumber('hello')).toBeNull();
    expect(normaliseVehicleNumber('1234')).toBeNull();
    expect(normaliseVehicleNumber('ABCDEF', 'chassis')).toBeNull();
  });
});
