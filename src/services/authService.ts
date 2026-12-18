import type { Session } from '@supabase/supabase-js';
import { getSupabaseClient } from '../lib/supabase';
import type { CallUser } from '../types/calling';

const SESSION_ID_STORAGE_KEY = 'duocall-active-session-id';

function getDeviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows';
  return 'Browser';
}

export interface AuthContextData {
  currentUser: CallUser;
  partnerUser: CallUser;
  sessionId: string | null;
}

interface PinLoginResponse {
  session: Session;
  user: CallUser;
  sessionId: string | null;
  error?: string;
}

export async function loginWithPin(pin: string): Promise<AuthContextData> {
  const client = getSupabaseClient();
  const { data, error } = await client.functions.invoke<PinLoginResponse>('pin-login', {
    body: {
      pin,
      deviceLabel: getDeviceLabel(),
    },
  });

  if (error) {
    // Edge function HTTP errors may include JSON body in context
    let message = 'Incorrect PIN';
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx) {
        const body = await ctx.json();
        if (body?.error) message = body.error;
      }
    } catch {
      if (error.message) message = error.message;
    }
    throw new Error(message);
  }

  if (!data?.session || !data?.user) {
    throw new Error(data?.error || 'Authentication failed');
  }

  const { error: setErr } = await client.auth.setSession({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });

  if (setErr) {
    throw new Error('Could not persist session');
  }

  if (data.sessionId) {
    localStorage.setItem(SESSION_ID_STORAGE_KEY, data.sessionId);
  }

  const partnerUser = await fetchPartnerUser(data.user.id);
  return {
    currentUser: data.user,
    partnerUser,
    sessionId: data.sessionId,
  };
}

export async function restoreAuthSession(): Promise<AuthContextData | null> {
  const client = getSupabaseClient();
  const { data, error } = await client.auth.getSession();

  if (error || !data.session?.user) {
    return null;
  }

  const userId = data.session.user.id;
  const storedSessionId = localStorage.getItem(SESSION_ID_STORAGE_KEY);

  // Verify the session record is still active if we have its ID
  if (storedSessionId) {
    const { data: sessionRow } = await client
      .from('call_sessions')
      .select('id, is_active')
      .eq('id', storedSessionId)
      .eq('user_id', userId)
      .maybeSingle();

    if (sessionRow && !sessionRow.is_active) {
      await client.auth.signOut();
      localStorage.removeItem(SESSION_ID_STORAGE_KEY);
      return null;
    }

    if (sessionRow?.is_active) {
      await client
        .from('call_sessions')
        .update({ last_seen_at: new Date().toISOString() })
        .eq('id', storedSessionId);
    }
  }

  const { data: users, error: usersErr } = await client
    .from('call_users')
    .select('id, role, display_name');

  if (usersErr || !users || users.length < 2) {
    return null;
  }

  const currentUser = users.find((u) => u.id === userId) as CallUser | undefined;
  const partnerUser = users.find((u) => u.id !== userId) as CallUser | undefined;

  if (!currentUser || !partnerUser) {
    return null;
  }

  return {
    currentUser,
    partnerUser,
    sessionId: storedSessionId,
  };
}

async function fetchPartnerUser(currentUserId: string): Promise<CallUser> {
  const client = getSupabaseClient();
  const { data: users, error } = await client
    .from('call_users')
    .select('id, role, display_name')
    .neq('id', currentUserId)
    .limit(1)
    .single();

  if (error || !users) {
    throw new Error('Could not load partner profile');
  }
  return users as CallUser;
}

export async function logoutSession(userId: string): Promise<void> {
  const client = getSupabaseClient();
  const nowIso = new Date().toISOString();
  const storedSessionId = localStorage.getItem(SESSION_ID_STORAGE_KEY);

  try {
    await client
      .from('call_presence')
      .update({
        is_online: false,
        is_in_call: false,
        last_active_at: nowIso,
      })
      .eq('user_id', userId);

    if (storedSessionId) {
      await client
        .from('call_sessions')
        .update({
          is_active: false,
          logged_out_at: nowIso,
          last_seen_at: nowIso,
        })
        .eq('id', storedSessionId)
        .eq('user_id', userId);
    } else {
      await client
        .from('call_sessions')
        .update({
          is_active: false,
          logged_out_at: nowIso,
          last_seen_at: nowIso,
        })
        .eq('user_id', userId)
        .eq('is_active', true);
    }
  } finally {
    localStorage.removeItem(SESSION_ID_STORAGE_KEY);
    await client.auth.signOut();
  }
}

export async function touchActiveSession(userId: string): Promise<void> {
  const client = getSupabaseClient();
  const storedSessionId = localStorage.getItem(SESSION_ID_STORAGE_KEY);
  if (!storedSessionId) return;

  await client
    .from('call_sessions')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', storedSessionId)
    .eq('user_id', userId)
    .eq('is_active', true);
}
