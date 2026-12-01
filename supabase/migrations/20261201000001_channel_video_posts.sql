-- ============================================================================
-- Feature videos (VSLs) in the Telegram channel rotation (Gordon, 1 Dec 2026).
--
-- visual_library.media_type marks a row as a feature video; its image_url
-- then holds the .mp4 (the 4:5 cut from the public `vsl` bucket). The
-- rotation copies a video visual into channel_posts.video_url instead of
-- image_url, and the dispatcher sends it with sendVideo.
--
-- Additive and idempotent: existing rows default to 'image', and nothing
-- reads video_url until the matching code deploys.
-- ============================================================================

alter table public.channel_posts
  add column if not exists video_url text;

alter table public.visual_library
  add column if not exists media_type text not null default 'image';

alter table public.visual_library
  drop constraint if exists visual_library_media_type_check;

alter table public.visual_library
  add constraint visual_library_media_type_check
  check (media_type in ('image', 'video'));
