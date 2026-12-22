CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  password_hash text,
  CHECK ((email IS NULL) = (password_hash IS NULL)),
  CHECK (email = lower(email))
);

CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  city text NOT NULL,
  diet text NOT NULL CHECK (diet IN ('veg', 'eggetarian', 'jain', 'nonveg')),
  allergens text[] NOT NULL DEFAULT '{}',
  budget integer CHECK (budget >= 0),
  address text,
  lat double precision CHECK (lat BETWEEN -90 AND 90),
  lng double precision CHECK (lng BETWEEN -180 AND 180),
  cart_version bigint NOT NULL DEFAULT 0 CHECK (cart_version >= 0),
  CHECK ((lat IS NULL) = (lng IS NULL))
);

CREATE TABLE bearer_credentials (
  token_digest bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '24 hours')
);

CREATE TABLE cart_items (
  user_id uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE checkout_previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  cart_version bigint NOT NULL,
  items jsonb NOT NULL,
  total bigint NOT NULL CHECK (total >= 0),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '5 minutes'),
  high_total_approved_at timestamptz,
  consumed_at timestamptz,
  UNIQUE (user_id, id)
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(user_id),
  confirmation_id uuid NOT NULL UNIQUE,
  total bigint NOT NULL CHECK (total >= 0),
  address text,
  city text NOT NULL,
  status text NOT NULL DEFAULT 'PLACED'
    CHECK (status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
  placed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelled_at timestamptz,
  FOREIGN KEY (user_id, confirmation_id) REFERENCES checkout_previews(user_id, id),
  CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
);

CREATE TABLE order_items (
  order_id uuid NOT NULL REFERENCES orders(id),
  dish_id text NOT NULL,
  dish_name text NOT NULL,
  restaurant_id text NOT NULL,
  restaurant_name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price integer NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (order_id, dish_id)
);
