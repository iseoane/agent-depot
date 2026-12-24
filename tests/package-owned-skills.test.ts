import assert from "node:assert/strict";
import { cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// Isolates the process even when this module runs without the `--import` flag,
// which is how a direct `node --test` or `tsx --test` invocation escapes a
// shell's XDG_STATE_HOME into the developer's real user state.
import "./isolated-env.js";

import { runCli } from "../src/cli.js";
import { GitSourceAccessAdapter, defaultGitSourceCachePath, sourceIdForUrl } from "../src/git-source.js";
import { bundleOwnedSkillMatcher, bundleOwnedSkillNameMatcher, discoverBundlesInSnapshot } from "../src/package-bundles.js";
import type { HostInstallView } from "../src/package-host-state.js";
import { packageSelectionFor, type PackageSelection } from "../src/package-model.js";
import {
  assertSkillNotPackageOwned,
  loadPackageOwnedSkillFilter,
  packageOwnedSkillMatcher,
} from "../src/package-owned-skills.js";
import { PackageStateStore } from "../src/package-state.js";
import { defaultSourceStatePath } from "../src/source-state.js";
import { isolateUserState } from "./state-home.js";
import { runProcess } from "../src/process-runner.js";
import { NodeSourceContentAccess, type SourceContentAccess, type SourceContentFile } from "../src/skill-discovery.js";
import { executeSingleInstall, planSingleInstall, type InstallEnvironment } from "../src/skill-install.js";
import { BUILT_IN_SOURCE, createSourceOperations, projectSourceOf, type Source, type SourceOperations } from "../src/sources.js";
import {
  inspectUserGlobalSkillRemoval,
  inspectUserGlobalSymlinkRemoval,
  removeUserGlobalSkill,
  scanUserGlobalSkillInventory,
} from "../src/user-global-skill-inventory.js";
import { directoryLink } from "./link-helpers.js";

const PSTACK_FIXTURE = path.resolve("tests", "fixtures", "packages", "pstack");
const BUNDLE_OWNED_PATH = "plugins/pstack/skills/poteto-mode";
const LOOSE_PATH = "loose/loose-skill";

/** A Package name that reorders the line, opens a CSI, clears the screen and adds a line of its own. */
const HOSTILE_PACKAGE_NAME = "good\u202eevil\u009bx\u001b[2J\nInstalled";
/** The end of the refusal, with one visible escape for each of those characters. */
const SHOWN_REFUSAL = String.raw`is provided by the pi Package "good\u202eevil\x9bx\x1b[2J\nInstalled"; it cannot be installed, adopted, or removed as a loose Skill, and no path was changed`;

/** Renames the Pi bundle at the fixture's Source root. */
async function renamePiBundle(root: string, name: string): Promise<void> {
  const file = path.join(root, "package.json");
  await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, "utf8")) as object, name }));
}

/** No Source content: the state before the bundle exists. */
const emptyAccess: SourceContentAccess = { readSnapshot: async () => [] };

/** A host that has written none of its state files. */
const EMPTY_HOST_VIEW: HostInstallView = Object.freeze({
  pi: Object.freeze({ id: "pi-settings", path: "", present: false, records: Object.freeze([]) }),
  claudePlugins: Object.freeze({ id: "claude-installed-plugins", path: "", present: false, records: Object.freeze([]) }),
  claudeMarketplaces: Object.freeze({ id: "claude-known-marketplaces", path: "", present: false, records: Object.freeze([]) }),
});

async function git(args: readonly string[]): Promise<void> {
  const result = await runProcess("git", args);
  assert.equal(result.code, 0, result.stderr);
}

async function writeSkill(directory: string, name: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "SKILL.md"), `---\nname: ${name}\ndescription: ${name} fixture Skill\n---\n`);
}

/** The portable selections the fixtures' descriptors stand for, as if the user had selected every bundle. */
function selectionsFor(files: readonly SourceContentFile[], source: Source = BUILT_IN_SOURCE): readonly PackageSelection[] {
  const projectSource = projectSourceOf(source);
  return discoverBundlesInSnapshot(files, {}).map((descriptor) => packageSelectionFor(descriptor, projectSource));
}

