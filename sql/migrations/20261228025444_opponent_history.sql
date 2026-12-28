-- Add per-opponent metadata to public.match_history so players can view
-- head-to-head records against specific signed-in friends (guests leave opponent_uid NULL).

ALTER TABLE public.match_history
  ADD COLUMN opponent_uid TEXT CHECK (opponent_uid IS NULL OR char_length(opponent_uid) <= 128),
  ADD COLUMN opponent_name TEXT NOT NULL DEFAULT '' CHECK (char_length(opponent_name) <= 40),
  ADD COLUMN opponent_avatar TEXT NOT NULL DEFAULT '🦊' CHECK (char_length(opponent_avatar) <= 16);

CREATE INDEX match_history_user_opponent_idx
  ON public.match_history (user_id, opponent_uid, played_at DESC);

GRANT INSERT (
  user_id,
  room_code,
  game_id,
  p0_name,
  p1_name,
  my_seat,
  winner_seat,
  is_tie,
  summary,
  opponent_uid,
  opponent_name,
  opponent_avatar
) ON public.match_history TO authenticated;
