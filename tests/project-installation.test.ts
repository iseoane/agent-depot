import assert from "node:assert/strict";
import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, readdir, realpath, rename, rm, rmdir, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import type { ProjectSkillSelection } from "../src/project-manifest.js";
import {
  inspectProjectSkillInstallation,
  inspectProjectSkillRemoval,
  inspectProjectSkillUpdate,
  installProjectSkill,
  planProjectSkillOverwrite,
  removeProjectSkill,
  installProjectSkillTransaction,
  type ProjectInstallationFileSystem,
  type ProjectSkillTreeAccess,
} from "../src/project-installation.js";
import { skillTreeBaseline, type SkillTreeFile } from "../src/skill-discovery.js";
import type { Source } from "../src/sources.js";
import { directoryLink } from "./link-helpers.js";

const source: Source = {
  id: "builtin:agent-depot",
  kind: "builtin",
  name: "Agent Depot",
  packageOwned: true,
};

const selection: ProjectSkillSelection = {
  source: { kind: "builtin", id: "builtin:agent-depot" },
  path: "portable/demo",
  version: { policy: "fixed", version: "a".repeat(40) },
  hosts: ["pi", "claude", "codex", "opencode"],
};

const tree: readonly SkillTreeFile[] = [
  { path: "portable/demo/SKILL.md", content: Uint8Array.from([0x53, 0x4b, 0x49, 0x4c, 0x4c]), executable: false },
  { path: "portable/demo/assets/data.bin", content: Uint8Array.from([0x00, 0xff, 0x80]), executable: false },
  { path: "portable/demo/scripts/run.sh", content: Uint8Array.from([0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e, 0x2f, 0x73, 0x68]), executable: true },
];

function accessFor(files: readonly SkillTreeFile[] = tree): ProjectSkillTreeAccess {
  return {
    async readSkillTree(requestedSource, requestedPath) {
      assert.equal(requestedSource.id, source.id);
      assert.equal(requestedPath, selection.path);
      return files;
    },
  };
}

async function makeProject(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "agent-depot-project-install-")).catch((error: unknown) => {
    throw error;
  });
}

