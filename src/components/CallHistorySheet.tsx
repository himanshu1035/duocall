import { PhoneIncoming, PhoneMissed, PhoneOutgoing, X } from 'lucide-react';
import type { CallHistoryRecord } from '../types/calling';
import {
  formatTimeShort,
  formatVerboseDuration,
  getDateGroupLabel,
} from '../utils/formatters';

interface CallHistorySheetProps {
  open: boolean;
  onClose: () => void;
  records: CallHistoryRecord[];
  currentUserId: string;
  isLoading: boolean;
}

export function CallHistorySheet({
  open,
  onClose,
  records,
  currentUserId,
  isLoading,
}: CallHistorySheetProps) {
  if (!open) return null;

  // Group records by date label (preserving newest-first order)
  const groups: Array<{ label: string; items: CallHistoryRecord[] }> = [];
  for (const rec of records) {
    const label = getDateGroupLabel(rec.started_at);
    const last = groups[groups.length - 1];
    if (last && last.label === label) {
      last.items.push(rec);
    } else {
      groups.push({ label, items: [rec] });
    }
  }

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-zinc-50">
      <header className="flex items-center justify-between border-b border-zinc-200/70 bg-white/80 px-5 py-4 backdrop-blur-sm">
        <h2 className="text-base font-semibold tracking-tight text-zinc-900">
          Call History
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close call history"
          className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-100 active:scale-95"
        >
          <X className="h-5 w-5" strokeWidth={1.75} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-5 py-5">
        {isLoading ? (
          <p className="py-12 text-center text-sm text-zinc-400">Loading...</p>
        ) : groups.length === 0 ? (
          <p className="py-16 text-center text-sm text-zinc-400">
            No calls yet
          </p>
        ) : (
          <div className="mx-auto max-w-md space-y-6">
            {groups.map((group) => (
              <section key={group.label}>
                <h3 className="mb-2.5 text-xs font-medium text-zinc-400">
                  {group.label}
                </h3>
                <div className="divide-y divide-zinc-100 rounded-2xl bg-white shadow-xs ring-1 ring-zinc-200/70">
                  {group.items.map((rec) => {
                    const isOutgoing = rec.caller_id === currentUserId;
                    const time = formatTimeShort(rec.started_at);
                    const typeTag = rec.call_type === 'video' ? 'Video' : 'Audio';

                    let summaryText = '';
                    let isAlert = false;

                    if (rec.status === 'completed') {
                      summaryText = `${time} — ${isOutgoing ? 'Outgoing' : 'Incoming'} ${typeTag} — ${formatVerboseDuration(
                        rec.duration_seconds
                      )}`;
                    } else if (rec.status === 'missed') {
                      summaryText = `${time} — Missed ${typeTag.toLowerCase()} call`;
                      isAlert = true;
                    } else if (rec.status === 'declined') {
                      summaryText = `${time} — Declined ${typeTag.toLowerCase()}`;
                      isAlert = true;
                    } else if (rec.status === 'cancelled') {
                      summaryText = `${time} — Cancelled`;
                    } else if (rec.status === 'connected') {
                      summaryText = `${time} — In progress`;
                    } else {
                      summaryText = `${time} — Ringing`;
                    }

                    return (
                      <div
                        key={rec.id}
                        className="flex items-center gap-3.5 px-4 py-3.5"
                      >
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                            isAlert
                              ? 'bg-rose-50 text-rose-500'
                              : 'bg-zinc-100 text-zinc-600'
                          }`}
                        >
                          {rec.status === 'missed' || rec.status === 'declined' ? (
                            <PhoneMissed className="h-4 w-4" strokeWidth={1.75} />
                          ) : isOutgoing ? (
                            <PhoneOutgoing className="h-4 w-4" strokeWidth={1.75} />
                          ) : (
                            <PhoneIncoming className="h-4 w-4" strokeWidth={1.75} />
                          )}
                        </div>
                        <span
                          className={`text-sm ${
                            isAlert
                              ? 'font-medium text-rose-600'
                              : 'text-zinc-700'
                          }`}
                        >
                          {summaryText}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
