-- People credited on a track besides its performers: producers, mixers,
-- engineers, arrangers and remixers, read from the file's tags.
CREATE TABLE track_credits (
    track_id uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    artist_id uuid NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
    role text NOT NULL,
    position integer NOT NULL DEFAULT 0,
    PRIMARY KEY (track_id, role, artist_id)
);

CREATE INDEX track_credits_artist_idx ON track_credits (artist_id, role);
