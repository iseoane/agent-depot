import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { render } from "ink-testing-library";
import { renderExpanded } from "./render-expanded.js";

import { defaultProjectManifestPath, ProjectManifestStore, AGENT_DEPOT_PACKAGE_VERSION } from "../src/project-manifest.js";
import type { SkillCandidate, SkillTreeFile } from "../src/skill-discovery.js";
import { BUILT_IN_SOURCE, createSourceOperations, type SourceOperations } from "../src/sources.js";
import { CatalogView } from "../src/tui/catalog-view.js";
import type { TuiEnvironment } from "../src/tui/environment.js";
import { squash, waitForFrame } from "./wait-for-frame.js";
import { pagedRows, pageToEnd, readToEnd } from "./package-panel.js";
import { directoryLink } from "./link-helpers.js";
import { deferCleanup } from "./test-cleanup.js";

const ENTER = "\r";
const ESC = "\u001B";
const NAMES = ["alpha", "beta", "gamma"] as const;
const resolvedVersion = { kind: "builtin-package" as const, version: AGENT_DEPOT_PACKAGE_VERSION! };

const skills: readonly SkillCandidate[] = NAMES.map((name) => ({
  sourceId: BUILT_IN_SOURCE.id,
  path: `portable/${name}`,
  name,
  description: `${name} skill`,
}));

const treeOf = (skillPath: string, contents: Readonly<Record<string, string>>): readonly SkillTreeFile[] => [
  { path: `${skillPath}/SKILL.md`, content: Buffer.from(contents[skillPath] ?? `## ${path.posix.basename(skillPath)}`), executable: false },
];

interface FixtureOptions {
  /** Names of Skills whose Source read fails, so their preparation fails. */
  readonly failRead?: readonly string[];
  readonly skills?: readonly SkillCandidate[];
  /** Source content per Skill path; a path without an entry reads `## <directory name>`. */
  readonly contents?: Readonly<Record<string, string>>;
}

interface Fixture {
  readonly operations: SourceOperations;
  readonly environment: TuiEnvironment;
  readonly home: string;
  readonly project: string;
}

async function fixture(t: TestContext, options: FixtureOptions = {}): Promise<Fixture> {
  const home = await mkdtemp(path.join(tmpdir(), "ad-home-"));
  const project = await mkdtemp(path.join(tmpdir(), "ad-proj-"));
  const state = await mkdtemp(path.join(tmpdir(), "ad-state-"));
  deferCleanup(t, async () => {
    await Promise.all([home, project, state].map((directory) => rm(directory, { recursive: true, force: true })));
  });
  const real = createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home });
  const operations: SourceOperations = { ...real, discoverSkills: async () => options.skills ?? skills };
  const contents = options.contents ?? {};
  const read = async (_source: unknown, skillPath: string) => {
    if (options.failRead?.includes(path.posix.basename(skillPath)) === true) throw new Error(`cannot read ${skillPath}`);
    return treeOf(skillPath, contents);
  };
  const sourceAccess = {
    readSkillTree: read,
    readSkillTreeSnapshot: async (source: unknown, skillPath: string) => ({ files: await read(source, skillPath), resolvedVersion }),
  };
  const projectManifestStore = new ProjectManifestStore(defaultProjectManifestPath(project));
  return { operations, home, project, environment: { homeDirectory: home, projectRoot: project, sourceAccess, projectManifestStore } };
}

type View = ReturnType<typeof render>;
const selectedLine = (frame: string) => frame.split("\n").find((line) => line.startsWith("> ")) ?? "";
const exists = (candidate: string) => lstat(candidate).then(() => true, () => false);

function mount(f: Fixture): Promise<View> {
  return renderExpanded(<CatalogView operations={f.operations} sourceId={BUILT_IN_SOURCE.id} environment={f.environment} />);
}

/** Presses a key and waits until the frame changes, so keys never race the renderer. */
async function step(view: View, data: string): Promise<string> {
  const before = view.lastFrame();
  view.stdin.write(data);
  return waitForFrame(view.lastFrame, (frame) => frame !== before);
}

/** Waits for the list and moves the highlight onto the named skill. */
async function highlight(view: View, name: string): Promise<string> {
  let frame = await waitForFrame(view.lastFrame, new RegExp(`${name} skill`));
  for (let moves = 0; !new RegExp(`> .*${name} `).test(selectedLine(frame) + " "); moves += 1) {
    assert.ok(moves < 10, `never highlighted ${name}:\n${frame}`);
    frame = await step(view, "j");
  }
  return frame;
}

