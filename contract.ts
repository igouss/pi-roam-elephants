import {
  arr,
  bool,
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

export const PathRuleSchema = obj({
  pattern: str({ min: 1, max: 512 }),
  access: AccessLevelSchema,
});

export const OverlaySpecSchema = obj({
  mount_point: str({ min: 1, max: 512 }),
  source_ref: str({ min: 1, max: 4096 }),
  access: AccessLevelSchema,
});

export const PromotionGateSchema = union([
  oneOf("None"),
  obj({ RequiresVerification: obj({ verifier_profile_id: str({ min: 1, max: 256 }) }) }),
]);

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
