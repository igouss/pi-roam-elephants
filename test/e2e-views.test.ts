import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { foldBackVerifiedDelta } from "../foldback.ts";
import { loadProfileCatalog } from "../manifest.ts";
import { mountPlanToGondolinMounts } from "../mount-adapter.ts";
import { runZeroCopyVerification } from "../verifier.ts";
import { ElephantsKernel, type ProfileSpec } from "../wasm.ts";

const execFileAsync = promisify(execFile);

const WORKSPACE_DEFAULTS: Readonly<Record<string, ProfileSpec>> = {
  "repo-a/coder": {
    repo_id: "repo-a",
    label: "coder",
    base_mode: "LiveWorkingTree",
    rules: [
      { pattern: "src/**", access: "ReadWrite" },
      { pattern: "spec/**", access: "ReadOnly" },
      { pattern: "tests/holdout/**", access: "Hidden" },
    ],
    overlays: [],
    seal_vcs: true,
    can_verify: false,
    promotion_gate: { RequiresVerification: { verifier_profile_id: "repo-a/evaluator" } },
  },
  "repo-a/evaluator": {
    repo_id: "repo-a",
    label: "evaluator",
    base_mode: "LiveWorkingTree",
    rules: [],
    overlays: [
      {
        mount_point: "tests/holdout",
        source_ref: "/private/holdout",
        access: "ReadOnly",
      },
    ],
    seal_vcs: false,
    can_verify: true,
    promotion_gate: "None",
  },
};

