ALTER TABLE artists
    ADD COLUMN photo_source text,
    ADD COLUMN photo_checked_at timestamptz;

UPDATE artists SET photo_source = 'manual' WHERE artwork_id IS NOT NULL;

CREATE INDEX artists_photo_pending ON artists (id)
    WHERE artwork_id IS NULL AND photo_checked_at IS NULL;
