-- 002_pin_auth_helpers.sql
-- Server-only (service_role) RPC functions for secure PIN verification,
-- brute-force lockout protection, and PIN hashing via pgcrypto.

CREATE OR REPLACE FUNCTION public.verify_pin_login(p_pin text)
RETURNS TABLE (
  matched boolean,
  user_id uuid,
  role text,
  display_name text,
  locked_until timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_rec RECORD;
  v_now timestamptz := now();
  v_matched_user uuid := NULL;
  v_matched_role text := NULL;
  v_matched_name text := NULL;
  v_locked_until timestamptz := NULL;
BEGIN
  IF p_pin IS NULL OR p_pin !~ '^\d{4}$' THEN
    RETURN QUERY SELECT false, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  -- Check if any credential matches the PIN
  FOR v_rec IN
    SELECT
      u.id,
      u.role,
      u.display_name,
      c.pin_hash,
      c.failed_attempts,
      c.locked_until
    FROM public.call_users u
    JOIN public.call_credentials c ON c.user_id = u.id
  LOOP
    IF v_rec.locked_until IS NOT NULL AND v_rec.locked_until > v_now THEN
      -- If a locked account matches, report lockout
      IF extensions.crypt(p_pin, v_rec.pin_hash) = v_rec.pin_hash THEN
        v_locked_until := v_rec.locked_until;
        RETURN QUERY SELECT false, v_rec.id, v_rec.role, v_rec.display_name, v_locked_until;
        RETURN;
      END IF;
      CONTINUE;
    END IF;

    IF extensions.crypt(p_pin, v_rec.pin_hash) = v_rec.pin_hash THEN
      v_matched_user := v_rec.id;
      v_matched_role := v_rec.role;
      v_matched_name := v_rec.display_name;
      EXIT;
    END IF;
  END LOOP;

  IF v_matched_user IS NOT NULL THEN
    UPDATE public.call_credentials
    SET failed_attempts = 0, locked_until = NULL
    WHERE call_credentials.user_id = v_matched_user;

    RETURN QUERY SELECT true, v_matched_user, v_matched_role, v_matched_name, NULL::timestamptz;
    RETURN;
  END IF;

  -- Increment failed attempts across credentials on invalid PIN to deter brute-force
  UPDATE public.call_credentials
  SET
    failed_attempts = call_credentials.failed_attempts + 1,
    locked_until = CASE
      WHEN call_credentials.failed_attempts + 1 >= 10 THEN v_now + interval '5 minutes'
      ELSE call_credentials.locked_until
    END;

  RETURN QUERY SELECT false, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_user_pin_hash(p_user_id uuid, p_pin text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF p_pin IS NULL OR p_pin !~ '^\d{4}$' THEN
    RAISE EXCEPTION 'PIN must be exactly 4 digits';
  END IF;

  INSERT INTO public.call_credentials (user_id, pin_hash, failed_attempts, locked_until)
  VALUES (p_user_id, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), 0, NULL)
  ON CONFLICT (user_id) DO UPDATE
  SET
    pin_hash = EXCLUDED.pin_hash,
    failed_attempts = 0,
    locked_until = NULL;
END;
$$;

-- Lock down RPC execution strictly to service_role
REVOKE ALL ON FUNCTION public.verify_pin_login(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_pin_login(text) TO service_role;

REVOKE ALL ON FUNCTION public.set_user_pin_hash(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_pin_hash(uuid, text) TO service_role;
