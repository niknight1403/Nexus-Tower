import type { FastifyInstance } from "fastify";
import { ProjectNotes, NoteError } from "./projectNotes.ts";
import { buildContextPreview, ContextError } from "./contextBundle.ts";
export function registerMemory(app:FastifyInstance, root:string, q:(sql:string,...args:unknown[])=>Promise<Record<string,unknown>[]>) {
async function listProjects() {
  return q(`select p.id, p.github_url as "githubUrl", c.trace_id as "traceId",
                   c.revision, c.created_at as "startedAt"
            from projects p
            left join lateral (select trace_id, revision, created_at from checkpoints
                          where project_id=p.id order by created_at desc limit 1) c on true
            where p.github_url like 'https://github.com/%'
            order by c.created_at desc nulls last, p.id asc limit 50`);
}
app.get(root + "projects", async () => ({ projects: await listProjects() }));
const notes = new ProjectNotes(q);
const noteError = (error: unknown, rep: import("fastify").FastifyReply) => {
  if (!(error instanceof NoteError)) return rep.code(500).send({ error: "NOTE_STORAGE_FAILED" });
  const status = ["PROJECT_NOT_FOUND", "NOTE_NOT_FOUND"].includes(error.code) ? 404 :
    ["NOTE_LIMIT_OR_BUSY", "VERSION_CONFLICT"].includes(error.code) ? 409 : 400;
  return rep.code(status).send({ error: error.code });
};
app.post<{Params:{project:string};Body:unknown}>(root + "projects/:project/context/preview", async (req, rep) => {
  try { return await buildContextPreview(q, req.params.project, req.body); }
  catch (error) {
    if (!(error instanceof ContextError)) return rep.code(500).send({ error: "CONTEXT_STORAGE_FAILED" });
    const status = ["PROJECT_NOT_FOUND", "NOTE_NOT_FOUND"].includes(error.code) ? 404 :
      error.code === "CONTEXT_STORAGE_INVALID" ? 500 : 400;
    return rep.code(status).send({ error: error.code });
  }
});
app.get<{Params:{project:string};Querystring:{q?:unknown}}>(root + "projects/:project/notes", async (req, rep) => {
  try { return { notes: req.query.q === undefined ? await notes.list(req.params.project) : await notes.search(req.params.project, req.query.q) }; }
  catch (error) { return noteError(error, rep); }
});
app.post<{Params:{project:string};Body:unknown}>(root + "projects/:project/notes", async (req, rep) => {
  try { return rep.code(201).send({ note: await notes.create(req.params.project, req.body) }); }
  catch (error) { return noteError(error, rep); }
});
app.patch<{Params:{project:string;id:string};Body:unknown}>(root + "projects/:project/notes/:id", async (req, rep) => {
  try { return { note: await notes.update(req.params.project, req.params.id, req.body) }; }
  catch (error) { return noteError(error, rep); }
});
app.delete<{Params:{project:string;id:string}}>(root + "projects/:project/notes/:id", async (req, rep) => {
  try { await notes.remove(req.params.project, req.params.id, req.headers["x-nexus-confirm"]); return rep.code(204).send(); }
  catch (error) { return noteError(error, rep); }
});

}
