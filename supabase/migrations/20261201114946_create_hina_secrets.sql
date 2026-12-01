/*
# Server-only secret store for HINA

1. New Tables
- `hina_secrets`
  - `name` (text, primary key) - secret name, e.g. XKIRO_API_KEY
  - `value` (text, not null) - secret value
  - `updated_at` (timestamptz)

2. Security
- RLS enabled with NO policies: anon and authenticated users can never read or write it.
- Privileges revoked from anon and authenticated; only service_role (used by the hina-agent
  edge function on the server) can SELECT.

3. Notes
- No values are stored by this migration; the value is inserted separately so it never
  appears in project files.
*/

CREATE TABLE IF NOT EXISTS hina_secrets (
  name text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE hina_secrets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON hina_secrets FROM anon, authenticated;
GRANT SELECT ON hina_secrets TO service_role;