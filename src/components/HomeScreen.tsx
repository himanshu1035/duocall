import { Bell, History, LogOut, Phone } from 'lucide-react';
import type { CallUser } from '../types/calling';

interface HomeScreenProps {
  currentUser: CallUser;
  partnerUser: CallUser;
  partnerOnline: boolean;
  partnerInCall: boolean;
  notice: string | null;
  showEnableNotifications: boolean;
  onEnableNotifications: () => void;
  onStartCall: () => void;
  onOpenHistory: () => void;
  onLogout: () => void;
}

export function HomeScreen({
  currentUser,
  partnerUser,
  partnerOnline,
  partnerInCall,
  notice,
  showEnableNotifications,
  onEnableNotifications,
  onStartCall,
  onOpenHistory,
  onLogout,
}: HomeScreenProps) {
  const statusLabel = partnerInCall
    ? 'In a call'
    : partnerOnline
      ? 'Online'
      : 'Offline';

  return (
    <div className="flex min-h-dvh w-full flex-col justify-between bg-zinc-50 px-6 py-6">
      {/* Top Bar: Small identity indicator + History & Logout */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2 rounded-full bg-white px-3 py-1.5 shadow-xs ring-1 ring-zinc-200/80">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          <span className="text-xs font-medium text-zinc-700">
            {currentUser.display_name}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {showEnableNotifications && (
            <button
              type="button"
              onClick={onEnableNotifications}
              aria-label="Enable call notifications"
              title="Enable call notifications"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-600 shadow-xs ring-1 ring-zinc-200/80 transition hover:bg-zinc-100 active:scale-95"
            >
              <Bell className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenHistory}
            aria-label="Call history"
            title="Call history"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-600 shadow-xs ring-1 ring-zinc-200/80 transition hover:bg-zinc-100 active:scale-95"
          >
            <History className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={onLogout}
            aria-label="Log out"
            title="Log out"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-600 shadow-xs ring-1 ring-zinc-200/80 transition hover:bg-zinc-100 active:scale-95"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {/* Center: Partner Availability + One Large CALL Button */}
      <main className="flex flex-1 flex-col items-center justify-center">
        <div className="mb-10 flex flex-col items-center">
          <p className="text-lg font-semibold tracking-tight text-zinc-900">
            {partnerUser.display_name}
          </p>
          <div className="mt-2 flex items-center gap-2 rounded-full bg-white px-3 py-1 shadow-xs ring-1 ring-zinc-200/70">
            <span
              className={`h-2 w-2 rounded-full ${
                partnerInCall
                  ? 'bg-amber-500'
                  : partnerOnline
                    ? 'bg-emerald-500'
                    : 'bg-zinc-300'
              }`}
            />
            <span className="text-xs font-medium text-zinc-600">
              {statusLabel}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onStartCall}
          disabled={partnerInCall}
          aria-label={`Call ${partnerUser.display_name}`}
          className="group relative flex h-32 w-32 items-center justify-center rounded-full bg-emerald-500 text-white shadow-xl shadow-emerald-500/25 transition duration-200 hover:bg-emerald-600 active:scale-95 disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none"
        >
          <Phone className="h-11 w-11 transition-transform duration-200 group-hover:scale-105" strokeWidth={2} />
        </button>

        <div className="mt-8 h-6 text-center">
          {notice && (
            <p className="rounded-full bg-zinc-900 px-3.5 py-1 text-xs font-medium text-white shadow-sm">
              {notice}
            </p>
          )}
        </div>
      </main>

      {/* Subtle footer spacer */}
      <div className="h-4" />
    </div>
  );
}
