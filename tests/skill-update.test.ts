import assert from "node:assert/strict";
import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, readdir, rename, rm, rmdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { installProjectSkill, type ProjectInstallationFileSystem } from "../src/project-installation.js";
import { ProjectManifestStore, type ProjectSkillSelection, type SourceInstallationMethod } from "../src/project-manifest.js";
import { applySkillUpdate, applyUpdateBatch, previewSkillUpdate } from "../src/skill-update.js";
import { assessUpdateBatch } from "../src/update-batch.js";
import { BUILT_IN_SOURCE, createSourceOperations, type SourceInstallationContext, type SourceOperations } from "../src/sources.js";
import type { SkillTreeFile } from "../src/skill-discovery.js";
import { skillTreeBaseline } from "../src/skill-discovery.js";
import { directoryLink } from "./link-helpers.js";

const oldVersion = { kind: "builtin-package" as const, version: "0.1.0" };
const newVersion = { kind: "builtin-package" as const, version: "0.2.0" };

function tree(name: string, content: string, agentsConfig?: string): readonly SkillTreeFile[] {
  return [
    { path: `portable/${name}/SKILL.md`, content: Buffer.from(content), executable: false },
    ...(agentsConfig === undefined
      ? []
      : [{ path: `portable/${name}/agents/openai.yaml`, content: Buffer.from(agentsConfig), executable: false }]),
  ];
}

function baseSelection(name: string): ProjectSkillSelection {
  return {
    source: { kind: "builtin", id: BUILT_IN_SOURCE.id },
    path: `portable/${name}`,
    version: { policy: "latest" },
    hosts: ["pi"],
  };
}

async function setupSkill(
  root: string,
  name: string,
  content: string,
  methods?: ProjectSkillSelection["methods"],
  agentsConfig?: string,
): Promise<ProjectSkillSelection> {
  const selection = { ...baseSelection(name), ...(methods === undefined ? {} : { methods }) };
  const sourceFiles = tree(name, content, agentsConfig);
  const result = await installProjectSkill({
    selection,
    source: BUILT_IN_SOURCE,
    previewTree: sourceFiles,
    portableV1: true,
    resolvedVersion: oldVersion,
  }, {
    projectRoot: root,
    sourceAccess: { async readSkillTree() { return sourceFiles; } },
  });
  return {
    ...selection,
    installation: {
      path: path.relative(root, result.canonicalPath).split(path.sep).join("/"),
      adopted: result.adopted,
      resolvedVersion: oldVersion,
      baseline: result.baseline,
    },
  };
}

async function setupAliasSkill(
  root: string,
  name: string,
  alias: string,
  content: string,
): Promise<ProjectSkillSelection> {
  const selection: ProjectSkillSelection = { ...baseSelection(name), alias };
  const sourceFiles = tree(name, content);
  const result = await installProjectSkill({
    selection,
    source: BUILT_IN_SOURCE,
    previewTree: sourceFiles,
    portableV1: true,
    resolvedVersion: oldVersion,
  }, {
    projectRoot: root,
    sourceAccess: { async readSkillTree() { return sourceFiles; } },
  });
  return {
    ...selection,
    installation: {
      path: path.relative(root, result.canonicalPath).split(path.sep).join("/"),
      adopted: result.adopted,
      resolvedVersion: oldVersion,
      baseline: result.baseline,
      ...(result.sourceBaseline === undefined ? {} : { sourceBaseline: result.sourceBaseline }),
    },
  };
}

/** Reads an installed Skill folder as the source-path tree its baseline digest covers. */
async function installedTree(directory: string, sourcePath: string): Promise<readonly SkillTreeFile[]> {
  const files: SkillTreeFile[] = [];
  for (const entry of await readdir(directory, { recursive: true })) {
    const stats = await lstat(path.join(directory, entry));
    if (!stats.isFile()) continue;
    files.push({
      path: `${sourcePath}/${entry.split(path.sep).join("/")}`,
      content: await readFile(path.join(directory, entry)),
      executable: (stats.mode & 0o111) !== 0,
    });
  }
  return files;
}

