import { floors } from "../../../packages/floor-engine/src/engine.ts";
export type Hit = { title: string; url: string; text: string };
export async function research(
  id: number,
  term: string,
  language: "de" | "en",
  signal: AbortSignal,
): Promise<Hit[]> {
  if (
    !floors[id]?.allowedTools.includes("web_search") ||
    !term.trim() ||
    term.length > 140 ||
    !["de", "en"].includes(language)
  )
    throw Error("Ungültige Suchanfrage");
  const origin = "https://" + language + ".wikipedia.org";
  const url =
    origin +
    "/w/api.php?action=query&list=search&srsearch=" +
    encodeURIComponent(term.trim()) +
    "&format=json&origin=*";
  const res = await fetch(url, {
    signal,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  if (!res.ok) throw Error("HTTP " + res.status);
  const data = await res.json();
  if (!Array.isArray(data.query?.search)) throw Error("Quelle nicht verfügbar");
  return data.query.search
    .slice(0, 4)
    .flatMap((v: Record<string, unknown>) =>
      typeof v.title === "string" && typeof v.snippet === "string"
        ? [
            {
              title: v.title.slice(0, 180),
              url:
                origin +
                "/wiki/" +
                encodeURIComponent(v.title.replaceAll(" ", "_")),
              text: v.snippet.replace(/<[^>]*>/g, "").slice(0, 380),
            },
          ]
        : [],
    );
}
