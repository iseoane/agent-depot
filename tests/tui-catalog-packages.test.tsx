import assert from "node:assert/strict";
import { test } from "node:test";

import { render } from "ink-testing-library";

import type { PackageOperations } from "../src/package-flow.js";
import type { BundleDescriptor, PackageAction, PackageLifecyclePlan, PackageLifecycleResult, PackageSelection } from "../src/package-model.js";
import { parseProjectManifest, ProjectManifestStore } from "../src/project-manifest.js";
import type { SkillCandidate } from "../src/skill-discovery.js";
import type { SourceOperations } from "../src/sources.js";
import { CatalogView } from "../src/tui/catalog-view.js";
import type { TuiEnvironment } from "../src/tui/environment.js";
import { animatedClock } from "./animated-clock.js";
import { fakePackageOperations } from "./fake-package-operations.js";
import { renderExpanded } from "./render-expanded.js";
import { pageToEnd } from "./package-panel.js";
import { squash, waitForFrame, waitForSettled } from "./wait-for-frame.js";
import { readPreview } from "./preview-footer.js";

const ENTER = "\r";
const ESC = "\u001B";

const source = { id: "git:1234567890abcdef12345678", kind: "git" as const, url: "https://github.com/iseoane/pstack.git" };

const pi: BundleDescriptor = {
  host: "pi",
  coordinates: { host: "pi", root: "plugins/pstack" },
  name: "pstack",
  version: { kind: "manifest-version", version: "1.2.0", declaredBy: "bundle" },
  components: [
    { kind: "skills", ownership: "skill-category", effect: "instruction", paths: ["plugins/pstack/skills"], skillNames: ["how"] },
    { kind: "extensions", ownership: "host-only", effect: "executable", paths: ["plugins/pstack/extensions/index.ts"] },
  ],
  warnings: [],
  installable: true,
  manifestDigest: "a".repeat(64),
};

const skills: readonly SkillCandidate[] = [
  { sourceId: source.id, path: "plugins/loose/loose", name: "loose", description: "A loose skill" },
];

class EmptyManifestStore extends ProjectManifestStore {
  constructor() {
    super("/nonexistent/agent-depot-test/agent-depot.json");
  }

  override async load() {
    return parseProjectManifest({ version: 1, skills: [] });
  }
}

function operationsFor(discoverSkills: SourceOperations["discoverSkills"]): SourceOperations {
  return {
    async addGitSource() {
      throw new Error("unused");
    },
    async listSources() {
      return [source];
    },
    async refreshSource() {
      throw new Error("unused");
    },
    async selectSources() {
      return [];
    },
    async listUserGlobalInstallations() {
      return [];
    },
    discoverSkills,
  };
}

function planOf(selection: PackageSelection, action: PackageAction): PackageLifecyclePlan {
  return {
    selection,
    action,
    descriptor: pi,
    commands: [{
      purpose: "apply",
      executable: "pi",
      resolvedPath: "/usr/bin/pi",
      args: ["install", "github.com/iseoane/pstack"],
      summary: "pi install",
    }],
    affects: [{ host: "pi", root: "plugins/pstack" }],
    warnings: [],
    cwd: "/home/user",
    environment: "linux",
    origin: { manifestDigest: pi.manifestDigest, installId: "pi:github.com/iseoane/pstack", resolvedCommit: "b".repeat(40) },
  };
}

const installed: PackageLifecycleResult = { status: "installed", verified: { kind: "installed", version: "1.2.0" } };

interface Fixture {
  readonly view: ReturnType<typeof render>;
  readonly calls: string[];
  readonly selections: PackageSelection[];
}

interface Options {
  readonly approval?: "approved" | "needs approval";
  readonly execute?: (plan: PackageLifecyclePlan) => PackageLifecycleResult;
  readonly planError?: boolean;
  readonly discoverSkills?: readonly SkillCandidate[];
  readonly bundles?: readonly BundleDescriptor[];
  /** While a promise is set, running the plan or discovering waits for it. */
  readonly executeGate?: { promise?: Promise<void> };
  /** While `promise` is set, reading which Packages own Skills waits for it and sets `waiting`. */
  readonly ownershipGate?: { promise?: Promise<void>; waiting?: boolean };
}