describe("pi-roam-elephants end-to-end spike workflow", () => {
  it("loads role manifests, compiles generic Gondolin mounts, runs sanitized verification, and folds back to a new git branch", async () => {
    const kernel = await ElephantsKernel.load();
    const root = await mkdtemp(join(tmpdir(), "pi-roam-elephants-e2e-"));

    try {
      const hostRepo = join(root, "repo-a");
      const holdoutDir = join(root, "private-holdout");
      const coderUpper = join(root, "coder-upper");
      const coderScratch = join(root, "coder-scratch");
      const evalScratch = join(root, "eval-scratch");

      await mkdir(join(hostRepo, "src"), { recursive: true });
      await mkdir(join(hostRepo, "spec"), { recursive: true });
      await mkdir(join(hostRepo, "tests", "holdout"), { recursive: true });
      await mkdir(holdoutDir, { recursive: true });
      await mkdir(join(coderUpper, "src"), { recursive: true });
      await mkdir(coderScratch, { recursive: true });
      await mkdir(evalScratch, { recursive: true });

      // Initialize real canonical host git repository
      await writeFile(join(hostRepo, "src", "lib.rs"), "pub fn answer() -> i32 { 0 }\n");
      await writeFile(join(hostRepo, "src", "obsolete.rs"), "// remove me\n");
      await writeFile(join(hostRepo, "spec", "README.md"), "# Spec\n");
      await writeFile(
        join(hostRepo, "tests", "holdout", "secret.rs"),
        "assert_eq!(answer(), 42);\n",
      );
      await writeFile(join(holdoutDir, "extra_case.txt"), "42\n");

      await execFileAsync("git", ["init", "-b", "main"], { cwd: hostRepo });
      await execFileAsync("git", ["config", "user.name", "Test User"], { cwd: hostRepo });
      await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: hostRepo });
      await execFileAsync("git", ["add", "-A"], { cwd: hostRepo });
      await execFileAsync("git", ["commit", "-m", "init"], { cwd: hostRepo });

      // Load declarative workspace role catalog (with per-repo .elephants.json override)
      await writeFile(
        join(hostRepo, ".elephants.json"),
        JSON.stringify({
          "repo-a/evaluator": {
            ...WORKSPACE_DEFAULTS["repo-a/evaluator"],
            overlays: [{ mount_point: "evals", source_ref: holdoutDir, access: "ReadOnly" }],
          },
        }),
      );
      const catalog = await loadProfileCatalog(WORKSPACE_DEFAULTS, hostRepo);
      const coderProfile = catalog["repo-a/coder"];
      const evaluatorProfile = catalog["repo-a/evaluator"];
      assert.ok(coderProfile !== undefined && evaluatorProfile !== undefined);

      // Compile generic Gondolin mounts for Coder (hiding holdout/.git/.jj, CoW upperdir, /scratch)
      const coderPlan = kernel.compileMountPlan({
        profile: coderProfile,
        hostRepoPath: hostRepo,
        upperdir: coderUpper,
        scratchDir: coderScratch,
      });
      const coderMounts = mountPlanToGondolinMounts(coderPlan, "/workspace/repo-a");
      assert.equal(coderMounts[0]?.host, hostRepo);
      assert.equal(coderMounts[0]?.upperHost, coderUpper);
      assert.deepEqual(coderMounts[0]?.hide, ["/.git", "/.jj", "/tests/holdout"]);
      assert.deepEqual(coderMounts[0]?.readOnlyPaths, ["/spec"]);
      assert.deepEqual(coderMounts[0]?.readWritePaths, ["/src"]);
      assert.equal(coderMounts[1]?.guest, "/scratch");

      // Simulate Coder CoW mutations inside coderUpper (host repo stays untouched)
      await writeFile(join(coderUpper, "src", "lib.rs"), "pub fn answer() -> i32 { 42 }\n");
      await writeFile(join(coderUpper, "src", "helper.rs"), "pub const ANSWER: i32 = 42;\n");
      const deltaEntries = [
        { path: "src/helper.rs", kind: "Created" as const },
        { path: "src/lib.rs", kind: "Modified" as const },
        { path: "src/obsolete.rs", kind: "Deleted" as const },
      ];
      const validated = kernel.validateDelta(coderPlan, deltaEntries);
      assert.equal(validated.ok, true);
      if (!validated.ok) {
        return;
      }

      // Gated fold-back without passing verification is refused by elephants_wasm.wasm
      await assert.rejects(
        () =>
          foldBackVerifiedDelta({
            kernel,
            hostRepoPath: hostRepo,
            upperdir: coderUpper,
            session: {
              session_id: "s-1",
              mount_plan: coderPlan,
              promotion_gate: coderProfile.promotion_gate,
              delta_entries: deltaEntries,
              delta_digest: validated.digest,
            },
            verification: null,
            branchOrChangeName: "elephants/should-fail",
            commitMessage: "should fail",
          }),
        /VerificationRequired/,
      );

      // Run zero-copy Evaluator verification stacking [hostRepo, coderUpper] read-only + holdout
      const evalRecord = await runZeroCopyVerification({
        kernel,
        verificationId: "eval-1",
        targetSessionId: "s-1",
        verifierProfileId: "repo-a/evaluator",
        verifierProfile: evaluatorProfile,
        hostRepoPath: hostRepo,
        candidateUpperdir: coderUpper,
        scratchDir: evalScratch,
        deltaDigest: validated.digest,
        execute: ({ gondolinMounts }) => {
          assert.equal(gondolinMounts[0]?.writable, false);
          assert.deepEqual(gondolinMounts[0]?.lowerHosts, [coderUpper]);
          return Promise.resolve({
            passed: true,
            failedHandles: [],
            rawOutput: "SECRET_HOLDOUT_CASE_42=PASS",
          });
        },
      });

      // Sanitized membrane exposes ZERO raw holdout output to candidate agent
      assert.equal("rawOutput" in evalRecord.sanitized, false);
      assert.equal(evalRecord.sanitized.passed, true);
      assert.equal(evalRecord.rawOutput, "SECRET_HOLDOUT_CASE_42=PASS");

      // Fold back verified delta onto a fresh git branch without clobbering host main working tree
      const landed = await foldBackVerifiedDelta({
        kernel,
        hostRepoPath: hostRepo,
        upperdir: coderUpper,
        session: {
          session_id: "s-1",
          mount_plan: coderPlan,
          promotion_gate: coderProfile.promotion_gate,
          delta_entries: deltaEntries,
          delta_digest: validated.digest,
        },
        verification: evalRecord.summary,
        branchOrChangeName: "elephants/s-1-verified",
        commitMessage: "feat: verified coder delta from s-1",
      });

      assert.equal(landed.vcs, "git");
      if (landed.vcs === "git") {
        assert.equal(landed.branch, "elephants/s-1-verified");
        // Verify host `main` working tree was NEVER mutated
        assert.equal(
          await readFile(join(hostRepo, "src", "lib.rs"), "utf8"),
          "pub fn answer() -> i32 { 0 }\n",
        );
        // Verify the landed branch contains exact Created / Modified / Deleted changes
        const { stdout: branchLib } = await execFileAsync(
          "git",
          ["show", "elephants/s-1-verified:src/lib.rs"],
          { cwd: hostRepo },
        );
        assert.equal(branchLib, "pub fn answer() -> i32 { 42 }\n");

        const { stdout: branchHelper } = await execFileAsync(
          "git",
          ["show", "elephants/s-1-verified:src/helper.rs"],
          { cwd: hostRepo },
        );
        assert.equal(branchHelper, "pub const ANSWER: i32 = 42;\n");

        await assert.rejects(() =>
          execFileAsync("git", ["show", "elephants/s-1-verified:src/obsolete.rs"], {
            cwd: hostRepo,
          }),
        );
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
