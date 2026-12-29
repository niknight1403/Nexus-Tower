const env = process.env;
const MAX_RESPONSE_BYTES = 128 * 1024;

// Bound the response before parsing: a provider can return an arbitrarily large body.
async function readResponse(res: Response): Promise<any> {
  const length = Number(res.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) {
    await res.body?.cancel();
    throw Error("Antwort zu groß");
  }
  if (!res.body) throw Error("Leere Antwort");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw Error("Antwort zu groß");
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}
export class Router {
  circuits = new Map<
    string,
    { until: number; busy: boolean; errors: number }
  >();
  async complete(prompt: string, localOnly = false) {
    const routes = [
      [
        "ollama",
        "http://127.0.0.1:11434/api/chat",
        env.OLLAMA_MODEL || discovered || "qwen2.5-coder:7b",
        "",
      ],
    ];
    if (!localOnly && env.ALLOW_FREE_CLOUD === "1") {
      if (env.OPENROUTER_API_KEY)
        routes.push([
          "openrouter",
          "https://openrouter.ai/api/v1/chat/completions",
          "openrouter/free",
          env.OPENROUTER_API_KEY,
        ]);
      if (env.GROQ_API_KEY && env.GROQ_FREE_CONFIRMED === "1")
        routes.push([
          "groq",
          "https://api.groq.com/openai/v1/chat/completions",
          env.GROQ_MODEL || "llama-3.3-70b-versatile",
          env.GROQ_API_KEY,
        ]);
    }
    for (const [provider, url, model, key] of routes) {
      const s = this.circuits.get(provider) ?? {
        busy: false,
        until: 0,
        errors: 0,
      };
      if (s.busy || Date.now() < s.until) continue;
      s.busy = true;
      this.circuits.set(provider, s);
      try {
        const res = await fetch(url, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(localOnly ? 90000 : 25000),
          headers: {
            "Content-Type": "application/json",
            ...(key ? { Authorization: "Bearer " + key } : {}),
          },
          body: JSON.stringify({
            model,
            stream: false,
            messages: [{ role: "user", content: prompt }],
            ...(key ? { max_tokens: 700 } : { options: { num_predict: 1200, num_thread: Math.max(1,Math.min(16,Number(env.OLLAMA_NUM_THREADS)||4)) } }),
          }),
        });
        if (!res.ok) {
          const retry = res.headers.get("retry-after") ?? "0";
          if ([401, 403, 429].includes(res.status))
            s.until = Math.max(
              Date.now() + 60000,
              isNaN(+retry)
                ? Date.parse(retry) || 0
                : Date.now() + 1000 * Number(retry),
            );
          throw Error();
        }
        const data = await readResponse(res),
          content =
            data.message?.content ?? data.choices?.[0]?.message?.content;
        if (
          typeof content !== "string" ||
          !content.trim() ||
          content.length > 20000
        )
          throw Error();
        s.errors = 0;
        s.until = 0;
        return { provider, model, content };
      } catch {
        if (++s.errors >= 3 || s.until)
          s.until = Math.max(
            s.until,
            Date.now() + Math.min(480000, 15000 * 2 ** Math.min(s.errors, 5)),
          );
      } finally {
        s.busy = false;
      }
    }
    throw Error("Keine Modellroute verfügbar");
  }
}

// Discover local installations only. Explicit model choices always take precedence.
export function chooseLocal(names: string[],configured?:string) {
 const usable=names.filter(name=>/^[\w./:-]{1,140}$/.test(name)&&!/(embed|rerank|bert|clip)/i.test(name));
 if(configured)return usable.find(n=>n===configured||n===configured+":latest");
 return usable.find(n=>n==="qwen2.5-coder:7b") ??
 usable.find(n=>/coder/i.test(n)) ?? usable[0];
}
let discovered:string|undefined;
let pending:Promise<string|undefined>|undefined;
export async function discoverLocal(){
 if(pending)return pending;
 pending=(async()=>{
   try {
    const res=await fetch("http://127.0.0.1:11434/api/tags",{redirect:"error",signal:AbortSignal.timeout(1600)});
    if(!res.ok)throw Error();
    const data=await readResponse(res);
    const names=data.models.map((m:{name?:unknown})=>m?.name).filter((n:unknown)=>typeof n==="string");
    discovered=chooseLocal(names,env.OLLAMA_MODEL);
   }catch{discovered=undefined}
   return discovered;
 })();
 try{return await pending}finally{pending=undefined}
}