async function fixture(t: { after(callback: () => void | Promise<void>): void }, options: Options = {}): Promise<Fixture> {
  const calls: string[] = [];
  const selections: PackageSelection[] = [];
  const packages: PackageOperations = fakePackageOperations({
    discover: async () => options.bundles ?? [pi],
    activeBundles: async () => {
      if (options.ownershipGate?.promise) options.ownershipGate.waiting = true;
      await options.ownershipGate?.promise;
      return [];
    },
    planLifecycle: async (selection, action) => {
      if (options.planError) throw new Error("the Source could not be refreshed");
      calls.push(`plan:${action}`);
      selections.push(selection);
      return planOf(selection, action);
    },
    approvalStatus: async (_selection, action = "install") => {
      calls.push(`approval:${action}`);
      return options.approval ?? "needs approval";
    },
    approve: async (_selection, action = "install") => {
      calls.push(`approve:${action}`);
    },
    executeLifecycle: async (plan) => {
      await options.executeGate?.promise;
      calls.push(`execute:${plan.action}`);
      return options.execute?.(plan) ?? installed;
    },
  });
  const environment: TuiEnvironment = { projectManifestStore: new EmptyManifestStore(), packages };
  const view = await renderExpanded(
    <CatalogView operations={operationsFor(async () => [...(options.discoverSkills ?? skills)])} sourceId={source.id} environment={environment} />,
  );
  t.after(() => view.unmount());
  return { view, calls, selections };
}

/** Highlights the Package bundle row under the Source's Packages group. */
async function revealBundle(view: Fixture["view"]): Promise<void> {
  await waitForFrame(view.lastFrame, /Packages \(1\)/);
  await moveDownTo(view.lastFrame, view.stdin, /> .*Packages \(1\)/);
  view.stdin.write(ENTER);
  await waitForFrame(view.lastFrame, /Package pstack \(pi\)/);
  await moveDownTo(view.lastFrame, view.stdin, /> .*Package pstack \(pi\)/);
}

type Stdin = { write(data: string): void };

async function moveDownTo(lastFrame: () => string | undefined, stdin: Stdin, pattern: RegExp): Promise<void> {
  for (let moves = 0; moves < 20; moves += 1) {
    const line = (lastFrame() ?? "").split("\n").find((candidate) => candidate.startsWith("> ")) ?? "";
    if (line.match(pattern)) return;
    const before = lastFrame();
    stdin.write("j");
    await waitForFrame(lastFrame, (next) => next !== before);
  }
  assert.fail("selection never reached the Package bundle row");
}

/** The Skills group sits between the bundle row and its loose Skills, so one `k` no longer reaches the bundle. */
async function moveUpTo(lastFrame: () => string | undefined, stdin: Stdin, pattern: RegExp): Promise<void> {
  for (let moves = 0; moves < 20; moves += 1) {
    const line = (lastFrame() ?? "").split("\n").find((candidate) => candidate.startsWith("> ")) ?? "";
    if (line.match(pattern)) return;
    const before = lastFrame();
    stdin.write("k");
    await waitForFrame(lastFrame, (next) => next !== before);
  }
  assert.fail("selection never moved up to the Package bundle row");
}

test("i on a Catalog bundle previews the frozen plan, approves the missing receipt, then runs it", async (t) => {
  const f = await fixture(t);
  await revealBundle(f.view);
  f.view.stdin.write("i");
  await waitForFrame(f.view.lastFrame, /Approve this declaration and continue\? y\/n/);
  const preview = (await pageToEnd(f.view.lastFrame, f.view.stdin)).join("\n");
  assert.match(preview, /Step 1 \(apply\): \["pi","install","github\.com\/iseoane\/pstack"\]/);
  assert.match(preview, /Executable: \/usr\/bin\/pi/);
  assert.match(preview, /runs a host process/);
  assert.ok(squash(preview).includes("host-only:AgentDepotnevermanagesit"), "the host-only note is complete across the wrapped rows");
  assert.match(preview, /Blast radius: https:\/\/github\.com\/iseoane\/pstack\.git::pi:plugins\/pstack/);
  assert.match(preview, /Approval: needs approval/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install"]);
  f.view.stdin.write("y");
  await readPreview(f.view, /install pstack\? y\/n/);
  const approved = (await pageToEnd(f.view.lastFrame, f.view.stdin)).join("\n");
  assert.match(approved, /Approval: approved/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install", "approve:install"]);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /pstack: installed \(installed 1\.2\.0\)/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install", "approve:install", "execute:install"]);
  assert.equal(f.selections.length, 1);
  assert.deepEqual(f.selections[0]!.source, { kind: "external", url: source.url });
  assert.deepEqual(f.selections[0]!.version, { policy: "latest" });
  assert.equal(f.selections[0]!.host, "pi");
  assert.equal(f.selections[0]!.host === "pi" ? f.selections[0]!.root : undefined, "plugins/pstack");
});

