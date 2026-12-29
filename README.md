# Repository Views (Elephants)

Thin native Pi Roam v1 TypeScript plugin embedding [`elephants_wasm.wasm`](https://github.com/igouss/elephants-rs) in-process to expose role-based repository projections, zero-copy hidden-test verification, and verified `jj`/`git` fold-back over generic [`pi-roam-gondolin`](https://github.com/igouss/pi-roam-gondolin) layered mounts.

## Clean Separation Boundary

- **`elephants-rs` (`wasm/elephants_wasm.wasm`):** Role-agnostic path/overlay capability algebra, fork attenuation, delta validation, and verification/fold-back checks.
- **`pi-roam-gondolin`:** Generic zero-copy layered + CoW upperdir mounts (`lowerHosts`, `upperHost`, `hide`, `ephemeral`, `readOnlyPaths`, `readWritePaths`) with zero knowledge of roles or VCS.
- **`pi-roam-elephants` (this repo):** Loads workspace-defined role manifests (`manifest.ts`), serves the Pi Roam v1 runtime facet (`server.ts`), translates compiled `MountPlan`s into plain Gondolin mount specs (`mount-adapter.ts`), runs zero-copy verification behind a sanitized verdict membrane (`verifier.ts`), and folds verified deltas onto a new `jj` change or `git` branch (`foldback.ts`).

## Verification

```sh
npm run check
```
