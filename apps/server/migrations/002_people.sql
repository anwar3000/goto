-- People may ask for an account themselves. The first account is the owner's, who lets them in.
ALTER TABLE users
  ADD COLUMN status   text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'waiting', 'blocked')),
  ADD COLUMN is_admin boolean NOT NULL DEFAULT false;
UPDATE users SET is_admin = true WHERE id = (SELECT id FROM users ORDER BY created_at, id LIMIT 1);

CREATE TABLE server_settings (key text PRIMARY KEY, value text NOT NULL);
