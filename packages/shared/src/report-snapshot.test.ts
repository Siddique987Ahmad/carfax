import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { ReportSnapshotSchema } from './report-snapshot';
import { SAMPLE_REPORT_SNAPSHOT } from './report-snapshot.fixture';

/** Every key in the schema, nested ones as `a.b`. */
function keys(schema: z.ZodType, prefix = ''): string[] {
  const def = (
    schema as unknown as {
      def: { type: string; shape?: object; element?: z.ZodType; innerType?: z.ZodType };
    }
  ).def;
  if (def.type === 'object')
    return Object.entries(def.shape as Record<string, z.ZodType>).flatMap(([k, v]) => [
      prefix + k,
      ...keys(v, `${prefix}${k}.`),
    ]);
  if (def.type === 'array') return keys(def.element!, prefix);
  if (def.type === 'nullable' || def.type === 'optional') return keys(def.innerType!, prefix);
  return [];
}

describe('report snapshot schema (api/17)', () => {
  it('the sample parses', () => {
    expect(ReportSnapshotSchema.parse(SAMPLE_REPORT_SNAPSHOT)).toEqual(SAMPLE_REPORT_SNAPSHOT);
  });

  it('has no field for a person: no names, phones, owners, customers or photos', () => {
    const all = keys(ReportSnapshotSchema);
    expect(all).toContain('services.city');
    const personal = all.filter((k) =>
      /name|phone|owner|customer|photo|email|cnic|address|chassisNo$/i.test(k),
    );
    expect(personal).toEqual([]);
  });

  it('refuses a field that is not in the schema, so nothing extra can slip into a report', () => {
    const leaky = { ...SAMPLE_REPORT_SNAPSHOT, customerPhone: '+923001234567' };
    expect(ReportSnapshotSchema.safeParse(leaky).success).toBe(false);
  });
});
