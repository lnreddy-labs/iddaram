-- Iddaram Cloud SQL schema (Firebase SQL Connect)
-- Stores per-user profile preferences and synced head-to-head match history.

CREATE TABLE public.user_profiles (
  user_id TEXT PRIMARY KEY DEFAULT auth.uid(),
  display_name TEXT NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 40),
  avatar TEXT NOT NULL DEFAULT '🦊' CHECK (char_length(avatar) <= 16),
  palette TEXT NOT NULL DEFAULT 'coral-teal' CHECK (char_length(palette) <= 32),
  theme_mode TEXT NOT NULL DEFAULT 'light' CHECK (theme_mode IN ('light', 'dark')),
  favorites JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

GRANT SELECT, DELETE ON public.user_profiles TO authenticated;
GRANT INSERT (user_id, display_name, avatar, palette, theme_mode, favorites),
      UPDATE (display_name, avatar, palette, theme_mode, favorites, updated_at)
  ON public.user_profiles TO authenticated;

CREATE POLICY user_profiles_select
  ON public.user_profiles
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY user_profiles_insert
  ON public.user_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY user_profiles_update
  ON public.user_profiles
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY user_profiles_delete
  ON public.user_profiles
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE TABLE public.match_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT auth.uid(),
  room_code TEXT NOT NULL DEFAULT '' CHECK (char_length(room_code) <= 12),
  game_id TEXT NOT NULL CHECK (char_length(game_id) BETWEEN 1 AND 40),
  p0_name TEXT NOT NULL CHECK (char_length(p0_name) BETWEEN 1 AND 40),
  p1_name TEXT NOT NULL CHECK (char_length(p1_name) BETWEEN 1 AND 40),
  my_seat SMALLINT CHECK (my_seat IS NULL OR my_seat IN (0, 1)),
  winner_seat SMALLINT CHECK (winner_seat IS NULL OR winner_seat IN (0, 1)),
  is_tie BOOLEAN NOT NULL DEFAULT FALSE,
  summary TEXT NOT NULL DEFAULT '' CHECK (char_length(summary) <= 200),
  played_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX match_history_user_played_idx
  ON public.match_history (user_id, played_at DESC);

ALTER TABLE public.match_history ENABLE ROW LEVEL SECURITY;

GRANT SELECT, DELETE ON public.match_history TO authenticated;
GRANT INSERT (user_id, room_code, game_id, p0_name, p1_name, my_seat, winner_seat, is_tie, summary)
  ON public.match_history TO authenticated;

CREATE POLICY match_history_select
  ON public.match_history
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY match_history_insert
  ON public.match_history
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY match_history_delete
  ON public.match_history
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);
