'use client';

import { detectVehicleNumberKind, type VehicleNumberKind } from '@carfax/shared';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { checkPath } from '@/lib/check-path';

export interface SearchBoxTexts {
  label: string;
  placeholder: string;
  button: string;
  buttonShort: string;
  hint: string;
  examples: string;
  kindLabel: string;
  plate: string;
  chassis: string;
  invalidPlate: string;
  invalidChassis: string;
}

/**
 * The plate/chassis search box (web/06), on the landing page, the search page and (compact) in the
 * header. It guesses plate or chassis as you type, with a switch to correct it. Without JavaScript
 * it's a plain GET form to `/search`, which normalises and redirects to the same place.
 */
export function SearchBox({
  texts,
  action,
  localise,
  compact = false,
  defaultValue = '',
  defaultKind,
  initialError,
}: {
  texts: SearchBoxTexts;
  /** The locale's /search path. */
  action: string;
  /** The locale's path prefix, e.g. '' or '/ur'. */
  localise: string;
  compact?: boolean;
  defaultValue?: string;
  defaultKind?: VehicleNumberKind;
  initialError?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(defaultValue);
  // Follows the guess until the buyer picks one themselves.
  const [chosen, setChosen] = useState<VehicleNumberKind | undefined>(defaultKind);
  const [error, setError] = useState<string | undefined>(initialError);
  const kind = chosen ?? (value.trim() ? detectVehicleNumberKind(value) : 'plate');
  const id = compact ? 'q-header' : 'q';

  function submit(event: FormEvent) {
    event.preventDefault();
    const path = checkPath(value, kind);
    if (!path) return setError(kind === 'plate' ? texts.invalidPlate : texts.invalidChassis);
    setError(undefined);
    router.push(`${localise}${path}`);
  }

  return (
    <form
      action={action}
      method="get"
      role="search"
      onSubmit={submit}
      noValidate
      className={compact ? 'hidden gap-1 sm:flex' : 'space-y-2'}
    >
      <label
        htmlFor={id}
        className={compact ? 'sr-only' : 'block text-sm font-medium text-slate-700'}
      >
        {texts.label}
      </label>
      <div className="flex min-w-0 flex-1 gap-2">
        <input
          id={id}
          name="q"
          type="search"
          required
          maxLength={40}
          dir="ltr"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          placeholder={compact ? texts.label : texts.placeholder}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => {
            setValue(e.target.value);
            setError(undefined);
          }}
          className={
            compact
              ? 'w-36 min-w-0 rounded-md border border-slate-300 px-2 py-1 text-sm uppercase placeholder:normal-case sm:w-48'
              : 'min-w-0 flex-1 rounded-lg border border-slate-300 px-4 py-3 text-lg uppercase placeholder:normal-case focus:border-brand-600 focus:outline-none'
          }
        />
        <button
          type="submit"
          className={
            compact
              ? 'shrink-0 rounded-md bg-brand-600 px-3 py-1 text-sm font-semibold text-white'
              : 'shrink-0 rounded-lg bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-700'
          }
        >
          {compact ? texts.buttonShort : texts.button}
        </button>
      </div>
      {compact ? (
        <input type="hidden" name="type" value={chosen ?? ''} />
      ) : (
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-700">
          <legend className="sr-only">{texts.kindLabel}</legend>
          <span aria-hidden>{texts.kindLabel}:</span>
          {(['plate', 'chassis'] as const).map((k) => (
            <label key={k} className="flex items-center gap-1">
              <input
                type="radio"
                name="type"
                value={k}
                checked={kind === k}
                onChange={() => {
                  setChosen(k);
                  setError(undefined);
                }}
              />
              {texts[k]}
            </label>
          ))}
        </fieldset>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {!compact && (
        <p className="text-sm text-slate-500">
          {texts.examples} {texts.hint}
        </p>
      )}
    </form>
  );
}
