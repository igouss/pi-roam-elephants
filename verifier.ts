import { type GondolinMountSpec, mountPlanToGondolinMounts } from "./mount-adapter.ts";
import type { ElephantsKernel, MountPlan, ProfileSpec, VerificationSummary } from "./wasm.ts";

/**
 * Sanitized verdict returned across the membrane to the candidate agent
 * (`inv:verify.no_raw_leak_to_agent`): structurally omits `rawLog` and mount plans.
 */
export type SanitizedVerdict = {
  readonly verificationId: string;
  readonly targetSessionId: string;
  readonly deltaDigest: string;
  readonly passed: boolean;
  readonly failedHandles: readonly string[];
};

/** Full owner/verifier-only audit record retaining raw holdout output. */
export type RawVerificationRecord = {
  readonly summary: VerificationSummary;
  readonly sanitized: SanitizedVerdict;
  readonly verificationMountPlan: MountPlan;
  readonly gondolinMounts: readonly GondolinMountSpec[];
  readonly rawOutput: string;
};

/**
 * Callback that runs the verification harness inside an ephemeral sandbox configured
 * with `gondolinMounts` and returns raw execution outcome + semantic requirement handles.
 */
export type VerificationExecutor = (args: {
  readonly verificationId: string;
  readonly gondolinMounts: readonly GondolinMountSpec[];
}) => Promise<{
  readonly passed: boolean;
  readonly failedHandles: readonly string[];
  readonly rawOutput: string;
}>;

/**
 * Orchestrates a zero-copy hidden-test verification run:
 * 1. Compiles a read-only stacked verification `MountPlan` via `elephants_wasm.wasm`.
 * 2. Translates it into generic Gondolin layered mounts (`[hostRepo, candidateUpperdir]`, RO).
 * 3. Runs the isolated verifier executor and splits the result into a `SanitizedVerdict`
 *    (safe for the candidate agent) and a `RawVerificationRecord` (Owner/Verifier only).
 */
export async function runZeroCopyVerification(args: {
  readonly kernel: ElephantsKernel;
  readonly verificationId: string;
  readonly targetSessionId: string;
  readonly verifierProfileId: string;
  readonly verifierProfile: ProfileSpec;
  readonly hostRepoPath: string;
  readonly candidateUpperdir: string;
  readonly scratchDir: string;
  readonly deltaDigest: string;
  readonly guestRepoPath?: string;
  readonly execute: VerificationExecutor;
}): Promise<RawVerificationRecord> {
  const verificationMountPlan = args.kernel.compileVerificationPlan({
    verifierProfile: args.verifierProfile,
    hostRepoPath: args.hostRepoPath,
    candidateUpperdir: args.candidateUpperdir,
    scratchDir: args.scratchDir,
  });

  const gondolinMounts = mountPlanToGondolinMounts(
    verificationMountPlan,
    args.guestRepoPath ?? "/workspace/eval",
  );

  const outcome = await args.execute({
    verificationId: args.verificationId,
    gondolinMounts,
  });

  const sanitized: SanitizedVerdict = {
    verificationId: args.verificationId,
    targetSessionId: args.targetSessionId,
    deltaDigest: args.deltaDigest,
    passed: outcome.passed,
    failedHandles: [...outcome.failedHandles],
  };

  const summary: VerificationSummary = {
    verification_id: args.verificationId,
    target_session_id: args.targetSessionId,
    verifier_profile_id: args.verifierProfileId,
    delta_digest: args.deltaDigest,
    completed: true,
    passed: outcome.passed,
  };

  return {
    summary,
    sanitized,
    verificationMountPlan,
    gondolinMounts,
    rawOutput: outcome.rawOutput,
  };
}
