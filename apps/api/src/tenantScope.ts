import type {VerifiedIdentity} from './oidc.ts';

export type TenantRole='viewer'|'editor'|'owner';
export type Scope=Readonly<{tenantId:string;identityId:string;role:TenantRole}>;
type Row=Record<string,unknown>;
// The caller must exclusively own this DB session for the entire transaction
// (e.g. pool.connect(); finally release). Never pass a shared pool.query.
export type ScopedClient={query(sql:string,args?:any[]):Promise<{rows:Row[]}>};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rank={viewer:1,editor:2,owner:3};
const denied=()=>Error('TENANT_ACCESS_DENIED');
export async function inTenant<T>(client:ScopedClient,identity:VerifiedIdentity,tenantId:string,minimum:TenantRole,work:(scope:Scope)=>Promise<T>):Promise<T>{
 if(!uuid.test(tenantId)||!identity?.issuer||!identity?.subject||!Object.hasOwn(rank,minimum))throw denied();
 await client.query('BEGIN');
 try{
  const [role]= (await client.query('select rolsuper,rolbypassrls from pg_roles where rolname=current_user')).rows;
  if(!role||role.rolsuper!==false||role.rolbypassrls!==false)throw Error('UNSAFE_DB_RUNTIME_ROLE');
  // Clear stale session values before looking up identity; all settings remain
  // transaction-local. The issuer and subject come exclusively from OIDC verification.
  await client.query("select set_config('nexus.tenant_id','',true),set_config('nexus.identity_id','',true),set_config('nexus.identity_issuer',$1,true),set_config('nexus.identity_subject',$2,true)",[identity.issuer,identity.subject]);
  const ids=(await client.query('select id from identities where issuer=$1 and subject=$2',[identity.issuer,identity.subject])).rows;
  if(ids.length!==1||typeof ids[0].id!=='string'||!uuid.test(ids[0].id))throw denied();
  const identityId=ids[0].id;
  await client.query("select set_config('nexus.tenant_id',$1,true),set_config('nexus.identity_id',$2,true)",[tenantId.toLowerCase(),identityId]);
  const membership=(await client.query('select role from memberships where tenant_id=$1 and identity_id=$2',[tenantId,identityId])).rows;
  const actual=membership[0]?.role;
  if(membership.length!==1||typeof actual!=='string'||!Object.hasOwn(rank,actual)||rank[actual as TenantRole]<rank[minimum])throw denied();
  const result=await work(Object.freeze({tenantId:tenantId.toLowerCase(),identityId,role:actual as TenantRole}));
  await client.query('COMMIT');return result;
 }catch(e){await client.query('ROLLBACK');throw e;}
}
