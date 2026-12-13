import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runCli } from "../src/cli.js";
import { test } from "node:test";
import { createAppOperations } from "../src/app-flow.js";
import type { InstalledPackage } from "../src/package-model.js";
import { buildProfileExport, describeProfilePackage, describeProfileReplica } from "../src/profile-export.js";
import { createSourceOperations } from "../src/sources.js";
import { defaultSourceStatePath } from "../src/source-state.js";
import { parseProfile, serializeProfile } from "../src/profile.js";
import { buildProfileImport, applyProfileImport } from "../src/profile-import.js";
import { claudePackage, createPackageSide, fakePackageOperations, hostedSelection, installedPackage, piPackage } from "./profile-package-fixture.js";

const recipe = { name: "tool", platform: "windows", install: { manual: "Install tool" },
  update: { manual: "Update tool" }, uninstall: { manual: "Remove tool" },
  version: { argv: ["tool", "--version"], pattern: "(.*)" } };
const selection = { source: { kind: "builtin", id: "builtin:agent-depot" }, path: "doctor-md-agents",
  version: { policy: "latest" }, hosts: ["pi"] };
const profile = parseProfile({ format: "agent-depot-profile/v1", agentDepotVersion: "99.0.0",
  sources: [{ url: "https://example.com/skills.git", included: false }], skills: [selection], apps: [recipe] });

async function fixture(t: { after(fn: () => Promise<unknown>): void }) {
  const home = await mkdtemp(path.join(tmpdir(), "ad-import-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const operations = createSourceOperations({ homeDirectory: home, statePath: path.join(home, "sources.json") });
  const apps = createAppOperations({ recipesDirectory: path.join(home, "apps"), runner: async () => {
    throw new Error("recipe commands must not run");
  } });
  return { home, operations, apps };
}

test("import classifies Package additions, identical records and version conflicts by selection identity", async t => {
  const { home, operations, apps } = await fixture(t);
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [],
    packages: [piPackage, claudePackage, { ...piPackage, root: "plugins/other-bundle" }] });
  const recorded: readonly InstalledPackage[] = [
    { ...installedPackage, selection: { ...piPackage, version: { policy: "fixed", version: "0.4.0" } } },
    { ...installedPackage, selection: claudePackage },
  ];
  const { operations: packageOperations, evidence } = fakePackageOperations({ recorded });
  const plan = await buildProfileImport(input, operations, apps, {}, packageOperations);
  assert.deepEqual(Object.fromEntries(plan.packages.map(item => [item.label, item.status])), {
    "Package claude other@plugins/other from Agent Depot (built-in Source) (fixed:0.3.0; saved selection)": "same",
    "Package pi plugins/demo from https://example.test/demo.git (latest; saved selection)": "conflict",
    "Package pi plugins/other-bundle from https://example.test/demo.git (latest; saved selection)": "add",
  });
  const difference = plan.packages.find(item => item.status === "conflict")!.difference!;
  assert.match(difference, /version: existing .*0\.4\.0.* -> incoming .*latest/);
  assert.doesNotMatch(difference, /installId|verified|source:|root:/);
  const preview = plan.preview.join("\n");
  assert.match(preview, /add: Package pi plugins\/other-bundle from https:\/\/example\.test\/demo\.git \(latest; saved selection\)/);
  assert.match(preview, /host pi: select records the choice; it runs no host command and installs nothing/);
  assert.match(preview, /Source https:\/\/example\.test\/demo\.git will be fetched but not registered/);
  const unconfirmed = await applyProfileImport(plan, operations, apps, false, () => {}, { homeDirectory: home, packageOperations });
  assert.deepEqual(unconfirmed.map(result => result.status), ["skipped", "skipped", "skipped"]);
  assert.deepEqual([evidence.approvals, evidence.plans, evidence.executions], [[], [], []]);
  assert.equal(evidence.listed, 1);
});

test("confirmed import selects an added Package and never approves install or update", async t => {
  const { home, operations, apps } = await fixture(t);
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [], packages: [piPackage] });
  const { operations: packageOperations, evidence } = fakePackageOperations({});
  const plan = await buildProfileImport(input, operations, apps, {}, packageOperations);
  const output: string[] = [];
  const results = await applyProfileImport(plan, operations, apps, true, line => output.push(line), { homeDirectory: home, packageOperations });
  assert.deepEqual(results.map(result => [result.item.block, result.status]), [["packages", "added"]]);
  assert.deepEqual(evidence.approvals, ["select"]);
  assert.deepEqual(evidence.plans, ["select"]);
  assert.deepEqual(evidence.executions, [{ action: "select", confirmed: true }]);
  assert.match(output.join("\n"), /no host command ran/);
});

test("replica intent is preview-only on import and does not approve or install Apps or Packages", async t => {
  const { home, operations, apps } = await fixture(t);
  const packageSelection = { ...piPackage, source: { kind: "external" as const, url: "https://example.test/demo.git" } };
  const incoming = parseProfile({ format: "agent-depot-profile/v2", agentDepotVersion: "1.2.3",
    sources: [], skills: [], apps: [recipe], packages: [packageSelection], replicas: [
      { kind: "app", name: recipe.name, platform: recipe.platform },
      { kind: "package", selection: packageSelection },
    ] });
  const { operations: packageOperations, evidence } = fakePackageOperations({});
  const plan = await buildProfileImport(incoming, operations, apps, {}, packageOperations);
  const preview = plan.preview.join("\n");
  assert.match(preview, /Origin replica intent: Installed App tool.*does not approve or install it/);
  assert.ok(preview.includes("Origin replica intent: Installed Package pi plugins/demo"));
  assert.match(preview, /Replica intent never triggers approval or installation/);
  const results = await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home, packageOperations });
  assert.deepEqual(results.map(result => [result.item.block, result.status]), [["apps", "added"], ["packages", "added"]]);
  assert.deepEqual(evidence.approvals, ["select"]);
  assert.deepEqual(evidence.executions, [{ action: "select", confirmed: true }]);
  assert.deepEqual(evidence.approvals, ["select"]);
  assert.deepEqual((await apps.load()).map(entry => entry.recipe?.name), ["tool"]);
});

