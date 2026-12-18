import { getSupabaseClient } from '../lib/supabase';
import type {
  CallHistoryRecord,
  CallSignalRecord,
  CallStatus,
  CallType,
  SignalType,
} from '../types/calling';

const CALL_HISTORY_SELECT =
  'id, caller_id, receiver_id, call_type, current_mode, status, started_at, connected_at, ended_at, duration_seconds';

export async function fetchCallHistory(limit = 50): Promise<CallHistoryRecord[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('call_history')
    .select(CALL_HISTORY_SELECT)
    .order('started_at', { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error('Could not load call history');
  }
  return (data ?? []) as CallHistoryRecord[];
}

export async function cleanupStaleRingingCalls(): Promise<void> {
  const client = getSupabaseClient();
  const staleCutoff = new Date(Date.now() - 35_000).toISOString();

  await client
    .from('call_history')
    .update({
      status: 'missed',
      ended_at: new Date().toISOString(),
    })
    .eq('status', 'ringing')
    .lt('started_at', staleCutoff);
}

export async function createRingingCall(
  callerId: string,
  receiverId: string,
  callType: CallType = 'audio'
): Promise<CallHistoryRecord> {
  const client = getSupabaseClient();

  await cleanupStaleRingingCalls();

  const { data, error } = await client
    .from('call_history')
    .insert({
      caller_id: callerId,
      receiver_id: receiverId,
      call_type: callType,
      current_mode: callType,
      status: 'ringing',
      started_at: new Date().toISOString(),
    })
    .select(CALL_HISTORY_SELECT)
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new Error('A call is already in progress.');
    }
    throw new Error('Unable to start call. Check your connection.');
  }

  return data as CallHistoryRecord;
}

export async function updateCallRecord(
  callId: string,
  updates: {
    status?: CallStatus;
    call_type?: CallType;
    current_mode?: CallType;
    connected_at?: string | null;
    ended_at?: string | null;
    duration_seconds?: number;
  }
): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client
    .from('call_history')
    .update(updates)
    .eq('id', callId);

  if (error) {
    console.error('Failed to update call record:', error);
  }
}

export async function sendCallSignal(
  callId: string,
  senderId: string,
  receiverId: string,
  signalType: SignalType,
  payload: Record<string, unknown> = {}
): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from('call_signals').insert({
    call_id: callId,
    sender_id: senderId,
    receiver_id: receiverId,
    signal_type: signalType,
    payload,
  });

  if (error) {
    console.error('Failed to send signal:', signalType, error);
  }
}

export async function fetchCallSignals(callId: string): Promise<CallSignalRecord[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('call_signals')
    .select('id, call_id, sender_id, receiver_id, signal_type, payload, created_at')
    .eq('call_id', callId)
    .order('created_at', { ascending: true });

  if (error) {
    return [];
  }
  return (data ?? []) as CallSignalRecord[];
}
