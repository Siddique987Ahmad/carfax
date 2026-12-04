import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useZodForm } from '@/hooks/useZodForm';
import {
  type AdminSignedIn,
  finishSignIn,
  loginError,
  type SecondFactor,
  setupAuthenticator,
} from '@/lib/auth';

const CodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6 digits'),
});
const RecoverySchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z2-7]{5}-?[A-Za-z2-7]{5}$/, 'A recovery code looks like ABCDE-FGH23'),
});

/**
 * The authenticator step (admin/05). First sign-in: scan the QR code (or type the key), then enter
 * a code to switch it on. Afterwards: a code from the app, or a recovery code if the phone is lost.
 */
export function SecondFactorStep(props: {
  secondFactor: SecondFactor;
  onRestart: () => void;
  onSignedIn: (signedIn: AdminSignedIn) => void;
}) {
  const { ticket, status } = props.secondFactor;
  const [useRecovery, setUseRecovery] = useState(false);
  const setup = useQuery({
    queryKey: ['2fa-setup', ticket],
    queryFn: () => setupAuthenticator(ticket),
    enabled: status === 'setup',
    staleTime: Infinity,
    retry: false,
    meta: { silent: true },
  });
  const form = useZodForm(useRecovery ? RecoverySchema : CodeSchema, {
    defaultValues: { code: '' },
  });
  const submit = useMutation({
    mutationFn: (code: string) =>
      finishSignIn(ticket, useRecovery ? { recoveryCode: code } : { code }),
    meta: { silent: true },
    onSuccess: props.onSignedIn,
    onError: () => form.resetField('code'),
  });

  const failed = submit.error ?? setup.error;
  const problem = failed ? loginError(failed) : null;
  // A locked or expired ticket can't be used again: the phone code comes first.
  const mustRestart = problem?.startAgain || problem?.needNewCode;
  const error = form.formState.errors.code?.message ?? problem?.message;

  return (
    <>
      <CardContent className="grid gap-4">
        {status === 'setup' && !mustRestart && (
          <section className="grid gap-2 text-sm" aria-label="Set up your authenticator app">
            <p>
              Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator or
              similar), then enter the 6-digit code it shows.
            </p>
            {setup.data ? (
              <>
                <img
                  className="mx-auto size-44 rounded-md border bg-white p-2"
                  alt="QR code for your authenticator app"
                  src={`data:image/svg+xml;utf8,${encodeURIComponent(setup.data.qrSvg)}`}
                />
                <p className="text-muted-foreground">
                  Can’t scan it? Enter this key:{' '}
                  <code className="font-mono break-all text-foreground" data-testid="totp-key">
                    {setup.data.secret.replace(/(.{4})/g, '$1 ').trim()}
                  </code>
                </p>
              </>
            ) : (
              <Skeleton className="mx-auto size-44" />
            )}
          </section>
        )}
        <form
          id="login-2fa"
          className="grid gap-2"
          noValidate
          onSubmit={form.handleSubmit(({ code }) => submit.mutate(code))}
        >
          <Label htmlFor="totp">{useRecovery ? 'Recovery code' : 'Authenticator code'}</Label>
          <Input
            key={useRecovery ? 'recovery' : 'totp'}
            id="totp"
            inputMode={useRecovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            maxLength={useRecovery ? 11 : 6}
            placeholder={useRecovery ? 'ABCDE-FGH23' : '123456'}
            className="font-mono tracking-[0.2em]"
            autoFocus
            disabled={mustRestart}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'totp-error' : undefined}
            {...form.register('code')}
          />
          {error && (
            <p id="totp-error" role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
        {status === 'required' && !mustRestart && (
          <button
            type="button"
            className="justify-self-start text-sm underline"
            onClick={() => {
              setUseRecovery((v) => !v);
              submit.reset();
              form.reset({ code: '' });
            }}
          >
            {useRecovery ? 'Use the authenticator app' : 'Lost your phone? Use a recovery code'}
          </button>
        )}
      </CardContent>
      <CardFooter>
        {mustRestart ? (
          <Button className="w-full" onClick={props.onRestart}>
            Start again
          </Button>
        ) : (
          <Button
            type="submit"
            form="login-2fa"
            className="w-full"
            disabled={submit.isPending || (status === 'setup' && !setup.data)}
          >
            {submit.isPending ? 'Checking…' : 'Sign in'}
          </Button>
        )}
      </CardFooter>
    </>
  );
}
