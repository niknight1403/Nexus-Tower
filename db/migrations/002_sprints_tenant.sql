-- Sprint 2-10 tenant foundation. Intentionally never applied automatically.
-- Run after schema.sql and db/migrations/001_tenant_foundation.sql on an isolated
-- database. Existing sprint rows require explicit ownership mapping; nothing is
-- deleted, reassigned or guessed.
--
-- tenant_id defaults to the transaction-local nexus.tenant_id set by
-- tenantRuntime/inTenant. Outside such a transaction the default is NULL and the
-- NOT NULL constraint rejects the insert, so an unscoped write cannot happen.
BEGIN;
LOCK TABLE deep_agent_sessions, integrations, integration_events, swarm_runs,
  mesh_executions, engineering_jobs, loop_records, build_jobs, mobile_builds,
  releases IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM deep_agent_sessions) OR EXISTS (SELECT 1 FROM integrations)
 OR EXISTS (SELECT 1 FROM integration_events) OR EXISTS (SELECT 1 FROM swarm_runs)
 OR EXISTS (SELECT 1 FROM mesh_executions) OR EXISTS (SELECT 1 FROM engineering_jobs)
 OR EXISTS (SELECT 1 FROM loop_records) OR EXISTS (SELECT 1 FROM build_jobs)
 OR EXISTS (SELECT 1 FROM mobile_builds) OR EXISTS (SELECT 1 FROM releases) THEN
   RAISE EXCEPTION 'SPRINT_MIGRATION_REQUIRES_EXPLICIT_OWNERSHIP_MAPPING';
 END IF;
END $$;

ALTER TABLE deep_agent_sessions ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id), ADD UNIQUE(tenant_id,id), ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE integrations ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id), ADD UNIQUE(tenant_id,id), ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE swarm_runs ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id), ADD UNIQUE(tenant_id,id), ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE engineering_jobs ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id), ADD UNIQUE(tenant_id,id), ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE build_jobs ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id), ADD UNIQUE(tenant_id,id), ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE mobile_builds ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id), ADD UNIQUE(tenant_id,id), ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE releases ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id), ADD UNIQUE(tenant_id,id), ADD FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id);
ALTER TABLE integration_events ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id), ADD FOREIGN KEY(tenant_id,integration_id) REFERENCES integrations(tenant_id,id);
ALTER TABLE mesh_executions ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id);
ALTER TABLE loop_records ADD COLUMN tenant_id uuid NOT NULL DEFAULT nullif(current_setting('nexus.tenant_id', true),'')::uuid REFERENCES tenants(id);

ALTER TABLE deep_agent_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE swarm_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE mesh_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE engineering_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE loop_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE build_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE mobile_builds ENABLE ROW LEVEL SECURITY;
ALTER TABLE releases ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON deep_agent_sessions USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
CREATE POLICY tenant_isolation ON integrations USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
CREATE POLICY tenant_isolation ON integration_events USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
CREATE POLICY tenant_isolation ON swarm_runs USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
CREATE POLICY tenant_isolation ON mesh_executions USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
CREATE POLICY tenant_isolation ON engineering_jobs USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
CREATE POLICY tenant_isolation ON loop_records USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
CREATE POLICY tenant_isolation ON build_jobs USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
CREATE POLICY tenant_isolation ON mobile_builds USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
CREATE POLICY tenant_isolation ON releases USING (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('nexus.tenant_id', true),'')::uuid);
-- admin_accounts stays global and outside RLS on purpose: it stores only scrypt
-- hashes, carries no tenant data, and must be readable before a scope exists.
COMMIT;