test("import refuses a select plan that carries host steps instead of running them", async t => {
  const { home, operations, apps } = await fixture(t);
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [], packages: [piPackage] });
  const { operations: packageOperations, evidence } = fakePackageOperations({ commands: [
    { purpose: "apply", executable: "pi", args: ["install", "demo"], summary: "pi install demo" },
  ] });
  const plan = await buildProfileImport(input, operations, apps, {}, packageOperations);
  const results = await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home, packageOperations });
  assert.deepEqual(results.map(result => result.status), ["failed"]);
  assert.match(results[0]!.detail!, /plan carries 1 host steps; import runs no host command/);
  assert.deepEqual([evidence.approvals, evidence.executions], [[], []]);
});

test("import reports a Package select the flow did not complete and fails items without Package operations", async t => {
  const { home, operations, apps } = await fixture(t);
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [], packages: [piPackage] });
  await assert.rejects(buildProfileImport(input, operations, apps), /requires Package operations/);
  await assert.rejects(buildProfileImport(input, operations, apps, { packages: ["missing"] }),
    /packages: unknown selection "missing"/);
  assert.deepEqual((await buildProfileImport(input, operations, apps, { noPackages: true })).packages, []);
  const unstarted = fakePackageOperations({ result: { status: "manual required", reason: "no host CLI" } });
  const plan = await buildProfileImport(input, operations, apps, {}, unstarted.operations);
  const results = await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home, packageOperations: unstarted.operations });
  assert.deepEqual(results.map(result => result.status), ["failed"]);
  assert.match(results[0]!.detail!, /was not selected \(manual required: no host CLI\)/);
  assert.deepEqual(unstarted.evidence.approvals, ["select"]);
  const unprovided = await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home });
  assert.deepEqual(unprovided.map(result => result.status), ["failed"]);
  assert.match(unprovided[0]!.detail!, /Profile import requires Package operations/);
});

test("a Profile round trip restores a Package selection and never installs a bundle", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "ad-profile-package-roundtrip-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const a = await createPackageSide({ homeDirectory: path.join(root, "a-home"), stateDirectory: path.join(root, "a", "state") });
  const b = await createPackageSide({ homeDirectory: path.join(root, "b-home"), stateDirectory: path.join(root, "b", "state") });
  const appsA = createAppOperations({ recipesDirectory: path.join(root, "a-apps") });
  const appsB = createAppOperations({ recipesDirectory: path.join(root, "b-apps") });

  const plan = await a.operations.planLifecycle(hostedSelection, "select");
  await a.operations.approve(hostedSelection, "select");
  assert.equal((await a.operations.executeLifecycle(plan, true)).status, "selected");
  assert.deepEqual(a.calls, []);

  const exported = await buildProfileExport(a.sourceOperations, appsA, { homeDirectory: path.join(root, "a-home"),
    packageOperations: a.operations });
  assert.deepEqual(exported.profile.packages, [hostedSelection]);
  const serialized = serializeProfile(exported.profile);
  assert.doesNotMatch(serialized, /installId|verifiedAt|lastDelegatedCommit|manifestDigest|receipt|approvals/);

  const bHome = path.join(root, "b-home");
  const imported = await buildProfileImport(JSON.parse(serialized), b.sourceOperations, appsB, {}, b.operations);
  assert.deepEqual(imported.packages.map(item => item.status), ["add"]);
  assert.deepEqual(imported.items.map(item => [item.block, item.status]), [["sources", "same"]]);
  const output: string[] = [];
  const results = await applyProfileImport(imported, b.sourceOperations, appsB, true, line => output.push(line),
    { homeDirectory: bHome, packageOperations: b.operations });
  assert.deepEqual(results.map(result => [result.item.block, result.status]), [["sources", "skipped"], ["packages", "added"]]);
  assert.deepEqual((await b.operations.list()).map(record => record.selection), [hostedSelection]);
  assert.deepEqual(b.calls, []);
  assert.match(output.join("\n"), /no host command ran/);
  assert.equal(await b.operations.approvalStatus(hostedSelection, "select"), "approved");
  assert.equal(await b.operations.approvalStatus(hostedSelection, "install"), "needs approval");

  const stateBefore = (await readdir(b.stateDirectory)).sort();
  const bytesBefore = await readFile(path.join(b.stateDirectory, "packages.json"), "utf8");
  const repeated = await applyProfileImport(
    await buildProfileImport(JSON.parse(serialized), b.sourceOperations, appsB, {}, b.operations),
    b.sourceOperations, appsB, true, () => {}, { homeDirectory: bHome, packageOperations: b.operations });
  assert.deepEqual(repeated.map(result => [result.status, result.detail]), [["skipped", undefined], ["skipped", undefined]]);
  assert.deepEqual((await readdir(b.stateDirectory)).sort(), stateBefore);
  assert.equal(await readFile(path.join(b.stateDirectory, "packages.json"), "utf8"), bytesBefore);
});

