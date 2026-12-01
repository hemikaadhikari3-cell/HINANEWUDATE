/*
# Canvas workflow run history

1. New Tables
- `canvas_runs`: one row per workflow execution
  - `id` (uuid, primary key)
  - `workflow` (text) name of the workflow that ran
  - `trigger` (text) manual or schedule
  - `status` (text) running, success, error, cancelled
  - `steps` (jsonb) per-node results: node id, label, status, output, error, duration
  - `started_at`, `finished_at` (timestamptz)
2. Security
- RLS enabled. No sign-in in this app, so anon + authenticated get select/insert/update/delete on shared history.
3. Notes
1. Index on started_at for newest-first listing.
*/

CREATE TABLE IF NOT EXISTS canvas_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow text NOT NULL DEFAULT 'Workflow',
  trigger text NOT NULL DEFAULT 'manual',
  status text NOT NULL DEFAULT 'running',
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS canvas_runs_started_idx ON canvas_runs (started_at DESC);

ALTER TABLE canvas_runs ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON canvas_runs TO anon, authenticated;

DROP POLICY IF EXISTS "select_canvas_runs" ON canvas_runs;
CREATE POLICY "select_canvas_runs" ON canvas_runs FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "insert_canvas_runs" ON canvas_runs;
CREATE POLICY "insert_canvas_runs" ON canvas_runs FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "update_canvas_runs" ON canvas_runs;
CREATE POLICY "update_canvas_runs" ON canvas_runs FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "delete_canvas_runs" ON canvas_runs;
CREATE POLICY "delete_canvas_runs" ON canvas_runs FOR DELETE TO anon, authenticated USING (true);
