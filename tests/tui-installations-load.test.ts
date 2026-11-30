import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import "./isolated-env.js";

import { createAppOperations, type AppOperations } from "../src/app-flow.js";
import { ProjectManifestStore } from "../src/project-manifest.js";
import { createSourceOperations } from "../src/sources.js";
import { loadInstallations } from "../src/tui/installations.js";
import { deferCleanup } from "./test-cleanup.js";
import { fakePackageOperations } from "./fake-package-operations.js";

const SECTIONS = ["apps", "packages", "global", "project"] as const;

class ScriptedManifestStore extends ProjectManifestStore {
  constructor(private readonly onLoad: () => Promise<void>) {
    super(path.join(tmpdir(), "agent-depot-unused-manifest.json"));
  }
  override async load(): ReturnType<ProjectManifestStore["load"]> {
    await this.onLoad();
    return { version: 1, skills: [] };
  }
}

async function fixture(t: TestContext) {
  const home = await mkdtemp(path.join(tmpdir(), "agent-depot-installations-load-"));
  deferCleanup(t, () => rm(home, { recursive: true, force: true }));
  const real = createSourceOperations({ homeDirectory: home, statePath: path.join(home, "sources.json") });
  const apps = createAppOperations({ homeDirectory: home, recipesDirectory: path.join(home, "apps") });
  return { home, real, apps };
}

test("the independent Installations sections are read at the same time", async t => {
  const { home, real, apps } = await fixture(t);
  const started = new Set<string>();
  const startedWhenReleased: number[] = [];
  let release!: () => void;
  const everyoneStarted = new Promise<void>(resolve => { release = resolve; });
  // A section that starts only after another one finished never joins the set before the timeout.
  const arrive = async (section: (typeof SECTIONS)[number]) => {
    started.add(section);
    if (started.size === SECTIONS.length) release();
    await Promise.race([everyoneStarted, new Promise(resolve => setTimeout(resolve, 1500))]);
    startedWhenReleased.push(started.size);
  };
  const scriptedApps: AppOperations = { ...apps, trackedApps: async () => { await arrive("apps"); return []; } };
  const data = await loadInstallations(
    { ...real, listUserGlobalInstallations: async () => { await arrive("global"); return []; } },
    { homeDirectory: home, projectRoot: home, projectManifestStore: new ScriptedManifestStore(() => arrive("project")) },
    scriptedApps,
    fakePackageOperations({ list: async () => { await arrive("packages"); return []; } }),
  );
  assert.deepEqual(startedWhenReleased, SECTIONS.map(() => SECTIONS.length),
    "a section finished waiting before every section had started");
  assert.deepEqual(data.global, []);
  assert.deepEqual(data.project, []);
  assert.deepEqual(data.apps, []);
  assert.deepEqual(data.packages, []);
});

test("a failing Installations section keeps its own error and leaves the others", async t => {
  const { home, real, apps } = await fixture(t);
  const failingApps: AppOperations = { ...apps, trackedApps: async () => { throw new Error("recipes unreadable"); } };
  const data = await loadInstallations(
    { ...real, listUserGlobalInstallations: async () => [] },
    { homeDirectory: home, projectRoot: home, projectManifestStore: new ScriptedManifestStore(async () => { throw new Error("manifest broken"); }) },
    failingApps,
    fakePackageOperations({ list: async () => { throw new Error("host CLI unavailable"); } }),
  );
  assert.equal(data.appsError, "recipes unreadable");
  assert.equal(data.packagesError, "host CLI unavailable");
  assert.equal(data.projectError, "manifest broken");
  assert.deepEqual(data.global, []);
  assert.deepEqual(data.unmanaged, []);
});
