CREATE SCHEMA IF NOT EXISTS rookie_competition;
REVOKE ALL ON SCHEMA rookie_competition FROM PUBLIC;
CREATE TABLE IF NOT EXISTS rookie_competition.identities(
 id text PRIMARY KEY, role text NOT NULL CHECK(role IN ('organizer','reviewer','referee','participant')),
 token_hash text NOT NULL UNIQUE, enabled boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS rookie_competition.events(
 id uuid PRIMARY KEY, state jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS rookie_competition.actions(
 id uuid PRIMARY KEY, actor text NOT NULL REFERENCES rookie_competition.identities(id),payload_hash text NOT NULL,
 event_id uuid REFERENCES rookie_competition.events(id), previous_revision int NOT NULL, new_revision int NOT NULL,
 kind text NOT NULL, reason text, effect jsonb NOT NULL, happened_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE IF NOT EXISTS rookie_competition.outcomes(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, event_id uuid NOT NULL REFERENCES rookie_competition.events(id),
 pairing text NOT NULL, ladder text NOT NULL,a text NOT NULL,b text NOT NULL,winner text NOT NULL,active boolean NOT NULL,
 room_id uuid,result_revision int NOT NULL,UNIQUE(event_id,pairing));
CREATE UNIQUE INDEX IF NOT EXISTS one_featured_queue ON rookie_competition.events((state->>'mode'))
 WHERE state->>'mode'='queue' AND state->>'status'='open';
