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
  /** Free routes only; a paid provider is never part of this list. */
  routeList(localOnly = false): [string, string, string, string][] {
    const routes: [string, string, string, string][] = [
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
    return routes;
  }
  private async attempt(
    provider: string,
    url: string,
    model: string,
    key: string,
    prompt: string,
    timeoutMs: number,
    format?: "edit" | "exact",
  ) {
    const s = this.circuits.get(provider) ?? { busy: false, until: 0, errors: 0 };
    const res = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: "Bearer " + key } : {}),
      },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [{ role: "user", content: prompt }],
        ...(key
          ? { max_tokens: 700 }
          : {
              ...(format==="edit"?{format:{type:"object",properties:{before:{type:"string"},after:{type:"string"}},required:["before","after"],additionalProperties:false}}:{}),
              options: {
                ...(format?{temperature:0,seed:42}:{}),
                num_predict: 1200,
                num_thread: Math.max(
                  1,
                  Math.min(16, Number(env.OLLAMA_NUM_THREADS) || 4),
                ),
              },
            }),
      }),
    });
    if (!res.ok) {
      const retry = res.headers.get("retry-after") ?? "0";
      if ([401, 403, 429].includes(res.status))
        s.until = Math.max(
          Date.now() + 60000,
          isNaN(+retry) ? Date.parse(retry) || 0 : Date.now() + 1000 * Number(retry),
        );
      throw Error();
    }
    const data = await readResponse(res),
      content = data.message?.content ?? data.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim() || content.length > 20000)
      throw Error();
    s.errors = 0;
    s.until = 0;
    return { provider, model, content };
  }
  async complete(prompt: string, localOnly = false, format?: "edit" | "exact") {
    for (const [provider, url, model, key] of this.routeList(localOnly)) {
      const s = this.circuits.get(provider) ?? {
        busy: false,
        until: 0,
        errors: 0,
      };
      if (s.busy || Date.now() < s.until) continue;
      s.busy = true;
      this.circuits.set(provider, s);
      try {
        return await this.attempt(
          provider,
          url,
          model,
          key,
          prompt,
          localOnly ? 90000 : 25000,
          format,
        );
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
  /**
   * One explicitly named route for OmniMesh. There is deliberately no fallback:
   * the plan named this route, so a failure stays a failure and is reported.
   */
  async completeVia(provider: string, prompt: string) {
    const route = this.routeList(false).find((r) => r[0] === provider);
    if (!route) throw Error("Route nicht konfiguriert");
    const s = this.circuits.get(provider) ?? { busy: false, until: 0, errors: 0 };
    if (s.busy || Date.now() < s.until) throw Error("Route im Cooldown");
    s.busy = true;
    this.circuits.set(provider, s);
    try {
      return await this.attempt(route[0], route[1], route[2], route[3], prompt, 30000);
    } catch {
      s.errors++;
      throw Error("Route hat nicht geantwortet");
    } finally {
      s.busy = false;
    }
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
