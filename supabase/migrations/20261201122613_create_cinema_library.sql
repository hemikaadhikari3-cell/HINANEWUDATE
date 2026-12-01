/*
# Cinema resource library: favorites and saved presets

1. New Tables
- `cinema_favorites`: resources the user starred in the Cinema library
  - `id` (uuid, primary key)
  - `resource_id` (text, unique) - id of the transition, title style, look, effect stack or stock item
  - `kind` (text) - one of transition, title, look, stack, stock
  - `created_at` (timestamptz)
- `cinema_presets`: user-saved title designs and finishing stacks
  - `id` (uuid, primary key)
  - `kind` (text) - title or finish
  - `name` (text, 1-80 chars)
  - `data` (jsonb) - the saved settings
  - `created_at` (timestamptz)

2. Security
- RLS enabled on both tables.
- HINA has no sign-in, so the library is a single shared workspace: anon and authenticated
  roles may select, insert, update and delete. Grants are limited to those verbs.

3. Notes
1. Safe to re-run: tables use IF NOT EXISTS and policies are dropped before creation.
2. Check constraints bound `kind`, name length and data size.
*/

CREATE TABLE IF NOT EXISTS cinema_favorites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id text NOT NULL UNIQUE CHECK (char_length(resource_id) BETWEEN 1 AND 200),
  kind text NOT NULL CHECK (kind IN ('transition', 'title', 'look', 'stack', 'stock')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cinema_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('title', 'finish')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  data jsonb NOT NULL CHECK (pg_column_size(data) < 20000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cinema_presets_kind_idx ON cinema_presets (kind, created_at DESC);

ALTER TABLE cinema_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE cinema_presets ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON cinema_favorites TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON cinema_presets TO anon, authenticated;

DROP POLICY IF EXISTS "Shared workspace can read favorites" ON cinema_favorites;
CREATE POLICY "Shared workspace can read favorites" ON cinema_favorites FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Shared workspace can add favorites" ON cinema_favorites;
CREATE POLICY "Shared workspace can add favorites" ON cinema_favorites FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "Shared workspace can update favorites" ON cinema_favorites;
CREATE POLICY "Shared workspace can update favorites" ON cinema_favorites FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Shared workspace can remove favorites" ON cinema_favorites;
CREATE POLICY "Shared workspace can remove favorites" ON cinema_favorites FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Shared workspace can read presets" ON cinema_presets;
CREATE POLICY "Shared workspace can read presets" ON cinema_presets FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Shared workspace can add presets" ON cinema_presets;
CREATE POLICY "Shared workspace can add presets" ON cinema_presets FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "Shared workspace can update presets" ON cinema_presets;
CREATE POLICY "Shared workspace can update presets" ON cinema_presets FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Shared workspace can remove presets" ON cinema_presets;
CREATE POLICY "Shared workspace can remove presets" ON cinema_presets FOR DELETE TO anon, authenticated USING (true);
