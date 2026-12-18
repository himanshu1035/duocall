export type UserRole = 'user_1' | 'user_2';

export interface CallUser {
  id: string;
  role: UserRole;
  display_name: string;
}

export interface CallSessionRecord {
  id: string;
  user_id: string;
  logged_in_at: string;
  logged_out_at: string | null;
  last_seen_at: string;
  is_active: boolean;
  device_label: string | null;
}

export interface CallPresenceRecord {
  user_id: string;
  is_online: boolean;
  is_in_call: boolean;
  last_active_at: string;
}

export type CallType = 'audio' | 'video';

export type CallStatus =
  | 'ringing'
  | 'connected'
  | 'completed'
  | 'missed'
  | 'declined'
  | 'cancelled';

export interface CallHistoryRecord {
  id: string;
  caller_id: string;
  receiver_id: string;
  call_type: CallType;
  current_mode: CallType;
  status: CallStatus;
  started_at: string;
  connected_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
}

export type SignalType = 'offer' | 'answer' | 'ice_candidate' | 'hangup';

export interface CallSignalRecord {
  id: string;
  call_id: string;
  sender_id: string;
  receiver_id: string;
  signal_type: SignalType;
  payload: Record<string, unknown>;
  created_at: string;
}

export type ActiveCallPhase =
  | 'idle'
  | 'outgoing_ringing'
  | 'incoming_ringing'
  | 'connecting'
  | 'connected';

export type ConnectionQuality = 'Good' | 'Fair' | 'Poor' | 'Reconnecting';

export type CameraFacingMode = 'user' | 'environment';

export type VideoUpgradeState = 'idle' | 'outgoing_request' | 'incoming_request';

export interface AudioOutputDevice {
  deviceId: string;
  label: string;
}
