import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BACKGROUND_CONTEXT,
  createHost,
  type PiRoamPrincipal,
  Server,
} from "@earendil-works/pi-roam/v1";
import { elephantsPlugin } from "../plugin.ts";
import serverFacet, { ElephantsRuntime } from "../server.ts";

describe("pi-roam-elephants plugin manifest and server facet", () => {
  it("boots server.ts on a real Chord host and executes ElephantsRuntime methods via WASM", async () => {
    const errors: unknown[] = [];
    const host = createHost<PiRoamPrincipal>({
      address: Server(),
      principal: { kind: "server" },
      onError: (err) => errors.push(err),
    });

    const report = await host.load(
      [{ name: elephantsPlugin.name, facet: serverFacet }],
      BACKGROUND_CONTEXT,
    );
    assert.deepEqual(report.failed, []);

    try {
      await host.root(async (ctx) => {
        const runtime = await ctx.get(ElephantsRuntime, {});
        const ready = await runtime.ready({}, ctx);
        assert.deepEqual(ready, { loaded: true });

        const compiled = await runtime.compileMountPlan(
          {
            profile: {
              repo_id: "demo",
              label: "implementer",
              base_mode: "LiveWorkingTree",
              rules: [
                { pattern: "src/**", access: "ReadWrite" },
                { pattern: "tests/holdout/**", access: "Hidden" },
              ],
              overlays: [],
              seal_vcs: true,
              can_verify: false,
              promotion_gate: { RequiresVerification: { verifier_profile_id: "eval-profile" } },
            },
            hostRepoPath: "/repo",
            upperdir: "/upper/s1",
            scratchDir: "/scratch/s1",
            guestRepoPath: "/workspace/repo",
          },
          ctx,
        );

        await assert.rejects(
          runtime.compileMountPlan(
            {
              profile: {
                repo_id: "demo",
                label: "unsealed",
                base_mode: "LiveWorkingTree",
                rules: [{ pattern: "tests/holdout/**", access: "Hidden" }],
                overlays: [],
                seal_vcs: false,
                can_verify: false,
                promotion_gate: "None",
              },
              hostRepoPath: "/repo",
              upperdir: null,
              scratchDir: null,
            },
            ctx,
          ),
          /UnsealedVcsWithHiddenPaths/,
        );

        assert.equal(compiled.plan.seal_vcs, true);
        assert.equal(compiled.gondolinMounts.length, 2);

        const holdoutAccess = await runtime.resolvePathAccess(
          { plan: compiled.plan, relPath: "tests/holdout/secret.rs" },
          ctx,
        );
        assert.deepEqual(holdoutAccess, { access: "Hidden" });

        const deltaRes = await runtime.validateDelta(
          {
            plan: compiled.plan,
            entries: [{ path: "src/lib.rs", kind: "Modified" }],
          },
          ctx,
        );
        assert.equal(deltaRes.ok, true);
        if (deltaRes.ok) {
          assert.equal(deltaRes.digest.length, 64);
        }
      }, BACKGROUND_CONTEXT);
    } finally {
      await host.close(BACKGROUND_CONTEXT);
    }

    assert.deepEqual(errors, []);
  });
});
