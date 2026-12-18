-- 001_initial_schema.sql
-- Private Couple Calling PWA ("Our Private Space")
-- Creates tables, indexes, constraints, triggers, RLS policies, and Realtime publication.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. call_users: Private 2-person user directory linked to auth.users
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.call_users (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL UNIQUE CHECK (role IN ('user_1', 'user_2')),
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 2. call_credentials: Hashed PINs & brute-force lockout (service_role ONLY)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.call_credentials (
  user_id uuid PRIMARY KEY REFERENCES public.call_users(id) ON DELETE CASCADE,
  pin_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 3. call_sessions: Login / logout session history
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.call_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.call_users(id) ON DELETE CASCADE,
  logged_in_at timestamptz NOT NULL DEFAULT now(),
  logged_out_at timestamptz,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  is_active boolean NOT NULL DEFAULT true,
  device_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_call_sessions_user_active
  ON public.call_sessions (user_id, is_active);

CREATE INDEX IF NOT EXISTS idx_call_sessions_logged_in_at
  ON public.call_sessions (logged_in_at DESC);

-- ---------------------------------------------------------------------------
-- 4. call_presence: Live online/offline & in-call availability
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.call_presence (
  user_id uuid PRIMARY KEY REFERENCES public.call_users(id) ON DELETE CASCADE,
  is_online boolean NOT NULL DEFAULT false,
  is_in_call boolean NOT NULL DEFAULT false,
  last_active_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 5. call_history: Shared call metadata & duration (no audio stored)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.call_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  caller_id uuid NOT NULL REFERENCES public.call_users(id) ON DELETE CASCADE,
  receiver_id uuid NOT NULL REFERENCES public.call_users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('ringing', 'connected', 'completed', 'missed', 'declined', 'cancelled')),
  started_at timestamptz NOT NULL DEFAULT now(),
  connected_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_distinct_call_participants CHECK (caller_id <> receiver_id)
);

-- Enforce at most ONE ringing or connected call at any moment to prevent duplicate/conflicting calls
CREATE UNIQUE INDEX IF NOT EXISTS idx_call_history_single_active
  ON public.call_history ((1))
  WHERE status IN ('ringing', 'connected');

CREATE INDEX IF NOT EXISTS idx_call_history_started_at
  ON public.call_history (started_at DESC);

CREATE INDEX IF NOT EXISTS idx_call_history_participants
  ON public.call_history (caller_id, receiver_id);

-- ---------------------------------------------------------------------------
-- 6. call_signals: WebRTC SDP offers, answers, ICE candidates, hangup signals
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.call_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES public.call_history(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.call_users(id) ON DELETE CASCADE,
  receiver_id uuid NOT NULL REFERENCES public.call_users(id) ON DELETE CASCADE,
  signal_type text NOT NULL CHECK (signal_type IN ('offer', 'answer', 'ice_candidate', 'hangup')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_call_signals_call_id_created
  ON public.call_signals (call_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_call_signals_receiver_created
  ON public.call_signals (receiver_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 7. push_subscriptions: Web Push subscriptions for installed PWAs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.call_users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
  ON public.push_subscriptions (user_id);

-- ---------------------------------------------------------------------------
-- Updated-at trigger helper
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_call_users_updated_at ON public.call_users;
CREATE TRIGGER trg_call_users_updated_at
  BEFORE UPDATE ON public.call_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_call_credentials_updated_at ON public.call_credentials;
CREATE TRIGGER trg_call_credentials_updated_at
  BEFORE UPDATE ON public.call_credentials
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_call_sessions_updated_at ON public.call_sessions;
CREATE TRIGGER trg_call_sessions_updated_at
  BEFORE UPDATE ON public.call_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_call_presence_updated_at ON public.call_presence;
CREATE TRIGGER trg_call_presence_updated_at
  BEFORE UPDATE ON public.call_presence
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_call_history_updated_at ON public.call_history;
CREATE TRIGGER trg_call_history_updated_at
  BEFORE UPDATE ON public.call_history
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_push_subscriptions_updated_at ON public.push_subscriptions;
CREATE TRIGGER trg_push_subscriptions_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Helper function: is current auth.uid() one of the two authorized call_users?
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_authorized_call_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.call_users WHERE id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security (RLS)
-- ---------------------------------------------------------------------------
ALTER TABLE public.call_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- call_users: authenticated members of the couple can read both profiles
DROP POLICY IF EXISTS "call_users_select_authorized" ON public.call_users;
CREATE POLICY "call_users_select_authorized"
  ON public.call_users
  FOR SELECT
  TO authenticated
  USING (public.is_authorized_call_user());

-- call_credentials: NO policies for anon or authenticated (service_role bypasses RLS)

-- call_sessions: users can only read and update their own session records
DROP POLICY IF EXISTS "call_sessions_select_own" ON public.call_sessions;
CREATE POLICY "call_sessions_select_own"
  ON public.call_sessions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "call_sessions_update_own" ON public.call_sessions;
CREATE POLICY "call_sessions_update_own"
  ON public.call_sessions
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- call_presence: authorized couple members can read presence; users update only their own row
DROP POLICY IF EXISTS "call_presence_select_authorized" ON public.call_presence;
CREATE POLICY "call_presence_select_authorized"
  ON public.call_presence
  FOR SELECT
  TO authenticated
  USING (public.is_authorized_call_user());

DROP POLICY IF EXISTS "call_presence_insert_own" ON public.call_presence;
CREATE POLICY "call_presence_insert_own"
  ON public.call_presence
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_authorized_call_user());

DROP POLICY IF EXISTS "call_presence_update_own" ON public.call_presence;
CREATE POLICY "call_presence_update_own"
  ON public.call_presence
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- call_history: participants can read, caller can insert, either participant can update
DROP POLICY IF EXISTS "call_history_select_participant" ON public.call_history;
CREATE POLICY "call_history_select_participant"
  ON public.call_history
  FOR SELECT
  TO authenticated
  USING (auth.uid() = caller_id OR auth.uid() = receiver_id);

DROP POLICY IF EXISTS "call_history_insert_caller" ON public.call_history;
CREATE POLICY "call_history_insert_caller"
  ON public.call_history
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = caller_id
    AND EXISTS (SELECT 1 FROM public.call_users WHERE id = receiver_id)
  );

DROP POLICY IF EXISTS "call_history_update_participant" ON public.call_history;
CREATE POLICY "call_history_update_participant"
  ON public.call_history
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = caller_id OR auth.uid() = receiver_id)
  WITH CHECK (auth.uid() = caller_id OR auth.uid() = receiver_id);

-- call_signals: participants can read, sender can insert
DROP POLICY IF EXISTS "call_signals_select_participant" ON public.call_signals;
CREATE POLICY "call_signals_select_participant"
  ON public.call_signals
  FOR SELECT
  TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = receiver_id);

DROP POLICY IF EXISTS "call_signals_insert_sender" ON public.call_signals;
CREATE POLICY "call_signals_insert_sender"
  ON public.call_signals
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = call_signals.sender_id
    AND EXISTS (
      SELECT 1 FROM public.call_history ch
      WHERE ch.id = call_signals.call_id
        AND (
          (ch.caller_id = call_signals.sender_id AND ch.receiver_id = call_signals.receiver_id)
          OR (ch.receiver_id = call_signals.sender_id AND ch.caller_id = call_signals.receiver_id)
        )
    )
  );

-- push_subscriptions: users manage only their own subscriptions
DROP POLICY IF EXISTS "push_subscriptions_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_own"
  ON public.push_subscriptions
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Enable Supabase Realtime on required tables
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'call_history'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.call_history;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'call_signals'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.call_signals;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'call_presence'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.call_presence;
  END IF;
END $$;
