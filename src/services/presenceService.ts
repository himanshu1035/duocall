import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient } from '../lib/supabase';
import type { CallPresenceRecord } from '../types/calling';

const STALE_PRESENCE_MS = 45_000;
const HEARTBEAT_INTERVAL_MS = 15_000;

export function isPresenceFresh(record: CallPresenceRecord | null): boolean {
  if (!record || !record.is_online) return false;
  const lastActive = new Date(record.last_active_at).getTime();
  return Date.now() - lastActive < STALE_PRESENCE_MS;
}

export async function updateMyPresence(
  userId: string,
  updates: { is_online?: boolean; is_in_call?: boolean }
): Promise<void> {
  const client = getSupabaseClient();
  await client.from('call_presence').upsert(
    {
      user_id: userId,
      is_online: updates.is_online ?? true,
      is_in_call: updates.is_in_call ?? false,
      last_active_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' }
  );
}

export async function fetchPartnerPresence(
  partnerId: string
): Promise<CallPresenceRecord | null> {
  const client = getSupabaseClient();
  const { data } = await client
    .from('call_presence')
    .select('user_id, is_online, is_in_call, last_active_at')
    .eq('user_id', partnerId)
    .maybeSingle();

  return (data as CallPresenceRecord | null) ?? null;
}

export interface PresenceSubscription {
  unsubscribe: () => void;
  setInCall: (inCall: boolean) => Promise<void>;
}

export function subscribePresence(
  myUserId: string,
  partnerUserId: string,
  onPartnerPresenceChange: (online: boolean, inCall: boolean) => void
): PresenceSubscription {
  const client = getSupabaseClient();
  let dbPartnerRecord: CallPresenceRecord | null = null;
  let realtimePartnerOnline = false;
  let isInCall = false;

  const emit = () => {
    const online = realtimePartnerOnline || isPresenceFresh(dbPartnerRecord);
    const inCall = Boolean(dbPartnerRecord?.is_in_call);
    onPartnerPresenceChange(online, inCall);
  };

  // Initial fetch
  void fetchPartnerPresence(partnerUserId).then((rec) => {
    dbPartnerRecord = rec;
    emit();
  });

  // 1. Ephemeral Supabase Realtime Presence (instant offline when tab/app closes)
  const roomChannel: RealtimeChannel = client.channel('private-space-presence', {
    config: {
      presence: { key: myUserId },
    },
  });

  roomChannel
    .on('presence', { event: 'sync' }, () => {
      const state = roomChannel.presenceState();
      realtimePartnerOnline = Boolean(state[partnerUserId] && state[partnerUserId].length > 0);
      emit();
    })
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await roomChannel.track({
          user_id: myUserId,
          online_at: new Date().toISOString(),
        });
        await updateMyPresence(myUserId, { is_online: true, is_in_call: isInCall });
      }
    });

  // 2. Postgres changes on call_presence for is_in_call & fallback status
  const dbChannel: RealtimeChannel = client
    .channel(`call-presence-db-${partnerUserId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'call_presence',
        filter: `user_id=eq.${partnerUserId}`,
      },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          dbPartnerRecord = payload.new as CallPresenceRecord;
          emit();
        }
      }
    )
    .subscribe();

  // Heartbeat every 15s + re-evaluate staleness
  const heartbeat = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void updateMyPresence(myUserId, { is_online: true, is_in_call: isInCall });
    }
    emit();
  }, HEARTBEAT_INTERVAL_MS);

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void updateMyPresence(myUserId, { is_online: true, is_in_call: isInCall });
      void roomChannel.track({ user_id: myUserId, online_at: new Date().toISOString() });
    } else {
      void updateMyPresence(myUserId, { is_online: false, is_in_call: isInCall });
    }
  };

  const handlePageHide = () => {
    void updateMyPresence(myUserId, { is_online: false, is_in_call: false });
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', handlePageHide);

  return {
    setInCall: async (nextInCall: boolean) => {
      isInCall = nextInCall;
      await updateMyPresence(myUserId, { is_online: true, is_in_call: nextInCall });
    },
    unsubscribe: () => {
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      void updateMyPresence(myUserId, { is_online: false, is_in_call: false });
      void client.removeChannel(roomChannel);
      void client.removeChannel(dbChannel);
    },
  };
}
