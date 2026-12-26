import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";

import { render } from "ink-testing-library";

import { createPackageOperations, type PackageOperations } from "../src/package-flow.js";
import type { ProcessRunOptions, ProcessRunResult } from "../src/process-runner.js";
import { parseProjectManifest, ProjectManifestStore } from "../src/project-manifest.js";
import { createSourceOperations } from "../src/sources.js";
import { App } from "../src/tui/app.js";
import type { TuiEnvironment } from "../src/tui/environment.js";
import { pagedRows, pageToEnd } from "./package-panel.js";
import { expandList } from "./expand-updates.js";
import { squash, waitForFrame } from "./wait-for-frame.js";
import { readPreview } from "./preview-footer.js";

const PORTABLE_URL = "https://example.test/packages/pstack.git";
const PI_IDENTITY = "git:example.test/packages/pstack";
const ENTER = "\r";
/** The install clones the fixture with real Git; under a loaded CPU (full suite on Windows) that exceeds the default frame wait. */
const INSTALL_TIMEOUT_MS = 30_000;

/** Never reads the real cwd manifest. */
class EmptyManifestStore extends ProjectManifestStore {
  constructor() {
    super("/nonexistent/agent-depot-test/agent-depot.json");
  }

  override async load() {
    return parseProjectManifest({ version: 1, skills: [] });
  }
}

interface Call {
  readonly command: string;
  readonly args: readonly string[];
}

/** The real pstack fixture committed to Git, reached through a URL Git rewrites to the local path. */
const root = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-journey-"));
after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const repository = path.join(root, "pstack");
await cp(path.resolve("tests", "fixtures", "packages", "pstack"), repository, { recursive: true });
const gitConfig = path.join(root, "gitconfig");
await writeFile(gitConfig, `[url "${pathToFileURL(repository).href}"]\n\tinsteadOf = ${PORTABLE_URL}\n[protocol "file"]\n\tallow = always\n[user]\n\tname = journey\n\temail = journey@example.test\n`);
process.env.GIT_CONFIG_GLOBAL = gitConfig;
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.GIT_TERMINAL_PROMPT = "0";
for (const args of [["init", "-q", "-b", "main"], ["add", "."], ["commit", "-qm", "fixture"]]) {
  execFileSync("git", args, { cwd: repository, stdio: "pipe" });
}

/** A stand-in for the Pi CLI that records argv and leaves the settings entry the real host would write. */
function fakePiRunner(calls: Call[], home: string): (command: string, args: readonly string[], options?: ProcessRunOptions) => Promise<ProcessRunResult> {
  return async (command, args) => {
    calls.push({ command, args: [...args] });
    if (path.basename(command) === "pi" && args[0] === "install") {
      const agentDirectory = path.join(home, ".pi", "agent");
      const settings = path.join(agentDirectory, "settings.json");
      const checkout = path.join(agentDirectory, "git", "example.test", "packages", "pstack");
      await mkdir(checkout, { recursive: true });
      await writeFile(path.join(checkout, "package.json"), JSON.stringify({ name: "pstack", version: "0.9.68" }));
      execFileSync("git", ["init", "-q"], { cwd: checkout, stdio: "pipe" });
      execFileSync("git", ["config", "user.name", "journey"], { cwd: checkout, stdio: "pipe" });
      execFileSync("git", ["config", "user.email", "journey@example.test"], { cwd: checkout, stdio: "pipe" });
      execFileSync("git", ["remote", "add", "origin", PORTABLE_URL], { cwd: checkout, stdio: "pipe" });
      execFileSync("git", ["add", "package.json"], { cwd: checkout, stdio: "pipe" });
      execFileSync("git", ["commit", "-qm", "installed fixture"], { cwd: checkout, stdio: "pipe" });
      await writeFile(path.join(checkout, "package-lock.json"), "pre-existing local file\n");
      await mkdir(path.dirname(settings), { recursive: true });
      await writeFile(settings, `${JSON.stringify({ packages: [`${PI_IDENTITY}@${"b".repeat(40)}`] }, null, 2)}\n`);
    }
    if (path.basename(command) === "claude" && args[0] === "plugin" && args[1] === "marketplace" && args[2] === "add") {
      const state = path.join(home, ".claude", "plugins", "known_marketplaces.json");
      await mkdir(path.dirname(state), { recursive: true });
      await writeFile(state, `${JSON.stringify({ "pstack-claude": { source: { source: "git", url: PORTABLE_URL }, installLocation: path.join(home, "marketplaces", "pstack-claude") } }, null, 2)}\n`);
    }
    if (path.basename(command) === "claude" && args[0] === "plugin" && args[1] === "install") {
      const state = path.join(home, ".claude", "plugins", "installed_plugins.json");
      await mkdir(path.dirname(state), { recursive: true });
      await writeFile(state, `${JSON.stringify({ version: 2, plugins: { "pstack@pstack-claude": [{ scope: "user", installPath: path.join(home, "plugins", "pstack"), version: "0.9.68" }] } }, null, 2)}\n`);
    }
    return { code: 0, signal: null, stdout: Buffer.alloc(0), stderr: "", outputTooLarge: false };
  };
}

