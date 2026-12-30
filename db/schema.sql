CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS tower_floors(floor_id smallint primary key check(floor_id between 0 and 50), definition jsonb not null,policy_version int default 1);
CREATE TABLE IF NOT EXISTS projects(id uuid primary key,github_url text unique not null);
CREATE TABLE IF NOT EXISTS checkpoints(trace_id uuid primary key, project_id uuid references projects, revision int not null, state jsonb not null, created_at timestamptz default clock_timestamp());
CREATE TABLE IF NOT EXISTS floor_executions(id uuid primary key,trace_id uuid references checkpoints,floor_id smallint references tower_floors,status text not null, payload jsonb not null);
CREATE TABLE IF NOT EXISTS project_artifacts(id uuid primary key,project_id uuid references projects,source_floor_id smallint references tower_floors,version int not null,checksum_sha256 text not null,content_json jsonb not null,unique(project_id,source_floor_id,version));
CREATE TABLE IF NOT EXISTS swarm_proposals(id uuid primary key,trace_id uuid references checkpoints, status text not null, payload jsonb not null);
CREATE TABLE IF NOT EXISTS apex_decisions(id uuid primary key,trace_id uuid references checkpoints,status text not null,payload jsonb not null, approved_at timestamptz);
CREATE TABLE IF NOT EXISTS strategic_memory(id uuid primary key,project_id uuid references projects,summary text,impact_usd numeric default 0,embedding vector(1536));
CREATE TABLE IF NOT EXISTS revenue_events(external_tx_id text primary key, project_id uuid references projects,apex_decision_id uuid references apex_decisions,attributed_floor_id smallint references tower_floors,provider text,amount_cents bigint not null,currency char(3) default 'EUR',occurred_at timestamptz default now());
CREATE TABLE IF NOT EXISTS outbox_events(id uuid primary key,payload jsonb not null,created_at timestamptz default clock_timestamp(),published_at timestamptz);
CREATE INDEX IF NOT EXISTS pending ON outbox_events(created_at) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS imported_projects(
  id text primary key,
  repo text not null,
  branch text not null,
  commit_sha text not null,
  snapshot jsonb not null,
  updated_at timestamptz default clock_timestamp()
);
