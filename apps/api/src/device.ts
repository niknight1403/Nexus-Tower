import { timingSafeEqual } from "node:crypto";

// Read once and remove before workers or tools can inherit the secret.
export function deviceGuard(env: NodeJS.ProcessEnv) {
  const token=env.NEXUS_DEVICE_TOKEN;
  delete env.NEXUS_DEVICE_TOKEN;
  if (token===undefined) return (_cookie?:string)=>true;
  if(!/^[a-f0-9]{64}$/.test(token))throw Error("Ungültige USB-Sitzung");
  const expected=Buffer.from("nexus_device="+token);
  return (cookie?:string)=>!!cookie?.split(";").some(part=>{
    const actual=Buffer.from(part.trim());
    return actual.length===expected.length && timingSafeEqual(actual,expected);
  });
}
export const allowDevice=deviceGuard(process.env);
