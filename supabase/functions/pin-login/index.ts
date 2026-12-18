import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

async function deriveInternalPassword(secret: string, userId: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`duocall:${userId}`));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const { pin, deviceLabel } = await req.json();

    if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
      return new Response(JSON.stringify({ error: 'Enter a 4-digit PIN' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: verifyRows, error: verifyError } = await adminClient.rpc('verify_pin_login', {
      p_pin: pin,
    });

    if (verifyError) {
      console.error('verify_pin_login error:', verifyError);
      return new Response(JSON.stringify({ error: 'Authentication service unavailable' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const result = Array.isArray(verifyRows) ? verifyRows[0] : verifyRows;

    if (!result || !result.matched) {
      if (result?.locked_until) {
        return new Response(
          JSON.stringify({ error: 'Too many attempts. Try again in a few minutes.' }),
          {
            status: 429,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      }
      return new Response(JSON.stringify({ error: 'Incorrect PIN' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const userId = result.user_id as string;
    const role = result.role as 'user_1' | 'user_2';
    const displayName = result.display_name as string;
    const internalEmail = `${role}@duocall.internal`;
    const internalPassword = await deriveInternalPassword(serviceRoleKey, userId);

    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Try signing in; if password wasn't synced yet, sync via admin and retry
    let { data: signInData, error: signInError } = await anonClient.auth.signInWithPassword({
      email: internalEmail,
      password: internalPassword,
    });

    if (signInError || !signInData.session) {
      const { error: updateErr } = await adminClient.auth.admin.updateUserById(userId, {
        password: internalPassword,
        email_confirm: true,
      });
      if (updateErr) {
        console.error('Failed to sync internal auth user:', updateErr);
        return new Response(JSON.stringify({ error: 'Failed to create session' }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const retry = await anonClient.auth.signInWithPassword({
        email: internalEmail,
        password: internalPassword,
      });
      signInData = retry.data;
      signInError = retry.error;
    }

    if (signInError || !signInData.session) {
      console.error('Sign in failed:', signInError);
      return new Response(JSON.stringify({ error: 'Failed to issue session' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const nowIso = new Date().toISOString();

    const { data: sessionRow, error: sessionErr } = await adminClient
      .from('call_sessions')
      .insert({
        user_id: userId,
        logged_in_at: nowIso,
        last_seen_at: nowIso,
        is_active: true,
        device_label: typeof deviceLabel === 'string' ? deviceLabel.slice(0, 120) : null,
      })
      .select('id, logged_in_at')
      .single();

    if (sessionErr) {
      console.error('call_sessions insert error:', sessionErr);
    }

    await adminClient
      .from('call_presence')
      .upsert(
        {
          user_id: userId,
          is_online: true,
          is_in_call: false,
          last_active_at: nowIso,
        },
        { onConflict: 'user_id' }
      );

    return new Response(
      JSON.stringify({
        session: signInData.session,
        user: {
          id: userId,
          role,
          display_name: displayName,
        },
        sessionId: sessionRow?.id ?? null,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (err) {
    console.error('pin-login unhandled error:', err);
    return new Response(JSON.stringify({ error: 'Invalid request' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
