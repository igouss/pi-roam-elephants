import { execFile } from "node:child_process";
import { access, copyFile, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { DeltaEntry, ElephantsKernel, FoldBackSummary, VerificationSummary } from "./wasm.ts";

const execFileAsync = promisify(execFile);

export type FoldBackTarget =
  | { readonly vcs: "jj"; readonly changeId: string }
  | { readonly vcs: "git"; readonly branch: string; readonly commit: string };

export type FoldBackOptions = {
  readonly kernel: ElephantsKernel;
  readonly hostRepoPath: string;
  readonly upperdir: string;
  readonly session: FoldBackSummary;
  readonly verification: VerificationSummary | null;
  readonly branchOrChangeName: string;
  readonly commitMessage: string;
};

async function dirExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function applyDeltaToWorktree(
  upperdir: string,
  targetWorktree: string,
  entries: readonly DeltaEntry[],
): Promise<void> {
  for (const entry of entries) {
    const dst = join(targetWorktree, entry.path);
    if (entry.kind === "Deleted") {
      await rm(dst, { recursive: true, force: true });
      continue;
    }
    await mkdir(dirname(dst), { recursive: true });
    await copyFile(join(upperdir, entry.path), dst);
  }
}

async function foldBackIntoJj(
  hostRepoPath: string,
  upperdir: string,
  entries: readonly DeltaEntry[],
  description: string,
): Promise<FoldBackTarget> {
  await execFileAsync("jj", ["new", "-m", description], { cwd: hostRepoPath });
  await applyDeltaToWorktree(upperdir, hostRepoPath, entries);
  const { stdout } = await execFileAsync(
    "jj",
    ["log", "-r", "@", "--no-graph", "-T", "change_id"],
    { cwd: hostRepoPath },
  );
  return { vcs: "jj", changeId: stdout.trim() };
}

async function foldBackIntoGitWorktree(
  hostRepoPath: string,
  upperdir: string,
  entries: readonly DeltaEntry[],
  branch: string,
  commitMessage: string,
): Promise<FoldBackTarget> {
  // Use a temporary git worktree so the owner's active working tree is NEVER clobbered.
  const tempWorktree = join(dirname(upperdir), `.elephants-foldback-${Date.now()}`);
  await execFileAsync("git", ["worktree", "add", "-b", branch, tempWorktree, "HEAD"], {
    cwd: hostRepoPath,
  });
  try {
    await applyDeltaToWorktree(upperdir, tempWorktree, entries);
    await execFileAsync("git", ["add", "-A"], { cwd: tempWorktree });
    await execFileAsync("git", ["commit", "-m", commitMessage], { cwd: tempWorktree });
    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: tempWorktree });
    return { vcs: "git", branch, commit: stdout.trim() };
  } finally {
    await execFileAsync("git", ["worktree", "remove", "--force", tempWorktree], {
      cwd: hostRepoPath,
    }).catch(() => undefined);
  }
}

/**
 * Validates a session's delta and verification proof through `elephants_wasm.wasm`, then
 * folds verified CoW upperdir mutations onto a new `jj` change (or a new `git` branch via
 * an isolated worktree when not colocated with `jj`), leaving the owner's live working tree
 * untouched (`q:foldback-vcs-target`).
 */
export async function foldBackVerifiedDelta(options: FoldBackOptions): Promise<FoldBackTarget> {
  const verdict = options.kernel.validateFoldback(options.session, options.verification);
  if (!verdict.ok) {
    throw new Error(`elephants: fold-back refused by kernel: ${JSON.stringify(verdict.error)}`);
  }

  if (await dirExists(join(options.hostRepoPath, ".jj"))) {
    return await foldBackIntoJj(
      options.hostRepoPath,
      options.upperdir,
      options.session.delta_entries,
      options.commitMessage,
    );
  }

  return await foldBackIntoGitWorktree(
    options.hostRepoPath,
    options.upperdir,
    options.session.delta_entries,
    options.branchOrChangeName,
    options.commitMessage,
  );
}