test("import plan classifies identical choices and shows conflicts without writing", async t => {
  const { home, operations, apps } = await fixture(t);
  await operations.addGitSource("https://example.com/skills.git");
  await operations.addUserGlobalInstallation!({ ...parseProfile({ ...profile, skills: [{ ...selection, hosts: ["claude"] }] }).skills[0]!, installation: { path: ".agents/skills/doctor-md-agents", adopted: false } });
  await mkdir(apps.directory);
  await writeFile(path.join(apps.directory, "existing.json"), JSON.stringify(recipe));
  const plan = await buildProfileImport(profile, operations, apps);
  assert.deepEqual(plan.items.map(item => item.status), ["same", "conflict", "same"]);
  assert.match(plan.preview.join("\n"), /conflict: Skill doctor-md-agents; hosts: would add pi; profile lacks claude/);
  assert.match(plan.preview.join("\n"), /WARNING.*newer/);
  assert.equal((await operations.listUserGlobalInstallations!())[0]!.hosts[0], "claude");
  assert.equal(await readFile(path.join(home, "apps", "existing.json"), "utf8"), JSON.stringify(recipe));
});

test("an alias that differs from the existing choice conflicts and keeps the existing choice", async t => {
  const { operations, apps } = await fixture(t);
  await operations.addUserGlobalInstallation!({ ...parseProfile({ ...profile, skills: [{ ...selection, alias: "demo-copy" }] }).skills[0]!,
    installation: { path: ".agents/skills/demo-copy", adopted: false } });
  const aliased = parseProfile({ ...profile, sources: [], apps: [], skills: [{ ...selection, alias: "demo" }] });
  const plan = await buildProfileImport(aliased, operations, apps);
  assert.deepEqual(plan.items.map(item => item.status), ["conflict"]);
  assert.match(plan.items[0]!.difference!, /alias: existing "demo-copy" -> incoming "demo"/);
  assert.match(plan.preview.join("\n"), /conflict: Skill doctor-md-agents; alias differ/);
  assert.equal((await operations.listUserGlobalInstallations!())[0]!.alias, "demo-copy");

  const matching = parseProfile({ ...profile, sources: [], apps: [], skills: [{ ...selection, alias: "demo-copy" }] });
  assert.deepEqual((await buildProfileImport(matching, operations, apps)).items.map(item => item.status), ["same"]);
  const unaliased = parseProfile({ ...profile, sources: [], apps: [], skills: [selection] });
  const missing = await buildProfileImport(unaliased, operations, apps);
  assert.deepEqual(missing.items.map(item => item.status), ["conflict"]);
  assert.match(missing.items[0]!.difference!, /alias: existing "demo-copy" -> incoming null/);
});

test("confirmed import installs recorded Hosts and methods, writes unapproved recipes and continues after failures", async t => {
  const { home, operations, apps } = await fixture(t);
  const input = parseProfile({ ...profile, skills: [selection, { ...selection, path: "missing-skill" }],
    apps: [recipe, { ...recipe, platform: "linux" }] });
  const plan = await buildProfileImport(input, operations, apps);
  assert.deepEqual((await applyProfileImport(plan, operations, apps, false, () => {}, { homeDirectory: home }))
    .map(result => result.status), ["skipped", "skipped", "skipped", "skipped", "skipped"]);
  assert.equal((await operations.listSources()).length, 1);
  assert.deepEqual(await apps.load(), []);
  const output: string[] = [];
  const results = await applyProfileImport(plan, operations, apps, true, line => output.push(line), { homeDirectory: home });
  assert.deepEqual(results.map(result => result.status), ["added", "added", "failed", "added", "added"]);
  const installed = await operations.listUserGlobalInstallations!();
  assert.deepEqual(installed.map(skill => skill.hosts), [["pi"]]);
  assert.deepEqual(installed[0]!.version, { policy: "latest" });
  assert.match(output.join("\n"), /Preview: reconcile Skill/);
  const entries = await apps.load();
  assert.equal(entries.length, 2);
  for (const entry of entries) assert.notEqual((await apps.approvalStatus(entry)).status, "approved");
  assert.deepEqual((await buildProfileImport(input, operations, apps)).items.map(item => item.status),
    ["same", "same", "add", "same", "same"]);
});

test("CLI import requires confirmation, supports export filters, and rejects malformed profiles before writes", async t => {
  const { home, operations, apps } = await fixture(t);
  const file = path.join(home, "profile.json");
  await writeFile(file, JSON.stringify(profile));
  const output: string[] = [], errors: string[] = [];
  const dependencies = { homeDirectory: home, operations, appOperations: apps,
    stdout: (line: string) => output.push(line), stderr: (line: string) => errors.push(line) };
  assert.equal(await runCli(["import", file, "--no-skills"], dependencies), 0);
  assert.match(output.join("\n"), /not confirmed/);
  assert.equal((await operations.listSources()).length, 1);
  assert.equal(await runCli(["import", file, "--yes", "--no-skills", "--no-sources", "--app", "tool"], dependencies), 0);
  assert.equal((await apps.load()).length, 1);
  for (const args of [["--out", "x"], ["--source"], ["--yes", "--yes"], ["--skill", "missing"],
    ["--no-apps", "--app", "tool"], ["--app", "tool", "--app", "tool"]]) {
    assert.equal(await runCli(["import", file, ...args], dependencies), 1);
  }
  await writeFile(file, JSON.stringify({ ...profile, approvals: [] }));
  assert.equal(await runCli(["import", file, "--yes"], dependencies), 1);
  assert.match(errors.join("\n"), /profile.approvals/);
  assert.equal((await operations.listSources()).length, 1);
});

