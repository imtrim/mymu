-- Small previews made by the worker, so lists and suggestions do not load
-- full covers. An empty row marks an image that could not be decoded.
CREATE TABLE artwork_thumbs (
    artwork_id uuid NOT NULL REFERENCES artworks(id) ON DELETE CASCADE,
    size integer NOT NULL,
    mime text NOT NULL,
    data bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (artwork_id, size)
);
