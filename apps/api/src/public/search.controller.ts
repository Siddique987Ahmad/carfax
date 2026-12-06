import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Public } from '../access/access.decorators';
import { RateLimit } from '../common/throttle/rate-limit.guard';
import { PublicSearchService } from './search.service';

class SearchQueryDto extends createZodDto(
  z.object({
    q: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .describe('A plate (any spelling: LEA-1234, lea 1234) or a chassis number'),
  }),
) {}
class SearchDto extends createZodDto(
  z.object({
    query: z.string().describe('The query as we read it, normalised'),
    found: z.boolean().describe('False: "No records yet"'),
    car: z
      .object({
        make: z.string().nullable(),
        model: z.string().nullable(),
        year: z.number().int().nullable(),
      })
      .nullable(),
    records: z.enum(['1-2', '3-5', '6+']).nullable().describe('How many records, as a range'),
    latestRecordYear: z.number().int().nullable(),
  }),
) {}

/** The public website's search (api/15). No sign-in; rate limited, with a human check (api/14). */
@ApiTags('public')
@Controller('public')
export class PublicSearchController {
  constructor(private readonly search: PublicSearchService) {}

  /**
   * Whether we have a history for this car, for free: make, model, year, a range of records and
   * the latest record's year. 20 searches per IP per hour; from the 6th, a Turnstile token in
   * `x-turnstile-token` (403 `human_check` without one). Every search is logged for the hit rate.
   */
  @Get('search')
  @Public()
  @RateLimit('search')
  @ApiOkResponse({ type: SearchDto })
  get(@Query() q: SearchQueryDto, @Req() req: Request) {
    return this.search.search(q.q, req.ip);
  }
}
