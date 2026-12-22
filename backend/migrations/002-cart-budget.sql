ALTER TABLE profiles ADD COLUMN order_budget integer CHECK (order_budget >= 0);