test("installs a full project Skill tree at the canonical path and exposes Claude by managed directory link", async (t) => {
  const projectRoot = await makeProject();
  try {
    try {
      await symlink(path.join(projectRoot, "missing-target"), path.join(projectRoot, "link-check"), process.platform === "win32" ? "junction" : "dir");
      await rm(path.join(projectRoot, "link-check"));
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    const result = await installProjectSkill({
      selection,
      source,
      portableV1: true,
      resolvedVersion: { kind: "builtin-package", version: "0.1.0" },
    }, {
      projectRoot,
      sourceAccess: accessFor(),
    });
    const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
    const claudePath = path.join(projectRoot, ".claude", "skills", "demo");

    assert.equal(result.canonicalPath, canonicalPath);
    assert.equal(result.claudePath, claudePath);
    assert.deepEqual(result.files, ["SKILL.md", "assets/data.bin", "scripts/run.sh"]);
    assert.deepEqual([...result.hosts], ["pi", "claude", "codex", "opencode"]);
    assert.deepEqual(result.resolvedVersion, { kind: "builtin-package", version: "0.1.0" });
    assert.equal(result.baseline.algorithm, "sha256");
    assert.match(result.baseline.digest, /^[0-9a-f]{64}$/u);
    assert.deepEqual(await readFile(path.join(canonicalPath, "assets", "data.bin")), Buffer.from([0x00, 0xff, 0x80]));
    if (process.platform !== "win32") { // Windows has no POSIX mode bits
      assert.equal((await lstat(path.join(canonicalPath, "SKILL.md"))).mode & 0o777, 0o644);
      assert.equal((await lstat(path.join(canonicalPath, "scripts", "run.sh"))).mode & 0o111, 0o111);
    }
    const linkTarget = await readlink(claudePath);
    assert.equal(path.resolve(path.dirname(claudePath), linkTarget), canonicalPath);
    if (process.platform === "win32") assert.equal(path.isAbsolute(linkTarget), true);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("recognizes and unlinks a native Claude directory junction without touching canonical files", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const managedSelection: ProjectSkillSelection = { ...selection, installation: { path: ".agents/skills/demo", adopted: false } };
  const options = { projectRoot, sourceAccess: accessFor() };
  try {
    await installProjectSkill({ selection: managedSelection, source, portableV1: true }, options);
    const link = await lstat(claudePath);
    assert.equal(link.isSymbolicLink(), true);
    const target = await readlink(claudePath);
    assert.equal(path.resolve(path.dirname(claudePath), target), canonicalPath);
    if (process.platform === "win32") assert.equal(path.isAbsolute(target), true);

    const repeated = await installProjectSkill({ selection: managedSelection, source, portableV1: true }, options);
    assert.equal(repeated.adopted, true);

    const sentinel = path.join(canonicalPath, "sentinel.txt");
    await writeFile(sentinel, "canonical survives alias removal", "utf8");
    const inspection = await inspectProjectSkillRemoval(managedSelection, options);
    assert.deepEqual(inspection.paths, [canonicalPath, claudePath]);
    await removeProjectSkill(managedSelection, inspection, options, [claudePath]);
    await assert.rejects(lstat(claudePath), { code: "ENOENT" });
    assert.equal(await readFile(sentinel, "utf8"), "canonical survives alias removal");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("preserves skill-relative agents support files during install and adoption", async () => {
  const projectRoot = await makeProject();
  const supportTree: readonly SkillTreeFile[] = [
    ...tree,
    { path: "portable/demo/agents/openai.yaml", content: Buffer.from("model = gpt-4.1\n"), executable: false },
  ];
  try {
    const first = await installProjectSkill({
      selection: { ...selection, hosts: ["pi"] },
      source,
      portableV1: true,
      previewTree: supportTree,
    }, { projectRoot, sourceAccess: accessFor(supportTree) });
    const supportPath = path.join(first.canonicalPath, "agents", "openai.yaml");
    assert.equal(await readFile(supportPath, "utf8"), "model = gpt-4.1\n");

    const adopted = await installProjectSkill({
      selection: { ...selection, hosts: ["pi"] },
      source,
      portableV1: true,
      previewTree: supportTree,
    }, { projectRoot, sourceAccess: accessFor(supportTree) });
    assert.equal(adopted.adopted, true);
    assert.deepEqual(adopted.files, ["SKILL.md", "assets/data.bin", "scripts/run.sh", "agents/openai.yaml"]);
    assert.equal(await readFile(supportPath, "utf8"), "model = gpt-4.1\n");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("installs the exact preview tree without rereading a mutable Source", async () => {
  const projectRoot = await makeProject();
  let reads = 0;
  const mutableTree = [...tree];
  try {
    const transaction = await installProjectSkillTransaction({
      selection,
      source,
      portableV1: true,
      previewTree: mutableTree,
    }, {
      projectRoot,
      sourceAccess: {
        async readSkillTree() {
          reads += 1;
          return [{ ...tree[0], content: Uint8Array.from([0x6e, 0x6f, 0x74, 0x2d, 0x75, 0x73, 0x65, 0x64]) }];
        },
      },
    });
    mutableTree[0] = { ...mutableTree[0], content: Uint8Array.from([0x63, 0x68, 0x61, 0x6e, 0x67, 0x65, 0x64]) };
    assert.equal(reads, 0);
    assert.equal(await readFile(path.join(projectRoot, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "SKILL");
    await transaction.rollback();
    await assert.rejects(lstat(path.join(projectRoot, ".agents", "skills", "demo")), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("requires explicit compatibility evidence instead of claiming every Host by default", async () => {
  const projectRoot = await makeProject();
  let read = false;
  try {
    await assert.rejects(
      installProjectSkill({ selection, source }, {
        projectRoot,
        sourceAccess: {
          async readSkillTree() {
            read = true;
            return tree;
          },
        },
      }),
      /no compatibility evidence.*portable V1 baseline/i,
    );
    assert.equal(read, false);
    await assert.rejects(lstat(path.join(projectRoot, ".agents")), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rejects host-specific incompatibility metadata even with the portable V1 baseline", async () => {
  const projectRoot = await makeProject();
  let read = false;
  try {
    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["claude"] },
        source,
        portableV1: true,
        compatibility: { claude: "Claude requires a native extension" },
      }, {
        projectRoot,
        sourceAccess: {
          async readSkillTree() {
            read = true;
            return tree;
          },
        },
      }),
      /incompatible.*claude.*native extension/i,
    );
    assert.equal(read, false);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rejects an incompatible selected Host before reading or changing the project", async () => {
  const projectRoot = await makeProject();
  let read = false;
  try {
    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["claude"] },
        source,
        compatibleHosts: ["pi", "codex", "opencode"],
      }, {
        projectRoot,
        sourceAccess: {
          async readSkillTree() {
            read = true;
            return tree;
          },
        },
      }),
      /incompatible.*claude.*nothing was installed/i,
    );
    assert.equal(read, false);
    await assert.rejects(lstat(path.join(projectRoot, ".agents")), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rejects a symlinked ancestor during update preview before reading the target", async (t) => {
  const projectRoot = await makeProject();
  const outsideRoot = await makeProject();
  try {
    await mkdir(path.join(outsideRoot, "skills", "demo"), { recursive: true });
    await writeFile(path.join(outsideRoot, "skills", "demo", "SKILL.md"), "outside");
    try {
      await directoryLink(outsideRoot, path.join(projectRoot, ".agents"));
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    await assert.rejects(
      inspectProjectSkillUpdate({
        ...selection,
        installation: {
          path: ".agents/skills/demo",
          adopted: false,
          baseline: { algorithm: "sha256", digest: "a".repeat(64) },
        },
      }, {
        projectRoot,
        sourceAccess: { async readSkillTree() { throw new Error("must reject before reading"); } },
      }),
      /symbolic-link ancestor/i,
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
    await rm(outsideRoot, { recursive: true, force: true });
  }
});

test("native Windows junction ancestor is refused without writing through it", { skip: process.platform !== "win32" }, async () => {
  const projectRoot = await makeProject();
  const outsideRoot = await makeProject();
  const ancestor = path.join(projectRoot, ".agents");
  const sentinel = path.join(outsideRoot, "sentinel.txt");
  try {
    await writeFile(sentinel, "outside remains unchanged", "utf8");
    await symlink(outsideRoot, ancestor, "junction");

    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi", "claude"] }, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor(),
      }),
      /symbolic-link ancestor/i,
    );
    assert.equal(await readFile(sentinel, "utf8"), "outside remains unchanged");
    assert.deepEqual(await readdir(outsideRoot), ["sentinel.txt"]);
    await assert.rejects(lstat(path.join(outsideRoot, "skills")), { code: "ENOENT" });
  } finally {
    await unlink(ancestor).catch(() => {});
    await rm(projectRoot, { recursive: true, force: true });
    await rm(outsideRoot, { recursive: true, force: true });
  }
});

test("rejects a symlinked project subpath ancestor before writing outside the project", async (t) => {
  const projectRoot = await makeProject();
  const outsideRoot = await makeProject();
  try {
    try {
      await directoryLink(outsideRoot, path.join(projectRoot, ".agents"));
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    await assert.rejects(
      installProjectSkill({ selection, source, portableV1: true }, { projectRoot, sourceAccess: accessFor() }),
      /symbolic-link ancestor/i,
    );
    await assert.rejects(lstat(path.join(outsideRoot, "skills")), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
    await rm(outsideRoot, { recursive: true, force: true });
  }
});

test("rejects a symlinked project root ancestor before reading or writing outside the project", async (t) => {
  const projectContainer = await makeProject();
  const outsideRoot = await makeProject();
  const outsideProject = path.join(outsideRoot, "subproject");
  const sentinel = path.join(outsideProject, "sentinel.txt");
  let reads = 0;
  try {
    await mkdir(outsideProject);
    await writeFile(sentinel, "outside root remains unchanged");
    try {
      await directoryLink(outsideRoot, path.join(projectContainer, "link"));
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    await assert.rejects(
      installProjectSkill({ selection, source, portableV1: true }, {
        projectRoot: path.join(projectContainer, "link", "subproject"),
        sourceAccess: {
          async readSkillTree() {
            reads += 1;
            return tree;
          },
        },
      }),
      /symbolic-link ancestor/i,
    );
    assert.equal(reads, 0);
    assert.equal(await readFile(sentinel, "utf8"), "outside root remains unchanged");
    await assert.rejects(lstat(path.join(outsideProject, ".agents")), { code: "ENOENT" });
    await assert.rejects(lstat(path.join(outsideProject, ".claude")), { code: "ENOENT" });
  } finally {
    await rm(projectContainer, { recursive: true, force: true });
    await rm(outsideRoot, { recursive: true, force: true });
  }
});

test("rejects Windows-invalid Skill names and tree segments before writing", async () => {
  for (const invalidName of ["CON", "demo:stream", "demo.", "demo "]) {
    const projectRoot = await makeProject();
    let read = false;
    try {
      const invalidSelection = { ...selection, path: `portable/${invalidName}` };
      await assert.rejects(
        installProjectSkill({ selection: invalidSelection, source, portableV1: true }, {
          projectRoot,
          sourceAccess: {
            async readSkillTree() {
              read = true;
              return [{ ...tree[0], path: `portable/${invalidName}/SKILL.md` }];
            },
          },
        }),
        /safe Skill directory name/i,
      );
      assert.equal(read, false);
      await assert.rejects(lstat(path.join(projectRoot, ".agents")), { code: "ENOENT" });
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  }

  const projectRoot = await makeProject();
  try {
    await assert.rejects(
      installProjectSkill({ selection, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor([
          { ...tree[0] },
          { ...tree[1], path: "portable/demo/unsafe:stream.bin" },
          { ...tree[1], path: "portable/demo/agents/../outside.bin" },
        ]),
      }),
      /unsafe or duplicate file path/i,
    );
    await assert.rejects(lstat(path.join(projectRoot, ".agents")), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("retains the other portable V1 directory exclusions", async () => {
  for (const excludedDirectory of [".claude", ".codex", ".opencode", ".pi", "extensions", "plugins", "mcp"]) {
    const projectRoot = await makeProject();
    try {
      await assert.rejects(
        installProjectSkill({
          selection,
          source,
          portableV1: true,
          previewTree: [
            tree[0]!,
            { ...tree[1]!, path: `portable/demo/${excludedDirectory}/config.json` },
          ],
        }, { projectRoot, sourceAccess: accessFor() }),
        /excluded by the portable V1 format rules/i,
      );
      await assert.rejects(lstat(path.join(projectRoot, ".agents")), { code: "ENOENT" });
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  }
});

test("never overwrites an existing canonical target", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "keep me");
    await assert.rejects(
      installProjectSkill({ selection, source, portableV1: true }, { projectRoot, sourceAccess: accessFor() }),
      /already exists.*--overwrite --yes replaces.*backup.*no path was changed/i,
    );
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "keep me");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("refuses a canonical target that appears after the adoption check", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  let canonicalReads = 0;
  const fileSystem = adoptionFileSystem({
    lstat: async (candidate) => {
      // The ancestor check and the adoption read both see a missing target; only the later existence check sees it.
      if (candidate === existing && canonicalReads++ < 2) {
        throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
      }
      return lstat(candidate);
    },
  });
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "appeared");
    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi"] }, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem,
      }),
      /target already exists.*--overwrite --yes.*backup.*no path was changed/i,
    );
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "appeared");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("classifies a real target collision without writing or rereading the mutable Source", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  let sourceReads = 0;
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned");
    const inspection = await inspectProjectSkillInstallation({
      selection,
      source,
      portableV1: true,
      previewTree: tree,
    }, {
      projectRoot,
      sourceAccess: {
        async readSkillTree() {
          sourceReads += 1;
          return tree;
        },
      },
    });

    assert.equal(sourceReads, 0);
    assert.equal(inspection.targetPath, existing);
    assert.deepEqual(inspection.collision, { path: existing, reason: "content-mismatch" });
    assert.equal(inspection.locations[0]?.status, "collision");
    assert.equal(inspection.locations[1]?.status, "missing");
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "locally owned");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("native Windows overwrite exposes a junction and transaction rollback restores the original", { skip: process.platform !== "win32" }, async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const request = {
    selection: { ...selection, hosts: ["pi", "claude"] as const },
    source,
    previewTree: tree,
    portableV1: true,
    overwrite: true,
  };
  const options = { projectRoot, sourceAccess: accessFor() };
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned", "utf8");
    const inspection = await inspectProjectSkillInstallation(request, options);
    assert.equal(inspection.locations.find((location) => location.path === claudePath)?.status, "missing");
    assert.equal(inspection.collision?.reason, "content-mismatch");

    const transaction = await installProjectSkillTransaction({ ...request, inspection }, options);
    const [backupPath] = transaction.result.backupPaths;
    assert.ok(backupPath);
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "SKILL");
    assert.deepEqual(await readFile(path.join(existing, "assets", "data.bin")), Buffer.from([0x00, 0xff, 0x80]));
    assert.equal(await readFile(path.join(backupPath, "SKILL.md"), "utf8"), "locally owned");
    const aliasInfo = await lstat(claudePath);
    assert.equal(aliasInfo.isSymbolicLink(), true);
    const target = await readlink(claudePath);
    assert.equal(path.isAbsolute(target), true);
    assert.equal(path.resolve(path.dirname(claudePath), target), existing);

    await transaction.rollback();
    await assert.rejects(lstat(claudePath), { code: "ENOENT" });
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "locally owned");
    await assert.rejects(lstat(backupPath), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("overwrites one untracked real directory with a retained exact backup", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned");
    await chmod(path.join(existing, "SKILL.md"), 0o755);
    const result = await installProjectSkill({
      selection: { ...selection, hosts: ["pi"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
      resolvedVersion: { kind: "builtin-package", version: "0.1.0" },
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(result.backupPaths.length, 1);
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "SKILL");
    assert.equal(await readFile(path.join(result.backupPaths[0]!, "SKILL.md"), "utf8"), "locally owned");
    if (process.platform !== "win32") { // Windows has no POSIX mode bits
      assert.equal((await lstat(path.join(result.backupPaths[0]!, "SKILL.md"))).mode & 0o111, 0o111);
    }
    assert.equal(await readFile(path.join(existing, "assets", "data.bin")).then((value) => value[1]), 0xff);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

async function retainedBackups(directory: string): Promise<readonly string[]> {
  return (await readdir(directory))
    .filter((name) => name.startsWith(".agent-depot-backup-"))
    .map((name) => path.join(directory, name));
}

test("replaces a different Claude directory beside an identical canonical tree with one backup", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    await mkdir(claudePath, { recursive: true });
    await writeFile(path.join(claudePath, "SKILL.md"), "claude owned");
    const canonicalBefore = await lstat(canonicalPath);

    const result = await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(result.canonicalPath, canonicalPath);
    assert.equal(result.claudePath, claudePath);
    assert.equal((await lstat(canonicalPath)).ino, canonicalBefore.ino);
    assert.deepEqual(await readdir(path.join(projectRoot, ".agents", "skills")), ["demo"]);
    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.equal(path.resolve(path.dirname(claudePath), await readlink(claudePath)), canonicalPath);
    const backups = await retainedBackups(path.dirname(claudePath));
    assert.equal(backups.length, 1);
    assert.equal(await readFile(path.join(backups[0]!, "SKILL.md"), "utf8"), "claude owned");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("keeps a Claude directory link that points to the replaced canonical Skill", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await mkdir(canonicalPath, { recursive: true });
    await writeFile(path.join(canonicalPath, "SKILL.md"), "locally owned");
    try {
      await mkdir(path.dirname(claudePath), { recursive: true });
      await directoryLink(path.relative(path.dirname(claudePath), canonicalPath), claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    const backups = await retainedBackups(path.dirname(canonicalPath));
    assert.equal(backups.length, 1);
    assert.equal(await readFile(path.join(backups[0]!, "SKILL.md"), "utf8"), "locally owned");
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.equal(path.resolve(path.dirname(claudePath), await readlink(claudePath)), canonicalPath);
    assert.deepEqual(await readdir(path.dirname(claudePath)), ["demo"]);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("replaces a different canonical tree and an identical Claude directory with one backup each", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await mkdir(canonicalPath, { recursive: true });
    await writeFile(path.join(canonicalPath, "SKILL.md"), "locally owned");
    await writeDemoTree(claudePath);

    const result = await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(result.canonicalPath, canonicalPath);
    assert.equal(result.claudePath, claudePath);
    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    const canonicalBackups = await retainedBackups(path.dirname(canonicalPath));
    assert.equal(canonicalBackups.length, 1);
    assert.equal(await readFile(path.join(canonicalBackups[0]!, "SKILL.md"), "utf8"), "locally owned");
    const claudeBackups = await retainedBackups(path.dirname(claudePath));
    assert.equal(claudeBackups.length, 1);
    assert.equal(await readFile(path.join(claudeBackups[0]!, "SKILL.md"), "utf8"), "SKILL");
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.equal(path.resolve(path.dirname(claudePath), await readlink(claudePath)), canonicalPath);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("replaces a Claude directory link that points elsewhere without retaining a backup", async (t) => {
  const projectRoot = await makeProject();
  const unrelatedRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await mkdir(canonicalPath, { recursive: true });
    await writeFile(path.join(canonicalPath, "SKILL.md"), "locally owned");
    await writeFile(path.join(unrelatedRoot, "SKILL.md"), "unrelated skill");
    try {
      await mkdir(path.dirname(claudePath), { recursive: true });
      await directoryLink(unrelatedRoot, claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    assert.equal((await retainedBackups(path.dirname(canonicalPath))).length, 1);
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.equal(path.resolve(path.dirname(claudePath), await readlink(claudePath)), canonicalPath);
    assert.deepEqual(await readdir(path.dirname(claudePath)), ["demo"]);
    assert.equal(await readFile(path.join(unrelatedRoot, "SKILL.md"), "utf8"), "unrelated skill");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
    await rm(unrelatedRoot, { recursive: true, force: true });
  }
});

test("restores a replaced Claude directory link when the managed link is not created", async (t) => {
  const projectRoot = await makeProject();
  const unrelatedRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const originalLinkText = `${unrelatedRoot}${path.sep}.`;
  try {
    await writeDemoTree(canonicalPath);
    await writeFile(path.join(unrelatedRoot, "SKILL.md"), "unrelated skill");
    try {
      await mkdir(path.dirname(claudePath), { recursive: true });
      await symlink(originalLinkText, claudePath, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }
    let links = 0;
    const fileSystem = adoptionFileSystem({
      symlink: async (target: string, candidate: string, type: "dir" | "junction") => {
        links += 1;
        if (links === 1) throw new Error("managed link creation failed");
        await symlink(target, candidate, type);
      },
    });

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
        overwrite: true,
      }, { projectRoot, sourceAccess: accessFor(), fileSystem }),
      (error: Error) => /managed link creation failed/i.test(error.message) && !/rollback was incomplete/i.test(error.message),
    );

    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.equal(path.resolve(path.dirname(claudePath), await readlink(claudePath)), unrelatedRoot);
    // The rollback recreates the user's exact link text, not a normalized target.
    if (process.platform !== "win32") assert.equal(await readlink(claudePath), originalLinkText);
    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
    await rm(unrelatedRoot, { recursive: true, force: true });
  }
});

test("does not keep a Claude link that only lexically resolves to the canonical path", { skip: process.platform === "win32" }, async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const originalLinkText = `${path.dirname(canonicalPath)}${path.sep}missing${path.sep}..${path.sep}demo`;
  try {
    await mkdir(canonicalPath, { recursive: true });
    await writeFile(path.join(canonicalPath, "SKILL.md"), "locally owned");
    try {
      await mkdir(path.dirname(claudePath), { recursive: true });
      // A Windows junction normalizes this traversal, so the case is POSIX-only.
      await symlink(originalLinkText, claudePath, "dir");
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }
    // The link text normalizes to the canonical path, but the missing directory
    // makes it dangling, so it does not resolve to the canonical Skill.
    await assert.rejects(realpath(claudePath));

    await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    assert.equal(await realpath(claudePath), await realpath(canonicalPath));
    assert.deepEqual(await retainedBackups(path.dirname(claudePath)), []);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("restores a replaced relative directory symlink with its original text", { skip: process.platform !== "win32" }, async (t) => {
  const projectRoot = await makeProject();
  const unrelatedRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const originalLinkText = path.relative(path.dirname(claudePath), unrelatedRoot);
  try {
    await writeDemoTree(canonicalPath);
    await writeFile(path.join(unrelatedRoot, "SKILL.md"), "unrelated skill");
    try {
      await mkdir(path.dirname(claudePath), { recursive: true });
      await symlink(originalLinkText, claudePath, "dir");
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("directory symlinks need Windows Developer Mode or elevation (EPERM)");
        return;
      }
      throw error;
    }
    let links = 0;
    const fileSystem = adoptionFileSystem({
      symlink: async (target: string, candidate: string, type: "dir" | "junction") => {
        links += 1;
        if (links === 1) throw new Error("managed link creation failed");
        await symlink(target, candidate, type);
      },
    });

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
        overwrite: true,
      }, { projectRoot, sourceAccess: accessFor(), fileSystem }),
      /managed link creation failed/i,
    );

    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.equal(await readlink(claudePath), originalLinkText);
    assert.equal(await realpath(claudePath), await realpath(unrelatedRoot));
    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
    await rm(unrelatedRoot, { recursive: true, force: true });
  }
});

test("replaces a Claude link whose own target traverses a symlinked alias", { skip: process.platform === "win32" }, async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const aliasPath = path.join(projectRoot, "alias");
  const aliasTraversal = `${projectRoot}${path.sep}alias${path.sep}..`;
  try {
    await mkdir(path.join(canonicalPath, "legacy"), { recursive: true });
    await writeFile(path.join(canonicalPath, "SKILL.md"), "locally owned");
    await writeFile(path.join(canonicalPath, "legacy", "SKILL.md"), "old tree legacy");
    try {
      await directoryLink(path.join(canonicalPath, "legacy"), aliasPath);
      await mkdir(path.dirname(claudePath), { recursive: true });
      // The raw text is not canonical, but it resolves there while `legacy`
      // exists; after the overwrite moves the old tree it no longer does.
      await symlink(aliasTraversal, claudePath, "dir");
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("directory symlinks are unavailable in this environment");
        return;
      }
      throw error;
    }
    assert.equal(await realpath(claudePath), await realpath(canonicalPath));

    await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    assert.equal(await realpath(claudePath), await realpath(canonicalPath));
    assert.notEqual(await readlink(claudePath), aliasTraversal);
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("replaces a Claude link whose own target traverses a real canonical directory", { skip: process.platform === "win32" }, async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const traversalText = `${canonicalPath}${path.sep}legacy${path.sep}..`;
  try {
    await mkdir(path.join(canonicalPath, "legacy"), { recursive: true });
    await writeFile(path.join(canonicalPath, "SKILL.md"), "locally owned");
    await writeFile(path.join(canonicalPath, "legacy", "SKILL.md"), "old tree legacy");
    try {
      await mkdir(path.dirname(claudePath), { recursive: true });
      // The traversal resolves to the canonical directory while `legacy`
      // exists; after the overwrite moves that directory it no longer does.
      await symlink(traversalText, claudePath, "dir");
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("directory symlinks are unavailable in this environment");
        return;
      }
      throw error;
    }
    assert.equal(await realpath(claudePath), await realpath(canonicalPath));

    await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.notEqual(await readlink(claudePath), traversalText);
    assert.equal(await realpath(claudePath), await realpath(canonicalPath));
    assert.deepEqual(await retainedBackups(path.dirname(claudePath)), []);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("keeps a direct managed link to the canonical leaf that the install creates", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await mkdir(path.dirname(claudePath), { recursive: true });
    await assert.rejects(lstat(path.join(projectRoot, ".agents")), { code: "ENOENT" });
    try {
      await directoryLink(path.relative(path.dirname(claudePath), canonicalPath), claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("directory links are unavailable in this environment");
        return;
      }
      throw error;
    }
    const managedText = await readlink(claudePath);
    await assert.rejects(realpath(claudePath));
    const fileSystem = adoptionFileSystem({
      symlink: async () => { throw new Error("recreated a direct managed link that should be kept"); },
      unlink: async () => { throw new Error("removed a direct managed link that should be kept"); },
    });

    await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor(), fileSystem });

    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    assert.equal(await readlink(claudePath), managedText);
    assert.equal(await realpath(claudePath), await realpath(canonicalPath));
    assert.deepEqual(await retainedBackups(path.dirname(claudePath)), []);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("does not classify an indirect Claude alias as the managed link", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const aliasPath = path.join(projectRoot, "canonical-alias");
  try {
    await writeDemoTree(canonicalPath);
    try {
      await directoryLink(canonicalPath, aliasPath);
      await mkdir(path.dirname(claudePath), { recursive: true });
      await directoryLink(path.relative(path.dirname(claudePath), aliasPath), claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("directory links are unavailable in this environment");
        return;
      }
      throw error;
    }

    const inspection = await inspectProjectSkillInstallation({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
    }, { projectRoot, sourceAccess: accessFor() });
    const claudeLocation = inspection.locations.find((location) => location.path === claudePath);
    assert.equal(claudeLocation?.status, "collision");
    assert.equal(claudeLocation?.collision?.reason, "symbolic-link");
    assert.equal(claudeLocation?.linkResolvesToCanonical, undefined);
    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor() }),
      /does not point to the existing canonical Skill/i,
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

/**
 * Models an NTFS volume on this host for a spelling fixture: `spelledPath` is a
 * real tree that stands in for the canonical one, and the resolver reports the
 * canonical directory for that spelling, as NTFS does for a case or 8.3
 * difference that names the same directory. It stands in only where the host
 * cannot express that spelling, which is a case-sensitive Linux host for a case
 * or 8.3 variant; a win32 fixture resolves through the native filesystem.
 */
function windowsSpellingVolume(
  canonicalPath: string,
  spelledPath: string,
  overrides: Partial<ProjectInstallationFileSystem> = {},
): ProjectInstallationFileSystem {
  return adoptionFileSystem({
    // Resolve the canonical path too: the temporary root may itself be an 8.3 short name.
    realpath: async (candidate: string) => realpath(candidate === spelledPath ? canonicalPath : candidate),
    ...overrides,
  });
}

test("keeps a managed Claude link whose win32 target differs only by case", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const spelledPath = path.join(projectRoot, ".agents", "skills", "DEMO");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    // A case-insensitive volume holds one directory for both spellings; a
    // case-sensitive host needs a real entry so the link reaches a Skill.
    if (process.platform !== "win32") await writeDemoTree(spelledPath);
    await mkdir(path.dirname(claudePath), { recursive: true });
    await directoryLink(spelledPath, claudePath);
    const storedText = await readlink(claudePath);
    assert.notEqual(storedText, canonicalPath);
    const mustNotRecreate = {
      symlink: async () => { throw new Error("recreated a managed link that should be kept"); },
    };
    // A native case-insensitive volume resolves the different spelling to the
    // canonical directory itself; a case-sensitive host answers as that volume
    // would through the injected resolver.
    const fileSystem = process.platform === "win32"
      ? adoptionFileSystem(mustNotRecreate)
      : windowsSpellingVolume(canonicalPath, spelledPath, mustNotRecreate);

    const result = await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
    }, { projectRoot, sourceAccess: accessFor(), fileSystem, platform: "win32" });

    assert.equal(result.adopted, true);
    assert.deepEqual(result.adoptedPaths, [canonicalPath, claudePath]);
    assert.equal(await readlink(claudePath), storedText);
    assert.equal(await readFile(path.join(claudePath, "SKILL.md"), "utf8"), "SKILL");
    assert.deepEqual(await retainedBackups(path.dirname(claudePath)), []);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("keeps a managed Claude link whose win32 target differs only in separator style", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    await mkdir(path.dirname(claudePath), { recursive: true });
    // Windows accepts a repeated separator between path components, but junction
    // creation resolves the target through GetFullPathNameW and would erase the
    // difference; a directory symlink stores the target text verbatim.
    try {
      await symlink(canonicalPath.split(path.sep).join(`${path.sep}${path.sep}`), claudePath, "dir");
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("directory symlinks need Windows Developer Mode or elevation (EPERM)");
        return;
      }
      throw error;
    }
    const storedText = await readlink(claudePath);
    if (storedText === canonicalPath) {
      t.skip("this volume normalizes the stored symlink text, so no separator-only spelling exists");
      return;
    }
    const fileSystem = adoptionFileSystem({
      symlink: async () => { throw new Error("recreated a managed link that should be kept"); },
    });

    const result = await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
    }, { projectRoot, sourceAccess: accessFor(), fileSystem, platform: "win32" });

    assert.equal(result.adopted, true);
    assert.deepEqual(result.adoptedPaths, [canonicalPath, claudePath]);
    assert.equal(await readlink(claudePath), storedText);
    assert.equal(await readFile(path.join(claudePath, "SKILL.md"), "utf8"), "SKILL");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("refuses a Claude link that reaches the canonical Skill through a sibling alias on win32", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const aliasPath = path.join(path.dirname(canonicalPath), "demo-spelled");
  try {
    await writeDemoTree(canonicalPath);
    try {
      await directoryLink(canonicalPath, aliasPath);
      await mkdir(path.dirname(claudePath), { recursive: true });
      await directoryLink(aliasPath, claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("directory links are unavailable in this environment");
        return;
      }
      throw error;
    }
    const storedText = await readlink(claudePath);

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor(), platform: "win32" }),
      /does not point to the existing canonical Skill/i,
    );
    assert.equal(await readlink(claudePath), storedText);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("refuses a Claude link that enters the canonical parent through an alias on win32", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const parentAliasPath = path.join(projectRoot, "skills-alias");
  try {
    await writeDemoTree(canonicalPath);
    try {
      await directoryLink(path.dirname(canonicalPath), parentAliasPath);
      await mkdir(path.dirname(claudePath), { recursive: true });
      await directoryLink(path.join(parentAliasPath, "demo"), claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("directory links are unavailable in this environment");
        return;
      }
      throw error;
    }
    const storedText = await readlink(claudePath);

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor(), platform: "win32" }),
      /does not point to the existing canonical Skill/i,
    );
    assert.equal(await readlink(claudePath), storedText);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("refuses a Claude link that reaches the canonical Skill through a case-only sibling link", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const siblingPath = path.join(projectRoot, ".agents", "skills", "DEMO");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    try {
      await directoryLink("demo", siblingPath);
      await mkdir(path.dirname(claudePath), { recursive: true });
      await directoryLink(siblingPath, claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES" || error.code === "EEXIST")) {
        t.skip("case-sensitive directory links are unavailable in this environment");
        return;
      }
      throw error;
    }
    const storedText = await readlink(claudePath);

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor(), platform: "win32" }),
      /does not point to the existing canonical Skill/i,
    );
    assert.equal(await readlink(claudePath), storedText);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("refuses a Claude link that enters the canonical parent through a case-only alias", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const parentAliasPath = path.join(projectRoot, ".AGENTS");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    try {
      await directoryLink(".agents", parentAliasPath);
      await mkdir(path.dirname(claudePath), { recursive: true });
      await directoryLink(path.join(parentAliasPath, "skills", "demo"), claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES" || error.code === "EEXIST")) {
        t.skip("case-sensitive directory links are unavailable in this environment");
        return;
      }
      throw error;
    }
    const storedText = await readlink(claudePath);

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor(), platform: "win32" }),
      /does not point to the existing canonical Skill/i,
    );
    assert.equal(await readlink(claudePath), storedText);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("refuses a Claude link whose case-spelled win32 target does not resolve when the canonical Skill exists", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    await mkdir(path.dirname(claudePath), { recursive: true });
    // The name is unrelated to the canonical entry, so ordinary case-insensitive
    // storage has no directory there and the filesystem shows no Skill.
    await directoryLink(path.join(path.dirname(canonicalPath), "ghost"), claudePath);
    const storedText = await readlink(claudePath);

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor(), platform: "win32" }),
      /does not point to the existing canonical Skill/i,
    );
    assert.equal(await readlink(claudePath), storedText);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("refuses a Claude link whose win32 target lookup fails for a reason other than absence", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const spelledPath = path.join(path.dirname(canonicalPath), "DEMO");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const lookupFailure = Object.assign(new Error("lookup denied"), { code: "EACCES" });
  try {
    await writeDemoTree(canonicalPath);
    await mkdir(path.dirname(claudePath), { recursive: true });
    await directoryLink(spelledPath, claudePath);
    const storedText = await readlink(claudePath);
    const fileSystem = adoptionFileSystem({
      realpath: async (candidate: string) => {
        if (candidate === spelledPath) throw lookupFailure;
        return realpath(candidate);
      },
    });

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor(), fileSystem, platform: "win32" }),
      /does not point to the existing canonical Skill/i,
    );
    assert.equal(await readlink(claudePath), storedText);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("keeps a managed Claude link whose win32 target is a spelling-only short name", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  // A real directory beside the canonical one whose name the filesystem resolves
  // to the canonical directory, as an 8.3 short name does on NTFS.
  const spelledPath = path.join(path.dirname(canonicalPath), "DEMO~1");
  try {
    await writeDemoTree(canonicalPath);
    await writeDemoTree(spelledPath);
    await mkdir(path.dirname(claudePath), { recursive: true });
    await directoryLink(spelledPath, claudePath);
    const storedText = await readlink(claudePath);
    const fileSystem = windowsSpellingVolume(canonicalPath, spelledPath, {
      symlink: async () => { throw new Error("recreated a managed link that should be kept"); },
    });

    const result = await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
    }, { projectRoot, sourceAccess: accessFor(), fileSystem, platform: "win32" });

    assert.equal(result.adopted, true);
    assert.deepEqual(result.adoptedPaths, [canonicalPath, claudePath]);
    assert.equal(await readlink(claudePath), storedText);
    assert.equal(await readFile(path.join(claudePath, "SKILL.md"), "utf8"), "SKILL");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("refuses a case-variant Claude link to a distinct directory on case-sensitive win32 storage", { skip: process.platform === "win32" }, async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const variantPath = path.join(projectRoot, ".agents", "skills", "DEMO");
  try {
    await writeDemoTree(canonicalPath);
    await writeDemoTree(variantPath);
    await mkdir(path.dirname(claudePath), { recursive: true });
    await directoryLink(variantPath, claudePath);
    const storedText = await readlink(claudePath);

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor(), platform: "win32" }),
      /does not point to the existing canonical Skill/i,
    );
    assert.equal(await readlink(claudePath), storedText);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("plans a replace-link when a win32 link is kept only by a non-literal target spelling", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  const spelledPath = path.join(path.dirname(canonicalPath), "DEMO~1");
  try {
    await mkdir(canonicalPath, { recursive: true });
    await writeFile(path.join(canonicalPath, "SKILL.md"), "locally owned");
    await writeDemoTree(spelledPath);
    await mkdir(path.dirname(claudePath), { recursive: true });
    await directoryLink(spelledPath, claudePath);
    const storedText = await readlink(claudePath);
    const fileSystem = windowsSpellingVolume(canonicalPath, spelledPath);

    const inspection = await inspectProjectSkillInstallation({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
    }, { projectRoot, sourceAccess: accessFor(), fileSystem, platform: "win32" });
    const claudeLocation = inspection.locations.find((location) => location.path === claudePath);
    assert.equal(claudeLocation?.linkResolvesToCanonical, true);
    assert.deepEqual(
      planProjectSkillOverwrite(inspection, ["pi", "claude"]).actions.map((action) => action.kind),
      ["replace-with-backup", "replace-link"],
    );

    await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor(), fileSystem, platform: "win32" });

    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    assert.notEqual(await readlink(claudePath), storedText);
    assert.equal(await readlink(claudePath), canonicalPath);
    assert.equal(await realpath(claudePath), await realpath(canonicalPath));
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("removes a managed Claude link whose win32 target differs only by case", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const spelledPath = path.join(projectRoot, ".agents", "skills", "DEMO");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    // A case-insensitive volume holds one directory for both spellings; a
    // case-sensitive host needs a real entry so the link reaches a Skill.
    if (process.platform !== "win32") await writeDemoTree(spelledPath);
    await mkdir(path.dirname(claudePath), { recursive: true });
    await directoryLink(spelledPath, claudePath);
    // A native case-insensitive volume resolves the different spelling to the
    // canonical directory itself; a case-sensitive host answers as that volume
    // would through the injected resolver.
    const fileSystem = process.platform === "win32"
      ? adoptionFileSystem()
      : windowsSpellingVolume(canonicalPath, spelledPath);

    const inspection = await inspectProjectSkillRemoval({
      ...selection,
      hosts: ["pi", "claude"],
      installation: { path: ".agents/skills/demo", adopted: false, baseline: skillTreeBaseline(tree) },
    }, { projectRoot, sourceAccess: accessFor(), platform: "win32", fileSystem });

    assert.deepEqual(inspection.paths, [canonicalPath, claudePath]);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("still refuses a foreign Claude link under the injected win32 platform", async () => {
  const projectRoot = await makeProject();
  const unrelatedRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    await writeFile(path.join(unrelatedRoot, "SKILL.md"), "unrelated skill");
    await mkdir(path.dirname(claudePath), { recursive: true });
    await directoryLink(unrelatedRoot, claudePath);
    const storedText = await readlink(claudePath);

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor(), platform: "win32" }),
      /does not point to the existing canonical Skill/i,
    );
    assert.equal(await readlink(claudePath), storedText);
    assert.equal(await readFile(path.join(unrelatedRoot, "SKILL.md"), "utf8"), "unrelated skill");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
    await rm(unrelatedRoot, { recursive: true, force: true });
  }
});

test("does not keep a case-differing Claude link outside Windows", { skip: process.platform === "win32" }, async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const spelledPath = path.join(projectRoot, ".agents", "skills", "DEMO");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    await writeDemoTree(spelledPath);
    await mkdir(path.dirname(claudePath), { recursive: true });
    await directoryLink(spelledPath, claudePath);
    const storedText = await readlink(claudePath);

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
      }, { projectRoot, sourceAccess: accessFor() }),
      /does not point to the existing canonical Skill/i,
    );
    assert.equal(await readlink(claudePath), storedText);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("creates the canonical parent tree when only a Claude directory exists", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await mkdir(claudePath, { recursive: true });
    await writeFile(path.join(claudePath, "SKILL.md"), "claude owned");

    const result = await installProjectSkill({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(result.canonicalPath, canonicalPath);
    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
    assert.deepEqual(await readdir(path.join(projectRoot, ".agents", "skills")), ["demo"]);
    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.equal(path.resolve(path.dirname(claudePath), await readlink(claudePath)), canonicalPath);
    const backups = await retainedBackups(path.dirname(claudePath));
    assert.equal(backups.length, 1);
    assert.equal(await readFile(path.join(backups[0]!, "SKILL.md"), "utf8"), "claude owned");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rolls back a Claude directory replacement that was already moved", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await writeDemoTree(canonicalPath);
    await mkdir(claudePath, { recursive: true });
    await writeFile(path.join(claudePath, "SKILL.md"), "claude owned");

    const transaction = await installProjectSkillTransaction({
      selection: { ...selection, hosts: ["pi", "claude"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal((await lstat(claudePath)).isSymbolicLink(), true);
    assert.equal((await retainedBackups(path.dirname(claudePath))).length, 1);

    await transaction.rollback();

    assert.equal((await lstat(claudePath)).isSymbolicLink(), false);
    assert.equal(await readFile(path.join(claudePath, "SKILL.md"), "utf8"), "claude owned");
    assert.deepEqual(await retainedBackups(path.dirname(claudePath)), []);
    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("restores the first replacement when the second replacement fails", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  let renames = 0;
  const fileSystem = adoptionFileSystem({
    rename: async (from: string, to: string) => {
      renames += 1;
      if (renames === 3) throw new Error("Claude replacement move failed");
      await rename(from, to);
    },
  });
  try {
    await mkdir(canonicalPath, { recursive: true });
    await writeFile(path.join(canonicalPath, "SKILL.md"), "locally owned");
    await writeDemoTree(claudePath);

    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi", "claude"] },
        source,
        previewTree: tree,
        portableV1: true,
        overwrite: true,
      }, { projectRoot, sourceAccess: accessFor(), fileSystem }),
      /Claude replacement move failed/i,
    );

    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "locally owned");
    assert.equal(await readFile(path.join(claudePath, "SKILL.md"), "utf8"), "SKILL");
    assert.equal((await lstat(claudePath)).isSymbolicLink(), false);
    assert.deepEqual(await readdir(path.dirname(canonicalPath)), ["demo"]);
    assert.deepEqual(await readdir(path.dirname(claudePath)), ["demo"]);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rejects an overwrite when the inspected target changes before the atomic move", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  let staged = false;
  const base = {
    lstat,
    mkdir: async (candidate: string) => { await mkdir(candidate); },
    writeFile: async (candidate: string, content: Uint8Array) => {
      await writeFile(candidate, content, { flag: "wx" });
      if (!staged && candidate.includes(".agent-depot-overwrite-")) {
        staged = true;
        await writeFile(path.join(existing, "SKILL.md"), "raced replacement");
      }
    },
    chmod: async (candidate: string, mode: number) => { await chmod(candidate, mode); },
    symlink,
    readlink,
    rm: async (candidate: string) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir,
    rename,
    readdir: async (candidate: string) => readdir(candidate),
    readFile: async (candidate: string) => readFile(candidate),
  } satisfies ProjectInstallationFileSystem;
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned");
    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi"] }, source, previewTree: tree, portableV1: true, overwrite: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: base,
      }),
      /target changed before mutation/i,
    );
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "raced replacement");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("restores the moved tree when the backup changes before staged installation", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  let renames = 0;
  const base = {
    lstat,
    mkdir: async (candidate: string) => { await mkdir(candidate); },
    writeFile: async (candidate: string, content: Uint8Array) => { await writeFile(candidate, content, { flag: "wx" }); },
    chmod,
    symlink,
    readlink,
    rm: async (candidate: string) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir,
    rename: async (from: string, to: string) => {
      renames += 1;
      await rename(from, to);
      if (renames === 1) await writeFile(path.join(to, "SKILL.md"), "raced backup");
    },
    readdir: async (candidate: string) => readdir(candidate),
    readFile: async (candidate: string) => readFile(candidate),
  } satisfies ProjectInstallationFileSystem;
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned");
    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi"] }, source, previewTree: tree, portableV1: true, overwrite: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: base,
      }),
      /retained backup.*differs from the preview receipt/i,
    );
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "raced backup");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("fails closed when rollback backup content changes", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned");
    const transaction = await installProjectSkillTransaction({
      selection: { ...selection, hosts: ["pi"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });
    await writeFile(path.join(transaction.result.backupPaths[0]!, "SKILL.md"), "concurrent backup mutation");

    await assert.rejects(transaction.rollback(), /Rollback was incomplete.*retained backup.*differs/i);
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "SKILL");
    assert.equal(await readFile(path.join(transaction.result.backupPaths[0]!, "SKILL.md"), "utf8"), "concurrent backup mutation");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("preserves a concurrently modified replacement during rollback", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned");
    const transaction = await installProjectSkillTransaction({
      selection: { ...selection, hosts: ["pi"] },
      source,
      previewTree: tree,
      portableV1: true,
      overwrite: true,
    }, { projectRoot, sourceAccess: accessFor() });
    await writeFile(path.join(existing, "SKILL.md"), "concurrent replacement mutation");

    await assert.rejects(transaction.rollback(), /Rollback was incomplete.*concurrently modified Skill/i);
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "concurrent replacement mutation");
    assert.equal(await readFile(path.join(transaction.result.backupPaths[0]!, "SKILL.md"), "utf8"), "locally owned");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("binds an overwrite to the inspected destination receipt", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned");
    const inspection = await inspectProjectSkillInstallation({
      selection: { ...selection, hosts: ["pi"] },
      source,
      previewTree: tree,
      portableV1: true,
    }, { projectRoot, sourceAccess: accessFor() });
    await writeFile(path.join(existing, "SKILL.md"), "changed after preview");
    await assert.rejects(
      installProjectSkill({
        selection: { ...selection, hosts: ["pi"] },
        source,
        previewTree: tree,
        portableV1: true,
        overwrite: true,
        inspection,
      }, { projectRoot, sourceAccess: accessFor() }),
      /target changed before mutation/i,
    );
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "changed after preview");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rolls back an overwrite when the replacement move fails", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  let renames = 0;
  const base = {
    lstat,
    mkdir: async (candidate: string) => { await mkdir(candidate); },
    writeFile: async (candidate: string, content: Uint8Array) => { await writeFile(candidate, content, { flag: "wx" }); },
    chmod,
    symlink,
    readlink,
    rm: async (candidate: string) => {
      if (candidate.includes(".agent-depot-overwrite-")) throw new Error("stage removal denied");
      await rm(candidate, { recursive: true, force: true });
    },
    rmdir,
    rename: async (from: string, to: string) => {
      renames += 1;
      if (renames === 2) throw new Error("replacement move failed");
      await rename(from, to);
    },
    readdir: async (candidate: string) => readdir(candidate),
    readFile: async (candidate: string) => readFile(candidate),
  } satisfies ProjectInstallationFileSystem;
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned");
    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi"] }, source, previewTree: tree, portableV1: true, overwrite: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: base,
      }),
      /replacement move failed.*could not remove staging tree/,
    );
    // A failed stage cleanup does not veto restoring the backup to its original path.
    assert.equal(await readFile(path.join(existing, "SKILL.md"), "utf8"), "locally owned");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("reports an incomplete rollback when restoring the original tree fails", async () => {
  const projectRoot = await makeProject();
  const existing = path.join(projectRoot, ".agents", "skills", "demo");
  let renames = 0;
  const base = {
    lstat,
    mkdir: async (candidate: string) => { await mkdir(candidate); },
    writeFile: async (candidate: string, content: Uint8Array) => { await writeFile(candidate, content, { flag: "wx" }); },
    chmod,
    symlink,
    readlink,
    rm: async (candidate: string) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir,
    rename: async (from: string, to: string) => {
      renames += 1;
      if (renames === 2 || renames === 3) throw new Error("restore denied");
      await rename(from, to);
    },
    readdir: async (candidate: string) => readdir(candidate),
    readFile: async (candidate: string) => readFile(candidate),
  } satisfies ProjectInstallationFileSystem;
  try {
    await mkdir(existing, { recursive: true });
    await writeFile(path.join(existing, "SKILL.md"), "locally owned");
    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi"] }, source, previewTree: tree, portableV1: true, overwrite: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: base,
      }),
      /rollback was incomplete.*restore denied/i,
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rolls back the canonical target when Claude symlink creation fails", async () => {
  const projectRoot = await makeProject();
  const baseFileSystem: ProjectInstallationFileSystem = {
    lstat,
    mkdir: async (candidate) => { await mkdir(candidate); },
    writeFile: async (candidate, content) => { await writeFile(candidate, content, { flag: "wx" }); },
    chmod,
    symlink: async () => { throw new Error("operation not permitted"); },
    readlink,
    rm: async (candidate) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir,
  };
  try {
    await assert.rejects(
      installProjectSkill({ selection, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: baseFileSystem,
      }),
      /Claude Skill directory (?:junction|symlink).*operation not permitted.*no duplicate managed copy.*rolled back/i,
    );
    await assert.rejects(lstat(path.join(projectRoot, ".agents", "skills", "demo")), { code: "ENOENT" });
    await assert.rejects(lstat(path.join(projectRoot, ".claude", "skills", "demo")), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

function recordingLinkFileSystem(links: Array<{ readonly target: string; readonly type: "dir" | "junction" }>): ProjectInstallationFileSystem {
  return {
    lstat,
    mkdir: async (candidate) => { await mkdir(candidate); },
    writeFile: async (candidate, content) => { await writeFile(candidate, content, { flag: "wx" }); },
    chmod,
    symlink: async (target, candidate, type) => {
      links.push({ target, type });
      await directoryLink(target, candidate);
    },
    readlink,
    rm: async (candidate) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir,
  };
}

async function installLinkFailure(platform: NodeJS.Platform): Promise<string> {
  const projectRoot = await makeProject();
  try {
    const error = await installProjectSkill({ selection, source, portableV1: true }, {
      projectRoot,
      sourceAccess: accessFor(),
      platform,
      fileSystem: { ...recordingLinkFileSystem([]), symlink: async () => { throw new Error("denied"); } },
    }).then(() => undefined, (reason: unknown) => reason);
    assert.ok(error instanceof Error, "the install must fail when the link cannot be created");
    return error.message;
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
}

test("the injected platform chooses the Claude directory link type and target form", async () => {
  for (const [platform, expectedType] of [["win32", "junction"], ["linux", "dir"]] as const) {
    const projectRoot = await makeProject();
    const links: Array<{ readonly target: string; readonly type: "dir" | "junction" }> = [];
    try {
      await installProjectSkill({ selection, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: recordingLinkFileSystem(links),
        platform,
      });
      const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
      const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
      assert.equal(links.length, 1);
      assert.equal(links[0]?.type, expectedType);
      assert.equal(links[0]?.target, platform === "win32" ? canonicalPath : path.relative(path.dirname(claudePath), canonicalPath));
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  }
});

test("the win32 install failure names the directory junction, its path and the NTFS next step", async () => {
  assert.match(await installLinkFailure("win32"),
    /^Cannot create the Claude Skill directory junction at ".*[/\\]+\.claude[/\\]+skills[/\\]+demo": denied\. Next step: check that the path is on a local NTFS volume and that the canonical directory exists\. No duplicate managed copy was created; the canonical installation was rolled back\.$/u);
});

test("the linux install failure names the symlink, its path and the symlink-permission next step", async () => {
  assert.match(await installLinkFailure("linux"),
    /^Cannot create the Claude Skill directory symlink at ".*[/\\]+\.claude[/\\]+skills[/\\]+demo": denied\. Next step: check that this process can create directory symlinks in .*[/\\]\.claude[/\\]skills\. No duplicate managed copy was created; the canonical installation was rolled back\.$/u);
});

async function additionalExposureFailure(platform: NodeJS.Platform): Promise<string> {
  const { error } = await adoptionScenario(async (_root, canonicalPath) => {
    await writeDemoTree(canonicalPath);
  }, {
    hosts: ["pi", "claude"],
    confirm: true,
    platform,
    fileSystem: adoptionFileSystem({ symlink: async () => { throw new Error("denied"); } }),
  });
  assert.ok(error instanceof Error, "the additional exposure must fail when the link cannot be created");
  return error.message;
}

test("the win32 additional-exposure failure names the directory junction, its path and the NTFS next step", async () => {
  assert.match(await additionalExposureFailure("win32"),
    /^Cannot create the additional Claude Skill directory junction at ".*": denied\. Next step: check that the path is on a local NTFS volume and that the canonical directory exists\. No duplicate managed copy was created; no existing path was changed\.$/u);
});

test("the linux additional-exposure failure names the symlink, its path and the symlink-permission next step", async () => {
  assert.match(await additionalExposureFailure("linux"),
    /^Cannot create the additional Claude Skill directory symlink at ".*": denied\. Next step: check that this process can create directory symlinks in .*\. No duplicate managed copy was created; no existing path was changed\.$/u);
});

test("does not delete a concurrently replaced file during rollback and reports incomplete cleanup", async () => {
  const projectRoot = await makeProject();
  let writes = 0;
  const baseFileSystem: ProjectInstallationFileSystem = {
    lstat,
    mkdir: async (candidate) => { await mkdir(candidate); },
    writeFile: async (candidate, content) => {
      writes += 1;
      if (writes === 2) throw new Error("injected write failure");
      await writeFile(candidate, content, { flag: "wx" });
    },
    chmod: async (candidate, mode) => {
      await chmod(candidate, mode);
      if (candidate.endsWith(path.join("demo", "SKILL.md"))) {
        await rm(candidate);
        await writeFile(candidate, "concurrent replacement");
      }
    },
    symlink: async (target, candidate, type) => { await symlink(target, candidate, type); },
    readlink,
    rm: async (candidate) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir,
  };
  try {
    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi"] }, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: baseFileSystem,
      }),
      /injected write failure.*rollback was incomplete.*concurrently replaced/i,
    );
    assert.equal(await readFile(path.join(projectRoot, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "concurrent replacement");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("detects a replaced file during rollback even when the inode is reused", async () => {
  const projectRoot = await makeProject();
  let writes = 0;
  let replaced = false;
  const baseFileSystem: ProjectInstallationFileSystem = {
    // Same dev/ino as the created file, but a different size: models an
    // ext4-style inode reuse without depending on the host filesystem.
    lstat: async (candidate) => {
      const information = await lstat(candidate);
      if (replaced && candidate.endsWith(path.join("demo", "SKILL.md"))) {
        return Object.assign(Object.create(Object.getPrototypeOf(information)), information, { size: information.size + 7 });
      }
      return information;
    },
    mkdir: async (candidate) => { await mkdir(candidate); },
    writeFile: async (candidate, content) => {
      writes += 1;
      if (writes === 2) throw new Error("injected write failure");
      await writeFile(candidate, content, { flag: "wx" });
    },
    chmod: async (candidate, mode) => {
      await chmod(candidate, mode);
      if (candidate.endsWith(path.join("demo", "SKILL.md"))) replaced = true;
    },
    symlink: async (target, candidate, type) => { await symlink(target, candidate, type); },
    readlink,
    rm: async (candidate) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir,
  };
  try {
    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi"] }, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: baseFileSystem,
      }),
      /injected write failure.*rollback was incomplete.*concurrently replaced/i,
    );
    await lstat(path.join(projectRoot, ".agents", "skills", "demo", "SKILL.md"));
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("surfaces cleanup failures instead of hiding them", async () => {
  const projectRoot = await makeProject();
  let writes = 0;
  const baseFileSystem: ProjectInstallationFileSystem = {
    lstat,
    mkdir: async (candidate) => { await mkdir(candidate); },
    writeFile: async (candidate, content) => {
      writes += 1;
      if (writes === 2) throw new Error("injected write failure");
      await writeFile(candidate, content, { flag: "wx" });
    },
    chmod,
    symlink: async (target, candidate, type) => { await symlink(target, candidate, type); },
    readlink,
    rm: async (candidate) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir: async (candidate) => {
      if (candidate.endsWith(path.join("skills", "demo"))) throw new Error("cleanup denied");
      await rmdir(candidate);
    },
  };
  try {
    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi"] }, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: baseFileSystem,
      }),
      /injected write failure.*rollback was incomplete.*cleanup denied/i,
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rolls back a partially written target after an injected file failure", async () => {
  const projectRoot = await makeProject();
  let writes = 0;
  const baseFileSystem: ProjectInstallationFileSystem = {
    lstat,
    mkdir: async (candidate) => { await mkdir(candidate); },
    writeFile: async (candidate, content) => {
      writes += 1;
      if (writes === 2) throw new Error("injected write failure");
      await writeFile(candidate, content, { flag: "wx" });
    },
    chmod,
    symlink: async (target, candidate, type) => { await symlink(target, candidate, type); },
    readlink,
    rm: async (candidate) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir,
  };
  try {
    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["pi"] }, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor(),
        fileSystem: baseFileSystem,
      }),
      /injected write failure/,
    );
    await assert.rejects(lstat(path.join(projectRoot, ".agents", "skills", "demo")), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("refuses a symlink collision during read-only inspection", async (t) => {
  const projectRoot = await makeProject();
  const outsideRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  try {
    try {
      await mkdir(path.dirname(canonicalPath), { recursive: true });
      await directoryLink(outsideRoot, canonicalPath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    const inspection = await inspectProjectSkillInstallation({ selection, source, portableV1: true, previewTree: tree }, {
      projectRoot,
      sourceAccess: accessFor(),
    });
    assert.equal(inspection.targetPath, canonicalPath);
    assert.deepEqual(inspection.collision, { path: canonicalPath, reason: "symbolic-link" });
    await assert.rejects(lstat(path.join(outsideRoot, "SKILL.md")), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
    await rm(outsideRoot, { recursive: true, force: true });
  }
});

test("adopts an identical canonical Skill in place without writing it", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  try {
    await mkdir(canonicalPath, { recursive: true });
    await mkdir(path.join(canonicalPath, "assets"));
    await mkdir(path.join(canonicalPath, "scripts"));
    await writeFile(path.join(canonicalPath, "SKILL.md"), Buffer.from(tree[0]!.content));
    await writeFile(path.join(canonicalPath, "assets", "data.bin"), Buffer.from(tree[1]!.content));
    await writeFile(path.join(canonicalPath, "scripts", "run.sh"), Buffer.from(tree[2]!.content));
    const before = await lstat(canonicalPath);

    const result = await installProjectSkill({
      selection: { ...selection, hosts: ["pi"] },
      source,
      portableV1: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(result.adopted, true);
    assert.deepEqual(result.adoptedPaths, [canonicalPath]);
    assert.equal((await lstat(canonicalPath)).ino, before.ino);
    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("adopts an identical noncanonical Claude directory in place", async () => {
  const projectRoot = await makeProject();
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    await mkdir(claudePath, { recursive: true });
    await mkdir(path.join(claudePath, "assets"));
    await mkdir(path.join(claudePath, "scripts"));
    await writeFile(path.join(claudePath, "SKILL.md"), Buffer.from(tree[0]!.content));
    await writeFile(path.join(claudePath, "assets", "data.bin"), Buffer.from(tree[1]!.content));
    await writeFile(path.join(claudePath, "scripts", "run.sh"), Buffer.from(tree[2]!.content));

    const result = await installProjectSkill({
      selection: { ...selection, hosts: ["claude"] },
      source,
      portableV1: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(result.adopted, true);
    assert.equal(result.canonicalPath, claudePath);
    assert.deepEqual(result.adoptedPaths, [claudePath]);
    assert.equal((await lstat(claudePath)).isSymbolicLink(), false);
    await assert.rejects(lstat(path.join(projectRoot, ".agents")), { code: "ENOENT" });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("adopts a canonical Skill and its Claude symlink on a repeat installation", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    try {
      await mkdir(canonicalPath, { recursive: true });
      for (const file of tree) {
        const relativePath = file.path.slice("portable/demo/".length);
        const destination = path.join(canonicalPath, ...relativePath.split("/"));
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, Buffer.from(file.content));
      }
      await mkdir(path.dirname(claudePath), { recursive: true });
      await directoryLink(path.relative(path.dirname(claudePath), canonicalPath), claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    const result = await installProjectSkill({ selection, source, portableV1: true }, {
      projectRoot,
      sourceAccess: accessFor(),
    });

    assert.equal(result.adopted, true);
    assert.equal(result.canonicalPath, canonicalPath);
    assert.equal(result.claudePath, claudePath);
    assert.deepEqual(result.adoptedPaths, [canonicalPath, claudePath]);
    assert.equal(path.resolve(path.dirname(claudePath), await readlink(claudePath)), canonicalPath);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rejects an unrelated Claude Skill symlink during adoption", async (t) => {
  const projectRoot = await makeProject();
  const unrelatedTarget = await makeProject();
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    try {
      await mkdir(path.dirname(claudePath), { recursive: true });
      await directoryLink(unrelatedTarget, claudePath);
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    await assert.rejects(
      installProjectSkill({ selection: { ...selection, hosts: ["claude"] }, source, portableV1: true }, {
        projectRoot,
        sourceAccess: accessFor(),
      }),
      /does not point to the existing canonical Skill/i,
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
    await rm(unrelatedTarget, { recursive: true, force: true });
  }
});

test("adds a missing Claude exposure only with separate explicit confirmation", async (t) => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  const claudePath = path.join(projectRoot, ".claude", "skills", "demo");
  try {
    try {
      await mkdir(canonicalPath, { recursive: true });
      for (const file of tree) {
        const relativePath = file.path.slice("portable/demo/".length);
        const destination = path.join(canonicalPath, ...relativePath.split("/"));
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, Buffer.from(file.content));
      }
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }

    const result = await installProjectSkill({
      selection,
      source,
      portableV1: true,
      confirmAdditionalHostExposure: true,
    }, { projectRoot, sourceAccess: accessFor() });

    assert.equal(result.adopted, true);
    assert.deepEqual(result.adoptedPaths, [canonicalPath, claudePath]);
    assert.equal(path.resolve(path.dirname(claudePath), await readlink(claudePath)), canonicalPath);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("does not add missing Claude exposure during adoption", async () => {
  const projectRoot = await makeProject();
  const canonicalPath = path.join(projectRoot, ".agents", "skills", "demo");
  try {
    await mkdir(canonicalPath, { recursive: true });
    for (const file of tree) {
      const relativePath = file.path.slice("portable/demo/".length);
      const destination = path.join(canonicalPath, ...relativePath.split("/"));
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, Buffer.from(file.content));
    }

    await assert.rejects(
      installProjectSkill({ selection, source, portableV1: true }, { projectRoot, sourceAccess: accessFor() }),
      /missing Claude exposure.*explicit confirmation.*will not create/i,
    );
    await assert.rejects(lstat(path.join(projectRoot, ".claude")), { code: "ENOENT" });
    assert.equal(await readFile(path.join(canonicalPath, "SKILL.md"), "utf8"), "SKILL");
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

async function writeDemoTree(root: string): Promise<void> {
  for (const file of tree) {
    const destination = path.join(root, ...file.path.slice("portable/demo/".length).split("/"));
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, Buffer.from(file.content));
  }
}

function adoptionFileSystem(overrides: Partial<ProjectInstallationFileSystem> = {}): ProjectInstallationFileSystem {
  return {
    lstat,
    mkdir: async (candidate: string) => { await mkdir(candidate); },
    writeFile: async (candidate: string, content: Uint8Array) => { await writeFile(candidate, content, { flag: "wx" }); },
    chmod: async (candidate: string, mode: number) => { await chmod(candidate, mode); },
    symlink,
    readlink,
    realpath,
    rm: async (candidate: string) => { await rm(candidate, { recursive: true, force: true }); },
    rmdir,
    rename,
    readdir: async (candidate: string) => readdir(candidate),
    readFile: async (candidate: string) => readFile(candidate),
    ...overrides,
  };
}

async function adoptionScenario(
  prepare: (projectRoot: string, canonicalPath: string, claudePath: string) => Promise<void>,
  options: { hosts?: ProjectSkillSelection["hosts"]; confirm?: boolean; fileSystem?: ProjectInstallationFileSystem; platform?: NodeJS.Platform } = {},
): Promise<{ error: Error | undefined; projectRoot: string }> {
  const projectRoot = await makeProject();
  try {
    await prepare(projectRoot, path.join(projectRoot, ".agents", "skills", "demo"), path.join(projectRoot, ".claude", "skills", "demo"));
    try {
      await installProjectSkill({
        selection: { ...selection, hosts: options.hosts ?? ["pi"] },
        source,
        portableV1: true,
        ...(options.confirm === true ? { confirmAdditionalHostExposure: true } : {}),
      }, { projectRoot, sourceAccess: accessFor(), fileSystem: options.fileSystem ?? adoptionFileSystem(), platform: options.platform });
      return { error: undefined, projectRoot };
    } catch (error) {
      return { error: error as Error, projectRoot };
    }
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
}

test("adoption refuses an existing Skill with different content", async () => {
  const { error } = await adoptionScenario(async (_root, canonicalPath) => {
    await writeDemoTree(canonicalPath);
    await writeFile(path.join(canonicalPath, "SKILL.md"), "locally edited");
  });
  assert.match(error?.message ?? "", /already exists at .* with different content \(.*\); a single install with --overwrite --yes replaces every conflicting Skill location.*backup\. No path was changed\.$/u);
});

test("adoption refuses an existing Skill path that is not a directory", async () => {
  const { error } = await adoptionScenario(async (_root, canonicalPath) => {
    await mkdir(path.dirname(canonicalPath), { recursive: true });
    await writeFile(canonicalPath, "not a directory");
  });
  assert.match(error?.message ?? "", /the existing Skill path .* is not a directory; --overwrite --yes replaces only a real Skill directory.*No path was changed\.$/u);
});

test("adoption reports an uninspectable existing Skill and a missing reader adapter", async () => {
  const unreadable = await adoptionScenario(async (_root, canonicalPath) => {
    await writeDemoTree(canonicalPath);
  }, { fileSystem: adoptionFileSystem({ readFile: async () => { throw new Error("boom"); } }) });
  assert.match(unreadable.error?.message ?? "", /Cannot safely inspect existing Skill at .*: .*boom.* No path was changed\.$/u);

  const noReaders = await adoptionScenario(async (_root, canonicalPath) => {
    await writeDemoTree(canonicalPath);
  }, { fileSystem: adoptionFileSystem({ readdir: undefined, readFile: undefined }) });
  assert.match(noReaders.error?.message ?? "", /Cannot safely inspect existing Skill at .*directory reading is unavailable; retry with the standard filesystem adapter\./u);

  const noFileReader = await adoptionScenario(async (_root, canonicalPath) => {
    await writeDemoTree(canonicalPath);
  }, { fileSystem: adoptionFileSystem({ readFile: undefined }) });
  assert.match(noFileReader.error?.message ?? "", /file reading is unavailable; retry with the standard filesystem adapter\./u);
});

test("adoption never moves or copies a Claude-only Skill to another Host location", async () => {
  const withoutConfirmation = await adoptionScenario(async (_root, _canonical, claudePath) => {
    await writeDemoTree(claudePath);
  });
  assert.match(withoutConfirmation.error?.message ?? "", /adding the missing another Host location requires explicit confirmation.*Re-run with --confirm-additional-host and --yes\.$/u);

  const withConfirmation = await adoptionScenario(async (_root, _canonical, claudePath) => {
    await writeDemoTree(claudePath);
  }, { confirm: true });
  assert.match(withConfirmation.error?.message ?? "", /would require moving or copying it; this operation does not move or duplicate adopted Skills, so no path was changed\.$/u);
});

test("adoption reports a failing additional Claude symlink", async () => {
  const { error } = await adoptionScenario(async (_root, canonicalPath) => {
    await writeDemoTree(canonicalPath);
  }, {
    hosts: ["pi", "claude"],
    confirm: true,
    fileSystem: adoptionFileSystem({ symlink: async () => { throw new Error("denied"); } }),
  });
  assert.match(error?.message ?? "", /^Cannot create the additional Claude Skill directory (?:junction|symlink) at .*: denied\..*No duplicate managed copy was created; no existing path was changed\.$/u);
});