test("import uses the configured immutable Source tree, preserves both methods, and previews before execution", async t => {
  const { home, apps } = await fixture(t);
  const root = path.join(home, "builtin");
  await mkdir(path.join(root, "fixture-skill"), { recursive: true });
  await writeFile(path.join(root, "fixture-skill", "SKILL.md"), "---\nname: fixture-skill\ndescription: Test Skill\n---\nInstructions\n");
  const operations = createSourceOperations({ homeDirectory: home, statePath: path.join(home, "sources.json"), builtInRoot: root });
  const methods = { install: { kind: "command", argv: ["node", "-e", "require('node:fs').writeFileSync('method-ran', 'yes')"] },
    update: { kind: "command", argv: ["node", "--version"] } };
  const input = parseProfile({ ...profile, sources: [], apps: [], skills: [{ ...selection, path: "fixture-skill", methods }] });
  const output: string[] = [];
  const plan = await buildProfileImport(input, operations, apps);
  assert.deepEqual((await applyProfileImport(plan, operations, apps, true, line => output.push(line), { homeDirectory: home }))
    .map(result => result.status), ["added"]);
  assert.match(output.join("\n"), /run external method: argv=.*node/);
  assert.equal(await readFile(path.join(home, "method-ran"), "utf8"), "yes");
  assert.deepEqual((await operations.listUserGlobalInstallations!())[0]!.methods, methods);
});

async function builtinDemoFixture(t: { after(fn: () => Promise<unknown>): void }) {
  const { home, apps } = await fixture(t);
  const root = path.join(home, "builtin");
  await mkdir(path.join(root, "demo"), { recursive: true });
  await writeFile(path.join(root, "demo", "SKILL.md"), "---\nname: demo\ndescription: Demo\n---\nInstructions\n");
  const operations = createSourceOperations({ homeDirectory: home, statePath: path.join(home, "sources.json"), builtInRoot: root });
  const input = parseProfile({ ...profile, sources: [], apps: [], skills: [{ ...selection, path: "demo", alias: "demo-copy" }] });
  return { home, apps, operations, input };
}

test("Profile import plans the aliased selection before inspection so the alias is the destination", async t => {
  const { home, apps, operations, input } = await builtinDemoFixture(t);
  const original = path.join(home, ".agents", "skills", "demo");
  await mkdir(original, { recursive: true });
  await writeFile(path.join(original, "SKILL.md"), "---\nname: demo\ndescription: Local\n---\nKEEP\n");
  const output: string[] = [];
  const results = await applyProfileImport(await buildProfileImport(input, operations, apps), operations, apps, true,
    line => output.push(line), { homeDirectory: home });
  assert.deepEqual(results.map(result => result.status), ["added"], JSON.stringify(results));
  assert.equal(await readFile(path.join(home, ".agents", "skills", "demo-copy", "SKILL.md"), "utf8"),
    "---\nname: demo-copy\ndescription: Demo\n---\nInstructions\n");
  assert.equal(await readFile(path.join(original, "SKILL.md"), "utf8"), "---\nname: demo\ndescription: Local\n---\nKEEP\n");
  assert.equal((await operations.listUserGlobalInstallations!())[0]!.alias, "demo-copy");
  assert.match(output.join("\n"), /alias: "demo-copy" -> folder \.agents\/skills\/demo-copy/u);
});

test("Profile import refuses an aliased selection whose alias folder is occupied", async t => {
  const { home, apps, operations, input } = await builtinDemoFixture(t);
  const occupied = path.join(home, ".agents", "skills", "demo-copy");
  await mkdir(occupied, { recursive: true });
  await writeFile(path.join(occupied, "SKILL.md"), "---\nname: demo-copy\ndescription: Local\n---\nKEEP\n");
  const results = await applyProfileImport(await buildProfileImport(input, operations, apps), operations, apps, true,
    () => {}, { homeDirectory: home });
  assert.deepEqual(results.map(result => result.status), ["failed"], JSON.stringify(results));
  assert.match(results[0]!.detail ?? "", /as "demo-copy" because .*already exists; choose another name/u);
  assert.equal(await readFile(path.join(occupied, "SKILL.md"), "utf8"), "---\nname: demo-copy\ndescription: Local\n---\nKEEP\n");
  assert.deepEqual(await operations.listUserGlobalInstallations!(), []);
});

test("import rechecks additions and never overwrites conflicting destination recipes or Skill content", async t => {
  const { home, operations, apps } = await fixture(t);
  const plan = await buildProfileImport(profile, operations, apps);
  await operations.addGitSource(profile.sources[0]!.url);
  await mkdir(apps.directory);
  const existing = path.join(apps.directory, "my-recipe.json");
  const content = JSON.stringify({ ...recipe, install: { manual: "Keep my install" } });
  await writeFile(existing, content);
  const skill = path.join(home, ".agents", "skills", "doctor-md-agents");
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, "SKILL.md"), "---\nname: doctor-md-agents\ndescription: Local\n---\nKEEP\n");
  const result = await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home });
  assert.deepEqual(result.map(item => item.status), ["skipped", "failed", "skipped"]);
  assert.equal(await readFile(existing, "utf8"), content);
  assert.match(await readFile(path.join(skill, "SKILL.md"), "utf8"), /KEEP/);
  assert.deepEqual(await operations.listUserGlobalInstallations!(), []);
  const replan = await buildProfileImport(profile, operations, apps);
  assert.equal(replan.items[2]!.status, "conflict");
  assert.match(replan.items[2]!.difference!, /Keep my install.*Install tool/);
});

