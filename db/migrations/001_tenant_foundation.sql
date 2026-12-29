-- Sprint 1 foundation, intentionally not auto-applied by the legacy server.
-- Run on an isolated fresh database after schema.sql. Existing data requires
-- explicit tenant ownership mapping; no rows are deleted or reassigned.
BEGIN;
LOCK TABLE projects, checkpoints, floor_executions, project_artifacts,
  swarm_proposals, apex_decisions, strategic_memory, revenue_events, outbox_events
  IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM projects) OR EXISTS (SELECT 1 FROM checkpoints)
 OR EXISTS (SELECT 1 FROM floor_executions) OR EXISTS (SELECT 1 FROM project_artifacts)
 OR EXISTS (SELECT 1 FROM swarm_proposals) OR EXISTS (SELECT 1 FROM apex_decisions)
 OR EXISTS (SELECT 1 FROM strategic_memory) OR EXISTS (SELECT 1 FROM revenue_events)
 OR EXISTS (SELECT 1 FROM outbox_events) THEN
   RAISE EXCEPTION 'TENANT_MIGRATION_REQUIRES_EXPLICIT_OWNERSHIP_MAPPING';
 END IF;
END $$;
CREATE TABLE tenants(id uuid PRIMARY KEY, name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120));
CREATE TABLE identities(id uuid PRIMARY KEY, issuer text NOT NULL, subject text NOT NULL, UNIQUE(issuer,subject));
CREATE TABLE memberships(tenant_id uuid NOT NULL REFERENCES tenants(id), identity_id uuid NOT NULL REFERENCES identities(id), role text NOT NULL CHECK(role IN ('owner','editor','viewer')), PRIMARY KEY(tenant_id,identity_id));
ALTER TABLE projects ADD COLUMN tenant_id uuid NOT NULL REFERENCES tenants(id), DROP CONSTRAINT projects_github_url_key, ADD UNIQUE(tenant_id,github_url), ADD UNIQUE(tenant_id,id);
ALTER TABLE checkpoints ADD COLUMN tenant_id uuid NOT NULL REFERENCES tenants(id), ALTER COLUMN project_id SET NOT NULL, ADD UNIQUE(tenant_id,trace_id), ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE floor_executions ADD COLUMN tenant_id uuid NOT NULL REFERENCES tenants(id), ALTER COLUMN trace_id SET NOT NULL, ADD FOREIGN KEY(tenant_id,trace_id) REFERENCES checkpoints(tenant_id,trace_id);
ALTER TABLE project_artifacts ADD COLUMN tenant_id uuid NOT NULL REFERENCES tenants(id), ALTER COLUMN project_id SET NOT NULL, ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE swarm_proposals ADD COLUMN tenant_id uuid NOT NULL REFERENCES tenants(id), ALTER COLUMN trace_id SET NOT NULL, ADD FOREIGN KEY(tenant_id,trace_id) REFERENCES checkpoints(tenant_id,trace_id);
ALTER TABLE apex_decisions ADD COLUMN tenant_id uuid NOT NULL REFERENCES tenants(id), ALTER COLUMN trace_id SET NOT NULL, ADD UNIQUE(tenant_id,id), ADD FOREIGN KEY(tenant_id,trace_id) REFERENCES checkpoints(tenant_id,trace_id);
ALTER TABLE strategic_memory ADD COLUMN tenant_id uuid NOT NULL REFERENCES tenants(id), ALTER COLUMN project_id SET NOT NULL, ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE revenue_events ADD COLUMN tenant_id uuid NOT NULL REFERENCES tenants(id), ALTER COLUMN project_id SET NOT NULL, ALTER COLUMN apex_decision_id SET NOT NULL, DROP CONSTRAINT revenue_events_pkey, ADD PRIMARY KEY(tenant_id,external_tx_id), ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id), ADD FOREIGN KEY(tenant_id,apex_decision_id) REFERENCES apex_decisions(tenant_id,id);
ALTER TABLE outbox_events ADD COLUMN tenant_id uuid NOT NULL REFERENCES tenants(id), ADD COLUMN trace_id uuid NOT NULL, ADD FOREIGN KEY(tenant_id,trace_id) REFERENCES checkpoints(tenant_id,trace_id);
CREATE TABLE chats(tenant_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, PRIMARY KEY(tenant_id,id), FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id));
CREATE TABLE chat_messages(tenant_id uuid NOT NULL, chat_id uuid NOT NULL, id uuid NOT NULL, speaker text NOT NULL CHECK(speaker IN ('user','assistant','system')), body text NOT NULL CHECK(length(body) <= 16000), created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(tenant_id,id), FOREIGN KEY(tenant_id,chat_id) REFERENCES chats(tenant_id,id));
-- Runtime role must be non-owner, non-superuser and NOBYPASSRLS. Scope is set
-- transaction-locally by the authenticated application, never by client SQL.
-- Unset or reset scope fails closed. Role assignment/grants are provisioning work.
DO $$ DECLARE tbl text; BEGIN
  FOREACH tbl IN ARRAY ARRAY['memberships','projects','checkpoints','floor_executions','project_artifacts','swarm_proposals','apex_decisions','strategic_memory','revenue_events','outbox_events','chats','chat_messages'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',tbl);
    EXECUTE format('CREATE POLICY tenant_scope ON %I USING (tenant_id::text = nullif(current_setting(''nexus.tenant_id'',true),'''')) WITH CHECK (tenant_id::text = nullif(current_setting(''nexus.tenant_id'',true),''''))',tbl);
  END LOOP;
END $$;
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON tenants USING(id::text = nullif(current_setting('nexus.tenant_id',true),'')) WITH CHECK(id::text = nullif(current_setting('nexus.tenant_id',true),''));
ALTER TABLE identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE identities FORCE ROW LEVEL SECURITY;
CREATE POLICY own_identity ON identities FOR SELECT USING(
 issuer = nullif(current_setting('nexus.identity_issuer',true),'')
 AND subject = nullif(current_setting('nexus.identity_subject',true),'')
);
-- Identity provisioning and membership administration are separate privileged
-- operations. The runtime can look up only the authenticated membership.
DROP POLICY tenant_scope ON memberships;
CREATE POLICY current_membership ON memberships FOR SELECT USING(
 tenant_id::text = nullif(current_setting('nexus.tenant_id',true),'')
 AND identity_id::text = nullif(current_setting('nexus.identity_id',true),'')
);
COMMIT;
