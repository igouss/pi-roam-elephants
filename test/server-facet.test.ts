import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BACKGROUND_CONTEXT,
  createHost,
  type PiRoamPrincipal,
  Server,
} from "@earendil-works/pi-roam/v1";
import { elephantsPlugin } from "../plugin.ts";
import serverFacet, { ElephantsRuntime } from "../server.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("pi-roam-elephants plugin manifest and server facet", () => {
  it("satisfies Pi Roam plugin.json, plugin.ts, README.md, package.json, and tsconfig.json rules", async () => {
    const manifestRaw = await readFile(resolve(ROOT, "plugin.json"), "utf8");
    const manifest = JSON.parse(manifestRaw) as Record<string, unknown>;
    const pkgRaw = await readFile(resolve(ROOT, "package.json"), "utf8");
    const pkg = JSON.parse(pkgRaw) as Record<string, unknown>;
    const pluginTsRaw = await readFile(resolve(ROOT, "plugin.ts"), "utf8");
    const readmeRaw = await readFile(resolve(ROOT, "README.md"), "utf8");
    const tsconfigRaw = await readFile(resolve(ROOT, "tsconfig.json"), "utf8");
    const tsconfig = JSON.parse(tsconfigRaw) as Record<string, unknown>;

    assert.equal(manifest.name, elephantsPlugin.name);
    assert.equal(manifest.version, pkg.version);
    assert.equal(manifest.description, pkg.description);
    assert.equal(pkg.type, "module");
    assert.equal(typeof pkg.license, "string");
    assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.includes("pi-roam-plugin"));
    assert.match(pluginTsRaw, /export const elephantsPlugin = plugin\("igouss\.elephants"\);/);

    const [firstLine = "", ...restLines] = readmeRaw.split(/\r?\n/);
    const firstParagraph = restLines.find((line) => line.trim().length > 0);
    assert.equal(firstLine, `# ${String(manifest.title)}`);
    assert.ok(firstParagraph !== undefined && !firstParagraph.startsWith("#"));
    assert.equal(tsconfig.extends, "@earendil-works/pi-roam/tsconfig.plugin.json");

    const manifestUrl = pathToFileURL(
      resolve(ROOT, "node_modules/@earendil-works/pi-roam/dist/src/plugin-manifest.js"),
    ).href;
    const piRoamManifestMod = (await import(manifestUrl)) as {
      readManifest: (
        text: string,
        origin: string,
        piRoamVersion: string,
      ) => { kind: string; warnings?: string[]; error?: string };
      pluginTsName: (text: string) => { kind: string; name?: string; why?: string };
    };

    const readResult = piRoamManifestMod.readManifest(manifestRaw, "yours", "1.12.0");
    assert.equal(readResult.kind, "read", `readManifest failed: ${JSON.stringify(readResult)}`);
    assert.deepEqual(readResult.warnings, []);

    const makerResult = piRoamManifestMod.pluginTsName(pluginTsRaw);
    assert.deepEqual(makerResult, { kind: "name", name: elephantsPlugin.name });
  });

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
