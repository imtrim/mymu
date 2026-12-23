CREATE INDEX IF NOT EXISTS track_artists_artist_role_idx ON track_artists (artist_id, role);
CREATE INDEX IF NOT EXISTS track_genres_genre_idx ON track_genres (genre_id);
CREATE INDEX IF NOT EXISTS play_events_track_idx ON play_events (track_id);
CREATE INDEX IF NOT EXISTS tag_edits_user_created_idx ON tag_edits (user_id, created_at DESC);
