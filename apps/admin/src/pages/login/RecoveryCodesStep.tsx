import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';

/**
 * Right after the authenticator is set up (admin/05): the 10 recovery codes, shown this once.
 * Each works one time, if the phone with the authenticator app is lost.
 */
export function RecoveryCodesStep({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const text = `Carfax admin recovery codes (each works once)\n\n${codes.join('\n')}\n`;
  return (
    <>
      <CardContent className="grid gap-3 text-sm">
        <ol className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md bg-muted p-3 font-mono">
          {codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ol>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void navigator.clipboard?.writeText(text).then(
                () => toast.success('Copied'),
                () => toast.error('Couldn’t copy; write them down instead'),
              )
            }
          >
            Copy
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a
              href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}
              download="carfax-recovery-codes.txt"
            >
              Download
            </a>
          </Button>
        </div>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
          />
          I’ve saved these codes somewhere safe (a password manager, or on paper).
        </label>
      </CardContent>
      <CardFooter>
        <Button className="w-full" disabled={!saved} onClick={onDone}>
          Continue
        </Button>
      </CardFooter>
    </>
  );
}
