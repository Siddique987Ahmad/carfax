import { createHmac } from 'node:crypto';
import {
  countReportRecords,
  type Db,
  REPORTABLE_JOB,
  reportCarIds,
  schema,
  withSystem,
} from '@carfax/db';
import {
  identifierSearchKey,
  normaliseChassisNo,
  normaliseRegNo,
  type RecordCountRange,
  recordCountRange,
} from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { getConfig } from '../config';
import { DB } from '../db/db.module';

export interface SearchPreview {
  query: string;
  found: boolean;
  car: { make: string | null; model: string | null; year: number | null } | null;
  records: Exclude<RecordCountRange, '0'> | null;
  latestRecordYear: number | null;
}

/**
 * The free preview (api/15): does a report for this plate or chassis number have anything in it?
 * Counted with the report builder's own rule (countReportRecords: approved, not excluded, across
 * merged cars), so the preview can't promise what the report won't show. Shows as little as it
 * can: make, model, year, a range of records and the latest record's year. No garages, cities,
 * dates or customers. A car we know with nothing reportable is "no records", same as an unknown one.
 */
@Injectable()
export class PublicSearchService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async search(q: string, ip: string | undefined): Promise<SearchPreview> {
    const query = identifierSearchKey(q);
    return withSystem(this.db, async (tx) => {
      const match = await matchCarByNumber(tx, query);
      const count = match ? await countReportRecords(tx, match.carId) : 0;
      let preview: SearchPreview = {
        query,
        found: false,
        car: null,
        records: null,
        latestRecordYear: null,
      };
      if (match && count > 0) {
        const ids = await reportCarIds(tx, match.carId);
        const [row] = (
          await tx.execute(sql`
            select c.make, c.model, c.year,
              (select max(extract(year from j.service_date))::int from jobs j
                where j.car_id in ${ids} and ${REPORTABLE_JOB}) as latest
            from cars c where c.id = ${ids[0]!}`)
        ).rows as {
          make: string | null;
          model: string | null;
          year: number | null;
          latest: number;
        }[];
        preview = {
          query,
          found: true,
          car: { make: row!.make, model: row!.model, year: row!.year },
          records: recordCountRange(count) as Exclude<RecordCountRange, '0'>,
          latestRecordYear: row!.latest,
        };
      }
      await tx.insert(schema.searches).values({
        queryNormalised: query,
        matchedBy: match?.by ?? null,
        carId: match?.carId ?? null,
        found: preview.found,
        recordsCount: preview.found ? count : 0,
        ipHash: ip
          ? createHmac('sha256', getConfig().OTP_SECRET).update(`ip:${ip}`).digest('hex')
          : null,
      });
      return preview;
    });
  }
}

/**
 * The car a searched number means (api/15): a plate a car has now (a past plate may be on another
 * car), else a chassis number. Also used to order a report by number (web/09), so car ids never
 * need to reach the website.
 */
export async function matchCarByNumber(
  tx: Parameters<Parameters<typeof withSystem>[1]>[0],
  query: string,
) {
  if (normaliseRegNo(query)) {
    const { rows } = await tx.execute(sql`
      select car_id from car_registrations where reg_no = ${query} and valid_to is null limit 1`);
    if (rows[0])
      return { by: 'plate' as const, carId: String((rows[0] as { car_id: string }).car_id) };
  }
  if (normaliseChassisNo(query)) {
    const { rows } = await tx.execute(sql`select id from cars where chassis_no = ${query} limit 1`);
    if (rows[0]) return { by: 'chassis' as const, carId: String((rows[0] as { id: string }).id) };
  }
  return null;
}
