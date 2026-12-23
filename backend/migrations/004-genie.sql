CREATE TABLE genie_conversations (
  user_id uuid PRIMARY KEY REFERENCES profiles(user_id) ON DELETE CASCADE,
  pending_checkout jsonb,
  last_order_id uuid REFERENCES orders(id),
  active_turn uuid,
  active_until timestamptz
);

CREATE TABLE genie_turns (
  user_id uuid NOT NULL REFERENCES genie_conversations(user_id) ON DELETE CASCADE,
  id uuid NOT NULL,
  position bigint GENERATED ALWAYS AS IDENTITY,
  message text NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'completed', 'stopped', 'failed')),
  steps jsonb NOT NULL DEFAULT '[]',
  metrics jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, id)
);

CREATE INDEX genie_turns_order_idx ON genie_turns (user_id, position);