/** Host, scope and version steps: hosts by number, then scope and version keys. */
async function choose(view: View, hostKeys: readonly string[], scopeKey: string, versionKey: string): Promise<void> {
  await waitForFrame(view.lastFrame, /Host \(space/);
  for (const hostKey of hostKeys) await step(view, hostKey);
  view.stdin.write(ENTER);
  await waitForFrame(view.lastFrame, /Skill installation scope/);
  view.stdin.write(scopeKey);
  await waitForFrame(view.lastFrame, /Skill version policy/);
  view.stdin.write(versionKey);
}

test("marks a skill that has an unmanaged copy on disk and keeps it installable", async (t) => {
  const f = await fixture(t);
  await mkdir(path.join(f.home, ".agents", "skills", "alpha"), { recursive: true });
  await writeFile(path.join(f.home, ".agents", "skills", "alpha", "SKILL.md"), "---\nname: alpha\ndescription: Alpha\n---\n", "utf8");
  const dev = await mkdtemp(path.join(tmpdir(), "ad-dev-"));
  deferCleanup(t, () => rm(dev, { recursive: true, force: true }));
  await writeFile(path.join(dev, "SKILL.md"), "---\nname: beta\ndescription: Beta\n---\n", "utf8");
  await mkdir(path.join(f.home, ".claude", "skills"), { recursive: true });
  await directoryLink(dev, path.join(f.home, ".claude", "skills", "beta"));
  const view = await mount(f);
  const frame = await waitForFrame(view.lastFrame, /alpha skill/);
  const line = (name: string) => frame.split("\n").find((candidate) => candidate.includes(`${name} skill`)) ?? "";
  assert.match(line("alpha"), /on disk, unmanaged · adopt it from Installations/);
  assert.match(line("beta"), /on disk, unmanaged · adopt it from Installations/);
  assert.ok(!line("gamma").includes("unmanaged"));
  await highlight(view, "alpha");
  view.stdin.write("i");
  await waitForFrame(view.lastFrame, /Install alpha\./);
  view.unmount();
});

const LOCAL_ALPHA = "---\nname: alpha\ndescription: Alpha\n---\nlocal\n";

/** A second Skill that installs into the same directory as `portable/alpha`, with different content. */
const alphaVariant: SkillCandidate = {
  sourceId: BUILT_IN_SOURCE.id,
  path: "variant/alpha",
  name: "alpha-variant",
  description: "alpha-variant skill",
};
const VARIANT_ALPHA = "## alpha variant";

/** An unmanaged copy of the Source Skill under the canonical location, with different content. */
async function collidingCopy(f: Fixture, name: string): Promise<string> {
  const existing = path.join(f.home, ".agents", "skills", name);
  await mkdir(existing, { recursive: true });
  await writeFile(path.join(existing, "SKILL.md"), name === "alpha" ? LOCAL_ALPHA : `---\nname: ${name}\ndescription: ${name}\n---\nlocal\n`, "utf8");
  return existing;
}

/** The paged install preview, with native path separators as `/` so the assertions hold on Windows too. */
const collisionPreview = async (view: View): Promise<string> =>
  squash(pagedRows(await pageToEnd(view.lastFrame, view.stdin)).join("")).replaceAll("\\", "/");

/** Source bytes whose frontmatter `name:` an alias install rewrites to the new name. */
const ALPHA_WITH_NAME = "---\nname: alpha\ndescription: Alpha\n---\n";
const BETA_WITH_NAME = "---\nname: beta\ndescription: beta\n---\n";
/** The colliding copy of beta, as {@link collidingCopy} writes it. */
const LOCAL_BETA = "---\nname: beta\ndescription: beta\n---\nlocal\n";

/** Opens the collision step of the highlighted Skill after paging through its install preview. */
async function openCollision(view: View, name: string, hostKeys: readonly string[] = ["1"]): Promise<string> {
  await highlight(view, name);
  view.stdin.write("i");
  await choose(view, hostKeys, "2", "1");
  await pageToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  return waitForFrame(view.lastFrame, new RegExp(`Skill collision \\u00b7 ${name}`, "u"));
}

test("a colliding install asks for skip or overwrite and y alone changes nothing", async (t) => {
  const f = await fixture(t);
  const existing = await collidingCopy(f, "alpha");
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  const preview = await collisionPreview(view);
  assert.match(preview, /COLLISION:.*\.agents\/skills\/alpha\(content-mismatch\)/u);
  assert.match(preview, /overwritebackup:.*\.agent-depot-backup-<generated-suffix>/u);
  assert.match(preview, /CHOICE:.*skip\(changenothing\).*rinstallunderanothername/u);
  view.stdin.write("y");
  const choice = await waitForFrame(view.lastFrame, /Skill collision · alpha/u);
  const hint = squash(choice);
  assert.match(hint, /Skillcollision·alpha\(builtin:agent-depot·portable\/alpha\)/u);
  assert.match(hint, /chooseskip\(changenothing\),overwriteaspreviewed,orinstallunderanothername/u);
  assert.ok(hint.includes("ooverwritealphafrombuiltin:agent-depot(portable/alpha)aspreviewed"), hint);
  assert.ok(!/Installed Skill/.test(choice), choice);
  assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.stdin.write("s");
  const done = await waitForFrame(view.lastFrame, /Skipped alpha/u);
  assert.match(done, /Skipped alpha/u);
  assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.ok(!(await readdir(path.join(f.home, ".agents", "skills"))).some((entry) => entry.startsWith(".agent-depot-backup-")), "skip keeps no backup");
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("o overwrites the colliding skill as previewed and keeps a backup", async (t) => {
  const f = await fixture(t);
  const existing = await collidingCopy(f, "alpha");
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  await pageToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Skill collision · alpha/u);
  view.stdin.write("o");
  const done = await waitForFrame(view.lastFrame, /Installed Skill "alpha"/u);
  assert.match(done, /Persistent backup retained at/u);
  assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "## alpha");
  const backups = (await readdir(path.join(f.home, ".agents", "skills"))).filter((entry) => entry.startsWith(".agent-depot-backup-"));
  assert.equal(backups.length, 1);
  assert.equal(await readFile(path.join(f.home, ".agents", "skills", backups[0]!, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.deepEqual((await f.operations.listUserGlobalInstallations!()).map((record) => record.path), ["portable/alpha"]);
  view.unmount();
});

test("an unsafe collision is shown as refused and only offers skip", async (t) => {
  const f = await fixture(t);
  const local = path.join(f.home, "local", "alpha");
  await mkdir(local, { recursive: true });
  await writeFile(path.join(local, "SKILL.md"), LOCAL_ALPHA, "utf8");
  const link = path.join(f.home, ".agents", "skills", "alpha");
  await mkdir(path.dirname(link), { recursive: true });
  await directoryLink(local, link);
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  const preview = await collisionPreview(view);
  assert.match(preview, /overwrite:refused;Cannotoverwrite/u);
  view.stdin.write("y");
  const choice = await waitForFrame(view.lastFrame, /Skill collision · alpha/u);
  const hint = squash(choice);
  assert.ok(!hint.includes("ooverwrite"), `an unsafe collision offers no overwrite key: ${hint}`);
  view.stdin.write("o");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(view.lastFrame(), choice, "o does nothing on an unsafe collision");
  view.stdin.write("s");
  await waitForFrame(view.lastFrame, /Skipped alpha/u);
  assert.equal((await lstat(link)).isSymbolicLink(), true);
  assert.equal(await readFile(path.join(local, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("a batch asks per colliding skill, installs the others and skips what the user skips", async (t) => {
  const f = await fixture(t);
  const alpha = await collidingCopy(f, "alpha");
  const beta = await collidingCopy(f, "beta");
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("a");
  await waitForFrame(view.lastFrame, /3 selected/u);
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  await pageToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  const first = await waitForFrame(view.lastFrame, /Skill collision · alpha/u);
  assert.match(squash(first), /chooseskip\(changenothing\),overwriteaspreviewed,orinstallunderanothername/u);
  assert.match(squash(first), /Skillcollision·alpha\(builtin:agent-depot·portable\/alpha\)/u);
  view.stdin.write("s");
  const second = await waitForFrame(view.lastFrame, /Skill collision · beta/u);
  assert.ok(!/Skill collision · alpha/u.test(second), "the decided skill is no longer asked");
  assert.match(squash(second), /Skillcollision·beta\(builtin:agent-depot·portable\/beta\)/u);
  view.stdin.write("o");
  const done = await waitForFrame(view.lastFrame, /Installed Skill "gamma"/u);
  assert.match(done, /Skipped alpha/u);
  assert.match(done, /Installed Skill "beta"/u);
  assert.equal(await readFile(path.join(alpha, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.equal(await readFile(path.join(beta, "SKILL.md"), "utf8"), "## beta");
  assert.equal(await readFile(path.join(f.home, ".agents", "skills", "gamma", "SKILL.md"), "utf8"), "## gamma");
  assert.deepEqual((await f.operations.listUserGlobalInstallations!()).map((record) => record.path).sort(), ["portable/beta", "portable/gamma"]);
  view.unmount();
});

test("the collision step offers installing under another name and Esc returns to it", async (t) => {
  const f = await fixture(t, { contents: { "portable/alpha": ALPHA_WITH_NAME } });
  const existing = await collidingCopy(f, "alpha");
  const view = await mount(f);
  const choice = await openCollision(view, "alpha");
  assert.match(squash(choice), /rinstallunderanothername/u, choice);
  view.stdin.write("r");
  const prompt = await waitForFrame(view.lastFrame, /Enter confirm/u);
  assert.match(squash(prompt), /underanothername/u);
  assert.equal(await exists(path.join(f.home, ".agents", "skills", "alpha-two")), false);
  view.stdin.write(ESC);
  const back = await waitForFrame(view.lastFrame, (frame) => frame !== prompt);
  assert.match(back, /Skill collision · alpha/u);
  assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.stdin.write("n");
  await waitForFrame(view.lastFrame, /Install cancelled/u);
  view.unmount();
});

/** A Skill whose folder differs in letter case, so the batch claim check folds case like the core. */
const DELTA: SkillCandidate = { sourceId: BUILT_IN_SOURCE.id, path: "portable/Delta", name: "Delta", description: "Delta skill" };

test("a name another Skill of the batch installs to is refused inline, then a free name installs the batch", async (t) => {
  const f = await fixture(t, { skills: [...skills, DELTA], contents: { "portable/alpha": ALPHA_WITH_NAME } });
  const existing = await collidingCopy(f, "alpha");
  const view = await mount(f);
  await highlight(view, "alpha");
  await step(view, " ");
  await highlight(view, "beta");
  await step(view, " ");
  await highlight(view, "Delta");
  await step(view, " ");
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  await pageToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Skill collision · alpha/u);
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("beta");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:beta_"));
  view.stdin.write("\r");
  const planned = await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("alreadyinstallstobeta"));
  assert.match(squash(planned), /Cannotinstallalphaasbeta:anotherSkillofthisinstallalreadyinstallstobeta/u);
  view.stdin.write(ESC);
  await waitForFrame(view.lastFrame, /Skill collision · alpha/u);
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("delta");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:delta_"));
  view.stdin.write("\r");
  const folded = await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("alreadyinstallstoDelta"));
  assert.match(squash(folded), /Cannotinstallalphaasdelta/u);
  view.stdin.write(ESC);
  await waitForFrame(view.lastFrame, /Skill collision · alpha/u);
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("alpha-two");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:alpha-two_"));
  view.stdin.write("\r");
  const preview = squash(await readToEnd(view.lastFrame, view.stdin)).replaceAll("\\", "/");
  assert.match(preview, /alias:"alpha-two"->folder\.agents\/skills\/alpha-two/u, preview);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, (frame) => /Installed Skill "alpha-two"/.test(frame) && /Installed Skill "beta"/.test(frame) && /Installed Skill "Delta"/.test(frame));
  assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.equal(await readFile(path.join(f.home, ".agents", "skills", "beta", "SKILL.md"), "utf8"), "## beta");
  assert.equal(await readFile(path.join(f.home, ".agents", "skills", "Delta", "SKILL.md"), "utf8"), "## Delta");
  assert.deepEqual(
    (await f.operations.listUserGlobalInstallations!()).map((record) => [record.path, record.alias]).sort(),
    [["portable/Delta", undefined], ["portable/alpha", "alpha-two"], ["portable/beta", undefined]],
  );
  view.unmount();
});

test("two Skills planned under the same new name are refused and need distinct names", async (t) => {
  const f = await fixture(t, { contents: { "portable/alpha": ALPHA_WITH_NAME, "portable/beta": BETA_WITH_NAME } });
  const alpha = await collidingCopy(f, "alpha");
  const beta = await collidingCopy(f, "beta");
  const view = await mount(f);
  await highlight(view, "alpha");
  await step(view, " ");
  await highlight(view, "beta");
  await step(view, " ");
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  await pageToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Skill collision · alpha/u);
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("shared");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:shared_"));
  view.stdin.write("\r");
  await readToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  const second = await waitForFrame(view.lastFrame, /Skill collision · beta/u);
  assert.ok(!/Skill collision · alpha/u.test(second), second);
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("shared");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:shared_"));
  view.stdin.write("\r");
  const refused = await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("alreadyinstallstoshared"));
  assert.match(squash(refused), /Cannotinstallbetaasshared/u);
  view.stdin.write(ESC);
  await waitForFrame(view.lastFrame, /Skill collision · beta/u);
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("beta-two");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:beta-two_"));
  view.stdin.write("\r");
  await readToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, (frame) => /Installed Skill "shared"/.test(frame) && /Installed Skill "beta-two"/.test(frame));
  assert.equal(await readFile(path.join(alpha, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.equal(await readFile(path.join(beta, "SKILL.md"), "utf8"), LOCAL_BETA);
  assert.deepEqual(
    (await f.operations.listUserGlobalInstallations!()).map((record) => [record.path, record.alias]).sort(),
    [["portable/alpha", "shared"], ["portable/beta", "beta-two"]],
  );
  view.unmount();
});

test("an invalid name is refused in the prompt and writes nothing", async (t) => {
  const f = await fixture(t, { contents: { "portable/alpha": ALPHA_WITH_NAME } });
  const existing = await collidingCopy(f, "alpha");
  const view = await mount(f);
  await openCollision(view, "alpha");
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("Alpha_Two");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:Alpha_Two_"));
  view.stdin.write("\r");
  const refused = await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Aliasmustbealowercasekebab-case"));
  assert.match(squash(refused), /Alpha_Two/u);
  assert.equal(await exists(path.join(f.home, ".agents", "skills", "Alpha_Two")), false);
  assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("a name the core refuses is shown inline in the prompt and writes nothing", async (t) => {
  const f = await fixture(t, { contents: { "portable/alpha": ALPHA_WITH_NAME } });
  const existing = await collidingCopy(f, "alpha");
  const view = await mount(f);
  await openCollision(view, "alpha");
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("alpha");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:alpha_"));
  view.stdin.write("\r");
  const refused = await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("chooseanothername"));
  assert.match(squash(refused), /CannotinstallSkill"portable\/alpha"as"alpha"/u);
  assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("a valid name previews the alias plan and installs it, leaving the colliding Skill byte-identical", async (t) => {
  const f = await fixture(t, { contents: { "portable/alpha": ALPHA_WITH_NAME } });
  const existing = await collidingCopy(f, "alpha");
  const view = await mount(f);
  await openCollision(view, "alpha", ["1", "2"]);
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("alpha-two");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:alpha-two_"));
  view.stdin.write("\r");
  const preview = squash(await readToEnd(view.lastFrame, view.stdin)).replaceAll("\\", "/");
  assert.match(preview, /alias:"alpha-two"->folder\.agents\/skills\/alpha-two;Claudelink\.claude\/skills\/alpha-two/u, preview);
  assert.match(preview, /namerewrite:SKILL\.mdfrontmattername->"alpha-two"/u, preview);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Installed Skill "alpha-two"/u);
  assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.match(await readFile(path.join(f.home, ".agents", "skills", "alpha-two", "SKILL.md"), "utf8"), /^---\nname: alpha-two\n/u);
  assert.equal((await lstat(path.join(f.home, ".claude", "skills", "alpha-two"))).isSymbolicLink(), true);
  assert.deepEqual((await f.operations.listUserGlobalInstallations!()).map((record) => [record.path, record.alias]), [["portable/alpha", "alpha-two"]]);
  view.unmount();
});

test("install under another name decides only that Skill and the batch still asks for the rest", async (t) => {
  const f = await fixture(t, { contents: { "portable/alpha": ALPHA_WITH_NAME } });
  const alpha = await collidingCopy(f, "alpha");
  const beta = await collidingCopy(f, "beta");
  const view = await mount(f);
  await highlight(view, "alpha");
  await step(view, " ");
  await highlight(view, "beta");
  await step(view, " ");
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  await pageToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Skill collision · alpha/u);
  view.stdin.write("r");
  await waitForFrame(view.lastFrame, /Enter confirm/u);
  view.stdin.write("alpha-two");
  await waitForFrame(view.lastFrame, (frame) => squash(frame).includes("Name:alpha-two_"));
  view.stdin.write("\r");
  await readToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  const second = await waitForFrame(view.lastFrame, /Skill collision · beta/u);
  assert.ok(!/Skill collision · alpha/u.test(second), second);
  view.stdin.write("s");
  const done = await waitForFrame(view.lastFrame, /Skipped beta/u);
  assert.match(done, /Installed Skill "alpha-two"/u);
  assert.equal(await readFile(path.join(alpha, "SKILL.md"), "utf8"), LOCAL_ALPHA);
  assert.equal(await readFile(path.join(beta, "SKILL.md"), "utf8"), LOCAL_BETA);
  assert.deepEqual((await f.operations.listUserGlobalInstallations!()).map((record) => [record.path, record.alias]), [["portable/alpha", "alpha-two"]]);
  view.unmount();
});

test("a collision with a path another managed Skill owns refuses the overwrite and only offers skip", async (t) => {
  const f = await fixture(t, { skills: [...skills, alphaVariant], contents: { "variant/alpha": VARIANT_ALPHA } });
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  await readToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Installed Skill "alpha"/u);
  await highlight(view, "alpha-variant");
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  const preview = await collisionPreview(view);
  assert.match(preview, /COLLISION:.*\.agents\/skills\/alpha\(content-mismatch\)/u);
  assert.match(preview, /overwrite:refused;Cannotoverwrite.*overlapsthemanagedinstallation/u);
  assert.match(preview, /intendedfilesystemchanges:nothing;theoverwriteisrefused/u);
  assert.doesNotMatch(preview, /adoptifidentical|createmissingfiles|refuseconflicts/u);
  view.stdin.write("y");
  const choice = await waitForFrame(view.lastFrame, /Skill collision · alpha-variant/u);
  const hint = squash(choice);
  assert.ok(!hint.includes("ooverwrite"), `a path another selection owns offers no overwrite key: ${hint}`);
  view.stdin.write("o");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(view.lastFrame(), choice, "o does nothing on a path another selection owns");
  view.stdin.write("s");
  await waitForFrame(view.lastFrame, /Skipped alpha-variant/u);
  assert.equal(await readFile(path.join(f.home, ".agents", "skills", "alpha", "SKILL.md"), "utf8"), "## alpha");
  assert.deepEqual((await f.operations.listUserGlobalInstallations!()).map((record) => record.path), ["portable/alpha"]);
  view.unmount();
});

test("a batch does not overwrite what it adopted for another selection", async (t) => {
  const f = await fixture(t, { skills: [skills[0]!, alphaVariant], contents: { "variant/alpha": VARIANT_ALPHA } });
  const canonical = path.join(f.home, ".agents", "skills", "alpha");
  await mkdir(canonical, { recursive: true });
  await writeFile(path.join(canonical, "SKILL.md"), "## alpha", "utf8");
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("a");
  await waitForFrame(view.lastFrame, /2 selected/u);
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  const preview = await collisionPreview(view);
  assert.match(preview, /COLLISION:.*\.agents\/skills\/alpha\(content-mismatch\)/u);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Skill collision · alpha-variant/u);
  view.stdin.write("o");
  const done = await waitForFrame(view.lastFrame, /Failed alpha-variant/u);
  assert.ok(squash(done).includes("overlapsthemanagedinstallation"), done);
  assert.equal(await readFile(path.join(canonical, "SKILL.md"), "utf8"), "## alpha");
  assert.deepEqual((await f.operations.listUserGlobalInstallations!()).map((record) => record.path), ["portable/alpha"]);
  const entries = await readdir(path.join(f.home, ".agents", "skills"));
  assert.ok(!entries.some((entry) => entry.startsWith(".agent-depot-backup-")), "a refused overwrite keeps no backup");
  view.unmount();
});

test("space marks skills, a marks every visible skill and a again clears them", async (t) => {
  const f = await fixture(t);
  const view = await mount(f);
  await highlight(view, "alpha");
  const marked = await step(view, " ");
  assert.match(marked, /\[x\] alpha/);
  assert.match(marked, /1 selected/);
  assert.match(marked, /\[ \] beta/);
  const all = await step(view, "a");
  assert.match(all, /3 selected/);
  assert.match(all, /\[x\] gamma/);
  const cleared = await step(view, "a");
  assert.ok(!/selected/.test(cleared), cleared);
  view.unmount();
});

test("space on a source row explains that skills are marked", async (t) => {
  const f = await fixture(t);
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /alpha skill/);
  view.stdin.write(" ");
  await waitForFrame(view.lastFrame, /Mark skills, not source rows/);
  view.stdin.write("i");
  await waitForFrame(view.lastFrame, /Install is not available for source rows/);
  view.unmount();
});

test("i installs the marked skills with one host, scope and version choice and one combined preview", async (t) => {
  const f = await fixture(t);
  const view = await mount(f);
  await highlight(view, "alpha");
  await step(view, " ");
  await highlight(view, "gamma");
  await step(view, " ");
  view.stdin.write("i");
  const host = await waitForFrame(view.lastFrame, /Host \(space/);
  assert.match(host, /Install 2 skills\./);
  await choose(view, ["1"], "2", "1");
  const preview = await readToEnd(view.lastFrame, view.stdin);
  assert.match(preview, /portable\/alpha\/SKILL\.md/);
  assert.match(preview, /portable\/gamma\/SKILL\.md/);
  assert.ok(!preview.includes("portable/beta/SKILL.md"));
  assert.equal(await exists(path.join(f.home, ".agents", "skills", "alpha")), false);
  view.stdin.write("y");
  const done = await waitForFrame(view.lastFrame, (frame) => /Installed Skill "alpha"/.test(frame) && /Installed Skill "gamma"/.test(frame));
  assert.ok(!done.includes("alpha skill") && !done.includes("gamma skill"), "installed skills leave the list");
  assert.match(done, /beta skill/);
  assert.equal(await readFile(path.join(f.home, ".agents", "skills", "alpha", "SKILL.md"), "utf8"), "## alpha");
  assert.equal(await readFile(path.join(f.home, ".agents", "skills", "gamma", "SKILL.md"), "utf8"), "## gamma");
  assert.equal((await f.operations.listUserGlobalInstallations!()).length, 2);
  view.unmount();
});

test("a project batch records every skill in the manifest", async (t) => {
  const f = await fixture(t);
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("a");
  await waitForFrame(view.lastFrame, /3 selected/);
  view.stdin.write("i");
  await choose(view, ["3"], "1", "1");
  await readToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /All skills are installed/);
  const manifest = await new ProjectManifestStore(defaultProjectManifestPath(f.project)).load();
  assert.deepEqual(manifest.skills.map((entry) => entry.path).sort(), ["portable/alpha", "portable/beta", "portable/gamma"]);
  view.unmount();
});

test("a skill that cannot be prepared is shown in the preview and skipped while the others install", async (t) => {
  const f = await fixture(t, { failRead: ["beta"] });
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("a");
  await waitForFrame(view.lastFrame, /3 selected/);
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  const preview = await readToEnd(view.lastFrame, view.stdin);
  assert.match(preview, /Cannot install beta: cannot read portable\/beta/);
  view.stdin.write("y");
  const done = await waitForFrame(view.lastFrame, /Installed Skill "gamma"/);
  assert.match(done, /Failed beta: cannot read portable\/beta/);
  assert.equal(await exists(path.join(f.home, ".agents", "skills", "alpha")), true);
  assert.equal(await exists(path.join(f.home, ".agents", "skills", "beta")), false);
  view.unmount();
});

test("one item failing while installing does not stop the others", async (t) => {
  const f = await fixture(t);
  const real = f.operations;
  const operations: SourceOperations = {
    ...real,
    addUserGlobalInstallation: async (record) => {
      if (record.path === "portable/beta") throw new Error("state is locked");
      return real.addUserGlobalInstallation!(record);
    },
  };
  const view = await mount({ ...f, operations });
  await highlight(view, "alpha");
  view.stdin.write("a");
  await waitForFrame(view.lastFrame, /3 selected/);
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  await readToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  const done = await waitForFrame(view.lastFrame, /Failed beta/);
  assert.match(done, /state is locked/);
  await waitForFrame(view.lastFrame, (frame) => /Installed Skill "gamma"/.test(frame));
  assert.equal(await exists(path.join(f.home, ".agents", "skills", "alpha")), true);
  assert.equal(await exists(path.join(f.home, ".agents", "skills", "gamma")), true);
  assert.equal(await exists(path.join(f.home, ".agents", "skills", "beta")), false);
  const frame = view.lastFrame() ?? "";
  assert.match(frame, /beta skill/, "the failed skill stays in the list");
  assert.ok(!frame.includes("alpha skill"));
  view.unmount();
});

test("the busy line names the skill being installed and counts the finished ones", async (t) => {
  const f = await fixture(t);
  const real = f.operations;
  const releases: (() => void)[] = [];
  const operations: SourceOperations = {
    ...real,
    addUserGlobalInstallation: async (record) => {
      await new Promise<void>((resolve) => { releases.push(resolve); });
      return real.addUserGlobalInstallation!(record);
    },
  };
  const view = await mount({ ...f, operations });
  await highlight(view, "alpha");
  await step(view, " ");
  await highlight(view, "gamma");
  await step(view, " ");
  view.stdin.write("i");
  await choose(view, ["1"], "2", "1");
  await readToEnd(view.lastFrame, view.stdin);
  view.stdin.write("y");
  const first = await waitForFrame(view.lastFrame, /Installing Skill alpha \(1\/2\)…/);
  assert.ok(!first.includes("finished"), first);
  await waitForFrame(view.lastFrame, () => releases.length === 1);
  releases.shift()!();
  const second = await waitForFrame(view.lastFrame, /Installing Skill gamma \(2\/2\)…/);
  assert.match(second, /1 finished/);
  await waitForFrame(view.lastFrame, () => releases.length === 1);
  releases.shift()!();
  await waitForFrame(view.lastFrame, /Installed Skill "gamma"/);
  view.unmount();
});

test("one additional-host confirmation covers the items that need it; n installs nothing", async (t) => {
  const f = await fixture(t);
  const canonical = path.join(f.project, ".agents", "skills", "alpha");
  await mkdir(canonical, { recursive: true });
  await writeFile(path.join(canonical, "SKILL.md"), "## alpha");
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("a");
  await waitForFrame(view.lastFrame, /3 selected/);
  view.stdin.write("i");
  await choose(view, ["1", "2"], "1", "1");
  const preview = await readToEnd(view.lastFrame, view.stdin);
  assert.match(preview, /ADDITIONAL HOST EXPOSURE/);
  view.stdin.write("y");
  const second = await waitForFrame(view.lastFrame, /needs separate confirmation/);
  assert.match(second, /alpha/);
  view.stdin.write("n");
  await waitForFrame(view.lastFrame, /Install cancelled/);
  assert.deepEqual((await new ProjectManifestStore(defaultProjectManifestPath(f.project)).load()).skills, []);
  assert.equal(await exists(path.join(f.project, ".agents", "skills", "beta")), false);
  view.unmount();
});

test("i on the highlighted skill without marks installs just that skill", async (t) => {
  const f = await fixture(t);
  const view = await mount(f);
  await highlight(view, "beta");
  view.stdin.write("i");
  const host = await waitForFrame(view.lastFrame, /Host \(space/);
  assert.match(host, /Install beta\./);
  view.unmount();
});

test("keys sent in one burst move and mark against the latest state", async (t) => {
  const f = await fixture(t);
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /alpha skill/);
  for (const data of ["j", "j", "j", " ", "j", " "]) view.stdin.write(data);
  const frame = await waitForFrame(view.lastFrame, /2 selected/);
  assert.match(frame, /\[x\] beta/);
  assert.match(frame, /\[x\] gamma/);
  assert.match(frame, /\[ \] alpha/);
  assert.match(selectedLine(frame), /gamma/);
  view.unmount();
});

test("a then i in one burst opens the install steps for every listed skill", async (t) => {
  const f = await fixture(t);
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /alpha skill/);
  view.stdin.write("j");
  view.stdin.write("a");
  view.stdin.write("i");
  const frame = await waitForFrame(view.lastFrame, /Host \(space/);
  assert.match(frame, /Install 3 skills\./);
  view.unmount();
});

test("several keys delivered in a single write are handled one by one", async (t) => {
  const f = await fixture(t);
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /alpha skill/);
  view.stdin.write("jjj ");
  const frame = await waitForFrame(view.lastFrame, /1 selected/);
  assert.match(frame, /\[x\] beta/);
  view.unmount();
});

test("a project batch preview shows the project root and its warnings once, a user-global one never", async (t) => {
  const f = await fixture(t);
  const view = await mount(f);
  await highlight(view, "alpha");
  view.stdin.write("a");
  await waitForFrame(view.lastFrame, /3 selected/);
  view.stdin.write("i");
  await choose(view, ["3"], "1", "1");
  const preview = await readToEnd(view.lastFrame, view.stdin);
  assert.equal(preview.split(`Project: ${f.project}`).length - 1, 1, preview);
  assert.equal(preview.split("WARNING: this directory has no project manifest").length - 1, 1, preview);
  view.unmount();

  const global = await mount(f);
  await highlight(global, "alpha");
  global.stdin.write("a");
  await waitForFrame(global.lastFrame, /3 selected/);
  global.stdin.write("i");
  await choose(global, ["1"], "2", "1");
  const globalPreview = await readToEnd(global.lastFrame, global.stdin);
  assert.ok(!globalPreview.includes("Project:"), globalPreview);
  global.unmount();
});
