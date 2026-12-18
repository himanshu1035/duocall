import { Mic, MicOff, Phone, PhoneOff } from 'lucide-react';
import type { ActiveCallPhase, CallUser } from '../types/calling';
import { formatLiveTimer } from '../utils/formatters';

interface ActiveCallScreenProps {
  phase: Exclude<ActiveCallPhase, 'idle'>;
  partner: CallUser;
  isMuted: boolean;
  durationSeconds: number;
  onAccept: () => void;
  onDecline: () => void;
  onHangUp: () => void;
  onToggleMute: () => void;
}

export function ActiveCallScreen({
  phase,
  partner,
  isMuted,
  durationSeconds,
  onAccept,
  onDecline,
  onHangUp,
  onToggleMute,
}: ActiveCallScreenProps) {
  const isIncoming = phase === 'incoming_ringing';
  const isConnected = phase === 'connected';
  const isRinging = phase === 'incoming_ringing' || phase === 'outgoing_ringing';

  const statusText =
    phase === 'incoming_ringing'
      ? 'Incoming audio call'
      : phase === 'outgoing_ringing'
        ? 'Ringing...'
        : phase === 'connecting'
          ? 'Connecting...'
          : formatLiveTimer(durationSeconds);

  return (
    <div className="fixed inset-0 z-40 flex flex-col items-center justify-between bg-zinc-50 px-6 py-14">
      <div className="flex flex-col items-center pt-6">
        <div className="relative flex h-24 w-24 items-center justify-center">
          {isRinging && (
            <span className="animate-call-ring absolute inset-0 rounded-full bg-emerald-500/20" />
          )}
          <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-zinc-200/80">
            <span className="text-2xl font-semibold text-zinc-800">
              {partner.display_name.charAt(0).toUpperCase()}
            </span>
          </div>
        </div>

        <h2 className="mt-6 text-xl font-semibold tracking-tight text-zinc-900">
          {partner.display_name}
        </h2>
        <p
          className={`mt-2 text-sm font-medium ${
            isConnected ? 'tabular-nums text-emerald-600' : 'text-zinc-500'
          }`}
        >
          {statusText}
        </p>
      </div>

      {/* Controls */}
      <div className="pb-6">
        {isIncoming ? (
          <div className="flex items-center gap-12">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onDecline}
                aria-label="Decline call"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-500 text-white shadow-md shadow-rose-500/20 transition hover:bg-rose-600 active:scale-95"
              >
                <PhoneOff className="h-6 w-6" strokeWidth={2} />
              </button>
              <span className="text-xs text-zinc-500">Decline</span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onAccept}
                aria-label="Accept call"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-md shadow-emerald-500/25 transition hover:bg-emerald-600 active:scale-95"
              >
                <Phone className="h-6 w-6" strokeWidth={2} />
              </button>
              <span className="text-xs text-zinc-500">Accept</span>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-10">
            {isConnected && (
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`flex h-14 w-14 items-center justify-center rounded-full shadow-sm ring-1 transition active:scale-95 ${
                    isMuted
                      ? 'bg-zinc-900 text-white ring-zinc-900'
                      : 'bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-100'
                  }`}
                >
                  {isMuted ? (
                    <MicOff className="h-5 w-5" strokeWidth={2} />
                  ) : (
                    <Mic className="h-5 w-5" strokeWidth={2} />
                  )}
                </button>
                <span className="text-xs text-zinc-500">
                  {isMuted ? 'Unmute' : 'Mute'}
                </span>
              </div>
            )}

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onHangUp}
                aria-label="Hang up"
                className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-500 text-white shadow-md shadow-rose-500/20 transition hover:bg-rose-600 active:scale-95"
              >
                <PhoneOff className="h-6 w-6" strokeWidth={2} />
              </button>
              <span className="text-xs text-zinc-500">
                {phase === 'outgoing_ringing' ? 'Cancel' : 'End'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
