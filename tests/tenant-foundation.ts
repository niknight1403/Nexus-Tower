import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {vector} from '@electric-sql/pglite-pgvector';
const base=readFileSync('db/schema.sql','utf8');
const migration=readFileSync('db/migrations/001_tenant_foundation.sql','utf8');
const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222';
const pa='33333333-3333-4333-8333-333333333333', pb='44444444-4444-4444-8444-444444444444';
const chat='55555555-5555-4555-8555-555555555555';
const url='https://github.com/demo/repo';
async function fresh(){const db=new PGlite({extensions:{vector}});await db.exec(base);return db;}
test('Sprint 1: migration refuses existing data and retains original row and schema',async()=>{
 const db=await fresh();try{
  await db.query('insert into projects(id,github_url) values($1,$2)',[pa,url]);
  await assert.rejects(db.exec(migration),/TENANT_MIGRATION_REQUIRES_EXPLICIT_OWNERSHIP_MAPPING/);
  await db.exec('rollback');
  assert.deepEqual((await db.query('select id,github_url from projects')).rows,[{id:pa,github_url:url}]);
  assert.equal((await db.query("select column_name from information_schema.columns where table_name='projects' and column_name='tenant_id'")).rows.length,0);
 }finally{await db.close();}
});
test('Sprint 1: real embedded PostgreSQL RLS denies unscoped reads, cross-tenant writes and references',async()=>{
 const db=await fresh();try{
  await db.exec(migration);
  // PGlite administrative seed; use a different unprivileged runtime role below.
  await db.query('insert into tenants values($1,$2),($3,$4)',[a,'A',b,'B']);
  await db.query('insert into projects(id,github_url,tenant_id) values($1,$2,$3),($4,$2,$5)',[pa,url,a,pb,b]);
  await db.query('insert into chats(tenant_id,project_id,id) values($1,$2,$3)',[a,pa,chat]);
  await db.exec('create role nexus_test_runtime nologin nosuperuser nobypassrls; grant usage on schema public to nexus_test_runtime; grant select,insert,update,delete on projects,chats,chat_messages to nexus_test_runtime; set role nexus_test_runtime');
  assert.equal((await db.query('select * from projects')).rows.length,0);
  await db.exec('begin');
  await db.query("select set_config('nexus.tenant_id',$1,true)",[a]);
  assert.deepEqual((await db.query('select id from projects')).rows,[{id:pa}]);
  assert.deepEqual((await db.query('select id from chats')).rows,[{id:chat}]);
  assert.equal((await db.query('update projects set github_url=$1 where id=$2 returning id',['https://github.com/demo/other',pb])).rows.length,0);
  await db.exec('savepoint cross_write');
  await assert.rejects(db.query('insert into projects(id,github_url,tenant_id) values(gen_random_uuid(),$1,$2)',['https://github.com/demo/new',b]),/row-level security/);
  await db.exec('rollback to cross_write; savepoint cross_fk');
  await assert.rejects(db.query('insert into chats(tenant_id,project_id,id) values($1,$2,gen_random_uuid())',[a,pb]),/foreign key/);
  await db.exec('rollback to cross_fk; commit');
  assert.equal((await db.query('select * from projects')).rows.length,0);
  await db.exec('begin'); await db.query("select set_config('nexus.tenant_id',$1,true)",[b]);
  assert.deepEqual((await db.query('select id from projects')).rows,[{id:pb}]);
  assert.equal((await db.query('select * from chats')).rows.length,0);
  await db.exec('commit');
  assert.equal((await db.query('select * from projects')).rows.length,0);
 }finally{await db.close();}
});

import {inTenant} from '../apps/api/src/tenantScope.ts';
test('Sprint 1: actual membership lookup and role checks in an exclusive transaction',async()=>{
 const db=await fresh();try{
  await db.exec(migration);
  const id='66666666-6666-4666-8666-666666666666';
  await db.query('insert into tenants values($1,$2),($3,$4)',[a,'A',b,'B']);
  await db.query('insert into identities values($1,$2,$3)',[id,'https://issuer.test','person']);
  await db.query('insert into memberships values($1,$2,$3)',[a,id,'viewer']);
  await db.query('insert into projects(id,github_url,tenant_id) values($1,$2,$3),($4,$2,$5)',[pa,url,a,pb,b]);
  const identity={issuer:'https://issuer.test',subject:'person'};
  await assert.rejects(inTenant(db,identity,a,'viewer',async()=>false),/UNSAFE_DB_RUNTIME_ROLE/);
  await db.exec('create role nexus_scoped_runtime nologin nosuperuser nobypassrls; grant usage on schema public to nexus_scoped_runtime; grant select on identities,memberships,projects to nexus_scoped_runtime; set role nexus_scoped_runtime');
  let calls=0;
  const rows=await inTenant(db,identity,a,'viewer',async scope=>{calls++;assert.equal(scope.role,'viewer');return (await db.query('select id from projects')).rows;});
  assert.deepEqual(rows,[{id:pa}]);
  for(const [who,tenant,role] of [[identity,b,'viewer'],[identity,a,'editor'],[{...identity,subject:'unknown'},a,'viewer']] as const)
   await assert.rejects(inTenant(db,who,tenant,role,async()=>{calls++;}),/TENANT_ACCESS_DENIED/);
  assert.equal(calls,1);
  assert.equal((await db.query('select * from projects')).rows.length,0);
  assert.equal((await db.query('select * from memberships')).rows.length,0);
  await assert.rejects(inTenant(db,identity,a,'viewer',async()=>{throw Error('synthetic failure');}),/synthetic failure/);
  assert.equal((await db.query('select * from projects')).rows.length,0);
 }finally{await db.close();}
});
