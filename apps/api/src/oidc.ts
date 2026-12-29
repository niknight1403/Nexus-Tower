import { createPublicKey, verify, type webcrypto } from 'node:crypto';

// Offline signature/claims verifier for a pinned, operator-provisioned issuer.
// This does not implement the OIDC authorization-code/PKCE exchange or sessions.
// The production API must not be switched to this partial authentication flow.
export type VerifiedIdentity = Readonly<{issuer:string;subject:string}>;
export type OidcVerifierConfig = {issuer:string;audience:string;jwks:ReadonlyArray<webcrypto.JsonWebKey & {kid?:string;alg?:string;use?:string}>;maxAgeSeconds?:number;allowInsecureLoopback?:boolean};
function invalid():never {throw new Error('OIDC_IDENTITY_INVALID');}
function part(s:string):Buffer {
 if(!/^[A-Za-z0-9_-]+$/.test(s)||s.length>12000) invalid();
 const b=Buffer.from(s,'base64url'); if(b.toString('base64url')!==s)invalid(); return b;
}
function object(s:string):Record<string,unknown>{
 const x:unknown=JSON.parse(part(s).toString('utf8')); if(!x||typeof x!=='object'||Array.isArray(x))invalid(); return x as Record<string,unknown>;
}
export function oidcVerifier(config:OidcVerifierConfig){
 const issuer=new URL(config.issuer);
 // Plain HTTP is allowed only for a loopback development issuer that the
 // operator enabled explicitly; production stays https-only.
 const loopback=issuer.protocol==='http:'&&config.allowInsecureLoopback===true&&/^(127\.0\.0\.1|localhost|\[::1\])$/.test(issuer.hostname)&&!issuer.port.includes('.');
 if((issuer.protocol!=='https:'&&!loopback)||issuer.username||issuer.password||issuer.hash||issuer.search||!config.audience||config.audience.length>256)throw Error('OIDC_CONFIG_INVALID');
 const maxAge=config.maxAgeSeconds??900;
 if(!Number.isSafeInteger(maxAge)||maxAge<60||maxAge>3600||config.jwks.length<1||config.jwks.length>20)throw Error('OIDC_CONFIG_INVALID');
 const keys=new Map<string,ReturnType<typeof createPublicKey>>();
 for(const jwk of config.jwks){
  if(typeof jwk.kid!=='string'||!jwk.kid||jwk.kid.length>128||keys.has(jwk.kid)||jwk.kty!=='RSA'||jwk.d||jwk.p||jwk.q||jwk.dp||jwk.dq||jwk.qi||(jwk.use&&jwk.use!=='sig')||(jwk.alg&&jwk.alg!=='RS256'))throw Error('OIDC_CONFIG_INVALID');
  const key=createPublicKey({key:jwk,format:'jwk'});
  if((key.asymmetricKeyDetails?.modulusLength??0)<2048)throw Error('OIDC_CONFIG_INVALID');
  keys.set(jwk.kid,key);
 }
 return (token:string,expectedNonce:string,nowSeconds=Math.floor(Date.now()/1000)):VerifiedIdentity=>{
  try{
   if(typeof token!=='string'||token.length>24000||typeof expectedNonce!=='string'||expectedNonce.length<16||!Number.isSafeInteger(nowSeconds))invalid();
   const pieces=token.split('.');if(pieces.length!==3)invalid();
   const [header,payload,signature]=pieces, h=object(header);
   if(h.alg!=='RS256'||typeof h.kid!=='string'||h.jku!==undefined||h.jwk!==undefined||h.x5u!==undefined||h.crit!==undefined||(h.typ!==undefined&&h.typ!=='JWT'))invalid();
   const key=keys.get(h.kid);if(!key||!verify('RSA-SHA256',Buffer.from(header+'.'+payload),key,part(signature)))invalid();
   const c=object(payload);
   if(c.iss!==config.issuer||typeof c.sub!=='string'||!c.sub.trim()||c.sub.length>255||c.nonce!==expectedNonce)invalid();
   const aud=Array.isArray(c.aud)?c.aud:[c.aud];
   if(!aud.length||aud.some(x=>typeof x!=='string')||!aud.includes(config.audience)||(aud.length>1&&c.azp!==config.audience)||(c.azp!==undefined&&c.azp!==config.audience))invalid();
   const exp=c.exp,iat=c.iat,nbf=c.nbf;
   if(typeof exp!=='number'||typeof iat!=='number'||!Number.isSafeInteger(exp)||!Number.isSafeInteger(iat)||exp<=nowSeconds||iat>nowSeconds+30||nowSeconds-iat>maxAge||exp<=iat||(nbf!==undefined&&(typeof nbf!=='number'||!Number.isSafeInteger(nbf)||nbf>nowSeconds)))invalid();
   return Object.freeze({issuer:config.issuer,subject:c.sub});
  }catch{invalid();}
 };
}
