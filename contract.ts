import {
  arr,
  bool,
  lit,
  nul,
  obj,
  oneOf,
  opt,
  type Static,
  str,
  union,
} from "@earendil-works/pi-roam/v1";

/** Role-agnostic capability level serialized across Pi Roam state & RPCs. */
export const AccessLevelSchema = oneOf("Hidden", "ReadOnly", "ReadWrite");
export type AccessLevel = "Hidden" | "ReadOnly" | "ReadWrite";

export const BaseModeSchema = lit("LiveWorkingTree");
export type BaseMode = "LiveWorkingTree";

export const DeltaKindSchema = oneOf("Created", "Modified", "Deleted");

export const PathRuleSchema = obj({
  pattern: str({ min: 1, max: 512 }),
  access: AccessLevelSchema,
});

export type PathRule = {
  readonly pattern: string;
  readonly access: AccessLevel;
};

export const OverlaySpecSchema = obj({
  mount_point: str({ min: 1, max: 512 }),
  source_ref: str({ min: 1, max: 4096 }),
  access: AccessLevelSchema,
});

export type OverlaySpec = {
  readonly mount_point: string;
  readonly source_ref: string;
  readonly access: AccessLevel;
};

export const PromotionGateSchema = union([
  lit("None"),
  obj({ RequiresVerification: obj({ verifier_profile_id: str({ min: 1, max: 256 }) }) }),
]);

export const ProfileSpecSchema = obj({
  repo_id: str({ min: 1, max: 256 }),
  label: str({ min: 1, max: 128 }),
  base_mode: BaseModeSchema,
  rules: arr(PathRuleSchema, { max: 512 }),
  overlays: arr(OverlaySpecSchema, { max: 64 }),
  seal_vcs: bool(),
  can_verify: bool(),
  promotion_gate: PromotionGateSchema,
});

export const MountPlanSchema = obj({
  base_mode: BaseModeSchema,
  lower_layers: arr(str({ min: 1, max: 4096 }), { max: 16 }),
  upperdir: union([str({ min: 1, max: 4096 }), nul()]),
  scratch_dir: union([str({ min: 1, max: 4096 }), nul()]),
  rules: arr(PathRuleSchema, { max: 512 }),
  overlays: arr(OverlaySpecSchema, { max: 64 }),
  seal_vcs: bool(),
});

export type MountPlan = {
  readonly base_mode: BaseMode;
  readonly lower_layers: readonly string[];
  readonly upperdir: string | null;
  readonly scratch_dir: string | null;
  readonly rules: readonly PathRule[];
  readonly overlays: readonly OverlaySpec[];
  readonly seal_vcs: boolean;
};

export const DeltaEntrySchema = obj({
  path: str({ min: 1, max: 4096 }),
  kind: DeltaKindSchema,
});

export const FoldBackSummarySchema = obj({
  session_id: str({ min: 1, max: 256 }),
  mount_plan: MountPlanSchema,
  promotion_gate: PromotionGateSchema,
  delta_entries: arr(DeltaEntrySchema, { max: 4096 }),
  delta_digest: str({ min: 1, max: 128 }),
});

export const VerificationSummarySchema = obj({
  verification_id: str({ min: 1, max: 256 }),
  target_session_id: str({ min: 1, max: 256 }),
  verifier_profile_id: str({ min: 1, max: 256 }),
  delta_digest: str({ min: 1, max: 128 }),
  completed: bool(),
  passed: bool(),
});

export const GondolinMountSpecSchema = obj({
  host: str({ min: 1, max: 4096 }),
  guest: str({ min: 1, max: 4096 }),
  writable: bool(),
  hide: opt(arr(str({ min: 1, max: 512 }), { max: 256 })),
  ephemeral: opt(arr(str({ min: 1, max: 512 }), { max: 128 })),
  lowerHosts: opt(arr(str({ min: 1, max: 4096 }), { max: 16 })),
  upperHost: opt(str({ min: 1, max: 4096 })),
  readOnlyPaths: opt(arr(str({ min: 1, max: 512 }), { max: 256 })),
  readWritePaths: opt(arr(str({ min: 1, max: 512 }), { max: 256 })),
});

export const SanitizedVerdictSchema = obj({
  verificationId: str({ min: 1, max: 256 }),
  targetSessionId: str({ min: 1, max: 256 }),
  deltaDigest: str({ min: 1, max: 128 }),
  passed: bool(),
  failedHandles: arr(str({ min: 1, max: 256 }), { max: 128 }),
});

export type SanitizedVerdictContract = Static<typeof SanitizedVerdictSchema>;

export const ViewSessionRecordSchema = obj({
  sessionId: str({ min: 1, max: 256 }),
  profileId: str({ min: 1, max: 256 }),
  label: str({ min: 1, max: 128 }),
  hostRepoPath: str({ min: 1, max: 4096 }),
  upperdir: union([str({ min: 1, max: 4096 }), nul()]),
  deltaDigest: str({ min: 1, max: 128 }),
  lastVerdict: opt(SanitizedVerdictSchema),
});

export type ViewSessionRecord = Static<typeof ViewSessionRecordSchema>;
