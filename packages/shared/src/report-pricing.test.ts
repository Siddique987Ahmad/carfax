import { describe, expect, it } from 'vitest';
import { CITIES } from './constants/cities';
import { REPORT_PRICING, reportPrice } from './report-pricing';

describe('report pricing (api/16)', () => {
  it('every city starts free', () => {
    for (const city of CITIES) expect(reportPrice(city)).toBe(0);
  });

  it('a paid city charges its price; a free one ignores it', () => {
    const pricing = { ...REPORT_PRICING, Lahore: { paid: true, pricePkr: 1500 } };
    expect(reportPrice('Lahore', pricing)).toBe(1500);
    expect(reportPrice('Karachi', { ...pricing, Karachi: { paid: false, pricePkr: 900 } })).toBe(0);
  });

  it('no city, or one we do not know, is free', () => {
    const pricing = { ...REPORT_PRICING, Lahore: { paid: true, pricePkr: 1500 } };
    expect(reportPrice(null, pricing)).toBe(0);
    expect(reportPrice('Atlantis', pricing)).toBe(0);
  });
});
