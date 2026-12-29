import { pluginFile } from "@earendil-works/chord/plugins";
import {
  arr,
  bool,
  defineFacet,
  type FacetHost,
  lit,
  method,
  nul,
  obj,
  opt,
  type PiRoamPrincipal,
  str,
  union,
} from "@earendil-works/pi-roam/v1";
import {
  AccessLevelSchema,
  DeltaEntrySchema,
  FoldBackSummarySchema,
  GondolinMountSpecSchema,
  MountPlanSchema,
  ProfileSpecSchema,
  PromotionGateSchema,
  VerificationSummarySchema,
} from "./contract.ts";
import { mountPlanToGondolinMounts } from "./mount-adapter.ts";
import { elephantsPlugin } from "./plugin.ts";
import { ElephantsKernel } from "./wasm.ts";

const CheckOutcomeSchema = union([
  obj({ ok: lit(true) }),
  obj({ ok: lit(false), reason: str({ min: 1, max: 4096 }) }),
]);

const DeltaOutcomeSchema = union([
  obj({ ok: lit(true), digest: str({ min: 1, max: 128 }) }),
  obj({ ok: lit(false), reason: str({ min: 1, max: 4096 }) }),
]);

/** Server-local runtime facade wrapping the in-process `elephants_wasm.wasm` kernel. */
export const ElephantsRuntime = elephantsPlugin.local("runtime", {
  version: 1,
  params: {},
  members: {
    compileMountPlan: method(
      obj({
        profile: ProfileSpecSchema,
        hostRepoPath: str({ min: 1, max: 4096 }),
        upperdir: union([str({ min: 1, max: 4096 }), nul()]),
        scratchDir: union([str({ min: 1, max: 4096 }), nul()]),
        guestRepoPath: opt(str({ min: 1, max: 4096 })),
      }),
      obj({
        plan: MountPlanSchema,
        gondolinMounts: arr(GondolinMountSpecSchema, { max: 64 }),
      }),
    ),
    resolvePathAccess: method(
      obj({ plan: MountPlanSchema, relPath: str({ min: 1, max: 4096 }) }),
      obj({ access: AccessLevelSchema }),
    ),
    validateFork: method(
      obj({
        parentPlan: MountPlanSchema,
        parentGate: PromotionGateSchema,
        childPlan: MountPlanSchema,
        childGate: PromotionGateSchema,
      }),
      CheckOutcomeSchema,
    ),
    validateDelta: method(
      obj({
        plan: MountPlanSchema,
        entries: arr(DeltaEntrySchema, { max: 4096 }),
      }),
      DeltaOutcomeSchema,
    ),
    compileVerificationPlan: method(
      obj({
        verifierProfile: ProfileSpecSchema,
        hostRepoPath: str({ min: 1, max: 4096 }),
        candidateUpperdir: str({ min: 1, max: 4096 }),
        scratchDir: str({ min: 1, max: 4096 }),
        guestRepoPath: opt(str({ min: 1, max: 4096 })),
      }),
      obj({
        plan: MountPlanSchema,
        gondolinMounts: arr(GondolinMountSpecSchema, { max: 64 }),
      }),
    ),
    validateFoldback: method(
      obj({
        session: FoldBackSummarySchema,
        verification: union([VerificationSummarySchema, nul()]),
      }),
      CheckOutcomeSchema,
    ),
    ready: method(obj({}), obj({ loaded: bool() })),
  },
});

function resolveWasmPath(): string | undefined {
  try {
    return pluginFile("wasm/elephants_wasm.wasm");
  } catch {
    return undefined;
  }
}

function toMutablePlan(plan: ReturnType<ElephantsKernel["compileMountPlan"]>) {
  return {
    base_mode: plan.base_mode,
    lower_layers: [...plan.lower_layers],
    upperdir: plan.upperdir,
    scratch_dir: plan.scratch_dir,
    rules: plan.rules.map((r) => ({ pattern: r.pattern, access: r.access })),
    overlays: plan.overlays.map((o) => ({
      mount_point: o.mount_point,
      source_ref: o.source_ref,
      access: o.access,
    })),
    seal_vcs: plan.seal_vcs,
  };
}

function toMutableMounts(mounts: ReturnType<typeof mountPlanToGondolinMounts>) {
  return mounts.map((m) => ({
    host: m.host,
    guest: m.guest,
    writable: m.writable,
    ...(m.hide === undefined ? {} : { hide: [...m.hide] }),
    ...(m.ephemeral === undefined ? {} : { ephemeral: [...m.ephemeral] }),
    ...(m.lowerHosts === undefined ? {} : { lowerHosts: [...m.lowerHosts] }),
    ...(m.upperHost === undefined ? {} : { upperHost: m.upperHost }),
    ...(m.readOnlyPaths === undefined ? {} : { readOnlyPaths: [...m.readOnlyPaths] }),
    ...(m.readWritePaths === undefined ? {} : { readWritePaths: [...m.readWritePaths] }),
  }));
}

export function serveElephantsRuntime(host: FacetHost<PiRoamPrincipal>): void {
  host.serve(ElephantsRuntime, () => {
    let kernelPromise: Promise<ElephantsKernel> | undefined;
    const getKernel = (): Promise<ElephantsKernel> => {
      kernelPromise ??= ElephantsKernel.load(resolveWasmPath());
      return kernelPromise;
    };

    return {
      async ready() {
        await getKernel();
        return { loaded: true };
      },

      async compileMountPlan(args) {
        const kernel = await getKernel();
        const plan = kernel.compileMountPlan({
          profile: args.profile,
          hostRepoPath: args.hostRepoPath,
          upperdir: args.upperdir,
          scratchDir: args.scratchDir,
        });
        const gondolinMounts = mountPlanToGondolinMounts(
          plan,
          args.guestRepoPath ?? "/workspace/repo",
        );
        return { plan: toMutablePlan(plan), gondolinMounts: toMutableMounts(gondolinMounts) };
      },

      async resolvePathAccess(args) {
        const kernel = await getKernel();
        return { access: kernel.resolvePathAccess(args.plan, args.relPath) };
      },

      async validateFork(args) {
        const kernel = await getKernel();
        const verdict = kernel.validateFork(args);
        if (verdict.ok) {
          return { ok: true };
        }
        return { ok: false, reason: JSON.stringify(verdict.error) };
      },

      async validateDelta(args) {
        const kernel = await getKernel();
        const verdict = kernel.validateDelta(args.plan, args.entries);
        if (verdict.ok) {
          return { ok: true, digest: verdict.digest };
        }
        return { ok: false, reason: JSON.stringify(verdict.error) };
      },

      async compileVerificationPlan(args) {
        const kernel = await getKernel();
        const plan = kernel.compileVerificationPlan({
          verifierProfile: args.verifierProfile,
          hostRepoPath: args.hostRepoPath,
          candidateUpperdir: args.candidateUpperdir,
          scratchDir: args.scratchDir,
        });
        const gondolinMounts = mountPlanToGondolinMounts(
          plan,
          args.guestRepoPath ?? "/workspace/eval",
        );
        return { plan: toMutablePlan(plan), gondolinMounts: toMutableMounts(gondolinMounts) };
      },

      async validateFoldback(args) {
        const kernel = await getKernel();
        const verdict = kernel.validateFoldback(args.session, args.verification);
        if (verdict.ok) {
          return { ok: true };
        }
        return { ok: false, reason: JSON.stringify(verdict.error) };
      },
    };
  });
}

export default defineFacet((host) => {
  serveElephantsRuntime(host);
});
