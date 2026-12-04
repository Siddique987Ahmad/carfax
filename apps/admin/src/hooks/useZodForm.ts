import { zodResolver } from '@hookform/resolvers/zod';
import { type UseFormProps, useForm } from 'react-hook-form';
import type { z } from 'zod';

/**
 * A React Hook Form form checked by a zod schema (admin/03), usually one from @carfax/shared so the
 * admin app and the API agree. The submit handler gets the schema's output (e.g. a normalised
 * phone number).
 */
export function useZodForm<S extends z.ZodType<Record<string, unknown>, Record<string, unknown>>>(
  schema: S,
  props?: Omit<UseFormProps<z.input<S>, unknown, z.output<S>>, 'resolver'>,
) {
  return useForm<z.input<S>, unknown, z.output<S>>({
    mode: 'onTouched',
    ...props,
    resolver: zodResolver(schema),
  });
}
