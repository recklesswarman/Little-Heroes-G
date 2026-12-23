/**
 * Lightweight GitHub REST API client using a fine-grained PAT from `process.env.GITHUB_TOKEN`.
 * Avoids bundling heavy SDKs to keep the eve serverless bundle small and cold starts fast.
 */

import { inflateRawSync } from "node:zlib";
import { REPO_DEFAULT, type CheckRunLike } from "./policy.js";

export interface RepoRef {
  owner: string;
  repo: string;
  fullName: string;
}

export function getRepoRef(): RepoRef {
  const fullName = process.env.GITHUB_REPO?.trim() || REPO_DEFAULT;
  const parts = fullName.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid GITHUB_REPO value "${fullName}". Expected "owner/repo".`);
  }
  return { owner: parts[0], repo: parts[1], fullName };
}

function getToken(): string {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    throw new Error(
      "Missing GITHUB_TOKEN environment variable. Set a fine-grained GitHub PAT in Vercel env vars.",
    );
  }
  return token;
}

export interface GithubFetchOptions {
  method?: string;
  body?: unknown;
  accept?: string;
}

export async function githubRequest<T>(
  path: string,
  options: GithubFetchOptions = {},
): Promise<T> {
  const token = getToken();
  const url = path.startsWith("https://") ? path : `https://api.github.com${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: options.accept ?? "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "little-heroes-pr-merger-eve",
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    if (res.ok) {
      if (res.status === 204) return undefined as T;
      if (options.accept?.includes(".diff") || options.accept?.includes("text/plain")) {
        return (await res.text()) as T;
      }
      return (await res.json()) as T;
    }

    const text = await res.text().catch(() => "");
    // Retry transient 5xx / secondary rate limit errors briefly.
    if ((res.status >= 500 || res.status === 429) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      lastError = new Error(`GitHub API ${res.status} on ${path}: ${text.slice(0, 300)}`);
      continue;
    }
    throw new Error(`GitHub API ${res.status} on ${options.method ?? "GET"} ${path}: ${text.slice(0, 500)}`);
  }

  throw lastError ?? new Error(`GitHub API request failed on ${path}`);
}

