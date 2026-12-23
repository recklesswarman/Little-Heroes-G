/**
 * Verifies files reported by GitHub's three-dot `/compare/main...<branch>` endpoint
 * against `main`'s current Git tree so squash-merged, amended, or cherry-picked branches
 * whose changes already exist identically on `main` are detected as superseded.
 */

import { githubRequest, type GithubFetchOptions } from "./github.js";

export const MAX_TRUNCATED_FALLBACK_FILES = 50;

export interface GithubCompareFile {
  filename: string;
  status: string;
  sha?: string;
  previous_filename?: string;
  additions?: number;
  deletions?: number;
  patch?: string;
}

export interface GithubGitTreeEntry {
  path: string;
  mode?: string;
  type: string;
  sha: string;
}

export interface GithubGitTreeResponse {
  sha: string;
  tree: GithubGitTreeEntry[];
  truncated?: boolean;
}

interface GithubContentResponse {
  type?: string;
  sha?: string;
}

export type MainBlobLookupResult =
  | { state: "present"; sha: string }
  | { state: "absent" }
  | { state: "unverified" };

export interface NetDiffResult<T extends GithubCompareFile = GithubCompareFile> {
  netFiles: T[];
  netChangedFileCount: number;
  supersededOrEmpty: boolean;
  usedTruncatedFallback: boolean;
  unverifiedFileCount: number;
}

export type GithubRequestFn = <T>(path: string, options?: GithubFetchOptions) => Promise<T>;

