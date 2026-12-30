import { gunzipSync } from "node:zlib";
import { floors } from "../../../packages/floor-engine/src/engine.ts";
import { signals } from "../../../packages/floor-engine/src/audit.ts";
import {
  MISSION_CLUSTERS,
  type FloorAnalysis,
  type ImportedProjectSnapshot,
  type ImportedRepoMetadata,
  type MissionClusterReport,
  type RepoListResponse,
  type SelectableRepo,
} from "../../../packages/shared-types/src/mission.ts";

const MAX_RESPONSE_BYTES = 2_000_000;
const MAX_ARCHIVE_COMPRESSED_BYTES = 12_000_000;
const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 40_000_000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_SAMPLE_PATHS = 2500;
const MAX_README_CHARS = 1600;
const MAX_FOCUS_NOTE = 400;
const MAX_KEY_FILE_BYTES = 24_000;
const REPO_LIST_CACHE_TTL_MS = 5 * 60_000;
const MAX_HTML_REPO_PAGES = 5;
const DEFAULT_GITHUB_OWNER = "niknight1403";

const ALLOWED_PUBLIC_ORIGINS = new Set([
  "https://api.github.com",
  "https://github.com",
  "https://codeload.github.com",
  "https://raw.githubusercontent.com",
]);

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,120}$/;

export interface ParsedGitHubTarget {
  owner: string;
  name: string;
  repo: string;
  branch?: string;
}

export class ProjectImportError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const repoListCache = new Map<string, { expiresAt: number; data: RepoListResponse }>();

export function clearRepoListCache(): void {
  repoListCache.clear();
}

export function defaultGitHubOwner(): string {
  const configured = process.env.NEXUS_GITHUB_OWNER?.trim();
  if (configured && OWNER_RE.test(configured)) {
    return configured;
  }
  return DEFAULT_GITHUB_OWNER;
}

export function validateGitHubOwner(raw?: unknown): string {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return defaultGitHubOwner();
  }
  if (typeof raw !== "string") {
    throw new ProjectImportError("Ungültiger GitHub-Owner.");
  }
  const trimmed = raw.trim();
  if (!OWNER_RE.test(trimmed)) {
    throw new ProjectImportError("Ungültiger GitHub-Owner (nur Buchstaben, Ziffern und Bindestrich erlaubt).");
  }
  return trimmed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    });
}

export function mapGitHubApiRepos(raw: unknown, fallbackOwner?: string): SelectableRepo[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const repos: SelectableRepo[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as {
      full_name?: unknown;
      name?: unknown;
      description?: unknown;
      language?: unknown;
      private?: unknown;
      default_branch?: unknown;
      updated_at?: unknown;
      archived?: unknown;
      fork?: unknown;
    };
    const name = typeof r.name === "string" ? r.name.trim() : "";
    const rawFull = typeof r.full_name === "string" ? r.full_name.trim() : (fallbackOwner && name ? `${fallbackOwner}/${name}` : "");
    const parts = rawFull.split("/");
    if (parts.length !== 2 || !OWNER_RE.test(parts[0]) || !REPO_RE.test(parts[1])) continue;
    const key = rawFull.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    repos.push({
      fullName: rawFull,
      name: name || parts[1],
      description: typeof r.description === "string" && r.description.trim() ? r.description.trim().slice(0, 220) : null,
      language: typeof r.language === "string" && r.language.trim() ? r.language.trim() : null,
      visibility: r.private === true ? "private" : "public",
      defaultBranch: typeof r.default_branch === "string" && r.default_branch.trim() ? r.default_branch.trim() : null,
      updatedAt: typeof r.updated_at === "string" && r.updated_at.trim() ? r.updated_at.trim() : null,
      archived: r.archived === true,
      fork: r.fork === true,
    });
  }
  return repos;
}

/**
 * Parses public GitHub repository list HTML (`https://github.com/<owner>?tab=repositories`)
 * as a token-free fallback when shared cloud IPs hit unauthenticated api.github.com limits.
 */
export function parseOwnerReposFromHtml(
  html: string,
  owner: string,
): { repos: SelectableRepo[]; hasNextPage: boolean } {
  if (!OWNER_RE.test(owner)) {
    throw new ProjectImportError("Ungültiger GitHub-Owner.");
  }
  const seen = new Set<string>();
  const repos: SelectableRepo[] = [];

  for (const match of html.matchAll(/<li[^>]*itemprop="owns"[\s\S]*?<\/li>/gi)) {
    const block = match[0];
    const nameMatch = block.match(/itemprop="name codeRepository"[^>]*>\s*([^<]+?)\s*<\/a>/i);
    if (!nameMatch) continue;
    const name = decodeHtmlEntities(nameMatch[1].trim());
    if (!REPO_RE.test(name) || name === "." || name === "..") continue;
    const fullName = `${owner}/${name}`;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const langMatch = block.match(/itemprop="programmingLanguage"[^>]*>\s*([^<]+?)\s*<\/span>/i);
    const descMatch = block.match(/itemprop="description"[^>]*>([\s\S]*?)<\/p>/i);
    const timeMatch = block.match(/<relative-time[^>]*datetime="([^"]+)"/i);
    const labelMatch = block.match(/class="[^"]*Label[^"]*"[^>]*>\s*([^<]+?)\s*<\/span>/i);

    const rawLabel = labelMatch ? decodeHtmlEntities(labelMatch[1].trim()).toLowerCase() : "";
    const description = descMatch
      ? decodeHtmlEntities(descMatch[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 220) || null
      : null;

    repos.push({
      fullName,
      name,
      description,
      language: langMatch ? decodeHtmlEntities(langMatch[1].trim()) || null : null,
      visibility: rawLabel.includes("private") ? "private" : "public",
      defaultBranch: null,
      updatedAt: timeMatch ? timeMatch[1].trim() : null,
      archived: rawLabel.includes("archive"),
      fork: rawLabel.includes("fork") || /Forked from/i.test(block),
    });
  }

  const hasNextPage = /class="[^"]*next_page[^"]*"[^>]*href="[^"]*tab=repositories[^"]*"|href="[^"]*page=\d+[^"]*"[^>]*rel="next"/i.test(
    html,
  );
  return { repos, hasNextPage };
}

