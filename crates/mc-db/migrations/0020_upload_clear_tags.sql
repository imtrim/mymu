-- Tags to wipe from an uploaded file before the MusicBrainz lookup, so
-- wrong ones from wherever the file came from get replaced.
ALTER TABLE uploads ADD COLUMN clear_tags text[] NOT NULL DEFAULT '{}';
