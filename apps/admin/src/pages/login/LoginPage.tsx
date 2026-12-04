import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { safeNext, startSession, useSession } from '@/auth/session';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { SecondFactor } from '@/lib/auth';
import { CodeStep } from './CodeStep';
import { PhoneStep } from './PhoneStep';
import { RecoveryCodesStep } from './RecoveryCodesStep';
import { SecondFactorStep } from './SecondFactorStep';

type Step =
  | { kind: 'phone' }
  | { kind: 'code'; phone: string }
  | { kind: 'second-factor'; secondFactor: SecondFactor }
  | { kind: 'recovery-codes'; codes: string[] };

const DESCRIPTIONS: Record<Step['kind'], string> = {
  phone: 'Carfax team members only.',
  code: 'Enter the code we sent on WhatsApp or SMS.',
  'second-factor': 'Your authenticator app proves it’s really you.',
  'recovery-codes': 'Save these recovery codes now. You won’t see them again.',
};

/**
 * Sign-in (admin/04, admin/05): phone, the 6-digit phone code, then the authenticator app (set
 * up on first sign-in, with 10 recovery codes shown once). Tokens only come after the last step.
 * Only team members get a phone code; the API answers everyone else the same way.
 */
export function LoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const session = useSession();
  // Already signed in when the page opened: straight on. (Not after signing in here, so the
  // recovery codes can be shown first.)
  const [wasSignedIn] = useState(session.status === 'signedIn');
  const [step, setStep] = useState<Step>({ kind: 'phone' });
  const restart = () => setStep({ kind: 'phone' });
  const done = () => void navigate(next, { replace: true });
  if (wasSignedIn) return <Navigate to={next} replace />;
  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in</CardTitle>
          <CardDescription>{DESCRIPTIONS[step.kind]}</CardDescription>
        </CardHeader>
        {step.kind === 'phone' && (
          <PhoneStep onSent={(phone) => setStep({ kind: 'code', phone })} />
        )}
        {step.kind === 'code' && (
          <CodeStep
            phone={step.phone}
            onBack={restart}
            onVerified={(secondFactor) => setStep({ kind: 'second-factor', secondFactor })}
          />
        )}
        {step.kind === 'second-factor' && (
          <SecondFactorStep
            secondFactor={step.secondFactor}
            onRestart={restart}
            onSignedIn={(signedIn) => {
              void startSession();
              if (signedIn.recoveryCodes?.length)
                setStep({ kind: 'recovery-codes', codes: signedIn.recoveryCodes });
              else done();
            }}
          />
        )}
        {step.kind === 'recovery-codes' && <RecoveryCodesStep codes={step.codes} onDone={done} />}
      </Card>
    </main>
  );
}
