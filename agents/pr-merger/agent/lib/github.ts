/**
 * Lightweight GitHub REST API client using a fine-grained PAT from `process.env.GITHUB_TOKEN`.
 * Avoids bundling heavy SDKs to keep the eve serverless bundle small and cold starts fast.
 */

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