async function fetchOwnerReposViaHtmlFallback(owner: string): Promise<SelectableRepo[]> {
  const seen = new Set<string>();
  const all: SelectableRepo[] = [];

  for (let page = 1; page <= MAX_HTML_REPO_PAGES; page++) {
    const url =
      page === 1
        ? `https://github.com/${owner}?tab=repositories`
        : `https://github.com/${owner}?page=${page}&tab=repositories`;
    const res = await fetchAllowedUrlBytes(url, {
      headers: {
        Accept: "text/html",
        "User-Agent": "NexusTower-OS/0.6.2",
      },
      maxBytes: MAX_RESPONSE_BYTES,
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (res.status === 404) {
      throw new ProjectImportError(`GitHub-Konto „${owner}“ wurde nicht gefunden.`, 404);
    }
    if (!res.ok) {
      if (page === 1) {
        throw new ProjectImportError(
          `GitHub-Repository-Liste nicht erreichbar (HTTP ${res.status}).`,
          502,
        );
      }
      break;
    }
    const html = new TextDecoder("utf-8", { fatal: false }).decode(res.bytes);
    const parsed = parseOwnerReposFromHtml(html, owner);
    let added = 0;
    for (const repo of parsed.repos) {
      const key = repo.fullName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(repo);
      added++;
    }
    if (!parsed.hasNextPage || parsed.repos.length === 0 || added === 0) break;
  }

  return all;
}

/**
 * Lists real GitHub repositories for the configured owner (default: `niknight1403`).
 * Uses `/user/repos` when `GITHUB_TOKEN` is configured (includes private repos for the token owner),
 * otherwise `/users/:owner/repos` with a token-free HTML fallback for shared-IP rate limits.
 */
export async function listGitHubRepositories(
  ownerInput?: unknown,
  options?: {
    refresh?: boolean;
    now?: number;
    apiFetcher?: typeof fetchGitHubBounded;
    htmlFetcher?: (owner: string) => Promise<SelectableRepo[]>;
  },
): Promise<RepoListResponse> {
  const owner = validateGitHubOwner(ownerInput);
  const hasToken = Boolean(process.env.GITHUB_TOKEN?.trim());
  const now = options?.now ?? Date.now();
  const cacheKey = `${owner.toLowerCase()}|${hasToken ? "tok" : "pub"}`;

  if (!options?.refresh) {
    const cached = repoListCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return { ...cached.data, cached: true };
    }
  }

  const apiFetcher = options?.apiFetcher ?? fetchGitHubBounded;
  const htmlFetcher = options?.htmlFetcher ?? fetchOwnerReposViaHtmlFallback;

  const isDefaultOwner = owner.toLowerCase() === defaultGitHubOwner().toLowerCase();
  let apiPath =
    hasToken && isDefaultOwner
      ? "/user/repos?per_page=100&sort=updated&affiliation=owner"
      : `/users/${owner}/repos?per_page=100&sort=updated`;

  let repos: SelectableRepo[];
  let source: RepoListResponse["source"] = "github-api";
  let note: string | undefined;

  const firstRes = await apiFetcher(apiPath);
  if (firstRes.status === 404) {
    throw new ProjectImportError(`GitHub-Konto „${owner}“ wurde nicht gefunden.`, 404);
  }
  if (firstRes.status === 403 || firstRes.status === 429) {
    repos = await htmlFetcher(owner);
    source = "github-html";
    note = "Öffentliche Repositories über github.com geladen (API-Ratenlimit umgangen).";
  } else if (!firstRes.ok) {
    // Try fallback once for transient upstream errors on public accounts.
    if (!hasToken) {
      repos = await htmlFetcher(owner);
      source = "github-html";
      note = "Öffentliche Repositories über github.com geladen.";
    } else {
      throw new ProjectImportError(`GitHub-API-Fehler (${firstRes.status}) beim Laden der Repositories.`, 502);
    }
  } else {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(firstRes.text);
    } catch {
      throw new ProjectImportError("GitHub-Repository-Antwort war nicht lesbar.", 502);
    }
    repos = mapGitHubApiRepos(parsedJson, owner);

    // If first page returned 100 entries, try page 2 best-effort.
    if (Array.isArray(parsedJson) && parsedJson.length === 100) {
      try {
        const page2Path = `${apiPath}&page=2`;
        const page2Res = await apiFetcher(page2Path);
        if (page2Res.ok) {
          const more = mapGitHubApiRepos(JSON.parse(page2Res.text), owner);
          const seen = new Set(repos.map((r) => r.fullName.toLowerCase()));
          for (const item of more) {
            if (!seen.has(item.fullName.toLowerCase())) {
              seen.add(item.fullName.toLowerCase());
              repos.push(item);
            }
          }
        }
      } catch {
        // Non-fatal: keep first 100 real repos.
      }
    }

    if (hasToken && isDefaultOwner) {
      repos = repos.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    }
  }

  const response: RepoListResponse = {
    owner,
    repos,
    source,
    tokenConfigured: hasToken,
    cached: false,
    fetchedAt: new Date(now).toISOString(),
    note,
  };
  repoListCache.set(cacheKey, {
    expiresAt: now + REPO_LIST_CACHE_TTL_MS,
    data: response,
  });
  return response;
}

export function isValidBranchName(raw: string): boolean {
  if (!raw || raw.length > 120) return false;
  if (!BRANCH_RE.test(raw)) return false;
  if (raw.startsWith("/") || raw.endsWith("/") || raw.endsWith(".lock")) return false;
  if (raw.includes("..") || raw.includes("//") || raw.includes("@{")) return false;
  return true;
}