test("reapplies the alias on update, keeps update check current, and still guards later edits", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-alias-"));
  try {
    const selection = await setupAliasSkill(
      root,
      "demo",
      "demo-copy",
      "---\nname: demo\ndescription: Demo\n---\nold body\n",
    );
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [selection] });
    const updatedSource = tree("demo", "---\nname: demo\ndescription: Demo\n---\nnew body\n");
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() { return { files: updatedSource, resolvedVersion: newVersion }; },
      },
    })).items[0]!;
    assert.equal(item.status, "updateable");

    await applySkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      projectManifestStore: store,
    });

    assert.equal(
      await readFile(path.join(root, ".agents", "skills", "demo-copy", "SKILL.md"), "utf8"),
      "---\nname: demo-copy\ndescription: Demo\n---\nnew body\n",
    );
    await assert.rejects(lstat(path.join(root, ".agents", "skills", "demo")), { code: "ENOENT" });
    const persisted = (await store.load()).skills[0]!;
    assert.equal(persisted.alias, "demo-copy");
    assert.deepEqual(
      persisted.installation?.baseline,
      skillTreeBaseline(await installedTree(path.join(root, ".agents", "skills", "demo-copy"), "portable/demo")),
    );
    assert.deepEqual(persisted.installation?.sourceBaseline, skillTreeBaseline(updatedSource));

    const current = (await assessUpdateBatch([persisted], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() { return { files: updatedSource, resolvedVersion: newVersion }; },
      },
    })).items[0]!;
    assert.equal(current.status, "current");

    const installedSkill = path.join(root, ".agents", "skills", "demo-copy", "SKILL.md");
    await writeFile(installedSkill, "locally edited");
    const nextSource = tree("demo", "---\nname: demo\ndescription: Demo\n---\nnext body\n");
    const nextItem = (await assessUpdateBatch([persisted], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: { async readSkillTreeSnapshot() { return { files: nextSource, resolvedVersion: newVersion }; } },
    })).items[0]!;
    const nextOptions = {
      projectRoot: root,
      scope: "project" as const,
      sourceAccess: { async readSkillTree(): Promise<never> { throw new Error("must use immutable preview"); } },
    };
    assert.equal((await previewSkillUpdate(nextItem, nextOptions)).overwriteRequired, true);
    await assert.rejects(
      applySkillUpdate(nextItem, { ...nextOptions, confirmation: {} }),
      /explicit overwrite confirmation/i,
    );
    assert.equal(await readFile(installedSkill, "utf8"), "locally edited");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses an update whose alias rewrite fails and leaves the installed Skill untouched", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-alias-refused-"));
  try {
    const selection = await setupAliasSkill(
      root,
      "demo",
      "demo-copy",
      "---\nname: demo\ndescription: Demo\n---\nold body\n",
    );
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [selection] });
    const installedSkill = path.join(root, ".agents", "skills", "demo-copy", "SKILL.md");
    const before = await readFile(installedSkill, "utf8");
    const malformedSource = tree("demo", "---\nname: |\ndescription: Demo\n---\nnew body\n");
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() { return { files: malformedSource, resolvedVersion: newVersion }; },
      },
    })).items[0]!;

    await assert.rejects(applySkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      projectManifestStore: store,
    }), /cannot be installed under alias "demo-copy": SKILL\.md must be UTF-8 with a single-line frontmatter name value that reads back as the alias/u);
    assert.equal(await readFile(installedSkill, "utf8"), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses a user-global update whose alias rewrite fails and leaves the installed Skill untouched", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-alias-global-refused-"));
  try {
    const selection = await setupAliasSkill(
      root,
      "demo",
      "demo-copy",
      "---\nname: demo\ndescription: Demo\n---\nold body\n",
    );
    const operations = createSourceOperations({ statePath: path.join(root, "state", "sources.json") });
    await operations.addUserGlobalInstallation!(selection);
    const installedSkill = path.join(root, ".agents", "skills", "demo-copy", "SKILL.md");
    const before = await readFile(installedSkill, "utf8");
    const beforeRecord = (await operations.listUserGlobalInstallations!())[0]!;
    const malformedSource = tree("demo", "---\nname: |\ndescription: Demo\n---\nnew body\n");
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() { return { files: malformedSource, resolvedVersion: newVersion }; },
      },
    })).items[0]!;

    await assert.rejects(applySkillUpdate(item, {
      projectRoot: root,
      scope: "user-global",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      sourceOperations: operations,
    }), /cannot be installed under alias "demo-copy": SKILL\.md must be UTF-8 with a single-line frontmatter name value that reads back as the alias/u);
    assert.equal(await readFile(installedSkill, "utf8"), before);
    assert.deepEqual((await operations.listUserGlobalInstallations!())[0], beforeRecord);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reapplies the alias on a user-global update and persists both digests", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-alias-global-"));
  try {
    const selection = await setupAliasSkill(
      root,
      "demo",
      "demo-copy",
      "---\nname: demo\ndescription: Demo\n---\nold body\n",
    );
    const operations = createSourceOperations({ statePath: path.join(root, "state", "sources.json") });
    await operations.addUserGlobalInstallation!(selection);
    const updatedSource = tree("demo", "---\nname: demo\ndescription: Demo\n---\nnew body\n");
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() { return { files: updatedSource, resolvedVersion: newVersion }; },
      },
    })).items[0]!;

    await applySkillUpdate(item, {
      projectRoot: root,
      scope: "user-global",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      sourceOperations: operations,
    });

    assert.equal(
      await readFile(path.join(root, ".agents", "skills", "demo-copy", "SKILL.md"), "utf8"),
      "---\nname: demo-copy\ndescription: Demo\n---\nnew body\n",
    );
    const persisted = (await operations.listUserGlobalInstallations!())[0]!;
    assert.equal(persisted.alias, "demo-copy");
    assert.deepEqual(
      persisted.installation?.baseline,
      skillTreeBaseline(await installedTree(path.join(root, ".agents", "skills", "demo-copy"), "portable/demo")),
    );
    assert.deepEqual(persisted.installation?.sourceBaseline, skillTreeBaseline(updatedSource));
    const current = (await assessUpdateBatch([persisted], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() { return { files: updatedSource, resolvedVersion: newVersion }; },
      },
    })).items[0]!;
    assert.equal(current.status, "current");

    const installedSkill = path.join(root, ".agents", "skills", "demo-copy", "SKILL.md");
    await writeFile(installedSkill, "locally edited");
    const nextSource = tree("demo", "---\nname: demo\ndescription: Demo\n---\nnext body\n");
    const nextItem = (await assessUpdateBatch([persisted], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: { async readSkillTreeSnapshot() { return { files: nextSource, resolvedVersion: newVersion }; } },
    })).items[0]!;
    const nextOptions = {
      projectRoot: root,
      scope: "user-global" as const,
      sourceAccess: { async readSkillTree(): Promise<never> { throw new Error("must use immutable preview"); } },
      sourceOperations: operations,
    };
    assert.equal((await previewSkillUpdate(nextItem, nextOptions)).overwriteRequired, true);
    await assert.rejects(
      applySkillUpdate(nextItem, { ...nextOptions, confirmation: {} }),
      /explicit overwrite confirmation/i,
    );
    assert.equal(await readFile(installedSkill, "utf8"), "locally edited");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("previews an immutable update and requires explicit overwrite confirmation for local edits", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const selection = await setupSkill(root, "demo", "old");
    const target = path.join(root, ".agents", "skills", "demo", "SKILL.md");
    await writeFile(target, "locally edited");
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() {
          return { files: tree("demo", "new"), resolvedVersion: newVersion };
        },
      },
    })).items[0]!;

    const plan = await previewSkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
    });
    assert.equal(plan.overwriteRequired, true);
    await assert.rejects(
      applySkillUpdate(item, {
        projectRoot: root,
        scope: "project",
        sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
        confirmation: {},
      }),
      /explicit overwrite confirmation/i,
    );
    assert.equal(await readFile(target, "utf8"), "locally edited");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("keeps an alias record current from its Source baseline and still guards later local edits", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const selection = await setupSkill(root, "demo", "---\nname: demo\ndescription: Demo\n---\n");
    const sourceTree = tree("demo", "---\nname: demo\ndescription: Demo\n---\n");
    await writeFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "---\nname: demo-copy\ndescription: Demo\n---\n");
    const aliased: ProjectSkillSelection = {
      ...selection,
      alias: "demo-copy",
      installation: {
        ...selection.installation!,
        baseline: skillTreeBaseline(tree("demo", "---\nname: demo-copy\ndescription: Demo\n---\n")),
        sourceBaseline: skillTreeBaseline(sourceTree),
      },
    };
    const item = (await assessUpdateBatch([aliased], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() {
          return { files: sourceTree, resolvedVersion: oldVersion };
        },
      },
    })).items[0]!;
    assert.equal(item.status, "current");

    const changedSource = tree("demo", "---\nname: demo\ndescription: Demo\n---\nnew\n");
    const updateable = (await assessUpdateBatch([aliased], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() {
          return { files: changedSource, resolvedVersion: newVersion };
        },
      },
    })).items[0]!;
    assert.equal(updateable.status, "updateable");

    const options = {
      projectRoot: root,
      scope: "project" as const,
      sourceAccess: { async readSkillTree(): Promise<never> { throw new Error("must use immutable preview"); } },
    };
    assert.equal((await previewSkillUpdate(updateable, options)).overwriteRequired, false);

    await writeFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "locally edited");
    assert.equal((await previewSkillUpdate(updateable, options)).overwriteRequired, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects incompatible portable trees during update preview before confirmation", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const selection = await setupSkill(root, "demo", "old");
    const incompatibleTree = [
      ...tree("demo", "new"),
      { path: "portable/demo/.claude/settings.json", content: Buffer.from("host-specific"), executable: false },
    ] as const;
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() {
          return { files: incompatibleTree, resolvedVersion: newVersion };
        },
      },
    })).items[0]!;
    let confirmed = false;

    await assert.rejects(applySkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      confirm: async () => {
        confirmed = true;
        return { overwriteModifiedInstallation: true };
      },
    }), /Skill "demo" contains "\.claude\/settings\.json", which is excluded by the portable V1 format rules/);
    assert.equal(confirmed, false);
    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "old");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("updates skill-relative agents support files without dropping them", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const selection = await setupSkill(root, "demo", "old", undefined, "model = old\n");
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [selection] });
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() {
          return { files: tree("demo", "new", "model = new\n"), resolvedVersion: newVersion };
        },
      },
    })).items[0]!;

    await applySkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      projectManifestStore: store,
    });

    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "new");
    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "agents", "openai.yaml"), "utf8"), "model = new\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects unsafe paths under skill-relative agents support files during update", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const selection = await setupSkill(root, "demo", "old");
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [selection] });
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot() {
          return {
            files: [
              ...tree("demo", "new"),
              { path: "portable/demo/agents/../escape.txt", content: Buffer.from("escape"), executable: false },
            ],
            resolvedVersion: newVersion,
          };
        },
      },
    })).items[0]!;

    await assert.rejects(applySkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      projectManifestStore: store,
    }), /unsafe or duplicate file path/i);
    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "old");
    await assert.rejects(lstat(path.join(root, ".agents", "skills", "escape.txt")), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rolls back managed files when an explicitly confirmed external method fails", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const selection = await setupSkill(root, "demo", "old", { update: { kind: "command", argv: ["pnpm", "update"] } });
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [selection] });
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: { async readSkillTreeSnapshot() { return { files: tree("demo", "new"), resolvedVersion: newVersion }; } },
    })).items[0]!;
    let executed = false;
    const operations = {
      async executeInstallationMethod() { executed = true; throw new Error("method failed"); },
    } as unknown as SourceOperations;

    const plan = await previewSkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      sourceOperations: operations,
    });
    assert.deepEqual(plan.methodPreview?.argv, ["pnpm", "update"]);
    assert.equal(plan.methodPreview?.target, path.join(root, ".agents", "skills", "demo"));
    assert.match(plan.methodPreview?.warning ?? "", /cannot verify or roll back/i);
    await assert.rejects(applySkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      sourceOperations: operations,
      confirmation: { externalMethod: true },
    }), /method failed/);
    assert.equal(executed, true);
    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "old");
    assert.deepEqual((await store.load()).skills[0]?.installation?.resolvedVersion, oldVersion);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("restores persisted state when deleting the filesystem backup fails", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const selection = await setupSkill(root, "demo", "old");
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [selection] });
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: { async readSkillTreeSnapshot() { return { files: tree("demo", "new"), resolvedVersion: newVersion }; } },
    })).items[0]!;
    const fileSystem: ProjectInstallationFileSystem = {
      lstat,
      readdir: async (candidate) => readdir(candidate),
      readFile: async (candidate) => readFile(candidate),
      mkdir: async (candidate) => { await mkdir(candidate); },
      writeFile: async (candidate, content) => { await writeFile(candidate, content, { flag: "wx" }); },
      chmod,
      symlink: async (target, candidate, type) => { await symlink(target, candidate, type); },
      readlink,
      rename,
      rm: async (candidate) => {
        if (candidate.includes(".agent-depot-backup-")) throw new Error("backup commit failed");
        await rm(candidate, { recursive: true, force: true });
      },
      rmdir,
    };

    await assert.rejects(applySkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      projectManifestStore: store,
      installationFileSystem: fileSystem,
    }), /backup commit failed/);
    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "old");
    assert.deepEqual((await store.load()).skills[0]?.installation?.resolvedVersion, oldVersion);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("binds update bytes, method argv, and method context to the displayed candidate", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const mutableSelection = await setupSkill(root, "demo", "old", { update: { kind: "command", argv: ["pnpm", "update"] } });
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [mutableSelection] });
    const item = (await assessUpdateBatch([mutableSelection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: { async readSkillTreeSnapshot() { return { files: tree("demo", "new"), resolvedVersion: newVersion }; } },
    })).items[0]!;
    const mutableInput = mutableSelection as unknown as { path: string; methods: { update: { argv: string[] } } };
    mutableInput.path = "mutated-after-assessment";
    mutableInput.methods.update.argv[0] = "tampered";
    let methodArgv: readonly string[] | undefined;
    let methodSkillPath: string | undefined;

    await applySkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      projectManifestStore: store,
      sourceOperations: {
        async executeInstallationMethod(method, context) {
          methodArgv = method.argv;
          methodSkillPath = context.skillPath;
        },
      },
      confirmation: { externalMethod: true },
      confirm: (plan) => {
        plan.snapshot.files[0]!.content[0] = "X".charCodeAt(0);
        return { externalMethod: true };
      },
    });

    assert.deepEqual(methodArgv, ["pnpm", "update"]);
    assert.equal(methodSkillPath, "portable/demo");
    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "new");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects an external method cwd before replacing the managed tree", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  const outside = await mkdtemp(path.join(tmpdir(), "agent-depot-update-outside-"));
  try {
    try {
      await directoryLink(outside, path.join(root, "tools"));
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
        t.skip("symbolic links are unavailable in this environment");
        return;
      }
      throw error;
    }
    const selection = await setupSkill(root, "demo", "old", { update: { kind: "command", argv: ["pnpm", "update"], cwd: "tools" } });
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [selection] });
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: { async readSkillTreeSnapshot() { return { files: tree("demo", "new"), resolvedVersion: newVersion }; } },
    })).items[0]!;
    let executed = false;

    await assert.rejects(applySkillUpdate(item, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      projectManifestStore: store,
      executeMethod: async () => { executed = true; },
      confirmation: { externalMethod: true },
    }), /escapes the project root/);
    assert.equal(executed, false);
    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "old");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("executes a direct user-global update and persists new evidence", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const selection = await setupSkill(root, "demo", "old");
    const operations = createSourceOperations({ statePath: path.join(root, "state", "sources.json") });
    await operations.addUserGlobalInstallation!(selection);
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: { async readSkillTreeSnapshot() { return { files: tree("demo", "new"), resolvedVersion: newVersion }; } },
    })).items[0]!;

    const result = await applySkillUpdate(item, {
      projectRoot: root,
      scope: "user-global",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      sourceOperations: operations,
    });

    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "new");
    const persisted = (await operations.listUserGlobalInstallations!())[0]!;
    assert.deepEqual(persisted.installation?.resolvedVersion, newVersion);
    assert.deepEqual(persisted.installation?.baseline, result.installation.baseline);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rolls back a direct user-global update when persistence fails after writing", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const selection = await setupSkill(root, "demo", "old");
    const operations = createSourceOperations({ statePath: path.join(root, "state", "sources.json") });
    await operations.addUserGlobalInstallation!(selection);
    const item = (await assessUpdateBatch([selection], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: { async readSkillTreeSnapshot() { return { files: tree("demo", "new"), resolvedVersion: newVersion }; } },
    })).items[0]!;
    let updateCalls = 0;
    const failingOperations = {
      ...operations,
      async updateUserGlobalInstallation(updatedSelection: ProjectSkillSelection) {
        updateCalls += 1;
        await operations.updateUserGlobalInstallation!(updatedSelection);
        if (updateCalls === 1) throw new Error("persist failed after writing");
      },
    };

    await assert.rejects(applySkillUpdate(item, {
      projectRoot: root,
      scope: "user-global",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      sourceOperations: failingOperations,
    }), /persist failed after writing/);

    assert.equal(updateCalls, 2);
    assert.equal(await readFile(path.join(root, ".agents", "skills", "demo", "SKILL.md"), "utf8"), "old");
    const persisted = (await operations.listUserGlobalInstallations!())[0]!;
    assert.deepEqual(persisted.installation?.resolvedVersion, oldVersion);
    assert.deepEqual(persisted.installation?.baseline, selection.installation?.baseline);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reports each item of a batch before it runs, including one that fails", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const first = await setupSkill(root, "first", "old-first", { update: { kind: "command", argv: ["pnpm", "update-first"] } });
    const second = await setupSkill(root, "second", "old-second");
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [first, second] });
    const assessment = await assessUpdateBatch([first, second], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot(_source, skillPath) {
          return { files: tree(skillPath.endsWith("first") ? "first" : "second", "new"), resolvedVersion: newVersion };
        },
      },
    });
    const events: string[] = [];
    const options = {
      projectRoot: root,
      scope: "project" as const,
      sourceAccess: { async readSkillTree(): Promise<never> { throw new Error("must use immutable preview"); } },
      sourceOperations: {
        async executeInstallationMethod(_method: SourceInstallationMethod, context: SourceInstallationContext) {
          events.push(`run ${context.skillPath}`);
          throw new Error("first failed");
        },
      } as unknown as SourceOperations,
      confirmation: { externalMethod: true },
      onItem: (item: { readonly selection: { readonly path: string } }, position: number, total: number) => {
        events.push(`start ${item.selection.path} ${position}/${total}`);
      },
    };
    const result = await applyUpdateBatch(assessment, options);

    assert.equal(result.failed.length, 1);
    assert.deepEqual(events, [
      `start ${first.path} 1/2`,
      `run ${first.path}`,
      `start ${second.path} 2/2`,
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("continues a batch after one independent update fails", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-update-"));
  try {
    const first = await setupSkill(root, "first", "old-first", { update: { kind: "command", argv: ["pnpm", "update-first"] } });
    const second = await setupSkill(root, "second", "old-second");
    const store = new ProjectManifestStore(path.join(root, "agent-depot.json"));
    await store.save({ version: 1, skills: [first, second] });
    const assessment = await assessUpdateBatch([first, second], {
      resolveSource: async () => BUILT_IN_SOURCE,
      sourceAccess: {
        async readSkillTreeSnapshot(_source, skillPath) {
          return { files: tree(skillPath.endsWith("first") ? "first" : "second", "new"), resolvedVersion: newVersion };
        },
      },
    });
    const result = await applyUpdateBatch(assessment, {
      projectRoot: root,
      scope: "project",
      sourceAccess: { async readSkillTree() { throw new Error("must use immutable preview"); } },
      sourceOperations: {
        async executeInstallationMethod(_method: SourceInstallationMethod, context: SourceInstallationContext) {
          if (context.skillPath.endsWith("first")) throw new Error("first failed");
        },
      } as unknown as SourceOperations,
      confirmation: { externalMethod: true },
    });

    assert.equal(result.updated.length, 1);
    assert.equal(result.failed.length, 1);
    assert.equal(await readFile(path.join(root, ".agents", "skills", "first", "SKILL.md"), "utf8"), "old-first");
    assert.equal(await readFile(path.join(root, ".agents", "skills", "second", "SKILL.md"), "utf8"), "new");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