function cliDependencies(home: string, operations: SourceOperations, access: NodeSourceContentAccess): Parameters<typeof runCli>[1] & { readonly errors: string[] } {
  const errors: string[] = [];
  return {
    homeDirectory: home,
    operations,
    sourceAccess: access,
    sourceContentAccess: access,
    stdout: () => undefined,
    stderr: (line: string) => errors.push(line),
    errors,
  };
}

function cliInstall(dependencies: Parameters<typeof runCli>[1], skillPath: string): Promise<number> {
  return runCli([
    "install", "--scope", "user-global", "--source", "builtin:agent-depot", "--skill", skillPath,
    "--host", "pi", "--version", "latest", "--portable-v1", "--yes",
  ], dependencies);
}

/** The user-state directory the default Source and Package resolvers pick under a fixture home. */
function fixtureStateDirectory(home: string): string {
  return path.dirname(defaultSourceStatePath(process.env, process.platform, home));
}

/** Writes the recorded selections to the default Package state store under this home. */
async function recordSelections(home: string, selections: readonly PackageSelection[]): Promise<void> {
  const store = new PackageStateStore(fixtureStateDirectory(home));
  for (const selection of selections) {
    await store.upsert({ selection, installId: "test-selection" });
  }
}

interface SourceFixture {
  readonly home: string;
  readonly root: string;
  readonly access: NodeSourceContentAccess;
  readonly operations: SourceOperations;
  readonly files: readonly SourceContentFile[];
}

/** One temporary user home and one temporary Source root holding the pstack bundle plus a loose Skill. */
async function withFixture<T>(prefix: string, run: (fixture: SourceFixture) => Promise<T>): Promise<T> {
  const home = await mkdtemp(path.join(tmpdir(), prefix));
  const state = isolateUserState(home);
  try {
    const root = path.join(home, "source");
    await cp(PSTACK_FIXTURE, root, { recursive: true });
    await writeSkill(path.join(root, ...LOOSE_PATH.split("/")), "loose-skill");
    const access = new NodeSourceContentAccess({ builtInRoot: root });
    return await run({
      home,
      root,
      access,
      operations: createSourceOperations({ homeDirectory: home, statePath: path.join(home, "sources.json"), builtInRoot: root }),
      files: await access.readSnapshot(BUILT_IN_SOURCE),
    });
  } finally {
    state.restore();
    await rm(home, { recursive: true, force: true });
  }
}

test("the Source snapshot carries the bundle manifests beside the Skill files", async () => {
  await withFixture("ad-pkg-owned-snapshot-", async ({ files }) => {
    const paths = files.map(file => file.path).sort();
    assert.ok(paths.includes("package.json"));
    assert.ok(paths.includes(".claude-plugin/marketplace.json"));
    assert.ok(paths.includes("plugins/pstack/.claude-plugin/plugin.json"));
    assert.ok(paths.includes(`${BUNDLE_OWNED_PATH}/SKILL.md`));
    assert.ok(paths.includes(`${LOOSE_PATH}/SKILL.md`));
  });
});

