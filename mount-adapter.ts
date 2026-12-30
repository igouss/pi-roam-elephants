import type { MountPlan, PathRule } from "./contract.ts";

/**
 * Plain JSON shape compatible with `igouss/pi-roam-gondolin`'s generic `Mount` contract
 * (zero cross-repo TypeScript contract dependency per `adr:separate-repos-per-component`).
 */
export type GondolinMountSpec = {
  readonly host: string;
  readonly guest: string;
  readonly writable: boolean;
  readonly hide?: readonly string[];
  readonly ephemeral?: readonly string[];
  readonly lowerHosts?: readonly string[];
  readonly upperHost?: string;
  readonly readOnlyPaths?: readonly string[];
  readonly readWritePaths?: readonly string[];
};

const DEFAULT_EPHEMERAL_SUBPATHS: readonly string[] = ["/target", "/node_modules", "/.venv"];

function rulePatternToMountSubpath(pattern: string): string | null {
  if (pattern === "**") {
    return null;
  }
  const stripped = pattern.endsWith("/**") ? pattern.slice(0, -3) : pattern;
  if (stripped.length === 0) {
    return null;
  }
  return stripped.startsWith("/") ? stripped : `/${stripped}`;
}

function collectSubpaths(rules: readonly PathRule[], targetAccess: PathRule["access"]): string[] {
  const out = new Set<string>();
  for (const rule of rules) {
    if (rule.access !== targetAccess) {
      continue;
    }
    const subpath = rulePatternToMountSubpath(rule.pattern);
    if (subpath !== null) {
      out.add(subpath);
    }
  }
  return [...out].sort();
}

/**
 * Translates a role-agnostic `elephants-rs` [`MountPlan`] into plain generic Gondolin
 * [`GondolinMountSpec`] entries (primary layered repo mount + optional overlay mounts +
 * isolated build scratch mount per `adr:isolated-build-scratch`).
 */
export function mountPlanToGondolinMounts(
  plan: MountPlan,
  guestRepoPath: string,
  ephemeralSubpaths: readonly string[] = DEFAULT_EPHEMERAL_SUBPATHS,
): GondolinMountSpec[] {
  const baseHost = plan.lower_layers[0];
  if (baseHost === undefined) {
    throw new Error("elephants: MountPlan must have at least one lower layer");
  }

  const lowerHosts = plan.lower_layers.slice(1);
  const hide = collectSubpaths(plan.rules, "Hidden");
  const readOnlyPaths = collectSubpaths(plan.rules, "ReadOnly");
  const readWritePaths = collectSubpaths(plan.rules, "ReadWrite");
  const writable = plan.upperdir !== null;

  const primary: GondolinMountSpec = {
    host: baseHost,
    guest: guestRepoPath,
    writable,
    ...(hide.length > 0 ? { hide } : {}),
    ...(ephemeralSubpaths.length > 0 ? { ephemeral: [...ephemeralSubpaths] } : {}),
    ...(lowerHosts.length > 0 ? { lowerHosts } : {}),
    ...(plan.upperdir === null ? {} : { upperHost: plan.upperdir }),
    ...(readOnlyPaths.length > 0 ? { readOnlyPaths } : {}),
    ...(writable && readWritePaths.length > 0 ? { readWritePaths } : {}),
  };

  const mounts: GondolinMountSpec[] = [primary];

  for (const overlay of plan.overlays) {
    if (overlay.access === "Hidden") {
      continue;
    }
    const cleanMount = overlay.mount_point.startsWith("/")
      ? overlay.mount_point
      : `/${overlay.mount_point}`;
    mounts.push({
      host: overlay.source_ref,
      guest: `${guestRepoPath}${cleanMount}`,
      writable: overlay.access === "ReadWrite",
    });
  }

  if (plan.scratch_dir !== null) {
    mounts.push({
      host: plan.scratch_dir,
      guest: "/scratch",
      writable: true,
    });
  }

  return mounts;
}
