import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCountdown } from '@/hooks/useCountdown';
import { useZodForm } from '@/hooks/useZodForm';
import { loginError, requestCode, type SecondFactor, verifyCode } from '@/lib/auth';

/** Seconds before "Send again" works: the API allows 3 codes per phone per 15 minutes. */
export const RESEND_AFTER_SECONDS = 60;

const CodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6 digits'),
});

/** Step 2: the code, a resend timer (WhatsApp again, or SMS), and a way back to the phone. */
export function CodeStep(props: {
  phone: string;
  onBack: () => void;
  onVerified: (secondFactor: SecondFactor) => void;
}) {
  const { phone, onVerified } = props;
  const form = useZodForm(CodeSchema, { defaultValues: { code: '' } });
  const timer = useCountdown();
  const { start } = timer;
  useEffect(() => start(RESEND_AFTER_SECONDS), [start]);
  const [notice, setNotice] = useState<string | null>(null);

  const check = useMutation({
    mutationFn: (code: string) => verifyCode(phone, code),
    meta: { silent: true },
    onSuccess: onVerified,
    onError: () => form.resetField('code'),
  });
  const resend = useMutation({
    mutationFn: (channel?: 'sms') => requestCode(phone, channel),
    meta: { silent: true },
    onSuccess: (_d, channel) => {
      check.reset();
      setNotice(
        channel === 'sms' ? 'A new code is on its way by SMS.' : 'A new code is on its way.',
      );
      timer.start(RESEND_AFTER_SECONDS);
    },
  });

  const failed = check.error ? loginError(check.error) : null;
  const error =
    form.formState.errors.code?.message ??
    failed?.message ??
    (resend.error ? loginError(resend.error).message : null);
  const canResend = timer.secondsLeft === 0 && !resend.isPending;

  return (
    <>
      <CardContent className="grid gap-3">
        <p className="text-sm text-muted-foreground">
          Sent to <span className="font-medium text-foreground">{phone}</span>.{' '}
          <button type="button" className="underline" onClick={props.onBack}>
            Change number
          </button>
        </p>
        <form
          id="login-code"
          className="grid gap-2"
          noValidate
          onSubmit={form.handleSubmit(({ code }) => {
            setNotice(null);
            check.mutate(code);
          })}
        >
          <Label htmlFor="code">Code</Label>
          <Input
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            className="font-mono tracking-[0.3em]"
            autoFocus
            disabled={failed?.needNewCode}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'code-error' : undefined}
            {...form.register('code')}
          />
          {error && (
            <p id="code-error" role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && !error && (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          )}
        </form>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {timer.secondsLeft > 0 ? (
            <span className="text-muted-foreground">Send again in {timer.secondsLeft}s</span>
          ) : (
            <>
              <button
                type="button"
                className="underline disabled:opacity-50"
                disabled={!canResend}
                onClick={() => resend.mutate(undefined)}
              >
                Send again
              </button>
              <button
                type="button"
                className="underline disabled:opacity-50"
                disabled={!canResend}
                onClick={() => resend.mutate('sms')}
              >
                Send by SMS instead
              </button>
            </>
          )}
        </div>
      </CardContent>
      <CardFooter>
        <Button
          type="submit"
          form="login-code"
          className="w-full"
          disabled={check.isPending || failed?.needNewCode}
        >
          {check.isPending ? 'Checking…' : 'Continue'}
        </Button>
      </CardFooter>
    </>
  );
}
