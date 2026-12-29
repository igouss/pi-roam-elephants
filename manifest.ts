import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ProfileSpec } from "./wasm.ts";

/** Declarative workspace/repo profile catalog (roles are data, never hardcoded in elephants-rs). */
export type ProfileCatalog = Readonly<Record<string, ProfileSpec>>;

/**
 * Loads declarative role profiles from workspace defaults overlaid with optional per-repo
 * `.elephants.json` definitions (matching `q:plugin-repo-name` locked decision).
 */
export async function loadProfileCatalog(
  workspaceDefaults: ProfileCatalog,
  repoRoot?: string,
): Promise<ProfileCatalog> {
  if (repoRoot === undefined) {
    return { ...workspaceDefaults };
  }
  const repoManifestPath = join(repoRoot, ".elephants.json");
  try {
    const raw = await readFile(repoManifestPath, "utf8");
    const parsed = JSON.parse(raw) as ProfileCatalog;
    return { ...workspaceDefaults, ...parsed };
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: unknown }).code === "ENOENT"
    ) {
      return { ...workspaceDefaults };
    }
    throw err;
  }
}
