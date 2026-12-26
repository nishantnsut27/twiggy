CREATE TABLE group_links (
  owner uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  invite uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '30 minutes'
);