/**
 * Strictly validates a GitHub repository input (`owner/repo` or
 * `https://github.com/owner/repo[/tree/branch]`). Rejects non-GitHub hosts,
 * private IPs, userinfo, queries, fragments, traversal and control characters.
 */
export function parseGitHubRepo(input: unknown, branchOverride?: unknown): ParsedGitHubTarget {
  if (typeof input !== "string") {
    throw new ProjectImportError("Bitte eine GitHub-URL oder owner/repo angeben.");
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 300 || /[\u0000-\u001f\u007f\\\s]/.test(trimmed)) {
    throw new ProjectImportError("Ungültige Repository-Eingabe.");
  }

  let owner = "";
  let name = "";
  let branchFromUrl: string | undefined;

  if (/^https:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new ProjectImportError("Ungültige GitHub-URL.");
    }
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname.toLowerCase() !== "github.com" ||
      parsed.port !== "" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      throw new ProjectImportError("Nur öffentliche https://github.com/owner/repo-Links sind erlaubt.");
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length < 2) {
      throw new ProjectImportError("Die URL muss Owner und Repository enthalten.");
    }
    owner = parts[0];
    name = parts[1].replace(/\.git$/i, "");
    if (parts.length > 2) {
      if (parts[2] !== "tree" || parts.length < 4) {
        throw new ProjectImportError("Nicht unterstützter GitHub-Pfad. Nutze owner/repo oder /tree/branch.");
      }
      branchFromUrl = decodeURIComponent(parts.slice(3).join("/"));
    }
  } else if (trimmed.includes("://") || trimmed.includes("@")) {
    throw new ProjectImportError("Nur https://github.com/owner/repo oder owner/repo ist erlaubt.");
  } else {
    const clean = trimmed.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
    const parts = clean.split("/");
    if (parts.length !== 2) {
      throw new ProjectImportError("Format: owner/repo oder https://github.com/owner/repo.");
    }
    [owner, name] = parts;
  }

  if (!OWNER_RE.test(owner) || !REPO_RE.test(name) || name === "." || name === ".." || name.includes("..")) {
    throw new ProjectImportError("Ungültiger GitHub-Owner oder Repository-Name.");
  }

  let branch: string | undefined;
  if (typeof branchOverride === "string" && branchOverride.trim() !== "") {
    branch = branchOverride.trim();
  } else if (branchFromUrl) {
    branch = branchFromUrl;
  }
  if (branch !== undefined && !isValidBranchName(branch)) {
    throw new ProjectImportError("Ungültiger Branch-Name.");
  }

  return {
    owner,
    name,
    repo: `${owner}/${name}`,
    branch,
  };
}

export function sanitizeFocusNote(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, MAX_FOCUS_NOTE);
}