test("built CLI fetches an unregistered pinned Git Source without registering it or using the network", async t => {
  const { home } = await fixture(t);
  const repo = path.join(home, "repo");
  const sourceUrl = "https://example.test/fixture.git";
  await mkdir(path.join(repo, "skills", "pinned"), { recursive: true });
  await writeFile(path.join(repo, "skills", "pinned", "SKILL.md"), "---\nname: pinned\ndescription: Fixture\n---\nPINNED\n");
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_STATE_HOME: path.join(home, "state"),
    XDG_CACHE_HOME: path.join(home, "cache"), APPDATA: path.join(home, "AppData", "Roaming"), LOCALAPPDATA: path.join(home, "AppData", "Local"), GIT_CONFIG_GLOBAL: path.join(home, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.test", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.test" };
  await writeFile(env.GIT_CONFIG_GLOBAL, `[url "${pathToFileURL(repo).href}"]\n\tinsteadOf = ${sourceUrl}\n[protocol "file"]\n\tallow = always\n`);
  function git(...args: string[]) {
    const result = spawnSync("git", args, { cwd: repo, env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "pinned");
  const commit = git("rev-parse", "HEAD");
  await writeFile(path.join(repo, "skills", "pinned", "SKILL.md"), "---\nname: pinned\ndescription: Fixture\n---\nLATEST\n");
  git("commit", "-qam", "latest");
  const input = parseProfile({ ...profile, apps: [], sources: [{ url: sourceUrl, included: true }], skills: [{
    ...selection, source: { kind: "external", url: sourceUrl, ref: commit }, path: "skills/pinned",
    version: { policy: "fixed", version: commit }, hosts: ["pi", "claude"] }] });
  const file = path.join(home, "portable.json");
  await writeFile(file, JSON.stringify(input));
  const result = spawnSync(process.execPath, [path.resolve("dist/src/cli.js"), "import", file, "--no-sources", "--yes"],
    { cwd: home, env, encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Source https:\/\/example\.test\/fixture\.git will be fetched but not registered/);
  assert.match(result.stdout, /scope: user-global; hosts: pi,claude; version policy: fixed:/);
  assert.match(await readFile(path.join(home, ".agents", "skills", "pinned", "SKILL.md"), "utf8"), /PINNED/);
  const operations = createSourceOperations({ homeDirectory: home, statePath: defaultSourceStatePath(env, process.platform, home) });
  assert.equal((await operations.listSources()).length, 1);
  const installed = await operations.listUserGlobalInstallations!();
  assert.deepEqual(installed[0]!.hosts, ["pi", "claude"]);
  assert.deepEqual(installed[0]!.version, { policy: "fixed", version: commit });
});

test("reimported recipes cannot inherit approval from a previously deleted import", async t => {
  const { home, operations, apps } = await fixture(t);
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [{ ...recipe, platform: process.platform === "win32" ? "windows" : process.platform }] });
  const first = await buildProfileImport(input, operations, apps);
  await applyProfileImport(first, operations, apps, true, () => {}, { homeDirectory: home });
  const [old] = await apps.load();
  await apps.approve(old!);
  assert.equal((await apps.approvalStatus(old!)).status, "approved");
  await rm(old!.file);
  await applyProfileImport(await buildProfileImport(input, operations, apps), operations, apps, true, () => {}, { homeDirectory: home });
  const [current] = await apps.load();
  assert.equal((await apps.approvalStatus(current!)).status, "needs approval");
});

test("platform-less incoming recipes conflict with same-name platform-specific destinations without breaking existing Apps", async t => {
  const { home, operations, apps } = await fixture(t);
  await mkdir(apps.directory);
  const file = path.join(apps.directory, "foo-linux.json");
  const content = JSON.stringify({ ...recipe, name: "foo", platform: "linux" });
  await writeFile(file, content);
  const incoming = parseProfile({ ...profile, sources: [], skills: [], apps: [{ ...recipe, name: "foo", platform: undefined }] });
  const plan = await buildProfileImport(incoming, operations, apps);
  assert.equal(plan.items[0]!.status, "conflict");
  assert.match(plan.items[0]!.difference!, /foo-linux\.json.*platform.*linux.*(?:undefined|null|all platforms)/);
  assert.deepEqual((await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home })).map(result => result.status), ["skipped"]);
  assert.equal(await readFile(file, "utf8"), content);
  const entries = await apps.load();
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.error, undefined);
});

test("invalid destination recipes reserve known names while unknown names warn without blocking", async t => {
  const { home, operations, apps } = await fixture(t);
  await mkdir(apps.directory);
  const named = path.join(apps.directory, "invalid-foo.json"), unknown = path.join(apps.directory, "unknown.json");
  await writeFile(named, JSON.stringify({ name: "foo", install: { manual: "Incomplete" } }));
  await writeFile(unknown, "{ broken JSON");
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [{ ...recipe, name: "foo" }, { ...recipe, name: "bar" }] });
  const plan = await buildProfileImport(input, operations, apps);
  assert.deepEqual(plan.items.map(item => [item.block === "apps" ? item.value.name : "", item.status]),
    [["bar", "add"], ["foo", "conflict"]]);
  assert.match(plan.preview.join("\n"), /invalid-foo\.json/);
  assert.match(plan.preview.join("\n"), /WARNING:.*unknown\.json.*name unknown/);
  const result = await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home });
  assert.deepEqual(result.map(item => item.status), ["added", "skipped"]);
  assert.equal(await readFile(unknown, "utf8"), "{ broken JSON");
});

test("unconfirmed CLI preview discloses Skill identity and every user method without fetching or writing", async t => {
  const { home, operations, apps } = await fixture(t);
  const methods = { install: { kind: "command", argv: ["tool", "install", "argument with spaces"] },
    update: { kind: "command", argv: ["tool", "update", "--flag"] } };
  const source = { kind: "external", url: "https://example.test/unregistered.git", ref: "a".repeat(40) };
  const input = parseProfile({ ...profile, sources: [], apps: [], skills: [{ ...selection, source,
    hosts: ["pi", "claude"], version: { policy: "fixed", version: "a".repeat(40) }, methods }] });
  const file = path.join(home, "preview.json");
  await writeFile(file, JSON.stringify(input));
  const output: string[] = [];
  assert.equal(await runCli(["import", file], { homeDirectory: home, operations, appOperations: apps,
    stdout: line => output.push(line), stderr: line => assert.fail(line) }), 0);
  const preview = output.join("\n");
  assert.match(preview, /Source.*a{40}.*unregistered\.git/);
  assert.match(preview, /hosts: pi,claude; version policy: fixed:a{40}/);
  for (const method of Object.values(methods)) assert.ok(preview.includes(JSON.stringify(method.argv)));
  assert.match(preview, /user-provided method from the profile, runs only after --yes/);
  assert.match(preview, /Source https:\/\/example\.test\/unregistered\.git will be fetched but not registered/);
  assert.equal((await operations.listSources()).length, 1);
  assert.deepEqual(await operations.listUserGlobalInstallations!(), []);
  await assert.rejects(readFile(path.join(home, "sources.json")), { code: "ENOENT" });
  await assert.rejects(readFile(path.join(home, ".agents", "skills", "doctor-md-agents", "SKILL.md")), { code: "ENOENT" });
  assert.deepEqual(await apps.load(), []);
});