test("a registered Git Source yields bundle ownership only for a selected bundle", async () => {
  await withFixture("ad-pkg-owned-git-", async ({ root, files }) => {
    const cachePath = path.join(path.dirname(root), "cache");
    const url = "https://github.com/example/pstack.git";
    await git(["init", "--initial-branch=main", root]);
    await git(["-C", root, "add", "."]);
    await git(["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "fixture"]);
    const adapter = new GitSourceAccessAdapter({
      cachePath,
      runner: {
        async run(command, args) {
          assert.equal(command, "git");
          await git(args.map(argument => argument === url ? root : argument));
        },
      },
    });
    const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
    await adapter.refresh(source);
    const contentAccess = new NodeSourceContentAccess({ gitCachePath: cachePath });

    const unselected = await loadPackageOwnedSkillFilter({ sources: [source], selections: [], hostView: EMPTY_HOST_VIEW, sourceContentAccess: contentAccess });
    assert.equal(unselected(BUNDLE_OWNED_PATH), undefined);

    const selected = await loadPackageOwnedSkillFilter({
      sources: [source],
      selections: selectionsFor(files, source),
      hostView: EMPTY_HOST_VIEW,
      sourceContentAccess: contentAccess,
    });
    assert.equal(selected(BUNDLE_OWNED_PATH)?.name, "pstack");
    assert.equal(selected(LOOSE_PATH), undefined);
  });
});

function fakeGitSource(name: string): Source {
  return { id: `git:${name}`, kind: "git", url: `https://github.com/example/${name}.git` };
}

test("separate content-access instances share the immutable snapshot of an unchanged commit", async () => {
  await withFixture("ad-pkg-owned-share-", async ({ root }) => {
    const cachePath = path.join(path.dirname(root), "cache");
    const url = "https://github.com/example/pstack.git";
    const commit = (message: string) => git(["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", message]);
    await git(["init", "--initial-branch=main", root]);
    await git(["-C", root, "add", "."]);
    await commit("fixture");
    const adapter = new GitSourceAccessAdapter({
      cachePath,
      runner: { async run(_command, args) { await git(args.map(argument => argument.startsWith("https://") ? root : argument)); } },
    });
    const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
    await adapter.refresh(source);

    const first = await new NodeSourceContentAccess({ gitCachePath: cachePath }).readSnapshot(source);
    const second = await new NodeSourceContentAccess({ gitCachePath: cachePath }).readSnapshot(source);
    assert.equal(second, first, "an unchanged commit was read again");

    await writeSkill(path.join(root, "added"), "added");
    await git(["-C", root, "add", "."]);
    await commit("second");
    await adapter.refresh(source);
    const third = await new NodeSourceContentAccess({ gitCachePath: cachePath }).readSnapshot(source);
    assert.notEqual(third, first);
    assert.ok(third.some(file => file.path === "added/SKILL.md"), "a new commit served the previous commit's content");
  });
});

test("Source snapshots are read concurrently and a failing Source warns without hiding the others", async () => {
  await withFixture("ad-pkg-owned-concurrent-", async ({ files }) => {
    const [alpha, broken, gamma] = ["alpha", "broken", "gamma"].map(fakeGitSource) as [Source, Source, Source];
    let inFlight = 0;
    let peak = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const access: SourceContentAccess = {
      readSnapshot: async source => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        if (inFlight === 3) release();
        await Promise.race([gate, new Promise(resolve => setTimeout(resolve, 2000))]);
        inFlight -= 1;
        if (source.id === broken.id) throw new Error("mirror missing");
        return files;
      },
    };
    const warnings: string[] = [];
    const owned = await loadPackageOwnedSkillFilter({
      sources: [alpha, broken, gamma],
      selections: selectionsFor(files, gamma),
      hostView: EMPTY_HOST_VIEW,
      sourceContentAccess: access,
      reportWarning: warning => warnings.push(warning),
    });
    assert.equal(peak, 3, "the Source snapshots were not all under way at once");
    assert.equal(owned(BUNDLE_OWNED_PATH)?.name, "pstack");
    assert.equal(owned(LOOSE_PATH), undefined);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /Skipping Package-owned Skill exclusions for Source git:broken: mirror missing/);
  });
});

test("assertSkillNotPackageOwned names the Package and its Host", async () => {
  await withFixture("ad-pkg-owned-assert-", async ({ files }) => {
    const descriptors = discoverBundlesInSnapshot(files, {});
    assert.throws(
      () => assertSkillNotPackageOwned(BUNDLE_OWNED_PATH, bundleOwnedSkillMatcher(descriptors)),
      /Package-owned Skill "plugins\/pstack\/skills\/poteto-mode" is provided by the (pi|claude) Package "pstack"/,
    );
    assert.doesNotThrow(() => assertSkillNotPackageOwned(LOOSE_PATH, bundleOwnedSkillMatcher(descriptors)));
  });
});