test("an approved Catalog bundle runs on the first y with no second gate", async (t) => {
  const f = await fixture(t, { approval: "approved" });
  await revealBundle(f.view);
  f.view.stdin.write("i");
  await readPreview(f.view, /install pstack\? y\/n/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /pstack: installed \(installed 1\.2\.0\)/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install", "execute:install"]);
});

test("the Catalog reload after a Package action keeps the action's busy panel and elapsed time", async (t) => {
  const clock = animatedClock(t);
  const executeGate: { promise?: Promise<void> } = {};
  const ownershipGate: { promise?: Promise<void>; waiting?: boolean } = {};
  const f = await fixture(t, { approval: "approved", executeGate, ownershipGate });
  await revealBundle(f.view);
  f.view.stdin.write("i");
  await readPreview(f.view, /install pstack\? y\/n/);
  let releaseExecute = () => {};
  let releaseOwnership = () => {};
  executeGate.promise = new Promise<void>((resolve) => { releaseExecute = resolve; });
  ownershipGate.promise = new Promise<void>((resolve) => { releaseOwnership = resolve; });
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /Running the install of pstack…/);
  clock.advance(4500);
  await waitForFrame(f.view.lastFrame, /Running the install of pstack… (?:[4-9]|\d{2,})s/u);
  releaseExecute();
  // The ownership is read again after the action; the busy panel stays up, so its clock keeps counting.
  for (let waits = 0; waits < 200 && !ownershipGate.waiting; waits += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(ownershipGate.waiting, true, "the ownership was never read again");
  assert.match(f.view.lastFrame() ?? "", /Running the install of pstack… (?:[4-9]|\d{2,})s/u);
  releaseOwnership();
  await waitForFrame(f.view.lastFrame, /pstack: installed \(installed 1\.2\.0\)/);
});

test("n and Esc at either Catalog bundle gate write and run nothing", async (t) => {
  const f = await fixture(t);
  await revealBundle(f.view);
  f.view.stdin.write("i");
  await readPreview(f.view, /Approve this declaration and continue\? y\/n/);
  f.view.stdin.write("n");
  await waitForFrame(f.view.lastFrame, /Package action cancelled/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install"]);

  f.view.stdin.write("i");
  await readPreview(f.view, /Approve this declaration and continue\? y\/n/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /install pstack\? y\/n/);
  f.view.stdin.write(ESC);
  await waitForFrame(f.view.lastFrame, /Package action cancelled/);
  assert.ok(!f.calls.some((call) => call.startsWith("execute")), "Esc must not execute");
  assert.equal(f.calls.filter((call) => call.startsWith("approve")).length, 1, "Esc after approval must not approve again");
});

test("a stale Catalog bundle plan is reported and never executed again", async (t) => {
  const f = await fixture(t, {
    execute: (plan) => ({ status: "stale plan", reason: `the ${plan.action} declaration changed` }),
  });
  await revealBundle(f.view);
  f.view.stdin.write("i");
  await readPreview(f.view, /Approve this declaration and continue\? y\/n/);
  f.view.stdin.write("y");
  await readPreview(f.view, /install pstack\? y\/n/);
  f.view.stdin.write("y");
  const frame = await waitForFrame(f.view.lastFrame, /not run:/);
  assert.match(frame, /pstack: install not run: the install declaration changed/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install", "approve:install", "execute:install"]);
});

test("a Catalog bundle planning failure is shown and runs nothing", async (t) => {
  const f = await fixture(t, { planError: true });
  await revealBundle(f.view);
  f.view.stdin.write("i");
  await waitForFrame(f.view.lastFrame, /the Source could not be refreshed/);
  assert.ok(!f.calls.some((call) => call.startsWith("execute")), "planning failed, so nothing runs");
});

test("pressing i on a bundle installs the Package even when loose skills are marked", async (t) => {
  const f = await fixture(t);
  await revealBundle(f.view);
  // Mark the loose skill first, then return to the bundle row.
  await moveDownTo(f.view.lastFrame, f.view.stdin, /loose/);
  f.view.stdin.write(" ");
  await waitForFrame(f.view.lastFrame, /1 selected/);
  const before = f.view.lastFrame();
  f.view.stdin.write("k");
  await waitForFrame(f.view.lastFrame, (next) => next !== before);
  await moveUpTo(f.view.lastFrame, f.view.stdin, /> .*Package pstack \(pi\)/);
  f.view.stdin.write("i");
  await waitForFrame(f.view.lastFrame, /Approve this declaration and continue\? y\/n/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install"]);
});

test("the Catalog lists only installable Packages and a not installable twin never adds a row", async (t) => {
  const unbound: BundleDescriptor = { ...pi, warnings: ["no in-repo marketplace binding; it is not installable"], installable: false };
  const f = await fixture(t, { bundles: [unbound, pi] });
  await waitForFrame(f.view.lastFrame, /Packages \(1\)/);
  for (let round = 0; round < 3; round += 1) {
    await moveDownTo(f.view.lastFrame, f.view.stdin, /> .*Packages \(1\)/);
    f.view.stdin.write(ENTER);
    const open = await waitForFrame(f.view.lastFrame, /Package pstack \(pi\)/);
    assert.equal(open.split("\n").filter((line) => line.includes("Package pstack (pi)")).length, 1);
    f.view.stdin.write(ENTER);
    await waitForFrame(f.view.lastFrame, (frame) => !frame.includes("Package pstack (pi)"));
  }
  assert.doesNotMatch(f.view.lastFrame() ?? "", /Packages \(2\)/);
});

test("a Package action reloads the installed Skills and the ownership without discovering the Sources again", async (t) => {
  let skillDiscoveries = 0;
  let packageDiscoveries = 0;
  let ownershipReads = 0;
  let installedReads = 0;
  const packages: PackageOperations = fakePackageOperations({
    discover: async () => {
      packageDiscoveries += 1;
      return [pi];
    },
    activeBundles: async () => {
      ownershipReads += 1;
      return [];
    },
    planLifecycle: async (selection, action) => planOf(selection, action),
    approvalStatus: async () => "approved",
    executeLifecycle: async () => installed,
  });
  const operations: SourceOperations = {
    ...operationsFor(async () => {
      skillDiscoveries += 1;
      return [...skills];
    }),
    listUserGlobalInstallations: async () => {
      installedReads += 1;
      return [];
    },
  };
  const environment: TuiEnvironment = { projectManifestStore: new EmptyManifestStore(), packages };
  const view = await renderExpanded(<CatalogView operations={operations} sourceId={source.id} environment={environment} />);
  t.after(() => view.unmount());
  await revealBundle(view);
  view.stdin.write("i");
  await readPreview(view, /install pstack\? y\/n/);
  const before = { skillDiscoveries, packageDiscoveries, ownershipReads, installedReads };
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /pstack: installed \(installed 1\.2\.0\)/);
  // A rediscovery would start right after the result frame; give it time to show before settling.
  await new Promise(resolve => setTimeout(resolve, 100));
  await waitForSettled(view.lastFrame);
  assert.equal(skillDiscoveries, before.skillDiscoveries, "a Package action cannot change the Source content");
  assert.equal(packageDiscoveries, before.packageDiscoveries, "the Package declarations are not discovered again");
  assert.ok(installedReads > before.installedReads, "the installed Skills are reloaded");
  assert.ok(ownershipReads > before.ownershipReads, "which Packages own Skills is read again");
});
