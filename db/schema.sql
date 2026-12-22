-- Safe to run more than once: every statement skips objects that already exist.

-- When the current quota month began. Quotas follow the calendar month in India.
CREATE OR REPLACE FUNCTION quota_month_start() RETURNS timestamptz
LANGUAGE sql VOLATILE AS $$
  SELECT date_trunc('month', clock_timestamp() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
$$;

CREATE TABLE IF NOT EXISTS services (
  id              integer PRIMARY KEY,
  name            text NOT NULL UNIQUE,
  -- Position of the last provider picked from this service's rotation.
  rotation_cursor integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS providers (
  id                  integer PRIMARY KEY,
  name                text NOT NULL UNIQUE,
  email               text NOT NULL,
  is_active           boolean NOT NULL DEFAULT true,
  monthly_quota       integer NOT NULL DEFAULT 10 CHECK (monthly_quota >= 0),
  -- Leads received since quota_reset_at. If that is before this month began, the count is out of date and means 0.
  quota_used          integer NOT NULL DEFAULT 0,
  quota_reset_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  subscription_status text NOT NULL DEFAULT 'none' CHECK (subscription_status IN ('none', 'active')),
  subscribed_at       timestamptz,
  CONSTRAINT quota_never_exceeded CHECK (quota_used BETWEEN 0 AND monthly_quota)
);

-- Replaced by quota_reset_at.
ALTER TABLE providers DROP COLUMN IF EXISTS quota_period;
DROP FUNCTION IF EXISTS current_quota_period();

CREATE TABLE IF NOT EXISTS provider_services (
  provider_id integer NOT NULL REFERENCES providers(id),
  service_id  integer NOT NULL REFERENCES services(id),
  PRIMARY KEY (provider_id, service_id)
);

-- Who gets the leads of each service. Mandatory providers get every lead;
-- rotating providers take turns in order of position.
CREATE TABLE IF NOT EXISTS allocation_rules (
  service_id  integer NOT NULL REFERENCES services(id),
  provider_id integer NOT NULL REFERENCES providers(id),
  kind        text NOT NULL CHECK (kind IN ('mandatory', 'rotating')),
  position    integer NOT NULL,
  PRIMARY KEY (service_id, provider_id),
  UNIQUE (service_id, kind, position),
  FOREIGN KEY (provider_id, service_id) REFERENCES provider_services (provider_id, service_id)
);

CREATE TABLE IF NOT EXISTS leads (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_name  text NOT NULL,
  mobile         text NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  city           text NOT NULL,
  service_id     integer NOT NULL REFERENCES services(id),
  description    text NOT NULL,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'assigned')),
  pending_reason text,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT one_enquiry_per_mobile_and_service UNIQUE (mobile, service_id)
);
CREATE INDEX IF NOT EXISTS leads_pending ON leads (id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS lead_assignments (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lead_id     integer NOT NULL REFERENCES leads(id),
  provider_id integer NOT NULL REFERENCES providers(id),
  slot        integer NOT NULL CHECK (slot BETWEEN 1 AND 3),
  assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (lead_id, provider_id),
  UNIQUE (lead_id, slot)
);
CREATE INDEX IF NOT EXISTS assignments_by_provider ON lead_assignments (provider_id, id DESC);

-- One notification per assignment, saved in the same transaction as the assignment.
CREATE TABLE IF NOT EXISTS notifications (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id integer NOT NULL UNIQUE REFERENCES lead_assignments(id),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts      integer NOT NULL DEFAULT 0,
  last_error    text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_unsent ON notifications (id) WHERE status <> 'sent';

CREATE TABLE IF NOT EXISTS payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id  integer NOT NULL REFERENCES providers(id),
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
-- A provider can have only one payment waiting at a time.
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_payment_per_provider
  ON payments (provider_id) WHERE status = 'pending';

-- History of every genuine gateway event. The primary key is what stops
-- an event from being processed twice.
CREATE TABLE IF NOT EXISTS payment_events (
  event_id        text PRIMARY KEY,
  payment_id      uuid NOT NULL REFERENCES payments(id),
  type            text NOT NULL,
  outcome         text NOT NULL,
  payload         jsonb NOT NULL,
  duplicate_count integer NOT NULL DEFAULT 0,
  received_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_settings (
  id                 boolean PRIMARY KEY DEFAULT true CHECK (id),
  fail_notifications boolean NOT NULL DEFAULT false
);

-- Wrong passwords on /test-tools, used to slow down guessing.
CREATE TABLE IF NOT EXISTS login_failures (
  ip        text NOT NULL,
  failed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_failures_by_ip ON login_failures (ip, failed_at);

-- Checked at COMMIT: an assigned lead has exactly 3 providers, a pending one has none.
CREATE OR REPLACE FUNCTION check_lead_is_complete() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target_id   integer;
  lead_status text;
  total       integer;
BEGIN
  IF TG_TABLE_NAME = 'leads' THEN
    target_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target_id := OLD.lead_id;
  ELSE
    target_id := NEW.lead_id;
  END IF;

  SELECT status INTO lead_status FROM leads WHERE id = target_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT count(*) INTO total FROM lead_assignments WHERE lead_id = target_id;

  IF (lead_status = 'assigned' AND total <> 3) OR (lead_status = 'pending' AND total <> 0) THEN
    RAISE EXCEPTION 'Lead % is % but has % assignments', target_id, lead_status, total
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS lead_is_complete ON leads;
CREATE CONSTRAINT TRIGGER lead_is_complete
  AFTER INSERT OR UPDATE ON leads
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_lead_is_complete();

DROP TRIGGER IF EXISTS assignments_are_complete ON lead_assignments;
CREATE CONSTRAINT TRIGGER assignments_are_complete
  AFTER INSERT OR UPDATE OR DELETE ON lead_assignments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_lead_is_complete();
