import assert from "node:assert/strict";
import type { Stats } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, rmdir, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import type { ProjectHost, ProjectSkillSelection } from "../src/project-manifest.js";
import {
  addProjectSkillHosts,
  inspectProjectSkillHostAddition,
  inspectProjectSkillRemoval,
  installProjectSkill,
  removeProjectSkill,
  type ProjectInstallationFileSystem,
  type ProjectSkillTreeAccess,
} from "../src/project-installation.js";
import type { SkillTreeFile } from "../src/skill-discovery.js";
import type { Source } from "../src/sources.js";

const source: Source = {
  id: "builtin:agent-depot",
  kind: "builtin",
  name: "Agent Depot",
  packageOwned: true,
};

const tree: readonly SkillTreeFile[] = [
  { path: "portable/demo/SKILL.md", content: Uint8Array.from([0x53, 0x4b, 0x49, 0x4c, 0x4c]), executable: false },
];

const access: ProjectSkillTreeAccess = {
  async readSkillTree(requestedSource, requestedPath) {
    assert.equal(requestedSource.id, source.id);
    assert.equal(requestedPath, "portable/demo");
    return tree;
  },
};

function selectionFor(hosts: readonly ProjectHost[]): ProjectSkillSelection {
  return {
    source: { kind: "builtin", id: "builtin:agent-depot" },
    path: "portable/demo",
    version: { policy: "fixed", version: "a".repeat(40) },
    hosts,
  };
}

async function makeProject(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "agent-depot-junction-lifecycle-"));
}

test("Windows junction lifecycle: install, adoption, Host add and both removals keep the canonical Skill", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const options = { projectRoot, sourceAccess: access };
  const managedSelection: ProjectSkillSelection = {
    ...selectionFor(["pi", "claude"]),
    installation: { path: ".agents/skills/demo", adopted: false },
  };
  try {
    const installed = await installProjectSkill({ selection: selectionFor(["pi"]), source, portableV1: true }, options);
    assert.deepEqual([...installed.hosts], ["pi"]);
    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    await assert.rejects(lstat(claudePath), { code: "ENOENT" });

    const repeated = await installProjectSkill({ selection: selectionFor(["pi"]), source, portableV1: true }, options);
    assert.equal(repeated.adopted, true);

    const addition = await inspectProjectSkillHostAddition(managedSelection, ["pi", "claude"], options);
    assert.deepEqual(addition.createPaths, [claudePath]);
    await addProjectSkillHosts(managedSelection, ["pi", "claude"], addition, options);
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    const addedTarget = await readlink(claudePath);
    assert.equal(path.resolve(path.dirname(claudePath), addedTarget), canonicalPath);
    // Windows junctions store an absolute target; a relative one would open a privilege-needing symlink.
    if (process.platform === "win32") assert.equal(path.isAbsolute(addedTarget), true);
    assert.deepEqual(await readdir(path.dirname(claudePath)), ["demo"]);

    const adopted = await installProjectSkill({ selection: selectionFor(["pi", "claude"]), source, portableV1: true }, options);
    assert.equal(adopted.adopted, true);
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.equal(path.resolve(path.dirname(claudePath), await readlink(claudePath)), canonicalPath);

    const canonicalSentinel = path.join(canonicalPath, "sentinel.txt");
    await writeFile(canonicalSentinel, "canonical survives alias removal", "utf8");
    const survivor = path.join(projectRoot, ".agents", "skills", "survivor.txt");
    await writeFile(survivor, "sibling survives full removal", "utf8");

    const aliasInspection = await inspectProjectSkillRemoval(managedSelection, options);
    assert.deepEqual(aliasInspection.paths, [canonicalPath, claudePath]);
    await removeProjectSkill(managedSelection, aliasInspection, options, [claudePath]);
    await assert.rejects(lstat(claudePath), { code: "ENOENT" });
    assert.deepEqual(await readdir(path.dirname(claudePath)), []);
    assert.equal(await readFile(canonicalSentinel, "utf8"), "canonical survives alias removal");

    const fullInspection = await inspectProjectSkillRemoval(managedSelection, options);
    assert.deepEqual(fullInspection.paths, [canonicalPath]);
    await removeProjectSkill(managedSelection, fullInspection, options);
    await assert.rejects(lstat(canonicalPath), { code: "ENOENT" });
    await assert.rejects(lstat(claudePath), { code: "ENOENT" });
    assert.equal(await readFile(survivor, "utf8"), "sibling survives full removal");
    assert.deepEqual(await readdir(path.join(projectRoot, ".agents", "skills")), ["survivor.txt"]);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

/** The Node filesystem with a recursive delete that refuses a link, so removal must unlink the link itself. */
function refusingRecursiveDelete(): ProjectInstallationFileSystem {
  return {
    lstat: async (candidate): Promise<Stats> => lstat(candidate),
    mkdir: async (candidate) => {
      await mkdir(candidate);
    },
    writeFile: async (candidate, content) => {
      await writeFile(candidate, content, { flag: "wx" });
    },
    chmod,
    symlink: async (target, candidate, type) => {
      await symlink(target, candidate, type);
    },
    readlink,
    unlink,
    rm: async (candidate) => {
      const information = await lstat(candidate);
      if (information.isSymbolicLink()) throw new Error(`recursive delete received a directory link: ${candidate}`);
      await rm(candidate, { recursive: true, force: true });
    },
    rmdir,
    readdir: async (candidate) => readdir(candidate),
    readFile: async (candidate) => readFile(candidate),
  };
}

test("Windows junction lifecycle: full removal unlinks the Claude link instead of handing it to the recursive delete", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const options = { projectRoot, sourceAccess: access, fileSystem: refusingRecursiveDelete() };
  const managedSelection: ProjectSkillSelection = {
    ...selectionFor(["pi", "claude"]),
    installation: { path: ".agents/skills/demo", adopted: false },
  };
  try {
    await installProjectSkill({ selection: selectionFor(["pi", "claude"]), source, portableV1: true }, options);
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    const survivor = path.join(projectRoot, ".agents", "skills", "survivor.txt");
    await writeFile(survivor, "sibling survives full removal", "utf8");

    const inspection = await inspectProjectSkillRemoval(managedSelection, options);
    assert.deepEqual(inspection.paths, [canonicalPath, claudePath]);
    await removeProjectSkill(managedSelection, inspection, options);

    await assert.rejects(lstat(claudePath), { code: "ENOENT" });
    await assert.rejects(lstat(canonicalPath), { code: "ENOENT" });
    assert.equal(await readFile(survivor, "utf8"), "sibling survives full removal");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});
