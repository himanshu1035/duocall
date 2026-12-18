import { Delete, Lock } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

interface PinLoginProps {
  onSubmitPin: (pin: string) => Promise<void>;
}

const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['', '0', 'back'],
] as const;

export function PinLogin({ onSubmitPin }: PinLoginProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [shake, setShake] = useState(false);

  const submit = useCallback(
    async (fullPin: string) => {
      if (isSubmitting) return;
      setIsSubmitting(true);
      setError(null);
      try {
        await onSubmitPin(fullPin);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Incorrect PIN';
        setError(msg);
        setShake(true);
        setPin('');
        setTimeout(() => setShake(false), 380);
      } finally {
        setIsSubmitting(false);
      }
    },
    [isSubmitting, onSubmitPin]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      if (isSubmitting) return;
      setError(null);
      setPin((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + digit;
        if (next.length === 4) {
          void submit(next);
        }
        return next;
      });
    },
    [isSubmitting, submit]
  );

  const handleBackspace = useCallback(() => {
    if (isSubmitting) return;
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }, [isSubmitting]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDigit, handleBackspace]);

  return (
    <div className="flex min-h-dvh w-full flex-col items-center justify-center bg-zinc-50 px-6 py-8">
      <div className="flex w-full max-w-xs flex-col items-center">
        <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-sm ring-1 ring-zinc-200/80">
          <Lock className="h-5 w-5 text-zinc-700" strokeWidth={1.75} />
        </div>

        <h1 className="text-lg font-semibold tracking-tight text-zinc-900">
          Our Private Space
        </h1>
        <p className="mt-1 text-xs text-zinc-500">Enter your 4-digit PIN</p>

        {/* PIN Dots */}
        <div
          className={`mt-7 flex items-center gap-4 ${shake ? 'animate-shake' : ''}`}
          aria-label="PIN entry"
        >
          {[0, 1, 2, 3].map((idx) => {
            const filled = idx < pin.length;
            return (
              <div
                key={idx}
                className={`h-3.5 w-3.5 rounded-full transition-all duration-150 ${
                  filled
                    ? 'scale-110 bg-zinc-900'
                    : 'bg-zinc-200 ring-1 ring-zinc-300/60'
                }`}
              />
            );
          })}
        </div>

        {/* Subtle error or loading status */}
        <div className="mt-4 h-5 text-center">
          {error ? (
            <p className="text-xs font-medium text-rose-500" role="alert">
              {error}
            </p>
          ) : isSubmitting ? (
            <p className="text-xs text-zinc-400">Verifying...</p>
          ) : null}
        </div>

        {/* Numeric Keypad */}
        <div className="mt-4 grid w-full max-w-[260px] grid-cols-3 gap-3.5">
          {KEYPAD_ROWS.flat().map((key, idx) => {
            if (key === '') {
              return <div key={`empty-${idx}`} className="h-16" />;
            }
            if (key === 'back') {
              return (
                <button
                  key="back"
                  type="button"
                  onClick={handleBackspace}
                  disabled={isSubmitting || pin.length === 0}
                  aria-label="Delete digit"
                  className="flex h-16 items-center justify-center rounded-full text-zinc-500 transition active:scale-95 active:bg-zinc-200/70 disabled:opacity-30"
                >
                  <Delete className="h-5 w-5" strokeWidth={1.75} />
                </button>
              );
            }
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleDigit(key)}
                disabled={isSubmitting}
                className="flex h-16 items-center justify-center rounded-full bg-white text-xl font-medium text-zinc-900 shadow-xs ring-1 ring-zinc-200/80 transition hover:bg-zinc-50 active:scale-95 active:bg-zinc-100 disabled:opacity-50"
              >
                {key}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
