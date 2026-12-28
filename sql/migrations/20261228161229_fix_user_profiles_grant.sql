-- Allow authenticated users to include updated_at when inserting/upserting
-- their own row in public.user_profiles (matches saveCloudProfile() payload).
-- Existing UPDATE grant already covers display_name, avatar, palette,
-- theme_mode, favorites, and updated_at; RLS policies remain unchanged.

GRANT INSERT (
  user_id,
  display_name,
  avatar,
  palette,
  theme_mode,
  favorites,
  updated_at
) ON public.user_profiles TO authenticated;
