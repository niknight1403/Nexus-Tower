type Row = Record<string, unknown>;
type Query = (sql: string, ...args: unknown[]) => Promise<Row[]>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ContextError extends Error {
  code: string;
  constructor(code: string) { super(code); this.code = code; }
}

/** Truncate only on Unicode scalar boundaries; bytes, not a model token estimate. */
function withinBytes(value: string, budget: number): { text: string; bytes: number; truncated: boolean } {
  let bytes = 0, text = "";
  for (const scalar of value) {
    const size = Buffer.byteLength(scalar, "utf8");
    if (bytes + size > budget) return { text, bytes, truncated: true };
    text += scalar;
    bytes += size;
  }
  return { text, bytes, truncated: false };
}

/** Explicit note selection: data is returned for inspection, never sent to a model. */
export async function buildContextPreview(q: Query, project: unknown, value: unknown) {
  if (typeof project !== "string" || !UUID.test(project)) throw new ContextError("INVALID_PROJECT");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ContextError("INVALID_CONTEXT_REQUEST");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !["noteIds", "contentByteBudget"].includes(key)) ||
      !Array.isArray(input.noteIds) || input.noteIds.length < 1 || input.noteIds.length > 8 ||
      !input.noteIds.every(id => typeof id === "string" && UUID.test(id)) ||
      new Set(input.noteIds.map(id => id.toLowerCase())).size !== input.noteIds.length ||
      typeof input.contentByteBudget !== "number" || !Number.isInteger(input.contentByteBudget) ||
      input.contentByteBudget < 128 || input.contentByteBudget > 12000)
    throw new ContextError("INVALID_CONTEXT_REQUEST");
  const projectKey = project.toLowerCase();
  const ids = input.noteIds.map(id => (id as string).toLowerCase());
  const exists = await q("select id from projects where id=$1 and github_url like 'https://github.com/%'", projectKey);
  if (!exists.length) throw new ContextError("PROJECT_NOT_FOUND");
  const rows = await q(`select id,title,body,version from project_notes
    where project_id=$1 and id=any($2::uuid[]) order by array_position($2::uuid[],id)`, projectKey, ids);
  // Fail closed: do not return a partial bundle when any ID is missing or belongs to another project.
  if (rows.length !== ids.length) throw new ContextError("NOTE_NOT_FOUND");
  let remaining = input.contentByteBudget;
  let usedContentBytes = 0;
  const notes = rows.map(row => {
    if (typeof row.id !== "string" || typeof row.title !== "string" || typeof row.body !== "string" ||
        typeof row.version !== "number" || !Number.isInteger(row.version) || row.version < 1)
      throw new ContextError("CONTEXT_STORAGE_INVALID");
    const title = withinBytes(row.title, remaining);
    remaining -= title.bytes; usedContentBytes += title.bytes;
    const body = withinBytes(row.body, remaining);
    remaining -= body.bytes; usedContentBytes += body.bytes;
    return { id: row.id, version: row.version, title: title.text, body: body.text, truncated: title.truncated || body.truncated };
  });
  return {
    projectId: projectKey,
    trust: "untrusted-user-data" as const,
    contentByteBudget: input.contentByteBudget,
    usedContentBytes,
    // This measures only note title/body UTF-8 bytes, not the envelope or model tokens.
    truncated: notes.some(note => note.truncated),
    notes,
  };
}
