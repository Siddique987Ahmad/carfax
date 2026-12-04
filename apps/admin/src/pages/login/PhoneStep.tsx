import { PakistanMobileSchema } from '@carfax/shared';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useZodForm } from '@/hooks/useZodForm';
import { loginError, requestCode } from '@/lib/auth';

const PhoneSchema = z.object({ phone: PakistanMobileSchema });

/** Step 1: the phone number, checked with the shared schema, then "send code". */
export function PhoneStep({ onSent }: { onSent: (phone: string) => void }) {
  const form = useZodForm(PhoneSchema, { defaultValues: { phone: '' } });
  const send = useMutation({
    mutationFn: (phone: string) => requestCode(phone),
    meta: { silent: true },
    onSuccess: (_data, phone) => onSent(phone),
  });
  const error =
    form.formState.errors.phone?.message ?? (send.error ? loginError(send.error).message : null);
  return (
    <>
      <CardContent>
        <form
          id="login-phone"
          className="grid gap-2"
          noValidate
          onSubmit={form.handleSubmit(({ phone }) => send.mutate(phone))}
        >
          <Label htmlFor="phone">Phone number</Label>
          <Input
            id="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="03XX XXXXXXX"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'phone-error' : undefined}
            {...form.register('phone')}
          />
          {error && (
            <p id="phone-error" role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
      </CardContent>
      <CardFooter>
        <Button type="submit" form="login-phone" className="w-full" disabled={send.isPending}>
          {send.isPending ? 'Sending…' : 'Send code'}
        </Button>
      </CardFooter>
    </>
  );
}
