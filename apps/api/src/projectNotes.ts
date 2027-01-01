type Row = Record<string, unknown>;
type Query = (sql: string, ...args: unknown[]) => Promise<Row[]>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// This is deliberately heuristic, not a complete secret detector.
const POSSIBLE_SECRET = /BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_\w{20}|github_pat_[\w]{20,}|AKIA[A-Z0-9]{16}|sk-[\w-]{20}|(?:password|passwort|api[_-]?key|secret|token)\s*[:=]\s*["']?[^\s"']{8,}/i;

export class NoteError extends Error {
  code: string;
  constructor(code: string) { super(code); this.code = code; }
}
function projectId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new NoteError("INVALID_PROJECT");
  return value.toLowerCase();
}
function noteId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new NoteError("INVALID_NOTE");
  return value.toLowerCase();
}
function validateText(title: unknown, body: unknown) {
  if (typeof title !== "string" || typeof body !== "string") throw new NoteError("INVALID_NOTE");
  const name = title.trim(), text = body.trim();
  if (!name || name.length > 100 || !text || text.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(name + text))
    throw new NoteError("INVALID_NOTE");
  if (POSSIBLE_SECRET.test(name + "\n" + text)) throw new NoteError("POSSIBLE_SECRET");
  return { title: name, text };
}
/** Explicit user notes only: never automatically inject stored content into an LLM prompt. */
export class ProjectNotes {
  private readonly q: Query;
  constructor(q: Query) { this.q = q; }
  async list(project: unknown) {
    const id = projectId(project);
    const exists = await this.q("select id from projects where id=$1 and github_url like 'https://github.com/%'", id);
    if (!exists.length) throw new NoteError("PROJECT_NOT_FOUND");
    return this.q(`select id, title, body, version, created_at as "createdAt" from project_notes
                   where project_id=$1 order by created_at desc,id desc limit 100`, id);
  }
  /** Explicit lexical search, not semantic/vector retrieval; never sent to a model. */
  async search(project: unknown, value: unknown) {
    const id = projectId(project);
    if (typeof value !== "string" || !value.trim() || value.length > 200 ||
        /[\u0000-\u001f\u007f]/.test(value)) throw new NoteError("INVALID_QUERY");
    if (POSSIBLE_SECRET.test(value)) throw new NoteError("POSSIBLE_SECRET");
    const exists = await this.q("select id from projects where id=$1 and github_url like 'https://github.com/%'", id);
    if (!exists.length) throw new NoteError("PROJECT_NOT_FOUND");
    // Parameterized full-text query and a mandatory project predicate; no dynamic SQL.
    return this.q(`select id,title,body,version,created_at as "createdAt",
      ts_rank_cd(to_tsvector('simple',title || ' ' || body),plainto_tsquery('simple',$2)) as rank
      from project_notes where project_id=$1 and
      to_tsvector('simple',title || ' ' || body) @@ plainto_tsquery('simple',$2)
      order by rank desc,created_at desc,id desc limit 100`, id, value.trim());
  }
  async create(project: unknown, value: unknown) {
    const projectKey = projectId(project);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new NoteError("INVALID_NOTE");
    const body = value as Record<string, unknown>;
    if (Object.keys(body).some(k => !["title", "body"].includes(k)) ||
      typeof body.title !== "string" || typeof body.body !== "string") throw new NoteError("INVALID_NOTE");
    const { title, text } = validateText(body.title, body.body);
    const exists = await this.q("select id from projects where id=$1 and github_url like 'https://github.com/%'", projectKey);
    if (!exists.length) throw new NoteError("PROJECT_NOT_FOUND");
    // The unique project/slot constraint enforces the limit even across concurrent clients.
    // Contention is retried a fixed number of times; no duplicate note is ever inserted.
    const id = crypto.randomUUID();
    for (let attempt = 0; attempt < 3; attempt++) {
      const rows = await this.q(`insert into project_notes(id,project_id,slot,title,body)
        select $1,$2,slots.slot,$3,$4 from generate_series(1,100) as slots(slot)
        where not exists(select 1 from project_notes n where n.project_id=$2 and n.slot=slots.slot)
        order by slots.slot limit 1 on conflict do nothing
        returning id,title,body,version,created_at as "createdAt"`, id, projectKey, title, text);
      if (rows.length) return rows[0];
    }
    throw new NoteError("NOTE_LIMIT_OR_BUSY");
  }
  async update(project: unknown, note: unknown, value: unknown) {
    const projectKey = projectId(project), key = noteId(note);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new NoteError("INVALID_NOTE");
    const input = value as Record<string, unknown>;
    if (Object.keys(input).some(k => !["title", "body", "version"].includes(k)) ||
        typeof input.version !== "number" || !Number.isInteger(input.version) || input.version < 1 || input.version >= 2147483647)
      throw new NoteError("INVALID_NOTE");
    const { title, text } = validateText(input.title, input.body);
    // The version predicate prevents silent lost updates from concurrent clients.
    const rows = await this.q(`update project_notes set title=$3,body=$4,version=version+1
      where project_id=$1 and id=$2 and version=$5
      returning id,title,body,version,created_at as "createdAt"`, projectKey, key, title, text, input.version);
    if (rows.length) return rows[0];
    const exists = await this.q("select id from project_notes where project_id=$1 and id=$2", projectKey, key);
    throw new NoteError(exists.length ? "VERSION_CONFLICT" : "NOTE_NOT_FOUND");
  }
  async remove(project: unknown, note: unknown, confirmation: unknown) {
    const projectKey = projectId(project), key = noteId(note);
    if (confirmation !== "delete") throw new NoteError("CONFIRMATION_REQUIRED");
    const rows = await this.q("delete from project_notes where project_id=$1 and id=$2 returning id", projectKey, key);
    if (!rows.length) throw new NoteError("NOTE_NOT_FOUND");
  }
}
