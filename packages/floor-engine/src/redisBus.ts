import { Redis } from "ioredis";
import type { TowerEventEnvelope } from "../../shared-types/src/tower.ts";
type Event = TowerEventEnvelope & { revision: number };
export class TowerRedisBus {
  client: Redis;
  group = "workers";
  consumer = crypto.randomUUID();
  constructor(url: string) {
    this.client = new Redis(url, { maxRetriesPerRequest: 1 });
  }
  async publish(e: Event) {
    const k = "nexustower:floor:" + (e.targetFloor ?? "BROADCAST");
    const raw = JSON.stringify(e);
    await this.client.xadd(k, "*", "event", raw);
    await this.client.publish("nexustower:live:events", raw);
    if (e.targetFloor !== null) await this.client.sadd("nexustower:active", k);
  }
  async poll(handle: (e: Event) => Promise<void>) {
    const c = this.client,
      g = this.group;
    for (const k of await c.smembers("nexustower:active")) {
      try {
        await c.xgroup("CREATE", k, g, "0", "MKSTREAM");
      } catch (e) {
        if (!String(e).includes("BUSYGROUP")) throw e;
      }
      const [, pending] = (await c.xautoclaim(
        k,
        g,
        this.consumer,
        180000,
        "0-0",
        "COUNT",
        1,
      )) as [string, [string, string[]][]];
      const rows = pending.length
        ? pending
        : ((
            (await c.xreadgroup(
              "GROUP",
              g,
              this.consumer,
              "COUNT",
              1,
              "STREAMS",
              k,
              ">",
            )) as [string, [string, string[]][]][] | null
          )?.[0][1] ?? []);
      for (const [id, fields] of rows) {
        try {
          const event = JSON.parse(fields[1]);
          if (!Number.isInteger(event.revision)) throw Error();
          await handle(event);
        } catch {
          if ((await c.hincrby(k + ":tries", id, 1)) < 3) continue;
          await c.xadd("nexustower:dlq", "*", "event", fields[1] ?? "");
        }
        await c.xack(k, g, id);
        await c.hdel(k + ":tries", id);
      }
    }
  }
  async close() {
    await this.client.quit();
  }
}
