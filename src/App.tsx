import { useCallback, useEffect, useState } from 'react';
import { AuthenticatedSpace } from './components/AuthenticatedSpace';
import { PinLogin } from './components/PinLogin';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  loginWithPin,
  logoutSession,
  restoreAuthSession,
  type AuthContextData,
} from './services/authService';

export function App() {
  const [authData, setAuthData] = useState<AuthContextData | null>(null);
  const [isRestoring, setIsRestoring] = useState(isSupabaseConfigured);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      return;
    }

    let mounted = true;

    void restoreAuthSession()
      .then((restored) => {
        if (mounted) {
          setAuthData(restored);
        }
      })
      .finally(() => {
        if (mounted) {
          setIsRestoring(false);
        }
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' && mounted) {
        setAuthData(null);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const handlePinSubmit = useCallback(async (pin: string) => {
    const data = await loginWithPin(pin);
    setAuthData(data);
  }, []);

  const handleLogout = useCallback(async () => {
    if (!authData) return;
    const userId = authData.currentUser.id;
    setAuthData(null);
    await logoutSession(userId);
  }, [authData]);

  if (!isSupabaseConfigured) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-zinc-50 px-6 text-center">
        <div className="max-w-xs space-y-2">
          <h1 className="text-base font-semibold text-zinc-900">
            Configuration Required
          </h1>
          <p className="text-xs leading-relaxed text-zinc-500">
            Set <code className="rounded bg-zinc-200 px-1 py-0.5">VITE_SUPABASE_URL</code> and{' '}
            <code className="rounded bg-zinc-200 px-1 py-0.5">VITE_SUPABASE_ANON_KEY</code>{' '}
            in your environment to connect to Supabase.
          </p>
        </div>
      </div>
    );
  }

  if (isRestoring) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-zinc-50">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-800" />
      </div>
    );
  }

  if (!authData) {
    return <PinLogin onSubmitPin={handlePinSubmit} />;
  }

  return (
    <AuthenticatedSpace
      currentUser={authData.currentUser}
      partnerUser={authData.partnerUser}
      onLogout={handleLogout}
    />
  );
}

export default App;