test("conflicts show only differing keys and existing Sources explain ignored discovery inclusion", async t => {
  const { operations, apps } = await fixture(t);
  await operations.addGitSource(profile.sources[0]!.url);
  await operations.addUserGlobalInstallation!({ ...parseProfile({ ...profile, skills: [{ ...selection,
    hosts: ["claude"], methods: { update: { kind: "command", argv: ["tool", "old"] } } }] }).skills[0]!,
    installation: { path: ".agents/skills/doctor-md-agents", adopted: false } });
  const input = parseProfile({ ...profile, apps: [], skills: [{ ...selection,
    version: { policy: "fixed", version: "0.3.0" }, methods: { update: { kind: "command", argv: ["tool", "new"] } } }] });
  const plan = await buildProfileImport(input, operations, apps);
  assert.match(plan.preview.join("\n"), /same \(discovery inclusion is not imported\): Source/);
  assert.match(plan.items[0]!.difference!, /included: existing true -> incoming false/);
  const difference = plan.items[1]!.difference!;
  assert.match(difference, /hosts: existing \["claude"\] -> incoming \["pi"\]/);
  assert.match(difference, /version: existing .*latest.* -> incoming .*fixed/);
  assert.match(difference, /methods: existing .*old.* -> incoming .*new/);
  assert.doesNotMatch(difference, /source:|path:|installation:/);
});

test("CLI invalid JSON diagnostics identify the profile file and leave destination untouched", async t => {
  const { home, operations, apps } = await fixture(t);
  const file = path.join(home, "broken-profile.json");
  await writeFile(file, "{not JSON");
  const errors: string[] = [];
  assert.equal(await runCli(["import", file, "--yes"], { homeDirectory: home, operations, appOperations: apps,
    stdout: () => assert.fail("invalid JSON cannot produce a plan"), stderr: line => errors.push(line) }), 1);
  assert.ok(errors[0]!.includes(`${file}: invalid JSON (`));
  assert.equal((await operations.listSources()).length, 1);
  assert.deepEqual(await operations.listUserGlobalInstallations!(), []);
  assert.deepEqual(await apps.load(), []);
});

test("later blocks recheck destination recipes created by a confirmed Skill method", async t => {
  const { home, apps } = await fixture(t);
  const root = path.join(home, "builtin");
  await mkdir(path.join(root, "writer"), { recursive: true });
  await writeFile(path.join(root, "writer", "SKILL.md"), "---\nname: writer\ndescription: Fixture writer\n---\nInstructions\n");
  const operations = createSourceOperations({ homeDirectory: home, statePath: path.join(home, "sources.json"), builtInRoot: root });
  const created = { ...recipe, install: { manual: "Created during Skill method" } };
  const method = { kind: "command", argv: ["node", "-e", `require('node:fs').mkdirSync('apps',{recursive:true}),require('node:fs').writeFileSync('apps/late.json',${JSON.stringify(JSON.stringify(created))})`] };
  const input = parseProfile({ ...profile, sources: [], skills: [{ ...selection, path: "writer", methods: { install: method } }] });
  const plan = await buildProfileImport(input, operations, apps);
  assert.deepEqual(plan.items.map(item => item.status), ["add", "add"]);
  const result = await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home });
  assert.deepEqual(result.map(item => item.status), ["added", "skipped"]);
  assert.match(result[1]!.detail!, /existing recipe late\.json differs in install/);
  assert.equal((await apps.load()).length, 1);
  assert.equal(await readFile(path.join(apps.directory, "late.json"), "utf8"), JSON.stringify(created));
});

test("same-name destination recipes allow disjoint platforms and remain usable on Linux", async t => {
  const { home, operations, apps } = await fixture(t);
  await mkdir(apps.directory);
  const existing = path.join(apps.directory, "foo-linux.json");
  const content = JSON.stringify({ ...recipe, name: "foo", platform: "linux" });
  await writeFile(existing, content);
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [{ ...recipe, name: "foo", platform: "windows" }] });
  const plan = await buildProfileImport(input, operations, apps);
  assert.equal(plan.items[0]!.status, "add");
  assert.deepEqual((await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home })).map(result => result.status), ["added"]);
  const linuxApps = createAppOperations({ recipesDirectory: apps.directory, platform: "linux" });
  const entries = await linuxApps.load();
  assert.equal(entries.length, 2);
  assert.ok(entries.every(entry => entry.error === undefined));
  assert.deepEqual(entries.filter(entry => entry.applicable).map(entry => entry.recipe!.platform), ["linux"]);
  assert.equal(await readFile(existing, "utf8"), content);
});

test("profile import adds both same-name Linux and Darwin recipes", async t => {
  const { home, operations, apps } = await fixture(t);
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [
    { ...recipe, name: "foo", platform: "linux" }, { ...recipe, name: "foo", platform: "darwin" },
  ] });
  const plan = await buildProfileImport(input, operations, apps);
  assert.deepEqual(plan.items.map(item => item.status), ["add", "add"]);
  assert.deepEqual((await applyProfileImport(plan, operations, apps, true, () => {}, { homeDirectory: home })).map(result => result.status), ["added", "added"]);
  const entries = await createAppOperations({ recipesDirectory: apps.directory, platform: "linux" }).load();
  assert.equal(entries.length, 2);
  assert.ok(entries.every(entry => entry.error === undefined));
});