test("the name matcher reads declared Skill names and refuses anything but a bare directory name", async () => {
  await withFixture("ad-pkg-owned-name-", async ({ files }) => {
    const owned = bundleOwnedSkillNameMatcher(discoverBundlesInSnapshot(files, {}));
    assert.equal(owned("how")?.name, "pstack");
    assert.equal(owned("old-skill"), undefined);
    assert.equal(owned(LOOSE_PATH), undefined);
    assert.equal(owned(""), undefined);
    assert.equal(owned("a\\b"), undefined);
  });
});

test("bundle ownership comes from one snapshot read per Source and matches discovery output", async () => {
  await withFixture("ad-pkg-owned-read-", async ({ access, files }) => {
    let reads = 0;
    const counting: SourceContentAccess = {
      readSnapshot: async (source) => {
        reads += 1;
        return await access.readSnapshot(source);
      },
    };
    const owned = await loadPackageOwnedSkillFilter({
      sources: [BUILT_IN_SOURCE],
      selections: selectionsFor(files),
      hostView: EMPTY_HOST_VIEW,
      sourceContentAccess: counting,
    });
    assert.equal(reads, 1);

    const direct = packageOwnedSkillMatcher(discoverBundlesInSnapshot(files, {}));
    assert.equal(owned(BUNDLE_OWNED_PATH)?.name, direct(BUNDLE_OWNED_PATH)?.name);
    assert.equal(owned("how")?.name, direct("how")?.name);
    assert.equal(owned(LOOSE_PATH), undefined);
  });
});

test("a Source that cannot be read produces no exclusions and does not hide Skills", async () => {
  await withFixture("ad-pkg-owned-broken-", async ({ home }) => {
    const skill = path.join(home, ".agents", "skills", "poteto-mode");
    await writeSkill(skill, "poteto-mode");
    const warnings: string[] = [];
    const failing: SourceContentAccess = {
      readSnapshot: async () => {
        throw new Error("Git Source mirror is not available");
      },
    };
    const inventory = await scanUserGlobalSkillInventory({
      homeDirectory: home,
      managedInstallations: [],
      sources: [BUILT_IN_SOURCE],
      sourceContentAccess: failing,
      hostView: EMPTY_HOST_VIEW,
      reportWarning: warning => warnings.push(warning),
    });
    assert.deepEqual(inventory.unmanaged.map(entry => entry.name), ["poteto-mode"]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /Skipping Package-owned Skill exclusions for Source/);
  });
});

test("the unmanaged inventory hides bundle-owned Skills only when the Package is active", async () => {
  await withFixture("ad-pkg-owned-scan-", async ({ home, access, files }) => {
    await writeSkill(path.join(home, ".agents", "skills", "poteto-mode"), "poteto-mode");
    await writeSkill(path.join(home, ".agents", "skills", "loose-skill"), "loose-skill");

    const unselected = await scanUserGlobalSkillInventory({
      homeDirectory: home,
      managedInstallations: [],
      sources: [BUILT_IN_SOURCE],
      sourceContentAccess: access,
      selections: [],
      hostView: EMPTY_HOST_VIEW,
    });
    assert.deepEqual(unselected.unmanaged.map(entry => entry.name), ["loose-skill", "poteto-mode"]);

    const active = await scanUserGlobalSkillInventory({
      homeDirectory: home,
      managedInstallations: [],
      sources: [BUILT_IN_SOURCE],
      sourceContentAccess: access,
      selections: selectionsFor(files),
      hostView: EMPTY_HOST_VIEW,
    });
    assert.deepEqual(active.unmanaged.map(entry => entry.name), ["loose-skill"]);
  });
});