function encodeRepoPath(filePath: string): string {
  return filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function isNotFoundError(err: unknown): boolean {
  return err instanceof Error && /^GitHub API 404\b/.test(err.message);
}

/**
 * Pure check for whether a single compared file is already landed identically on `main`.
 * Fails safe (returns `false`) on any missing metadata, unknown status, or unverified lookup.
 */
async function isFileAlreadyLanded(
  file: GithubCompareFile,
  lookupMainPath: (path: string) => Promise<MainBlobLookupResult>,
): Promise<{ landed: boolean; unverified: boolean }> {
  if (file.status === "added" || file.status === "modified" || file.status === "changed" || file.status === "copied") {
    if (!file.sha) {
      return { landed: false, unverified: true };
    }
    const current = await lookupMainPath(file.filename);
    if (current.state === "unverified") {
      return { landed: false, unverified: true };
    }
    return {
      landed: current.state === "present" && current.sha === file.sha,
      unverified: false,
    };
  }

  if (file.status === "removed") {
    const current = await lookupMainPath(file.filename);
    if (current.state === "unverified") {
      return { landed: false, unverified: true };
    }
    return {
      landed: current.state === "absent",
      unverified: false,
    };
  }

  if (file.status === "renamed") {
    if (!file.previous_filename || !file.sha) {
      return { landed: false, unverified: true };
    }
    const prev = await lookupMainPath(file.previous_filename);
    if (prev.state === "unverified") {
      return { landed: false, unverified: true };
    }
    if (prev.state !== "absent") {
      return { landed: false, unverified: false };
    }
    const next = await lookupMainPath(file.filename);
    if (next.state === "unverified") {
      return { landed: false, unverified: true };
    }
    return {
      landed: next.state === "present" && next.sha === file.sha,
      unverified: false,
    };
  }

  // Unknown file status: fail safe and treat as non-superseded.
  return { landed: false, unverified: true };
}

/**
 * Pure synchronous evaluation of compared files against a complete `main` blob map (`path -> blob SHA`).
 */
export function evaluateNetDiffAgainstTree<T extends GithubCompareFile>(
  files: T[],
  mainBlobsByPath: Map<string, string>,
): { netFiles: T[]; netChangedFileCount: number; supersededOrEmpty: boolean } {
  const netFiles: T[] = [];

  for (const file of files) {
    if (file.status === "added" || file.status === "modified" || file.status === "changed" || file.status === "copied") {
      const mainSha = mainBlobsByPath.get(file.filename);
      if (file.sha && mainSha === file.sha) {
        continue;
      }
      netFiles.push(file);
      continue;
    }

    if (file.status === "removed") {
      if (!mainBlobsByPath.has(file.filename)) {
        continue;
      }
      netFiles.push(file);
      continue;
    }

    if (file.status === "renamed") {
      if (
        file.previous_filename &&
        file.sha &&
        !mainBlobsByPath.has(file.previous_filename) &&
        mainBlobsByPath.get(file.filename) === file.sha
      ) {
        continue;
      }
      netFiles.push(file);
      continue;
    }

    // Fail safe on any unknown status.
    netFiles.push(file);
  }

  return {
    netFiles,
    netChangedFileCount: netFiles.length,
    supersededOrEmpty: netFiles.length === 0,
  };
}

/**
 * Verifies compared files against `main`'s current tree using
 * `GET /repos/{owner}/{repo}/git/trees/main?recursive=1`, with bounded per-file
 * `GET /repos/{owner}/{repo}/contents/{path}?ref=main` fallback if the tree is truncated.
 */
export async function resolveNetDiffAgainstMain<T extends GithubCompareFile>(input: {
  owner: string;
  repo: string;
  aheadBy: number;
  files: T[];
  request?: GithubRequestFn;
}): Promise<NetDiffResult<T>> {
  const { owner, repo, aheadBy, files } = input;
  const request = input.request ?? githubRequest;

  if (aheadBy === 0 || files.length === 0) {
    return {
      netFiles: [],
      netChangedFileCount: 0,
      supersededOrEmpty: true,
      usedTruncatedFallback: false,
      unverifiedFileCount: 0,
    };
  }

  let treeRes: GithubGitTreeResponse;
  try {
    treeRes = await request<GithubGitTreeResponse>(
      `/repos/${owner}/${repo}/git/trees/main?recursive=1`,
    );
  } catch {
    // Fail safe: if we cannot read main's tree, keep all files as non-superseded.
    return {
      netFiles: [...files],
      netChangedFileCount: files.length,
      supersededOrEmpty: false,
      usedTruncatedFallback: false,
      unverifiedFileCount: files.length,
    };
  }

  if (!treeRes.truncated) {
    const mainBlobsByPath = new Map<string, string>();
    for (const entry of treeRes.tree ?? []) {
      if (entry.type !== "tree" && entry.path && entry.sha) {
        mainBlobsByPath.set(entry.path, entry.sha);
      }
    }
    const evaluated = evaluateNetDiffAgainstTree(files, mainBlobsByPath);
    return {
      ...evaluated,
      usedTruncatedFallback: false,
      unverifiedFileCount: 0,
    };
  }

  // Recursive tree was truncated: fall back to per-file contents lookups, capped at 50 files.
  const lookupCache = new Map<string, MainBlobLookupResult>();
  const lookupMainPath = async (path: string): Promise<MainBlobLookupResult> => {
    const cached = lookupCache.get(path);
    if (cached) return cached;

    let result: MainBlobLookupResult;
    try {
      const content = await request<GithubContentResponse | GithubContentResponse[]>(
        `/repos/${owner}/${repo}/contents/${encodeRepoPath(path)}?ref=main`,
      );
      if (content && !Array.isArray(content) && typeof content.sha === "string" && content.sha.length > 0) {
        result = { state: "present", sha: content.sha };
      } else {
        // Directory listing or unexpected payload: do not treat as absent or matching blob.
        result = { state: "unverified" };
      }
    } catch (err) {
      if (isNotFoundError(err)) {
        result = { state: "absent" };
      } else {
        result = { state: "unverified" };
      }
    }

    lookupCache.set(path, result);
    return result;
  };

  const netFiles: T[] = [];
  let unverifiedFileCount = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (i >= MAX_TRUNCATED_FALLBACK_FILES) {
      unverifiedFileCount++;
      netFiles.push(file);
      continue;
    }

    const { landed, unverified } = await isFileAlreadyLanded(file, lookupMainPath);
    if (unverified) {
      unverifiedFileCount++;
    }
    if (!landed) {
      netFiles.push(file);
    }
  }

  return {
    netFiles,
    netChangedFileCount: netFiles.length,
    supersededOrEmpty: netFiles.length === 0,
    usedTruncatedFallback: true,
    unverifiedFileCount,
  };
}
