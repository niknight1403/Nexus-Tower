-- Sprint 2-10 tables. Applied after schema.sql by the local server; the tenant
-- variant in db/migrations/002_sprints_tenant.sql is never applied automatically.
CREATE TABLE IF NOT EXISTS deep_agent_sessions(
  id uuid primary key,
  project_id uuid not null references projects(id),
  goal text not null default '',
  commit text not null default '',
  state jsonb not null,
  created_at timestamptz default clock_timestamp()
);
CREATE INDEX IF NOT EXISTS deep_agent_sessions_project ON deep_agent_sessions(project_id, created_at);

CREATE TABLE IF NOT EXISTS integrations(
  id uuid primary key,
  project_id uuid not null references projects(id),
  kind text not null check(kind in ('github','webhook','stripe','digistore24','mail','generic')),
  name text not null check(length(name) between 1 and 60),
  endpoint text not null default '',
  secret_sha256 text not null check(secret_sha256 ~ '^[a-f0-9]{64}$'),
  scopes jsonb not null default '[]'::jsonb,
  status text not null check(status in ('ACTIVE','PAUSED','REVOKED')),
  created_at timestamptz default clock_timestamp(),
  last_event_at timestamptz
);

CREATE TABLE IF NOT EXISTS integration_events(
  id uuid primary key,
  integration_id uuid not null references integrations(id),
  digest text not null,
  signature_valid boolean not null,
  status text not null check(status in ('ACCEPTED','REJECTED','DUPLICATE')),
  received_at timestamptz not null,
  unique(integration_id, digest)
);

CREATE TABLE IF NOT EXISTS swarm_runs(
  id uuid primary key,
  project_id uuid not null references projects(id),
  brief text not null default '',
  commit text not null default '',
  state jsonb not null,
  created_at timestamptz default clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mesh_executions(
  id uuid primary key,
  plan_id text not null,
  route text,
  status text not null check(status in ('COMPLETED','BLOCKED')),
  digest text not null,
  created_at timestamptz default clock_timestamp()
);

CREATE TABLE IF NOT EXISTS engineering_jobs(
  id uuid primary key,
  project_id uuid not null references projects(id),
  brief text not null default '',
  commit text not null default '',
  state jsonb not null,
  created_at timestamptz default clock_timestamp()
);

CREATE TABLE IF NOT EXISTS loop_records(
  id uuid primary key,
  job_id text not null,
  state jsonb not null,
  created_at timestamptz default clock_timestamp()
);

CREATE TABLE IF NOT EXISTS build_jobs(
  id uuid primary key,
  project_id uuid not null references projects(id),
  commit text not null default '',
  status text not null,
  state jsonb not null,
  created_at timestamptz default clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mobile_builds(
  id uuid primary key,
  project_id uuid not null references projects(id),
  package text not null,
  version_code integer not null,
  status text not null,
  state jsonb not null,
  created_at timestamptz default clock_timestamp()
);

CREATE TABLE IF NOT EXISTS releases(
  id uuid primary key,
  project_id uuid not null references projects(id),
  version text not null,
  commit text not null default '',
  gate text not null check(gate in ('OPEN','LOCKED','APPROVED')),
  state jsonb not null,
  created_at timestamptz default clock_timestamp()
);

-- Password accounts for the local server. Only the scrypt hash is stored.
-- The table is deliberately global: a login happens before any tenant scope
-- exists, and it carries no tenant data.
CREATE TABLE IF NOT EXISTS admin_accounts(
  id uuid primary key,
  email text not null unique check(length(email) between 5 and 200),
  password_hash text not null,
  role text not null default 'owner' check(role in ('owner','editor','viewer')),
  disabled boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
