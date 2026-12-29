import pg from "pg";
import { inTenant, type TenantRole } from "./tenantScope.ts";
import type { VerifiedIdentity } from "./oidc.ts";
import type { Run } from "../../../packages/floor-engine/src/engine.ts";

export type Query = (sql: string, ...args: unknown[]) => Promise<any[]>;

export interface TenantClient {
  query(sql: string, args?: unknown[]): Promise<{ rows: Record<string, any>[] }>;
  release(): void;
}
export interface TenantPool {
  connect(): Promise<TenantClient>;
}

export function tenantPool(connectionString: string): TenantPool {
  if (!/^postgres(ql)?:\/\//.test(connectionString)) throw Error("DATABASE_URL_INVALID");
  return new pg.Pool({ connectionString, max: 4 }) as unknown as TenantPool;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Tenant mode is single-tenant per deployment: the operator names the tenant,
 * and every request must still prove a membership in it. RLS then filters all
 * rows, so a wrong tenant id yields an empty result instead of foreign data.
 */
export function requireTenantId(env: NodeJS.ProcessEnv = process.env) {
  const value = (env.NEXUS_TENANT_ID ?? "").trim();
  if (!uuid.test(value)) throw Error("NEXUS_TENANT_ID_INVALID");
  return value.toLowerCase();
}

export function requireDatabaseUrl(env: NodeJS.ProcessEnv = process.env) {
  const value = (env.DATABASE_URL ?? "").trim();
  if (!/^postgres(ql)?:\/\//.test(value)) throw Error("DATABASE_URL_INVALID");
  return value;
}

/** Reads need viewer, everything that can change data needs editor. */
export function minimumRole(method: string): TenantRole {
  return method === "GET" || method === "HEAD" ? "viewer" : "editor";
}

export class TenantRuntime {
  pool: TenantPool;
  identity: VerifiedIdentity;
  tenantId: string;
  minimum: TenantRole;
  constructor(
    pool: TenantPool,
    identity: VerifiedIdentity,
    tenantId: string,
    minimum: TenantRole = "viewer",
  ) {
    if (!uuid.test(tenantId)) throw Error("NEXUS_TENANT_ID_INVALID");
    this.pool = pool;
    this.identity = identity;
    this.tenantId = tenantId;
    this.minimum = minimum;
  }
  /**
   * Every statement runs in its own exclusive transaction with the verified
   * scope, because RLS settings are transaction-local. An unscoped or foreign
   * write therefore fails instead of leaking into another tenant.
   */
  query: Query = async (sql, ...args) => {
    if (typeof sql !== "string" || !sql.trim()) throw Error("SQL_UNGUELTIG");
    const client = await this.pool.connect();
    try {
      return await inTenant(
        client as never,
        this.identity,
        this.tenantId,
        this.minimum,
        async () => (await client.query(sql, args)).rows,
      );
    } finally {
      client.release();
    }
  };

  /** The tenant's own newest checkpoint; other tenants' rows are invisible. */
  async currentRun(): Promise<Run | undefined> {
    const rows = await this.query(
      "select state from checkpoints order by created_at desc limit 1",
    );
    return rows[0]?.state as Run | undefined;
  }

  async latestProjectId() {
    const rows = await this.query(
      "select id from projects order by id limit 1",
    );
    return (rows[0]?.id ?? null) as string | null;
  }
}