export async function githubPaginate<T>(path: string, maxPages = 5): Promise<T[]> {
  const sep = path.includes("?") ? "&" : "?";
  const items: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const batch = await githubRequest<T[]>(`${path}${sep}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

export interface GithubPrListItem {
  number: number;
  title: string;
  draft: boolean;
  created_at: string;
  user: { login: string } | null;
  head: { ref: string; sha: string; repo?: { full_name: string } | null };
  base: { ref: string };
  labels: Array<{ name: string }>;
}

export interface GithubPrDetail extends GithubPrListItem {
  mergeable: boolean | null;
  mergeable_state: string;
  changed_files: number;
  body: string | null;
  state: string;
}

export interface GithubPrFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}

interface GithubCheckRunsResponse {
  total_count: number;
  check_runs: Array<{
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    completed_at: string | null;
    started_at: string | null;
    html_url?: string;
    app?: { slug?: string };
  }>;
}

export async function fetchCheckRunsForRef(ref: string): Promise<CheckRunLike[]> {
  const { owner, repo } = getRepoRef();
  const data = await githubRequest<GithubCheckRunsResponse>(
    `/repos/${owner}/${repo}/commits/${ref}/check-runs?per_page=100`,
  );
  // Sort oldest-first so latest check run per name wins during evaluation.
  const sorted = [...data.check_runs].sort((a, b) => {
    const ta = a.completed_at ?? a.started_at ?? "";
    const tb = b.completed_at ?? b.started_at ?? "";
    return ta.localeCompare(tb);
  });
  return sorted.map((c) => ({
    name: c.name,
    status: c.status,
    conclusion: c.conclusion,
    detailsUrl: c.html_url,
  }));
}

export async function fetchPrFiles(prNumber: number): Promise<GithubPrFile[]> {
  const { owner, repo } = getRepoRef();
  return githubPaginate<GithubPrFile>(`/repos/${owner}/${repo}/pulls/${prNumber}/files`, 3);
}

export async function dispatchWorkflow(
  workflowFile: string,
  inputs: Record<string, string>,
  ref = "main",
): Promise<string> {
  const { owner, repo } = getRepoRef();
  const dispatchedAt = new Date().toISOString();
  await githubRequest<void>(
    `/repos/${owner}/${repo}/actions/workflows/${workflowFile}/dispatches`,
    {
      method: "POST",
      body: { ref, inputs },
    },
  );
  return dispatchedAt;
}

export interface GithubWorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  head_sha: string;
  event: string;
}

export async function waitForWorkflowRun(
  workflowFile: string,
  dispatchedAtIso: string,
  options: { branch?: string; timeoutMs?: number; pollMs?: number } = {},
): Promise<{
  run: GithubWorkflowRun;
  jobs: Array<{
    name: string;
    status: string;
    conclusion: string | null;
    steps: Array<{ name: string; status: string; conclusion: string | null }>;
  }>;
}> {
  const { owner, repo } = getRepoRef();
  const branch = options.branch ?? "main";
  const timeoutMs = options.timeoutMs ?? 20 * 60 * 1000;
  const pollMs = options.pollMs ?? 15_000;
  const start = Date.now();
  const threshold = new Date(Date.parse(dispatchedAtIso) - 5_000).toISOString();

  let run: GithubWorkflowRun | undefined;
  while (Date.now() - start < timeoutMs) {
    const res = await githubRequest<{ workflow_runs: GithubWorkflowRun[] }>(
      `/repos/${owner}/${repo}/actions/workflows/${workflowFile}/runs?event=workflow_dispatch&branch=${encodeURIComponent(branch)}&per_page=10`,
    );
    run = res.workflow_runs
      .filter((r) => r.created_at >= threshold)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .at(-1);
    if (run) break;
    await new Promise((r) => setTimeout(r, Math.min(pollMs, 10_000)));
  }

  if (!run) {
    throw new Error(`Timed out waiting for ${workflowFile} run to appear after ${dispatchedAtIso}`);
  }

  while (run.status !== "completed" && Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, pollMs));
    run = await githubRequest<GithubWorkflowRun>(
      `/repos/${owner}/${repo}/actions/runs/${run.id}`,
    );
  }

  const jobsRes = await githubRequest<{
    jobs: Array<{
      name: string;
      status: string;
      conclusion: string | null;
      steps: Array<{ name: string; status: string; conclusion: string | null }>;
    }>;
  }>(`/repos/${owner}/${repo}/actions/runs/${run.id}/jobs?per_page=50`);

  return { run, jobs: jobsRes.jobs };
}

export async function ensureLabelExists(name: string, color: string, description: string): Promise<void> {
  const { owner, repo } = getRepoRef();
  try {
    await githubRequest(`/repos/${owner}/${repo}/labels/${encodeURIComponent(name)}`);
  } catch {
    await githubRequest(`/repos/${owner}/${repo}/labels`, {
      method: "POST",
      body: { name, color, description },
    }).catch(() => {
      // Ignore race if label was created concurrently.
    });
  }
}

export type PrUpdateResultStatus =
  | "updated"
  | "patched"
  | "ci_dispatched"
  | "ci_already_exists"
  | "conflict"
  | "patch_failed"
  | "pr_not_open"
  | "pr_is_draft"
  | "fork_pr"
  | "wrong_base"
  | "sha_mismatch"
  | "workflow_permission_denied"
  | "push_failed"
  | (string & {});

export interface PrUpdateResultPayload {
  status: PrUpdateResultStatus;
  mode?: string;
  head_sha?: string;
  pushed?: boolean;
  message?: string;
  conflicts?: string[];
}

export function parsePrUpdateResult(raw: string): PrUpdateResultPayload | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.status !== "string" || obj.status.trim().length === 0) {
      return null;
    }
    const result: PrUpdateResultPayload = {
      status: obj.status.trim(),
    };
    if (typeof obj.mode === "string") result.mode = obj.mode;
    if (typeof obj.head_sha === "string") result.head_sha = obj.head_sha;
    if (typeof obj.pushed === "boolean") result.pushed = obj.pushed;
    if (typeof obj.message === "string") result.message = obj.message;
    if (Array.isArray(obj.conflicts) && obj.conflicts.every((c) => typeof c === "string")) {
      result.conflicts = obj.conflicts;
    }
    return result;
  } catch {
    return null;
  }
}

/**
 * Extracts a single UTF-8 text file from a ZIP buffer using the ZIP Central Directory.
 * Supports both stored (method 0) and raw deflate (method 8) entries, including
 * streaming/data-descriptor archives produced by `actions/upload-artifact`.
 */
export function extractFileFromZip(zipBuffer: Buffer, fileName: string): string | null {
  if (zipBuffer.length < 22) return null;

  // Locate End of Central Directory (EOCD) record signature 0x06054b50.
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  const cdEnd = cdOffset + cdSize;
  if (cdOffset > zipBuffer.length || cdEnd > zipBuffer.length) return null;

  let pos = cdOffset;
  while (pos + 46 <= cdEnd) {
    if (zipBuffer.readUInt32LE(pos) !== 0x02014b50) break;
    const compressionMethod = zipBuffer.readUInt16LE(pos + 10);
    const compressedSize = zipBuffer.readUInt32LE(pos + 20);
    const nameLen = zipBuffer.readUInt16LE(pos + 28);
    const extraLen = zipBuffer.readUInt16LE(pos + 30);
    const commentLen = zipBuffer.readUInt16LE(pos + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen > cdEnd) break;

    const entryName = zipBuffer.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;

    if (entryName !== fileName && !entryName.endsWith(`/${fileName}`)) {
      continue;
    }

    if (localHeaderOffset + 30 > zipBuffer.length) return null;
    if (zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) return null;
    const lhNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuffer.length) return null;

    const compressedData = zipBuffer.subarray(dataStart, dataEnd);
    try {
      if (compressionMethod === 0) {
        return compressedData.toString("utf8");
      }
      if (compressionMethod === 8) {
        return inflateRawSync(compressedData).toString("utf8");
      }
    } catch {
      return null;
    }
    return null;
  }

  return null;
}

interface GithubWorkflowArtifact {
  id: number;
  name: string;
  expired: boolean;
  created_at: string;
}

export async function fetchPrUpdateResult(
  runId: number,
  prNumber: number,
): Promise<PrUpdateResultPayload | null> {
  const { owner, repo } = getRepoRef();
  const artifactName = `pr-agent-update-${prNumber}`;

  try {
    const res = await githubRequest<{ artifacts: GithubWorkflowArtifact[] }>(
      `/repos/${owner}/${repo}/actions/runs/${runId}/artifacts?per_page=30`,
    );
    const artifact = res.artifacts
      .filter((a) => !a.expired && a.name === artifactName)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .at(-1);
    if (!artifact) return null;

    const token = getToken();
    const initialRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/artifacts/${artifact.id}/zip`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "little-heroes-pr-merger-eve",
        },
        redirect: "manual",
      },
    );

    let zipRes = initialRes;
    if (
      initialRes.status === 301 ||
      initialRes.status === 302 ||
      initialRes.status === 303 ||
      initialRes.status === 307 ||
      initialRes.status === 308
    ) {
      const location = initialRes.headers.get("location");
      if (!location) return null;
      // Do not forward the GitHub Bearer token to the pre-signed blob storage URL.
      zipRes = await fetch(location);
    }

    if (!zipRes.ok) return null;

    const zipBuffer = Buffer.from(await zipRes.arrayBuffer());
    const rawJson = extractFileFromZip(zipBuffer, "result.json");
    if (!rawJson) return null;
    return parsePrUpdateResult(rawJson);
  } catch {
    return null;
  }
}
