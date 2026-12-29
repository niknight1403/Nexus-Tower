import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {oidcVerifier} from '../apps/api/src/oidc.ts';
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'local-test',use:'sig',alg:'RS256'};
const issuer='https://issuer.test',audience='nexustower',nonce='synthetic-local-nonce-123',now=2000000000;
const valid={iss:issuer,sub:'synthetic-user',aud:audience,iat:now-5,exp:now+60,nonce};
const enc=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url');
function token(claims:Record<string,unknown>=valid,header:Record<string,unknown>={alg:'RS256',kid:'local-test',typ:'JWT'}){
 const body=enc(header)+'.'+enc(claims);return body+'.'+sign('RSA-SHA256',Buffer.from(body),privateKey).toString('base64url');
}
test('OIDC offline key and claims verification returns only verified issuer and subject',()=>{
 const check=oidcVerifier({issuer,audience,jwks:[jwk]});assert.deepEqual(check(token(),nonce,now),{issuer,subject:'synthetic-user'});
});
test('OIDC rejects forged signature, nonce, issuer, audience, timestamps and untrusted key references',()=>{
 const check=oidcVerifier({issuer,audience,jwks:[jwk]});
 const bad=[token({...valid,iss:'https://other.test'}),token({...valid,aud:'other'}),token({...valid,aud:[audience,'other']}),token({...valid,nonce:'wrong'}),token({...valid,exp:now}),token({...valid,iat:now-1000}),token({...valid,nbf:now+1}),token(valid,{alg:'none',kid:'local-test'}),token(valid,{alg:'RS256',kid:'unknown'}),token(valid,{alg:'RS256',kid:'local-test',jku:'https://unknown.test'}),token().replace(/\.[^.]+$/,'.Zm9yZ2Vk')];
 for(const t of bad) assert.throws(()=>check(t,nonce,now),/^Error: OIDC_IDENTITY_INVALID$/);
 assert.throws(()=>check(token(),'different-long-nonce',now),/OIDC_IDENTITY_INVALID/);
 assert.throws(()=>oidcVerifier({issuer:'http://issuer.test',audience,jwks:[jwk]}),/OIDC_CONFIG_INVALID/);
});