test("removing a bundle-owned unmanaged Skill or link is refused and changes nothing", async () => {
  await withFixture("ad-pkg-owned-remove-", async ({ home, access, files }) => {
    const skill = path.join(home, ".agents", "skills", "poteto-mode");
    await writeSkill(skill, "poteto-mode");
    const link = path.join(home, ".claude", "skills", "how");
    await mkdir(path.dirname(link), { recursive: true });
    await directoryLink(path.join(home, "missing"), link);

    const options = {
      homeDirectory: home,
      managedInstallations: [],
      sources: [BUILT_IN_SOURCE],
      sourceContentAccess: access,
      selections: selectionsFor(files),
      hostView: EMPTY_HOST_VIEW,
    };
    await assert.rejects(inspectUserGlobalSkillRemoval(skill, options), /Package-owned Skill "poteto-mode"/);
    await assert.rejects(inspectUserGlobalSymlinkRemoval(link, options), /Package-owned Skill "how"/);
    assert.equal((await lstat(skill)).isDirectory(), true);
    assert.equal((await lstat(link)).isSymbolicLink(), true);

    const inspected = await inspectUserGlobalSkillRemoval(skill, { ...options, sourceContentAccess: emptyAccess });
    await assert.rejects(removeUserGlobalSkill(inspected, options), /Package-owned Skill "poteto-mode"/);
    assert.equal((await lstat(skill)).isDirectory(), true);
  });
});