interface Journey {
  readonly view: ReturnType<typeof render>;
  readonly calls: Call[];
  readonly packages: PackageOperations;
  readonly home: string;
}

/** Renders the real App over a temp home and the real Source and Package operations. */
async function journey(t: { after(callback: () => void | Promise<void>): void }): Promise<Journey> {
  // The long segment puts the plan's working directory past the panel width on every platform, so the
  // wrapped rows that used to overflow the Package panel do not depend on the machine's TMPDIR.
  const base = path.join(root, `journey-with-a-long-directory-name-${Math.random().toString(16).slice(2)}`);
  const home = path.join(base, "home");
  await mkdir(home, { recursive: true });
  const sources = createSourceOperations({ homeDirectory: home, statePath: path.join(base, "sources.json") });
  const calls: Call[] = [];
  const packages = createPackageOperations({
    homeDirectory: home,
    stateDirectory: path.join(base, "state"),
    platform: "linux",
    isWsl: false,
    sourceOperations: sources,
    resolveExecutable: async (executable) => `/usr/bin/${executable}`,
    runner: fakePiRunner(calls, home),
  });
  const environment: TuiEnvironment = {
    homeDirectory: home,
    projectRoot: home,
    projectManifestStore: new EmptyManifestStore(),
    packages,
  };
  const view = render(<App operations={sources} environment={environment} onExit={() => undefined} />);
  t.after(() => view.unmount());
  return { view, calls, packages, home };
}

type Frame = ReturnType<typeof render>["lastFrame"];

/** Presses j until the selected Catalog line matches, waiting for each move to render. */
async function moveDownTo(lastFrame: Frame, stdin: { write(data: string): void }, pattern: RegExp): Promise<void> {
  for (let moves = 0; moves < 20; moves += 1) {
    const line = (lastFrame() ?? "").split("\n").find((candidate) => candidate.startsWith("> ")) ?? "";
    if (line.match(pattern)) return;
    const before = lastFrame();
    stdin.write("j");
    await waitForFrame(lastFrame, (next) => next !== before);
  }
  assert.fail("selection never reached the expected line");
}

async function reviewToEnd(lastFrame: Frame, stdin: { write(data: string): void }, question: RegExp): Promise<string> {
  await waitForFrame(lastFrame, /Update batch preview/u);
  const visited: string[] = [];
  for (let page = 0; page < 100; page += 1) {
    const frame = lastFrame() ?? "";
    visited.push(frame);
    if (question.test(frame)) return visited.join("\n");
    const current = Number(/Review (\d+) of (\d+)/u.exec(frame)?.[1]);
    assert.ok(Number.isFinite(current), `update preview lost its review position:\n${frame}`);
    stdin.write("\u001B[6~");
    await waitForFrame(lastFrame, (next) => question.test(next) || Number(/Review (\d+) of (\d+)/u.exec(next)?.[1] ?? current) > current);
  }
  assert.fail(`update preview did not reach its final confirmation:\n${lastFrame()}`);
}

