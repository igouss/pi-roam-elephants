import { loadWasmSource, WasmLinearMemoryBridge } from "@igouss/pi-roam-kit/server/wasm";

export type AccessLevel = "Hidden" | "ReadOnly" | "ReadWrite";
export type BaseMode = "LiveWorkingTree";
export type PromotionGate =
  "None" | { readonly RequiresVerification: { readonly verifier_profile_id: string } };
export type DeltaKind = "Created" | "Modified" | "Deleted";

export type PathRule = {
  readonly pattern: string;
  readonly access: AccessLevel;
};

export type OverlaySpec = {
  readonly mount_point: string;
  readonly source_ref: string;
  readonly access: AccessLevel;
};

export type ProfileSpec = {
  readonly repo_id: string;
  readonly label: string;
  readonly base_mode: BaseMode;
  readonly rules: readonly PathRule[];
  readonly overlays: readonly OverlaySpec[];
  readonly seal_vcs: boolean;
  readonly can_verify: boolean;
  readonly promotion_gate: PromotionGate;
};

export type MountPlan = {
  readonly base_mode: BaseMode;
  readonly lower_layers: readonly string[];
  readonly upperdir: string | null;
  readonly scratch_dir: string | null;
  readonly rules: readonly PathRule[];
  readonly overlays: readonly OverlaySpec[];
  readonly seal_vcs: boolean;
};

export type DeltaEntry = {
  readonly path: string;
  readonly kind: DeltaKind;
};

export type FoldBackSummary = {
  readonly session_id: string;
  readonly mount_plan: MountPlan;
  readonly promotion_gate: PromotionGate;
  readonly delta_entries: readonly DeltaEntry[];
  readonly delta_digest: string;
};

export type VerificationSummary = {
  readonly verification_id: string;
  readonly target_session_id: string;
  readonly verifier_profile_id: string;
  readonly delta_digest: string;
  readonly completed: boolean;
  readonly passed: boolean;
};

export type IrResponse =
  | { readonly status: "mount_plan"; readonly plan: MountPlan }
  | { readonly status: "path_access"; readonly access: AccessLevel }
  | { readonly status: "fork_allowed" }
  | { readonly status: "delta_valid"; readonly digest: string }
  | { readonly status: "foldback_allowed" }
  | { readonly status: "refused"; readonly error: unknown }
  | { readonly status: "malformed_input"; readonly message: string };

type WasmExports = {
  readonly memory: WebAssembly.Memory;
  readonly elephants_alloc: (len: number) => number;
  readonly elephants_dealloc: (ptr: number, len: number) => void;
  readonly elephants_dispatch: (ptr: number, len: number) => number;
  readonly elephants_last_len: () => number;
};

/**
 * In-process WebAssembly client for `elephants_wasm.wasm` (`adr:stateless-wasm-json-ir`).
 */
export class ElephantsKernel {
  readonly #exports: WasmExports;
  readonly #bridge: WasmLinearMemoryBridge;

  private constructor(exports: WasmExports) {
    this.#exports = exports;
    this.#bridge = new WasmLinearMemoryBridge(
      {
        memory: exports.memory,
        alloc: exports.elephants_alloc,
        dealloc: exports.elephants_dealloc,
      },
      "elephants",
    );
  }

  static async load(wasmPath?: string): Promise<ElephantsKernel> {
    const source = await loadWasmSource({
      filename: "elephants_wasm.wasm",
      envPrefix: "ELEPHANTS_WASM",
      options: wasmPath === undefined ? {} : { wasmPath },
    });
    const instance =
      source instanceof WebAssembly.Module
        ? await WebAssembly.instantiate(source, {})
        : (await WebAssembly.instantiate(source, {})).instance;
    return new ElephantsKernel(instance.exports as unknown as WasmExports);
  }

  dispatch(request: Record<string, unknown>): IrResponse {
    const { outPtr, outLen } = this.#bridge.withUtf8Input(
      JSON.stringify(request),
      (inPtr, inLen) => {
        const ptr = this.#exports.elephants_dispatch(inPtr, inLen);
        return { outPtr: ptr, outLen: this.#exports.elephants_last_len() };
      },
    );
    return JSON.parse(this.#bridge.readPtrLen(outPtr, outLen)) as IrResponse;
  }

  compileMountPlan(args: {
    readonly profile: ProfileSpec;
    readonly hostRepoPath: string;
    readonly upperdir: string | null;
    readonly scratchDir: string | null;
  }): MountPlan {
    const res = this.dispatch({
      op: "compile_mount_plan",
      profile: args.profile,
      host_repo_path: args.hostRepoPath,
      upperdir: args.upperdir,
      scratch_dir: args.scratchDir,
    });
    if (res.status !== "mount_plan") {
      throw new Error(`elephants: compile_mount_plan refused: ${JSON.stringify(res)}`);
    }
    return res.plan;
  }

  resolvePathAccess(plan: MountPlan, relPath: string): AccessLevel {
    const res = this.dispatch({ op: "resolve_path_access", plan, rel_path: relPath });
    if (res.status !== "path_access") {
      throw new Error(`elephants: resolve_path_access refused: ${JSON.stringify(res)}`);
    }
    return res.access;
  }

  validateFork(args: {
    readonly parentPlan: MountPlan;
    readonly parentGate: PromotionGate;
    readonly childPlan: MountPlan;
    readonly childGate: PromotionGate;
  }): { readonly ok: true } | { readonly ok: false; readonly error: unknown } {
    const res = this.dispatch({
      op: "validate_fork",
      parent_plan: args.parentPlan,
      parent_gate: args.parentGate,
      child_plan: args.childPlan,
      child_gate: args.childGate,
    });
    if (res.status === "fork_allowed") {
      return { ok: true };
    }
    return { ok: false, error: res.status === "refused" ? res.error : res };
  }

  validateDelta(
    plan: MountPlan,
    entries: readonly DeltaEntry[],
  ):
    | { readonly ok: true; readonly digest: string }
    | { readonly ok: false; readonly error: unknown } {
    const res = this.dispatch({ op: "validate_delta", plan, entries });
    if (res.status === "delta_valid") {
      return { ok: true, digest: res.digest };
    }
    return { ok: false, error: res.status === "refused" ? res.error : res };
  }

  compileVerificationPlan(args: {
    readonly verifierProfile: ProfileSpec;
    readonly hostRepoPath: string;
    readonly candidateUpperdir: string;
    readonly scratchDir: string;
  }): MountPlan {
    const res = this.dispatch({
      op: "compile_verification_plan",
      verifier_profile: args.verifierProfile,
      host_repo_path: args.hostRepoPath,
      candidate_upperdir: args.candidateUpperdir,
      scratch_dir: args.scratchDir,
    });
    if (res.status !== "mount_plan") {
      throw new Error(`elephants: compile_verification_plan refused: ${JSON.stringify(res)}`);
    }
    return res.plan;
  }

  validateFoldback(
    session: FoldBackSummary,
    verification: VerificationSummary | null,
  ): { readonly ok: true } | { readonly ok: false; readonly error: unknown } {
    const res = this.dispatch({ op: "validate_foldback", session, verification });
    if (res.status === "foldback_allowed") {
      return { ok: true };
    }
    return { ok: false, error: res.status === "refused" ? res.error : res };
  }
}