test("the CLI uninstall refuses a bundle-owned unmanaged path through the registered Source", async () => {
  await withFixture("ad-pkg-owned-uninstall-", async ({ home, root, files }) => {
    const url = "https://github.com/example/pstack.git";
    await renamePiBundle(root, HOSTILE_PACKAGE_NAME);
    await git(["init", "--initial-branch=main", root]);
    await git(["-C", root, "add", "."]);
    await git(["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "fixture"]);
    // The guard's default content access resolves the Git cache from the environment.
    const previousCacheHome = process.env.XDG_CACHE_HOME;
    process.env.XDG_CACHE_HOME = path.join(home, "cache");
    try {
      const cachePath = defaultGitSourceCachePath();
      const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
      await new GitSourceAccessAdapter({
        cachePath,
        runner: {
          async run(command, args) {
            assert.equal(command, "git");
            await git(args.map(argument => argument === url ? root : argument));
          },
        },
      }).refresh(source);
      const operations = createSourceOperations({ homeDirectory: home, statePath: path.join(fixtureStateDirectory(home), "sources.json") });
      await operations.addGitSource(url);
      await recordSelections(home, selectionsFor(files, source).filter((selection) => selection.host === "pi"));
      const skill = path.join(home, ".agents", "skills", "poteto-mode");
      await writeSkill(skill, "poteto-mode");

      const errors: string[] = [];
      const dependencies = { homeDirectory: home, operations, stdout: () => undefined, stderr: (line: string) => errors.push(line) };
      assert.equal(await runCli(["uninstall", "--unmanaged-skill", skill, "--yes"], dependencies), 1);
      assert.equal(errors.join("\n"), `Error: Package-owned Skill "poteto-mode" ${SHOWN_REFUSAL}`);
      assert.equal((await lstat(skill)).isDirectory(), true);
    } finally {
      if (previousCacheHome === undefined) delete process.env.XDG_CACHE_HOME;
      else process.env.XDG_CACHE_HOME = previousCacheHome;
    }
  });
});

test("a CLI install allows a bundle-owned Skill while its Package is unselected", async () => {
  await withFixture("ad-pkg-owned-cli-open-", async ({ home, access, operations }) => {
    const dependencies = cliDependencies(home, operations, access);
    assert.equal(await cliInstall(dependencies, BUNDLE_OWNED_PATH), 0);
    assert.equal((await lstat(path.join(home, ".agents", "skills", "poteto-mode"))).isDirectory(), true);
  });
});

test("a CLI install refuses a bundle-owned Skill once the Package is selected", async () => {
  await withFixture("ad-pkg-owned-cli-selected-", async ({ home, access, operations, files }) => {
    await recordSelections(home, selectionsFor(files));
    const dependencies = cliDependencies(home, operations, access);

    assert.equal(await cliInstall(dependencies, BUNDLE_OWNED_PATH), 1);
    assert.match(dependencies.errors.join("\n"), /Package-owned Skill "plugins\/pstack\/skills\/poteto-mode" is provided by the (pi|claude) Package "pstack"/);
    await assert.rejects(lstat(path.join(home, ".agents", "skills", "poteto-mode")), /ENOENT/);

    assert.equal(await cliInstall(dependencies, LOOSE_PATH), 0);
    assert.equal((await lstat(path.join(home, ".agents", "skills", "loose-skill"))).isDirectory(), true);
  });
});

test("a selected Package discovered after the install preview blocks execution and persists no record", async () => {
  await withFixture("ad-pkg-owned-recheck-", async ({ home, access, operations, files }) => {
    const environment: InstallEnvironment & { sourceContentAccess?: SourceContentAccess } = {
      homeDirectory: home,
      sourceContentAccess: emptyAccess,
      selections: selectionsFor(files),
      hostView: EMPTY_HOST_VIEW,
    };
    const plan = await planSingleInstall({
      scope: "user-global",
      sourceId: "builtin:agent-depot",
      skillPath: BUNDLE_OWNED_PATH,
      hosts: ["pi"],
      version: { policy: "latest" },
      portableV1: true,
      confirmed: true,
      overwrite: false,
      confirmAdditionalHostExposure: false,
    }, {
      operations,
      sourceAccess: access,
      environment,
      root: home,
      existing: [],
      recordedIn: "test state",
    });

    environment.sourceContentAccess = access;
    let persisted = false;
    await assert.rejects(
      executeSingleInstall(plan, async () => { persisted = true; }, () => undefined),
      /Package-owned Skill "plugins\/pstack\/skills\/poteto-mode"/,
    );
    assert.equal(persisted, false);
    await assert.rejects(lstat(path.join(home, ".agents", "skills", "poteto-mode")), /ENOENT/);
  });
});

test("a CLI install shows the refusal with each control character of the Package name escaped once", async () => {
  await withFixture("ad-pkg-owned-cli-hostile-", async ({ home, root, access, operations, files }) => {
    await renamePiBundle(root, HOSTILE_PACKAGE_NAME);
    await recordSelections(home, selectionsFor(files).filter((selection) => selection.host === "pi"));
    const dependencies = cliDependencies(home, operations, access);

    assert.equal(await cliInstall(dependencies, BUNDLE_OWNED_PATH), 1);
    assert.equal(dependencies.errors.join("\n"), `Error: Package-owned Skill "${BUNDLE_OWNED_PATH}" ${SHOWN_REFUSAL}`);
  });
});

test("a CLI import shows the refusal with each control character of the Package name escaped once", async () => {
  await withFixture("ad-pkg-owned-cli-import-", async ({ home, root, access, operations, files }) => {
    await renamePiBundle(root, HOSTILE_PACKAGE_NAME);
    await recordSelections(home, selectionsFor(files).filter((selection) => selection.host === "pi"));
    const file = path.join(home, "profile.json");
    await writeFile(file, JSON.stringify({
      format: "agent-depot-profile/v1", agentDepotVersion: "0.3.0", sources: [], apps: [], packages: [],
      skills: [{ source: { kind: "builtin", id: "builtin:agent-depot" }, path: BUNDLE_OWNED_PATH, version: { policy: "latest" }, hosts: ["pi"] }],
    }));
    const lines: string[] = [];
    const dependencies = { ...cliDependencies(home, operations, access), stdout: (line: string) => lines.push(line) };

    assert.equal(await runCli(["import", file, "--yes"], dependencies), 1);
    const failure = lines.at(-1) ?? "";
    assert.ok(failure.startsWith("failed: "), lines.join("\n"));
    assert.equal(failure.slice(failure.indexOf("; ") + 2), `Package-owned Skill "${BUNDLE_OWNED_PATH}" ${SHOWN_REFUSAL}`);
  });
});

test("a CLI usage error that quotes a path escapes its control characters", async () => {
  await withFixture("ad-pkg-owned-cli-usage-", async ({ home, access, operations }) => {
    const dependencies = cliDependencies(home, operations, access);
    const skill = "/tmp/a\u202eb";
    assert.equal(await runCli(["uninstall", "--unmanaged-skill", skill, "--unmanaged-skill", skill], dependencies), 1);
    assert.equal(dependencies.errors.join("\n"), String.raw`Error: Duplicate --unmanaged-skill path "/tmp/a\u202eb"`);
  });
});