async function addSourceAndOpenCatalog(j: Journey): Promise<void> {
  await waitForFrame(j.view.lastFrame, /builtin:agent-depot/);
  j.view.stdin.write("n");
  const chooser = await waitForFrame(j.view.lastFrame, /Add: 1 Git Source \(skills \+ Packages\)/);
  assert.ok(chooser.includes("2 App recipe"));
  j.view.stdin.write("1");
  await waitForFrame(j.view.lastFrame, /URL:/);
  j.view.stdin.write(PORTABLE_URL);
  await waitForFrame(j.view.lastFrame, new RegExp(PORTABLE_URL.replace(/[.]/gu, "\\.")));
  j.view.stdin.write(ENTER);
  await waitForFrame(j.view.lastFrame, /Added Git Source: git:/);
  await waitForFrame(j.view.lastFrame, /Category for /);
  j.view.stdin.write("\u001B");
  await waitForFrame(j.view.lastFrame, /j\/k move · space mark/);
  j.view.stdin.write("r");
  await waitForFrame(j.view.lastFrame, /refresh Git Source git:/);
  j.view.stdin.write("y");
  await waitForFrame(j.view.lastFrame, /Refreshed Git Source: git:/);
  await waitForFrame(j.view.lastFrame, /j\/k move · space mark/);
  j.view.stdin.write(ENTER);
  await waitForFrame(j.view.lastFrame, /Scope: git:/);
  j.view.stdin.write(ENTER);
  await waitForFrame(j.view.lastFrame, /Packages \(2\)/);
}

test("a Claude install disappears from Catalog and shows a verified available update", async (t) => {
  const j = await journey(t);
  await addSourceAndOpenCatalog(j);
  await moveDownTo(j.view.lastFrame, j.view.stdin, /> .*Packages \(2\)/u);
  j.view.stdin.write(ENTER);
  await waitForFrame(j.view.lastFrame, /Package pstack \(pi\)/u);
  await moveDownTo(j.view.lastFrame, j.view.stdin, /> .*Package pstack \(claude\)/u);
  j.view.stdin.write("i");
  await waitForFrame(j.view.lastFrame, /\[y\] Approve and install pstack/u);
  await pageToEnd(j.view.lastFrame, j.view.stdin);
  j.view.stdin.write("y");
  await waitForFrame(j.view.lastFrame, /\[y\] Install pstack/u);
  await pageToEnd(j.view.lastFrame, j.view.stdin);
  j.view.stdin.write("y");
  await waitForFrame(j.view.lastFrame, /pstack: installed/u, INSTALL_TIMEOUT_MS);

  assert.deepEqual(j.calls.map((call) => [path.basename(call.command), ...call.args]), [
    ["claude", "plugin", "marketplace", "add", PORTABLE_URL],
    ["claude", "plugin", "install", "pstack@pstack-claude"],
  ]);
  const catalog = j.view.lastFrame() ?? "";
  assert.doesNotMatch(catalog, /Package pstack \(claude\)/u);
  assert.match(catalog, /Package pstack \(pi\)/u);

  j.view.stdin.write("3");
  await waitForFrame(j.view.lastFrame, /Packages \(user-global\) \(1\)/u);
  j.view.stdin.write("j");
  await waitForFrame(j.view.lastFrame, /Managed \(project\)/u);
  j.view.stdin.write("j");
  await waitForFrame(j.view.lastFrame, /Unmanaged \(user-global\)/u);
  j.view.stdin.write("j");
  await waitForFrame(j.view.lastFrame, /Packages \(user-global\)/u);
  j.view.stdin.write(ENTER);
  const installations = await waitForFrame(j.view.lastFrame, /pstack {2}claude {2}installed 0\.9\.68/u);
  assert.match(installations, /update available/u);

  j.view.stdin.write("4");
  // The Installations tree also has ▸ groups, so wait for the Updates view itself.
  await waitForFrame(j.view.lastFrame, /scope: all[\s\S]*checked /u);
  const updates = await expandList(j.view.lastFrame, j.view.stdin, /Package: pstack/u);
  assert.match(updates, /-> 0\.9\.69/u);
  assert.doesNotMatch(updates, /cannot be checked/u);
  j.view.stdin.write(" ");
  j.view.stdin.write(ENTER);
  const updatePreview = await reviewToEnd(j.view.lastFrame, j.view.stdin, /Apply 1 update\?/u);
  assert.match(updatePreview, /\$ claude plugin update pstack@pstack-claude/u);
  assert.match(updatePreview, /Apply 1 update\?/u);
});