test("invalid recipe JSON reserves only its overlapping name and platform", async t => {
  const { operations, apps } = await fixture(t);
  await mkdir(apps.directory);
  await writeFile(path.join(apps.directory, "invalid-foo.json"), JSON.stringify({ name: "foo", platform: "linux" }));
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [
    { ...recipe, name: "foo", platform: "linux" }, { ...recipe, name: "foo", platform: "windows" },
  ] });
  assert.deepEqual((await buildProfileImport(input, operations, apps)).items.map(item => item.status), ["conflict", "add"]);
});

test("unknown-name recipe warnings include raw JSON read or parse failure details", async t => {
  const { operations, apps } = await fixture(t);
  await mkdir(apps.directory);
  await writeFile(path.join(apps.directory, "broken.json"), "{broken JSON");
  await mkdir(path.join(apps.directory, "unreadable.json"));
  const plan = await buildProfileImport({ ...profile, sources: [], skills: [], apps: [] }, operations, apps);
  assert.match(plan.preview.join("\n"), /WARNING:.*broken\.json.*raw JSON read\/parse failed: .+; name unknown/);
  assert.match(plan.preview.join("\n"), /WARNING:.*unreadable\.json.*raw JSON read\/parse failed: .*EISDIR/);
});

test("registered Source URL spelling does not produce an unregistered-fetch warning", async t => {
  const { operations, apps } = await fixture(t);
  await operations.addGitSource("https://example.test/shared.git");
  // The public core also accepts embedders retaining the originally supplied URL spelling.
  const originalSpelling = { ...operations, listSources: async () => (await operations.listSources()).map(source =>
    source.kind === "git" ? { ...source, url: "HTTPS://EXAMPLE.TEST/shared.git///" } : source) };
  const input = parseProfile({ ...profile, sources: [], apps: [], skills: [{ ...selection,
    source: { kind: "external", url: "https://example.test/shared.git/" } }] });
  const plan = await buildProfileImport(input, originalSpelling, apps);
  assert.doesNotMatch(plan.preview.join("\n"), /will be fetched but not registered/);
  const fresh = await fixture(t);
  const registering = await buildProfileImport({ ...input, sources: [{ url: "HTTPS://EXAMPLE.TEST/shared.git///", included: true }] }, fresh.operations, fresh.apps);
  assert.equal(registering.items[0]!.status, "add");
  assert.doesNotMatch(registering.preview.join("\n"), /will be fetched but not registered/);
});

test("import items carry a plain-language summary, a Source group and one short conflict reason", async t => {
  const { operations, apps } = await fixture(t);
  await operations.addGitSource("https://example.com/same.git");
  const skill = { ...selection, source: { kind: "external", url: "https://github.com/example/skills.git" }, path: "skills/engineering/ask-matt" };
  await operations.addUserGlobalInstallation!({ ...parseProfile({ ...profile, skills: [{ ...selection, hosts: ["claude", "pi"] }] }).skills[0]!,
    installation: { path: ".agents/skills/doctor-md-agents", adopted: false } });
  await mkdir(apps.directory);
  await writeFile(path.join(apps.directory, "existing-tool.json"), JSON.stringify({ ...recipe, install: { manual: "Other" } }));
  const input = parseProfile({ ...profile, sources: [{ url: "https://example.com/same.git", included: true },
    { url: "https://example.com/new.git", included: true }],
  skills: [skill, { ...selection, hosts: ["claude", "codex", "opencode", "pi"] }], apps: [recipe, { ...recipe, name: "fresh" }],
  packages: [piPackage] });
  const plan = await buildProfileImport(input, operations, apps, {}, fakePackageOperations({}).operations);
  const byBlock = (block: string) => [...plan.items, ...plan.packages].filter(item => item.block === block);
  assert.deepEqual(byBlock("sources").map(item => [item.status, item.summary, item.group]), [
    ["add", "Add Source https://example.com/new.git", "https://example.com/new.git"],
    ["same", "Source https://example.com/same.git — already identical", "https://example.com/same.git"],
  ]);
  assert.deepEqual(byBlock("skills").map(item => [item.status, item.summary, item.group, item.reason]), [
    ["conflict", "Skill doctor-md-agents — hosts: would add codex, opencode", "Agent Depot (built-in Source)",
      "hosts: would add codex, opencode"],
    ["add", "Add Skill ask-matt", "https://github.com/example/skills.git", undefined],
  ]);
  assert.deepEqual(byBlock("apps").map(item => [item.status, item.summary, item.group, item.reason]), [
    ["add", "Add App recipe fresh (windows) — not approved, not installed", undefined, undefined],
    ["conflict", "App recipe tool (windows) — existing recipe existing-tool.json differs in install", undefined,
      "existing recipe existing-tool.json differs in install"],
  ]);
  assert.deepEqual(byBlock("packages").map(item => [item.status, item.summary, item.group]), [
    ["add", "Select Package pi plugins/demo from https://example.test/demo.git (latest)", "https://example.test/demo.git"],
  ]);
});

test("a Skill name that is ambiguous within one Source is shown with its path", async t => {
  const { operations, apps } = await fixture(t);
  const source = { kind: "external", url: "https://github.com/example/skills.git" };
  const input = parseProfile({ ...profile, sources: [], apps: [], skills: [
    { ...selection, source, path: "a/shared" }, { ...selection, source, path: "b/shared" },
    { ...selection, source, path: "c/unique" }] });
  const plan = await buildProfileImport(input, operations, apps);
  assert.deepEqual(plan.items.map(item => item.summary), ["Add Skill a/shared", "Add Skill b/shared", "Add Skill unique"]);
});