export function githubHeaders(accept = "application/vnd.github+json"): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    "User-Agent": "NexusTower-OS/0.6.2",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function fetchAllowedUrlBytes(
  url: string,
  options?: { headers?: Record<string, string>; maxBytes?: number; timeoutMs?: number },
): Promise<{ status: number; ok: boolean; bytes: Uint8Array }> {
  const parsed = new URL(url);
  if (
    parsed.protocol !== "https:" ||
    parsed.port !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    !ALLOWED_PUBLIC_ORIGINS.has(parsed.origin)
  ) {
    throw new ProjectImportError("Nicht erlaubtes Ziel.", 400);
  }

  const maxBytes = options?.maxBytes ?? MAX_RESPONSE_BYTES;
  const timeoutMs = options?.timeoutMs ?? FETCH_TIMEOUT_MS;
  const res = await fetch(parsed.toString(), {
    method: "GET",
    headers: options?.headers ?? { "User-Agent": "NexusTower-OS/0.6.2" },
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.body) {
    return { status: res.status, ok: res.ok, bytes: new Uint8Array(0) };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new ProjectImportError("GitHub-Antwort überschreitet Größenlimit.", 413);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { status: res.status, ok: res.ok, bytes: merged };
}

export async function fetchGitHubBounded(
  path: string,
  options?: { accept?: string; maxBytes?: number; timeoutMs?: number },
): Promise<{ status: number; ok: boolean; text: string }> {
  if (!path.startsWith("/") || path.includes("://") || path.includes("..")) {
    throw new ProjectImportError("Interner API-Pfad ungültig.", 400);
  }
  const res = await fetchAllowedUrlBytes(`https://api.github.com${path}`, {
    headers: githubHeaders(options?.accept),
    maxBytes: options?.maxBytes,
    timeoutMs: options?.timeoutMs,
  });
  return {
    status: res.status,
    ok: res.ok,
    text: new TextDecoder("utf-8", { fatal: false }).decode(res.bytes),
  };
}

/**
 * Parses git smart-HTTP pkt-line refs text to extract HEAD symref, default branch and commit SHAs.
 */
export function parseGitInfoRefs(text: string): {
  defaultBranch: string | null;
  headSha: string | null;
  branches: Record<string, string>;
} {
  const branches: Record<string, string> = {};
  let defaultBranch: string | null = null;
  let headSha: string | null = null;

  const symrefMatch = text.match(/symref=HEAD:refs\/heads\/([A-Za-z0-9._/-]+)/);
  if (symrefMatch && isValidBranchName(symrefMatch[1])) {
    defaultBranch = symrefMatch[1];
  }

  const headMatch = text.match(/([0-9a-f]{40}) HEAD[\0\s]/);
  if (headMatch) headSha = headMatch[1];

  for (const m of text.matchAll(/([0-9a-f]{40}) refs\/heads\/([A-Za-z0-9._/-]+)/g)) {
    if (isValidBranchName(m[2])) {
      branches[m[2]] = m[1];
    }
  }

  return { defaultBranch, headSha, branches };
}

/**
 * Read-only in-memory USTAR tar parser: lists regular file paths and captures
 * small text contents for requested key manifests without touching the filesystem.
 */
export function extractTarRegularFiles(
  tarBytes: Uint8Array,
  shouldReadContent: (relPath: string) => boolean,
): { paths: string[]; contents: Map<string, string> } {
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const paths: string[] = [];
  const contents = new Map<string, string>();

  const readString = (start: number, len: number): string => {
    let end = start;
    const max = Math.min(start + len, tarBytes.byteLength);
    while (end < max && tarBytes[end] !== 0) end++;
    return decoder.decode(tarBytes.subarray(start, end));
  };

  let offset = 0;
  let pendingPaxPath: string | null = null;
  let pendingLongName: string | null = null;

  while (offset + 512 <= tarBytes.byteLength) {
    // Two zero blocks mark end of archive.
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (tarBytes[offset + i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = readString(offset, 100);
    const sizeRaw = readString(offset + 124, 12).trim();
    const typeFlag = tarBytes[offset + 156];
    const prefix = readString(offset + 345, 155);
    const size = Number.parseInt(sizeRaw || "0", 8);
    if (!Number.isFinite(size) || size < 0) break;

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    const nextOffset = dataStart + Math.ceil(size / 512) * 512;
    if (dataEnd > tarBytes.byteLength) break;

    const typeChar = typeFlag === 0 ? "0" : String.fromCharCode(typeFlag);

    if (typeChar === "x") {
      // POSIX PAX extended header: extract `path=...` if present.
      const paxText = decoder.decode(tarBytes.subarray(dataStart, dataEnd));
      const match = paxText.match(/^\d+ path=(.+)\n/m);
      if (match) pendingPaxPath = match[1].trim();
    } else if (typeChar === "L") {
      pendingLongName = decoder.decode(tarBytes.subarray(dataStart, dataEnd)).replace(/\0+$/, "").trim();
    } else if (typeChar === "0") {
      const fullName = pendingPaxPath ?? pendingLongName ?? (prefix ? `${prefix}/${rawName}` : rawName);
      pendingPaxPath = null;
      pendingLongName = null;

      // Strip top-level GitHub archive folder `<repo>-<ref>/`.
      const slashIdx = fullName.indexOf("/");
      const relPath = slashIdx >= 0 ? fullName.slice(slashIdx + 1) : fullName;
      if (
        relPath &&
        !relPath.startsWith("/") &&
        !relPath.includes("..") &&
        !relPath.includes("\\")
      ) {
        if (paths.length < MAX_SAMPLE_PATHS) {
          paths.push(relPath);
        }
        if (size <= 120_000 && shouldReadContent(relPath) && contents.size < 12) {
          contents.set(relPath, decoder.decode(tarBytes.subarray(dataStart, dataEnd)));
        }
      }
    } else {
      // Skip directories, symlinks, hardlinks and special entries.
      pendingPaxPath = null;
      pendingLongName = null;
    }

    offset = nextOffset;
  }

  return { paths, contents };
}

function detectLicenseFromText(text: string): string | null {
  const head = text.slice(0, 600);
  if (/MIT License/i.test(head)) return "MIT";
  if (/Apache License\s*,?\s*Version 2\.0/i.test(head)) return "Apache-2.0";
  if (/GNU GENERAL PUBLIC LICENSE\s+Version 3/i.test(head)) return "GPL-3.0";
  if (/ISC License/i.test(head)) return "ISC";
  if (/BSD 3-Clause/i.test(head)) return "BSD-3-Clause";
  return null;
}

async function importViaCodeloadFallback(
  target: ParsedGitHubTarget,
  focusNote: string,
): Promise<ImportedProjectSnapshot> {
  const refsUrl = `https://github.com/${target.owner}/${target.name}.git/info/refs?service=git-upload-pack`;
  const refsRes = await fetchAllowedUrlBytes(refsUrl, {
    headers: { "User-Agent": "git/2.43.0 NexusTower-OS/0.6.2" },
    maxBytes: 512_000,
    timeoutMs: 8_000,
  });
  if (refsRes.status === 404 || refsRes.status === 401) {
    throw new ProjectImportError(
      `Repository ${target.repo} wurde auf GitHub nicht gefunden (oder ist privat ohne GITHUB_TOKEN).`,
      404,
    );
  }
  if (!refsRes.ok) {
    throw new ProjectImportError(
      `GitHub-Fallback fehlgeschlagen (HTTP ${refsRes.status}) beim Laden von ${target.repo}.`,
      502,
    );
  }
  const refsText = new TextDecoder("latin1").decode(refsRes.bytes);
  const refs = parseGitInfoRefs(refsText);
  const branch = target.branch || refs.defaultBranch || "main";
  const commitSha = refs.branches[branch] ?? refs.headSha ?? "";
  if (target.branch && !refs.branches[target.branch]) {
    throw new ProjectImportError(`Branch „${target.branch}“ existiert in ${target.repo} nicht.`, 404);
  }

  const archiveUrl = `https://codeload.github.com/${target.owner}/${target.name}/tar.gz/refs/heads/${encodeURIComponent(branch)}`;
  const archiveRes = await fetchAllowedUrlBytes(archiveUrl, {
    headers: { "User-Agent": "NexusTower-OS/0.6.2" },
    maxBytes: MAX_ARCHIVE_COMPRESSED_BYTES,
    timeoutMs: 18_000,
  });
  if (archiveRes.status === 404) {
    throw new ProjectImportError(`Archiv für ${target.repo} (${branch}) nicht gefunden.`, 404);
  }
  if (!archiveRes.ok) {
    throw new ProjectImportError(`GitHub-Archiv nicht erreichbar (HTTP ${archiveRes.status}).`, 502);
  }

  let tarBytes: Uint8Array;
  try {
    tarBytes = gunzipSync(archiveRes.bytes, { maxOutputLength: MAX_ARCHIVE_UNCOMPRESSED_BYTES });
  } catch {
    throw new ProjectImportError("Archiv ist größer als das In-Memory-Limit (40 MB).", 413);
  }

  const { paths, contents } = extractTarRegularFiles(tarBytes, (rel) => {
    const lower = rel.toLowerCase();
    return (
      lower === "readme.md" ||
      rel === "package.json" ||
      rel === "render.yaml" ||
      /^license(\.[a-z0-9]+)?$/i.test(rel) ||
      /^\.github\/workflows\/.+\.ya?ml$/i.test(rel)
    );
  });

  const readmeKey = [...contents.keys()].find((k) => k.toLowerCase() === "readme.md");
  const readmeExcerpt = readmeKey ? (contents.get(readmeKey) ?? "").trim().slice(0, MAX_README_CHARS) : "";
  const licenseKey = [...contents.keys()].find((k) => /^license(\.[a-z0-9]+)?$/i.test(k));
  const license = licenseKey ? detectLicenseFromText(contents.get(licenseKey) ?? "") : null;

  const keyFiles: Array<{ path: string; summary: string }> = [];
  if (contents.has("package.json")) {
    keyFiles.push({ path: "package.json", summary: summarizePackageJson(contents.get("package.json")!) });
  }
  if (contents.has("render.yaml")) {
    keyFiles.push({ path: "render.yaml", summary: summarizeRenderYaml(contents.get("render.yaml")!) });
  }
  for (const wf of paths.filter((p) => /^\.github\/workflows\/.+\.ya?ml$/i.test(p)).slice(0, 2)) {
    if (contents.has(wf)) {
      keyFiles.push({ path: wf, summary: summarizeWorkflow(contents.get(wf)!) });
    }
  }

  // Infer primary language from real file extensions.
  const extCounts = new Map<string, number>();
  const extNames: Record<string, string> = {
    ts: "TypeScript",
    tsx: "TypeScript",
    js: "JavaScript",
    jsx: "JavaScript",
    py: "Python",
    go: "Go",
    rs: "Rust",
    kt: "Kotlin",
    java: "Java",
    swift: "Swift",
  };
  for (const p of paths) {
    const m = p.match(/\.([a-z0-9]+)$/i);
    const lang = m ? extNames[m[1].toLowerCase()] : undefined;
    if (lang) extCounts.set(lang, (extCounts.get(lang) ?? 0) + 1);
  }
  const topLang = [...extCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  // Optional real repo description from GitHub HTML og:description (non-fatal).
  let description: string | null = null;
  try {
    const htmlRes = await fetchAllowedUrlBytes(`https://github.com/${target.owner}/${target.name}`, {
      headers: { Accept: "text/html", "User-Agent": "NexusTower-OS/0.6.2" },
      maxBytes: 400_000,
      timeoutMs: 6_000,
    });
    if (htmlRes.ok) {
      const html = new TextDecoder("utf-8", { fatal: false }).decode(htmlRes.bytes);
      const descMatch = html.match(/<meta\s+(?:property="og:description"\s+content="([^"]*)"|content="([^"]*)"\s+property="og:description")/i);
      const rawDesc = (descMatch?.[1] ?? descMatch?.[2] ?? "").trim();
      if (rawDesc && !/^Contribute to .* development by creating an account/i.test(rawDesc)) {
        description = rawDesc.replace(/\s+/g, " ").slice(0, 260);
      }
    }
  } catch {
    description = null;
  }

  const metadata: ImportedRepoMetadata = {
    description,
    language: topLang,
    defaultBranch: branch,
    archived: false,
    stars: 0,
    openIssues: 0,
    license,
    htmlUrl: `https://github.com/${target.owner}/${target.name}`,
    isPrivate: false,
  };

  return distributeProjectToTower({
    owner: target.owner,
    name: target.name,
    branch,
    commitSha: commitSha || "HEAD",
    treeSha: commitSha || "tarball",
    metadata,
    paths,
    treeTruncated: paths.length >= MAX_SAMPLE_PATHS,
    readmeExcerpt,
    keyFiles,
    focusNote,
    source: "github-api",
  });
}

function summarizePackageJson(text: string): string {
  try {
    const pkg = JSON.parse(text) as {
      name?: string;
      version?: string;
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    const scripts = Object.keys(pkg.scripts ?? {}).slice(0, 6).join(", ") || "keine";
    const deps = Object.keys(pkg.dependencies ?? {}).length;
    return `${pkg.name ?? "Projekt"} ${pkg.version ? "v" + pkg.version : ""} · ${deps} Abhängigkeiten · Scripts: ${scripts}`.trim();
  } catch {
    return "package.json gefunden (JSON nicht lesbar)";
  }
}

function summarizeRenderYaml(text: string): string {
  const plans = [...text.matchAll(/^\s*plan:\s*([^\s#]+)/gm)].map((m) => m[1]);
  const hasHealth = /healthCheckPath\s*:/i.test(text);
  return `Render-Blueprint · Pläne: ${plans.length ? [...new Set(plans)].join(", ") : "unbekannt"} · Healthcheck: ${hasHealth ? "ja" : "nein"}`;
}

function summarizeWorkflow(text: string): string {
  const nameMatch = text.match(/^\s*name:\s*(.+)$/m);
  const hasTests = /npm test|pytest|go test|cargo test|gradle test/i.test(text);
  return `Workflow${nameMatch ? " „" + nameMatch[1].trim().replace(/^["']|["']$/g, "").slice(0, 60) + "“" : ""} · Tests erkannt: ${hasTests ? "ja" : "nein"}`;
}

function buildFloorAnalysis(
  floorId: number,
  paths: string[],
  metadata: ImportedRepoMetadata,
  keyFiles: Array<{ path: string; summary: string }>,
  focusNote: string,
  workflowPaths: string[],
): FloorAnalysis {
  const floor = floors[floorId];
  const cluster = MISSION_CLUSTERS.find((c) => c.floorIds.includes(floorId))!;

  // Standing safety invariant: F46 release gate stays strictly locked.
  if (floorId === 46) {
    const securityHits = paths.filter((p) => /security|codeql|sast|audit/i.test(p)).slice(0, 4);
    const testHits = paths.filter((p) => /(^|\/)(tests?|__tests__|spec)(\/|$)|\.(test|spec)\./i.test(p)).slice(0, 4);
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: "LOCKED",
      summary: "Release-Gate bleibt im Code strikt gesperrt (manuelle Inhaber-Freigabe erforderlich).",
      findings: [
        "F46-Guard ist aktiv und wird durch einen Repo-Import nicht geöffnet.",
        `${testHits.length} Test-Pfade und ${securityHits.length} Security-Pfade im geladenen Baum erkannt.`,
      ],
      files: [...new Set([...workflowPaths.slice(0, 2), ...testHits.slice(0, 2), ...securityHits.slice(0, 2)])].slice(0, 6),
      nextSteps: [
        "Tests, Build und Sicherheitsprüfung vollständig prüfen.",
        "Veröffentlichung nur nach ausdrücklicher manueller Freigabe durch den Inhaber.",
      ],
      matchedCount: securityHits.length + testHits.length,
      checkedCount: paths.length,
    };
  }

  const re = signals[floorId];
  const matched = re ? paths.filter((p) => re.test(p)) : [];

  // Special real floor insights using actual repository structure.
  if (floorId === 0) {
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: "READY",
      summary: `${paths.length} Dateien auf ${metadata.defaultBranch} eingelesen (${metadata.language ?? "Sprache offen"}).`,
      findings: [
        metadata.description ? `Beschreibung: ${metadata.description}` : "Keine Repository-Beschreibung hinterlegt.",
        metadata.archived ? "Hinweis: Repository ist archiviert." : `Offene Issues: ${metadata.openIssues} · Lizenz: ${metadata.license ?? "nicht angegeben"}.`,
      ],
      files: keyFiles.map((k) => k.path).slice(0, 6),
      nextSteps: focusNote
        ? [`Aktive Fokus-Notiz auf alle 4 Missions-Cluster anwenden: „${focusNote}“`]
        : ["In Missionen den wichtigsten Cluster wählen und per Etagen-Zoom vertiefen."],
      matchedCount: paths.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 3) {
    const srcFiles = paths.filter((p) => /\.(ts|tsx|js|jsx|py|go|rs|java|kt)$/i.test(p) && !/tests?\//i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: srcFiles.length ? "READY" : "OPEN",
      summary: `${srcFiles.length} Quellcodedateien bereit für gezielte Weiterentwicklung.`,
      findings: [
        keyFiles.find((k) => k.path === "package.json")?.summary ?? `${srcFiles.length} Programmdateien im Dateibaum gefunden.`,
        ...(focusNote ? [`Fokus-Auftrag: ${focusNote}`] : []),
      ],
      files: srcFiles.slice(0, 6),
      nextSteps: [
        "Feature-Auftrag im Studio auf einen konkreten Dateipfad eingrenzen.",
        "Änderung erst nach Test- & Build-Prüfung auf F09 übernehmen.",
      ],
      matchedCount: srcFiles.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 9) {
    const testFiles = paths.filter((p) => /(^|\/)(tests?|__tests__|spec)(\/|$)|\.(test|spec)\./i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: testFiles.length ? "READY" : "FINDING",
      summary: testFiles.length
        ? `${testFiles.length} Testdateien erkannt. Ausführergebnisse über den Cloud-Tab prüfen.`
        : "Keine Testdateien im Dateibaum erkannt.",
      findings: [
        workflowPaths.length
          ? `${workflowPaths.length} GitHub-Actions-Workflow(s) im Repo vorhanden.`
          : "Kein CI-Workflow unter .github/workflows gefunden.",
        testFiles.length
          ? "Dateinamen bestätigen noch keine bestandenen Läufe — echten CI-Status im Tab Cloud ansehen."
          : "Kritische Pfade sollten durch automatisierte Tests abgesichert werden.",
      ],
      files: testFiles.slice(0, 6),
      nextSteps: testFiles.length
        ? ["Letzte Workflow-Läufe im Tab Cloud kontrollieren.", "Neue Änderungen stets mit Regressionstest ergänzen."]
        : ["Minimalen Test-Workflow für Kernfunktionen ergänzen."],
      matchedCount: testFiles.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 10) {
    const ciOrLogs = paths.filter((p) => /error|debug|log|fix|retry|workflows\//i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: ciOrLogs.length ? "READY" : "OPEN",
      summary: `${ciOrLogs.length} Dateien für Fehlerdiagnose, Logs oder CI-Abläufe gefunden.`,
      findings: [
        metadata.openIssues > 0
          ? `${metadata.openIssues} offene Issues laut GitHub-API vorhanden.`
          : "Keine offenen GitHub-Issues gemeldet.",
      ],
      files: ciOrLogs.slice(0, 6),
      nextSteps: ["Fehlgeschlagene CI-Läufe im Cloud-Tab prüfen und Ursache isolieren."],
      matchedCount: ciOrLogs.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 5) {
    const agentFiles = paths.filter((p) => /agent|swarm|mesh|router|workflow|llm|prompt/i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: agentFiles.length ? "READY" : "FINDING",
      summary: agentFiles.length
        ? `${agentFiles.length} Dateien für Agenten-Orchestrierung oder Workflows erkannt.`
        : "Noch keine expliziten Agenten- oder Workflow-Module erkannt.",
      findings: [
        workflowPaths.length ? `CI-Automatisierung über ${workflowPaths.length} Workflow(s).` : "Noch keine GitHub-Actions-Automatisierung.",
        ...(focusNote ? [`Aktive Ausrichtung: ${focusNote}`] : []),
      ],
      files: agentFiles.slice(0, 6),
      nextSteps: [
        "Wiederkehrende Prüf- oder Bauaufgaben in isolierte Workflows bündeln.",
        "Stärkere Agenten-Rollen erst über kleine, testbare Teilaufgaben ausbauen.",
      ],
      matchedCount: agentFiles.length,
      checkedCount: paths.length,
    };
  }

  if (floorId === 4 || floorId === 1 || floorId === 50) {
    const docOrUi = paths.filter((p) => /readme|docs\/|landing|index\.html|\.tsx$/i.test(p));
    return {
      floorId,
      code: floor.code,
      name: floor.name,
      clusterId: cluster.id,
      status: docOrUi.length ? "READY" : "OPEN",
      summary: floorId === 50
        ? `Apex bündelt alle 4 Missions-Cluster für ${metadata.htmlUrl.replace("https://github.com/", "")}.`
        : `${docOrUi.length} Einstiegs-, UI- oder Doku-Dateien als Innovationsbasis erkannt.`,
      findings: [
        metadata.license ? `Lizenz erkannt: ${metadata.license}` : "Noch keine Lizenzdatei erkannt.",
        `${paths.length} Dateien bilden die reale Wissensbasis für neue Produktideen.`,
      ],
      files: docOrUi.slice(0, 6),
      nextSteps: [
        floorId === 50
          ? "Nächsten Fokus-Schritt über das Studio oder GitHub Codespaces starten."
          : "Auf Basis von README & UI den nächsten messbaren Nutzerschritt entwerfen.",
      ],
      matchedCount: docOrUi.length,
      checkedCount: paths.length,
    };
  }

  const hasMatch = matched.length > 0;
  return {
    floorId,
    code: floor.code,
    name: floor.name,
    clusterId: cluster.id,
    status: re ? (hasMatch ? "READY" : "FINDING") : "OPEN",
    summary: re
      ? hasMatch
        ? `${matched.length} passende Dateien in ${paths.length} geprüften Pfaden erkannt.`
        : `Keine direkt passenden Dateinamen in ${paths.length} Pfaden gefunden.`
      : `Konzept-Etage bereit für ${cluster.title.toLowerCase()} (manuelle Einordnung im Studio).`,
    findings: re
      ? [
          hasMatch
            ? `Reale Treffer: ${matched.slice(0, 3).join(", ")}.`
            : `Noch kein offensichtliches Modul für „${floor.name}“ erkannt.`,
          "Hinweis: Namensabgleich über den Dateibaum — keine automatische Funktionsabnahme.",
        ]
      : ["Für diese strategische Etage gibt es keinen automatischen Datei-Detektor."],
    files: matched.slice(0, 6),
    nextSteps: hasMatch
      ? [`Relevante Dateien (${matched[0]}) im Etagen-Zoom oder Studio weiter prüfen.`]
      : [`Prüfen, ob „${floor.name}“ für dieses Projekt sinnvoll ist oder bewusst offen bleibt.`],
    matchedCount: matched.length,
    checkedCount: paths.length,
  };
}

/**
 * Distributes a verified GitHub tree across all 4 mission clusters and all 51
 * real floor definitions without fabricating execution results.
 */
export function distributeProjectToTower(params: {
  owner: string;
  name: string;
  branch: string;
  commitSha: string;
  treeSha: string;
  metadata: ImportedRepoMetadata;
  paths: string[];
  treeTruncated: boolean;
  readmeExcerpt: string;
  keyFiles: Array<{ path: string; summary: string }>;
  focusNote: string;
  source: "github-api" | "offline-browser";
}): ImportedProjectSnapshot {
  const workflowPaths = params.paths.filter((p) => /^\.github\/workflows\/.+\.ya?ml$/i.test(p));
  const floorAnalyses: Record<number, FloorAnalysis> = {};

  for (const fl of floors) {
    floorAnalyses[fl.floorId] = buildFloorAnalysis(
      fl.floorId,
      params.paths,
      params.metadata,
      params.keyFiles,
      params.focusNote,
      workflowPaths,
    );
  }

  const clusters: MissionClusterReport[] = MISSION_CLUSTERS.map((spec) => {
    const items = spec.floorIds.map((fid) => floorAnalyses[fid]);
    const readyCount = items.filter((i) => i.status === "READY").length;
    const findingCount = items.filter((i) => i.status === "FINDING").length;
    const lockedCount = items.filter((i) => i.status === "LOCKED").length;
    const uniqueFiles = [...new Set(items.flatMap((i) => i.files))].slice(0, 6);
    const rep = floorAnalyses[spec.representativeFloorId];
    const highlights = [
      rep.summary,
      `${readyCount} bereit · ${findingCount} Lücken${lockedCount ? ` · ${lockedCount} gesperrt` : ""}`,
    ];
    if (params.focusNote && spec.id === "develop") {
      highlights.unshift(`Fokus: ${params.focusNote}`);
    }
    const nextSteps = [...new Set(items.flatMap((i) => i.nextSteps))].slice(0, 3);
    return {
      id: spec.id,
      title: spec.title,
      subtitle: spec.subtitle,
      accent: spec.accent,
      representativeFloorId: spec.representativeFloorId,
      floorCount: spec.floorIds.length,
      readyCount,
      findingCount,
      lockedCount,
      highlights,
      keyFiles: uniqueFiles,
      nextSteps,
      floorIds: [...spec.floorIds],
    };
  });

  return {
    repo: `${params.owner}/${params.name}`,
    owner: params.owner,
    name: params.name,
    branch: params.branch,
    commitSha: params.commitSha,
    treeSha: params.treeSha,
    importedAt: new Date().toISOString(),
    focusNote: params.focusNote,
    metadata: params.metadata,
    filesCount: params.paths.length,
    treeTruncated: params.treeTruncated,
    samplePaths: params.paths.slice(0, 80),
    readmeExcerpt: params.readmeExcerpt,
    keyFiles: params.keyFiles,
    clusters,
    floors: floorAnalyses,
    source: params.source,
  };
}

/**
 * Fetches real repository metadata, commit, file tree, README and key manifests
 * from api.github.com and distributes them across the 4 tower mission clusters.
 */
export async function importGitHubProject(
  repoInput: unknown,
  options?: { branch?: unknown; focusNote?: unknown },
): Promise<ImportedProjectSnapshot> {
  const target = parseGitHubRepo(repoInput, options?.branch);
  const focusNote = sanitizeFocusNote(options?.focusNote);

  const repoRes = await fetchGitHubBounded(`/repos/${target.owner}/${target.name}`);
  if (repoRes.status === 404) {
    throw new ProjectImportError(`Repository ${target.repo} wurde auf GitHub nicht gefunden (oder ist privat ohne GITHUB_TOKEN).`, 404);
  }
  if (repoRes.status === 403 || repoRes.status === 429) {
    // Shared cloud IPs often hit unauthenticated api.github.com limits; read real repo tree via codeload tarball.
    return importViaCodeloadFallback(target, focusNote);
  }
  if (!repoRes.ok) {
    throw new ProjectImportError(`GitHub-API-Fehler (${repoRes.status}) beim Laden von ${target.repo}.`, 502);
  }

  const repoJson = JSON.parse(repoRes.text) as {
    description?: string | null;
    language?: string | null;
    default_branch?: string;
    archived?: boolean;
    stargazers_count?: number;
    open_issues_count?: number;
    license?: { spdx_id?: string; name?: string } | null;
    html_url?: string;
    private?: boolean;
  };

  const defaultBranch = repoJson.default_branch || "main";
  const branch = target.branch || defaultBranch;

  const commitRes = await fetchGitHubBounded(
    `/repos/${target.owner}/${target.name}/commits/${encodeURIComponent(branch)}`,
  );
  if (commitRes.status === 404) {
    throw new ProjectImportError(`Branch „${branch}“ existiert in ${target.repo} nicht.`, 404);
  }
  if (!commitRes.ok) {
    throw new ProjectImportError(`Commit-Abfrage fehlgeschlagen (${commitRes.status}).`, 502);
  }
  const commitJson = JSON.parse(commitRes.text) as {
    sha: string;
    commit?: { tree?: { sha?: string } };
  };
  const commitSha = commitJson.sha;
  const treeSha = commitJson.commit?.tree?.sha ?? commitSha;

  const treeRes = await fetchGitHubBounded(
    `/repos/${target.owner}/${target.name}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
  );
  if (!treeRes.ok) {
    throw new ProjectImportError(`Dateibaum konnte nicht geladen werden (${treeRes.status}).`, 502);
  }
  const treeJson = JSON.parse(treeRes.text) as {
    truncated?: boolean;
    tree?: Array<{ path?: string; type?: string }>;
  };
  const paths = (treeJson.tree ?? [])
    .filter((entry) => entry.type === "blob" && typeof entry.path === "string")
    .map((entry) => entry.path as string)
    .slice(0, MAX_SAMPLE_PATHS);

  const metadata: ImportedRepoMetadata = {
    description: repoJson.description ?? null,
    language: repoJson.language ?? null,
    defaultBranch: branch,
    archived: repoJson.archived === true,
    stars: Number(repoJson.stargazers_count ?? 0),
    openIssues: Number(repoJson.open_issues_count ?? 0),
    license: repoJson.license?.spdx_id ?? repoJson.license?.name ?? null,
    htmlUrl: `https://github.com/${target.owner}/${target.name}`,
    isPrivate: repoJson.private === true,
  };

  // Optional README + key manifests (non-fatal if missing).
  let readmeExcerpt = "";
  try {
    const readmeRes = await fetchGitHubBounded(
      `/repos/${target.owner}/${target.name}/readme?ref=${encodeURIComponent(branch)}`,
      { accept: "application/vnd.github.raw+json", maxBytes: 120_000, timeoutMs: 6_000 },
    );
    if (readmeRes.ok) {
      readmeExcerpt = readmeRes.text.trim().slice(0, MAX_README_CHARS);
    }
  } catch {
    readmeExcerpt = "";
  }

  const keyFileCandidates = [
    "package.json",
    "render.yaml",
    ...paths.filter((p) => /^\.github\/workflows\/.+\.ya?ml$/i.test(p)).slice(0, 2),
  ].filter((p, idx, arr) => paths.includes(p) && arr.indexOf(p) === idx);

  const keyFiles: Array<{ path: string; summary: string }> = [];
  for (const filePath of keyFileCandidates.slice(0, 4)) {
    try {
      const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
      const fileRes = await fetchGitHubBounded(
        `/repos/${target.owner}/${target.name}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
        { accept: "application/vnd.github.raw+json", maxBytes: MAX_KEY_FILE_BYTES, timeoutMs: 6_000 },
      );
      if (!fileRes.ok) continue;
      if (filePath === "package.json") {
        keyFiles.push({ path: filePath, summary: summarizePackageJson(fileRes.text) });
      } else if (filePath === "render.yaml") {
        keyFiles.push({ path: filePath, summary: summarizeRenderYaml(fileRes.text) });
      } else {
        keyFiles.push({ path: filePath, summary: summarizeWorkflow(fileRes.text) });
      }
    } catch {
      // Non-fatal: keep tree-level analysis intact.
    }
  }

  return distributeProjectToTower({
    owner: target.owner,
    name: target.name,
    branch,
    commitSha,
    treeSha,
    metadata,
    paths,
    treeTruncated: treeJson.truncated === true || (treeJson.tree?.length ?? 0) > MAX_SAMPLE_PATHS,
    readmeExcerpt,
    keyFiles,
    focusNote,
    source: "github-api",
  });
}
