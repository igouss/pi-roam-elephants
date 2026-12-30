# Repository Views (Elephants)

Thin native Pi Roam v1 plugin embedding [`elephants_wasm.wasm`](https://github.com/igouss/elephants-rs) in-process to expose role-based repository projections, zero-copy hidden-test verification, and verified `jj`/`git` fold-back over generic [`pi-roam-gondolin`](https://github.com/igouss/pi-roam-gondolin) layered mounts.

## Install

```sh
pi-roam plugin install git:github.com/igouss/pi-roam-elephants
```

## Boundaries

- **`elephants-rs` (`wasm/elephants_wasm.wasm`):** Role-agnostic path/overlay capability algebra, fork attenuation, delta validation, and verification/fold-back checks.
- **`pi-roam-gondolin`:** Generic zero-copy layered + CoW upperdir mounts with zero knowledge of roles or VCS.
- **`pi-roam-elephants` (this repo):** Workspace role manifests, Pi Roam v1 server facet, Gondolin mount translation, zero-copy verification behind a sanitized verdict membrane, and verified `jj`/`git` fold-back.