test("a recipe label says recipes are written but never approved or installed", async t => {
  const { operations, apps } = await fixture(t);
  const plan = await buildProfileImport(profile, operations, apps);
  const label = plan.items.find(item => item.block === "apps")!.label;
  assert.equal(label, "App recipe tool (windows; not approved, not installed)");
  assert.doesNotMatch(plan.preview.join("\n"), /unapproved; Apps are not installed/);
});

test("a Skill name shared by two Sources names its Source on rows that are not additions", async t => {
  const { operations, apps } = await fixture(t);
  const external = { kind: "external", url: "https://github.com/example/skills.git" };
  const record = (source: object, installationPath: string, hosts: string[]) => operations.addUserGlobalInstallation!({
    ...parseProfile({ ...profile, skills: [{ ...selection, source, hosts }] }).skills[0]!,
    installation: { path: installationPath, adopted: false } });
  await record(selection.source, ".agents/skills/doctor-md-agents", ["pi"]);
  await record(external, ".claude/skills/doctor-md-agents", ["claude"]);
  const input = parseProfile({ ...profile, sources: [], apps: [], skills: [
    selection, { ...selection, source: external, hosts: ["claude", "codex"] },
    { ...selection, source: external, path: "unique", hosts: ["pi"] }] });
  const plan = await buildProfileImport(input, operations, apps);
  assert.deepEqual(plan.items.map(item => [item.status, item.summary]), [
    ["same", "Skill doctor-md-agents from Agent Depot (built-in Source) — already identical"],
    ["conflict", "Skill doctor-md-agents from https://github.com/example/skills.git — hosts: would add codex"],
    ["add", "Add Skill unique"],
  ]);
});

test("a version conflict reason says existing, not installed, for Packages and Skills", async t => {
  const { operations, apps } = await fixture(t);
  await operations.addUserGlobalInstallation!({ ...parseProfile(profile).skills[0]!,
    installation: { path: ".agents/skills/doctor-md-agents", adopted: false } });
  const input = parseProfile({ ...profile, sources: [], apps: [], skills: [{ ...selection, version: { policy: "fixed", version: "0.3.0" } }],
    packages: [piPackage] });
  const recorded: readonly InstalledPackage[] = [{ ...installedPackage, selection: { ...piPackage, version: { policy: "fixed", version: "0.4.0" } } }];
  const plan = await buildProfileImport(input, operations, apps, {}, fakePackageOperations({ recorded }).operations);
  assert.equal(plan.packages[0]!.reason, "version: existing fixed:0.4.0, profile latest");
  assert.equal(plan.items[0]!.reason, "version: existing latest, profile fixed:0.3.0");
});

test("CLI import preview names a conflict by its plain reason instead of raw JSON", async t => {
  const { home, operations, apps } = await fixture(t);
  await operations.addUserGlobalInstallation!({ ...parseProfile({ ...profile, skills: [{ ...selection, hosts: ["claude"] }] }).skills[0]!,
    installation: { path: ".agents/skills/doctor-md-agents", adopted: false } });
  await mkdir(apps.directory);
  await writeFile(path.join(apps.directory, "existing-tool.json"), JSON.stringify({ ...recipe, install: { manual: "Other" } }));
  const file = path.join(home, "conflicts.json");
  await writeFile(file, serializeProfile(parseProfile({ ...profile, sources: [], skills: [{ ...selection, hosts: ["claude", "pi"] }] })));
  const lines: string[] = [];
  assert.equal(await runCli(["import", file], { homeDirectory: home, operations, appOperations: apps,
    stdout: line => lines.push(line), stderr: line => assert.fail(line) }), 0);
  const output = lines.join("\n");
  assert.match(output, /^conflict: Skill doctor-md-agents; hosts: would add pi$/m);
  assert.match(output, /^conflict: App recipe tool \(windows; not approved, not installed\); existing recipe existing-tool\.json differs in install$/m);
  assert.doesNotMatch(output, /existing \[|-> incoming|incoming \[/);
});

test("a Package at the Source root is labelled without a bare dot, keeping the path otherwise", () => {
  const source = { kind: "external", url: "https://example.test/demo.git" } as const;
  const pi = { host: "pi", root: "", source, version: { policy: "latest" } } as const;
  const claude = { host: "claude", marketplaceRoot: "", pluginName: "demo", source, version: { policy: "latest" } } as const;
  assert.equal(describeProfilePackage(pi), "Package pi from https://example.test/demo.git (latest; saved selection)");
  assert.equal(describeProfilePackage(claude), "Package claude demo from https://example.test/demo.git (latest; saved selection)");
  assert.equal(describeProfileReplica({ kind: "package", selection: pi } as never), "Installed Package pi from https://example.test/demo.git");
  assert.equal(describeProfilePackage({ ...claude, marketplaceRoot: "plugins/x" }), "Package claude demo@plugins/x from https://example.test/demo.git (latest; saved selection)");
});

test("import summaries name a Source-root Package without a bare dot", async t => {
  const { operations, apps } = await fixture(t);
  const source = { kind: "external", url: "https://example.test/demo.git" } as const;
  const input = parseProfile({ ...profile, sources: [], skills: [], apps: [],
    packages: [{ host: "pi", root: "", source, version: { policy: "latest" } }] });
  const { operations: packageOperations } = fakePackageOperations({ recorded: [] });
  const plan = await buildProfileImport(input, operations, apps, {}, packageOperations);
  assert.equal(plan.packages[0]!.summary, "Select Package pi from https://example.test/demo.git (latest)");
});
