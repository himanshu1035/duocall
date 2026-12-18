import { getSupabaseClient } from '../lib/supabase';
import type {
  CallHistoryRecord,
  CallSignalRecord,
  CallStatus,
  SignalType,
} from '../types/calling';

export async function fetchCallHistory(limit = 50): Promise<CallHistoryRecord[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('call_history')
    .select('id, caller_id, receiver_id, status, started_at, connected_at, ended_at, duration_seconds')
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
  receiverId: string
): Promise<CallHistoryRecord> {
  const client = getSupabaseClient();

  // Clear any orphaned ringing call older than 35s
  await cleanupStaleRingingCalls();

  const { data, error } = await client
    .from('call_history')
    .insert({
      caller_id: callerId,
      receiver_id: receiverId,
      status: 'ringing',
      started_at: new Date().toISOString(),
    })
    .select('id, caller_id, receiver_id, status, started_at, connected_at, ended_at, duration_seconds')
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
    status: CallStatus;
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
