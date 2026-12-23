DROP TABLE IF EXISTS jobs;
DROP TABLE IF EXISTS worker_heartbeats;

CREATE TABLE track_renditions (
    track_id uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    preset text NOT NULL,
    status text NOT NULL DEFAULT 'queued',
    source_etag text NOT NULL,
    size bigint,
    error text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (track_id, preset)
);

CREATE INDEX track_renditions_status_idx ON track_renditions (status, updated_at);
