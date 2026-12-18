-- 003_video_calling_support.sql
-- Extends call_history with call_type and current_mode for audio/video calls,
-- upgrades, and downgrades. Updates display names for Mr Oreo and Miss Pogo.

ALTER TABLE public.call_history
  ADD COLUMN IF NOT EXISTS call_type text NOT NULL DEFAULT 'audio'
    CHECK (call_type IN ('audio', 'video')),
  ADD COLUMN IF NOT EXISTS current_mode text NOT NULL DEFAULT 'audio'
    CHECK (current_mode IN ('audio', 'video'));

UPDATE public.call_users SET display_name = 'Mr Oreo' WHERE role = 'user_1';
UPDATE public.call_users SET display_name = 'Miss Pogo' WHERE role = 'user_2';