test("n adds a Git Source, refresh discovers its Package, and i installs it through the shared flow", async (t) => {
  const j = await journey(t);
  await addSourceAndOpenCatalog(j);
  await moveDownTo(j.view.lastFrame, j.view.stdin, /> .*Packages \(2\)/);
  j.view.stdin.write(ENTER);
  await waitForFrame(j.view.lastFrame, /Package pstack \(pi\)/);
  await moveDownTo(j.view.lastFrame, j.view.stdin, /> .*Package pstack \(pi\)/);

  j.view.stdin.write("i");
  const first = await waitForFrame(j.view.lastFrame, /Review 1 of \d+/u);
  assert.match(first, /\[y\] Approve and install pstack/u, "the footer names what y does on every page");
  assert.match(first, /arrows\/Pg page/u, "the panel legend names the paging keys");
  const pages = await pageToEnd(j.view.lastFrame, j.view.stdin);
  assert.ok(pages.length > 1, "the declaration needs more than one page at the default height");
  const preview = squash(pagedRows(pages).join(""));
  for (const line of [
    `Step1(apply):["pi","install","git:example.test/packages/pstack"]`,
    `Workingdirectory:${j.home}`,
    "Approval:needsapproval",
  ]) assert.ok(preview.includes(squash(line)), `paging never showed ${line}`);
  assert.equal(j.calls.length, 0, "the preview runs no host command");
  j.view.stdin.write("y");
  await readPreview(j.view, /install pstack\? y\/n/u);
  assert.equal(j.calls.length, 0, "the approval gate runs no host command");
  j.view.stdin.write("y");
  await waitForFrame(j.view.lastFrame, /pstack: installed/, INSTALL_TIMEOUT_MS);

  assert.deepEqual(j.calls.map((call) => [path.basename(call.command), ...call.args]), [
    ["pi", "install", PI_IDENTITY],
  ]);
  const records = await j.packages.list();
  assert.equal(records.length, 1);
  assert.deepEqual(records[0]?.selection.source, { kind: "external", url: PORTABLE_URL });
  const settings = JSON.parse(await readFile(path.join(j.home, ".pi", "agent", "settings.json"), "utf8")) as { packages?: readonly string[] };
  assert.deepEqual(settings.packages, [`${PI_IDENTITY}@${"b".repeat(40)}`], "the fake host recorded the delegated install");
  const refreshedCatalog = j.view.lastFrame() ?? "";
  assert.doesNotMatch(refreshedCatalog, /Package pstack \(pi\)/u, "a host-confirmed install is no longer offered in Catalog");
  assert.match(refreshedCatalog, /Package pstack \(claude\)/u, "the other host's uninstalled descriptor remains in Catalog");

  j.view.stdin.write("3");
  await waitForFrame(j.view.lastFrame, /Packages \(user-global\) \(1\)/u);
  j.view.stdin.write("j");
  await waitForFrame(j.view.lastFrame, /Managed \(project\)/u);
  j.view.stdin.write("j");
  await waitForFrame(j.view.lastFrame, /Unmanaged \(user-global\)/u);
  j.view.stdin.write("j");
  await waitForFrame(j.view.lastFrame, /Packages \(user-global\)/u);
  j.view.stdin.write(ENTER);
  const installations = await waitForFrame(j.view.lastFrame, /pstack {2}pi {2}installed 0\.9\.68 \(HEAD; local changes\)/u);
  assert.match(installations.replace(/[\s│]/gu, ""), /updatenotchecked·localchanges/u);
  assert.doesNotMatch(installations, /cannot assess/u);
  const packageRow = installations.split("\n").find((line) => line.includes("pstack  pi")) ?? "";
  assert.doesNotMatch(packageRow, />\s+\[ \]/u, "an unmarkable Package row has no empty selection checkbox");
  assert.equal(
    await readFile(path.join(j.home, ".pi", "agent", "git", "example.test", "packages", "pstack", "package-lock.json"), "utf8"),
    "pre-existing local file\n",
    "the inspection preserves package-local changes",
  );

  j.view.stdin.write("4");
  await waitForFrame(j.view.lastFrame, /cannot be checked/u);
  j.view.stdin.write(ENTER);
  const updates = await waitForFrame(j.view.lastFrame, /Package: .*::pi/u);
  assert.match(updates, /1 cannot be checked/u, "uncomparable host and manifest evidence stays unknown, not an invented update");
  assert.match(updates, /local modifications/u);
  assert.doesNotMatch(updates, /installed at commit b{40}/u);
  assert.doesNotMatch(updates, /update available/u);
});
