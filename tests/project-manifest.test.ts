import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  AGENT_DEPOT_PACKAGE_VERSION,
  defaultProjectManifestPath,
  parsePortableInstallationMethod,
  parseProjectManifest,
  ProjectManifestError,
  ProjectManifestStore,
  readProjectManifest,
  writeProjectManifest,
  type ProjectManifest,
} from "../src/project-manifest.js";
import { skipWithoutFileSymlinks } from "./link-helpers.js";

function validManifest(): ProjectManifest {
  return parseProjectManifest({
    version: 1,
    skills: [
      {
        source: { kind: "builtin", id: "builtin:agent-depot" },
        path: "architecture",
        version: { policy: "latest" },
        hosts: ["pi", "claude"],
      },
      {
        source: {
          kind: "external",
          url: "https://github.com/example/skills/",
          ref: "a".repeat(40),
        },
        path: "review/code-review",
        version: { policy: "fixed", version: "a".repeat(40) },
        hosts: ["codex", "opencode"],
      },
    ],
  });
}

async function withManifestDirectory<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), "agent-depot-manifest-"));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("validates a self-contained manifest for built-in and URL Sources", () => {
  const manifest = validManifest();

  assert.equal(manifest.version, 1);
  assert.deepEqual(manifest.skills[0], {
    source: { kind: "builtin", id: "builtin:agent-depot" },
    path: "architecture",
    version: { policy: "latest" },
    hosts: ["pi", "claude"],
  });
  assert.deepEqual(manifest.skills[1]?.source, {
    kind: "external",
    url: "https://github.com/example/skills",
    ref: "a".repeat(40),
  });
  assert.equal("id" in (manifest.skills[1]?.source ?? {}), false);
});

test("accepts optional user install and update methods while preserving older manifests", () => {
  const manifest = parseProjectManifest({
    version: 1,
    skills: [{
      ...validManifest().skills[0],
      methods: {
        install: { kind: "command", argv: ["pnpm", "dlx", "example-skill"] },
        update: { kind: "command", argv: ["npm", "exec", "--", "example-skill", "update"], cwd: "tools" },
      },
    }],
  });

  assert.deepEqual(manifest.skills[0]?.methods, {
    install: { kind: "command", argv: ["pnpm", "dlx", "example-skill"] },
    update: { kind: "command", argv: ["npm", "exec", "--", "example-skill", "update"], cwd: "tools" },
  });
  assert.equal(validManifest().skills[0]?.methods, undefined);
});

test("accepts an optional actual installation record while preserving older manifests", () => {
  const manifest = parseProjectManifest({
    version: 1,
    skills: [{
      ...validManifest().skills[0],
      installation: { path: ".claude/skills/architecture", adopted: true },
    }],
  });

  assert.deepEqual(manifest.skills[0]?.installation, {
    path: ".claude/skills/architecture",
    adopted: true,
  });
  assert.equal(validManifest().skills[0]?.installation, undefined);
  assert.throws(
    () => parseProjectManifest({
      version: 1,
      skills: [{ ...validManifest().skills[0], installation: { path: "../outside", adopted: true } }],
    }),
    /installation\.path must stay within the project/i,
  );
});

test("records trustworthy resolved version evidence and a content baseline", () => {
  const [builtin, git] = validManifest().skills;
  const manifest = parseProjectManifest({
    version: 1,
    skills: [
      {
        ...builtin,
        installation: {
          path: ".agents/skills/architecture",
          adopted: false,
          resolvedVersion: { kind: "builtin-package", version: AGENT_DEPOT_PACKAGE_VERSION },
          baseline: { algorithm: "sha256", digest: "a".repeat(64) },
        },
      },
      {
        ...git,
        installation: {
          path: ".agents/skills/code-review",
          adopted: true,
          resolvedVersion: { kind: "git-commit", commit: "a".repeat(40) },
          baseline: { algorithm: "sha256", digest: "b".repeat(64) },
        },
      },
    ],
  });

  assert.deepEqual(manifest.skills.map((skill) => skill.installation), [
    {
      path: ".agents/skills/architecture",
      adopted: false,
      resolvedVersion: { kind: "builtin-package", version: AGENT_DEPOT_PACKAGE_VERSION },
      baseline: { algorithm: "sha256", digest: "a".repeat(64) },
    },
    {
      path: ".agents/skills/code-review",
      adopted: true,
      resolvedVersion: { kind: "git-commit", commit: "a".repeat(40) },
      baseline: { algorithm: "sha256", digest: "b".repeat(64) },
    },
  ]);

  const legacy = parseProjectManifest({
    version: 1,
    skills: [{ ...builtin, installation: { path: ".agents/skills/architecture", adopted: true } }],
  });
  assert.equal(legacy.skills[0]?.installation?.resolvedVersion, undefined);
  assert.equal(legacy.skills[0]?.installation?.baseline, undefined);
});

test("round-trips an optional alias and split baseline while older records serialize unchanged", async () => {
  const [builtin] = validManifest().skills;
  const baseline = { algorithm: "sha256" as const, digest: "a".repeat(64) };
  const sourceBaseline = { algorithm: "sha256" as const, digest: "b".repeat(64) };
  const aliased = parseProjectManifest({
    version: 1,
    skills: [{
      ...builtin,
      alias: "architecture-copy",
      installation: { path: ".agents/skills/architecture-copy", adopted: false, baseline, sourceBaseline },
    }],
  });

  assert.equal(aliased.skills[0]?.alias, "architecture-copy");
  assert.deepEqual(aliased.skills[0]?.installation, {
    path: ".agents/skills/architecture-copy",
    adopted: false,
    baseline,
    sourceBaseline,
  });

  await withManifestDirectory(async (directory) => {
    const manifestPath = path.join(directory, "agent-depot.json");
    const store = new ProjectManifestStore(manifestPath);
    await store.save(aliased);
    assert.deepEqual(await store.load(), aliased);

    await store.save(validManifest());
    const written = JSON.parse(await readFile(manifestPath, "utf8")) as { skills: Record<string, unknown>[] };
    assert.deepEqual(Object.keys(written.skills[0]!), ["source", "path", "version", "hosts"]);
  });

  for (const alias of ["nested/name", "..", "two words"]) {
    assert.throws(
      () => parseProjectManifest({ version: 1, skills: [{ ...builtin, alias }] }),
      /skills\[0\]\.alias/,
    );
  }
  assert.throws(
    () => parseProjectManifest({ version: 1, skills: [{ ...builtin, aliasSource: "architecture-copy" }] }),
    /unsupported field "aliasSource"/,
  );
  assert.throws(
    () => parseProjectManifest({
      version: 1,
      skills: [{
        ...builtin,
        installation: {
          path: ".agents/skills/architecture",
          adopted: false,
          sourceBaseline: { algorithm: "sha256", digest: "not-a-digest" },
        },
      }],
    }),
    /installation\.sourceBaseline\.digest/,
  );
});

test("rejects version evidence that cannot identify the selected Source or baseline", () => {
  const builtin = validManifest().skills[0];
  const git = validManifest().skills[1];
  for (const installation of [
    {
      path: ".agents/skills/architecture",
      adopted: false,
      resolvedVersion: { kind: "git-commit", commit: "a".repeat(40) },
    },
    {
      path: ".agents/skills/architecture",
      adopted: false,
      baseline: { algorithm: "sha256", digest: "not-a-digest" },
    },
    {
      path: ".agents/skills/code-review",
      adopted: false,
      resolvedVersion: { kind: "git-commit", commit: "b".repeat(40) },
    },
  ]) {
    const selection = installation.path.endsWith("architecture") ? builtin : git;
    assert.throws(
      () => parseProjectManifest({ version: 1, skills: [{ ...selection, installation }] }),
      ProjectManifestError,
    );
  }
});

test("requires an explicit non-empty supported Host set", () => {
  const base = {
    version: 1,
    skills: [{
      source: { kind: "builtin", id: "builtin:agent-depot" },
      path: "skill",
      version: { policy: "latest" },
      hosts: ["pi"],
    }],
  };

  for (const hosts of [[], ["unknown"], ["pi", "pi"]]) {
    assert.throws(
      () => parseProjectManifest({ ...base, skills: [{ ...base.skills[0], hosts }] }),
      ProjectManifestError,
    );
  }
});

test("validates fixed/latest policies and rejects ambiguous versions", () => {
  const base = validManifest();
  const selection = base.skills[1];

  assert.deepEqual(parseProjectManifest({
    version: 1,
    skills: [{ ...selection, version: { policy: "fixed", version: "a".repeat(40) } }],
  }).skills[0]?.version, { policy: "fixed", version: "a".repeat(40) });
  assert.throws(
    () => parseProjectManifest({
      version: 1,
      skills: [{ ...selection, version: { policy: "fixed", version: "latest" } }],
    }),
    ProjectManifestError,
  );
  assert.throws(
    () => parseProjectManifest({
      version: 1,
      skills: [{ ...selection, version: { policy: "latest" } }],
    }),
    /latest with an immutable commit Source ref/i,
  );
  assert.deepEqual(parseProjectManifest({
    version: 1,
    skills: [{
      ...base.skills[0],
      version: { policy: "fixed", version: AGENT_DEPOT_PACKAGE_VERSION },
    }],
  }).skills[0]?.version, { policy: "fixed", version: AGENT_DEPOT_PACKAGE_VERSION });
  // A manifest pinned to another Agent Depot version stays loadable: the
  // mismatch is handled per Skill by update check and manifest install.
  assert.deepEqual(parseProjectManifest({
    version: 1,
    skills: [{
      ...base.skills[0],
      version: { policy: "fixed", version: `${AGENT_DEPOT_PACKAGE_VERSION}-unavailable` },
    }],
  }).skills[0]?.version, { policy: "fixed", version: `${AGENT_DEPOT_PACKAGE_VERSION}-unavailable` });
});

test("fails closed on unsafe Source and skill identities", () => {
  const base = validManifest();
  const selection = base.skills[0];
  const invalidSelections = [
    { ...selection, source: { kind: "builtin", id: "wrong" } },
    { ...selection, source: { kind: "external", url: "https://example.com/skills?token=secret" } },
    { ...selection, source: { kind: "external", path: "vendor/skills" } },
    { ...selection, source: { kind: "external", path: "../outside" } },
    { ...selection, path: "." },
    { ...selection, path: "skill/.." },
    { ...selection, path: "../outside" },
    { ...selection, path: "skill\\nested" },
    { ...selection, source: { kind: "external", url: "https://example.com/skills", id: "git:registered" } },
  ];

  for (const selectionValue of invalidSelections) {
    assert.throws(
      () => parseProjectManifest({ version: 1, skills: [selectionValue] }),
      ProjectManifestError,
    );
  }
});

test("rejects unsafe or unknown user method fields", () => {
  const selection = validManifest().skills[0];
  const invalidMethods = [
    { install: { kind: "command", argv: ["sh", "-c", "echo unsafe"] } },
    { install: { kind: "command", argv: ["pnpm", "--token", "secret"] } },
    { install: { kind: "command", argv: ["pnpm", "TOKEN=secret"] } },
    { install: { kind: "command", argv: ["pnpm", "--env=TOKEN=secret"] } },
    { install: { kind: "command", argv: ["pnpm", "Authorization: Bearer secret"] } },
    { install: { kind: "command", argv: ["pnpm", "https://user:secret@example.com/skill"] } },
    { linux: { kind: "command", argv: ["pnpm", "install"] } },
    { install: { kind: "command", argv: ["pnpm", "install"], platform: "linux" } },
  ];

  for (const methods of invalidMethods) {
    assert.throws(
      () => parseProjectManifest({ version: 1, skills: [{ ...selection, methods }] }),
      ProjectManifestError,
    );
  }
});

test("rejects credential token and key flags with inline or separated values", () => {
  const selection = validManifest().skills[0];
  const credentialFlags = ["auth-token", "access-token", "oauth-token", "secret-key"];

  for (const flag of credentialFlags) {
    for (const argv of [["pnpm", `--${flag}=secret`], ["pnpm", `--${flag}`, "secret"]]) {
      assert.throws(
        () => parseProjectManifest({
          version: 1,
          skills: [{ ...selection, methods: { install: { kind: "command", argv } } }],
        }),
        ProjectManifestError,
        `${flag} should be rejected whether its value is inline or separated`,
      );
    }
  }

  assert.doesNotThrow(() => parseProjectManifest({
    version: 1,
    skills: [{
      ...selection,
      methods: { install: { kind: "command", argv: ["pnpm", "--access-tokenizer", "enabled"] } },
    }],
  }));
});

test("rejects common shell interpreters and unsafe portable cwd values", () => {
  const selection = validManifest().skills[0];
  const invalidMethods = [
    { install: { kind: "command", argv: ["dash", "-c", "echo unsafe"] } },
    { install: { kind: "command", argv: ["ksh", "-c", "echo unsafe"] } },
    { install: { kind: "command", argv: ["pnpm", "install"], cwd: "tools/TOKEN=secret" } },
    { install: { kind: "command", argv: ["pnpm", "install"], cwd: "C:/tools" } },
  ];

  for (const methods of invalidMethods) {
    assert.throws(
      () => parseProjectManifest({ version: 1, skills: [{ ...selection, methods }] }),
      ProjectManifestError,
    );
  }
});

test("rejects unsupported root fields and duplicate Source/path selections", () => {
  const manifest = validManifest();
  const duplicate = manifest.skills[0];

  assert.throws(
    () => parseProjectManifest({ version: 1, skills: [duplicate, duplicate] }),
    ProjectManifestError,
  );
  assert.throws(
    () => parseProjectManifest({ version: 1, skills: [], globalSources: [] }),
    ProjectManifestError,
  );
  assert.throws(
    () => parseProjectManifest({
      version: 1,
      skills: [{
        source: { kind: "external", url: "https://example.com/skills", ref: "main" },
        path: "skill",
        version: { policy: "fixed", version: "c".repeat(40) },
        hosts: ["pi"],
      }],
    }),
    /must match source\.ref.*fixed policy pins/i,
  );
  assert.throws(
    () => parseProjectManifest({ version: 2, skills: [] }),
    ProjectManifestError,
  );
});

test("persists and reloads the project manifest without consulting global Source state", async () => {
  await withManifestDirectory(async (directory) => {
    const manifestPath = defaultProjectManifestPath(directory);
    const store = new ProjectManifestStore(manifestPath);
    const manifest = validManifest();

    await store.save(manifest);
    assert.equal(await readFile(manifestPath, "utf8"), `${JSON.stringify(manifest, null, 2)}\n`);
    assert.deepEqual(await store.load(), manifest);
    assert.deepEqual(await readProjectManifest(manifestPath), manifest);
  });
});

test("treats a missing manifest as an empty validated selection set", async () => {
  await withManifestDirectory(async (directory) => {
    const manifest = await readProjectManifest(defaultProjectManifestPath(directory));
    assert.deepEqual(manifest, { version: 1, skills: [] });
  });
});

test("atomically replaces a manifest symlink without following its redirect", async (t) => {
  if (await skipWithoutFileSymlinks(t)) return;
  await withManifestDirectory(async (directory) => {
    const manifestPath = defaultProjectManifestPath(directory);
    const redirectedPath = path.join(directory, "outside.json");
    const originalContents = "must not be replaced";
    await writeFile(redirectedPath, originalContents, "utf8");
    await symlink(redirectedPath, manifestPath);

    await writeProjectManifest(manifestPath, parseProjectManifest({ version: 1, skills: [] }));

    assert.equal(await readFile(redirectedPath, "utf8"), originalContents);
    assert.equal((await lstat(manifestPath)).isSymbolicLink(), false);
    assert.deepEqual(await readProjectManifest(manifestPath), { version: 1, skills: [] });
  });
});

test("fails closed on malformed persisted JSON and preserves it", async () => {
  await withManifestDirectory(async (directory) => {
    const manifestPath = defaultProjectManifestPath(directory);
    const contents = "{not valid JSON";
    await writeFile(manifestPath, contents, "utf8");

    await assert.rejects(readProjectManifest(manifestPath), ProjectManifestError);
    assert.equal(await readFile(manifestPath, "utf8"), contents);
    await writeProjectManifest(manifestPath, parseProjectManifest({ version: 1, skills: [] }));
    assert.deepEqual(await readProjectManifest(manifestPath), { version: 1, skills: [] });
  });
});

test("reports the first failing installation method rule in a stable order", () => {
  const cases: ReadonlyArray<readonly [unknown, RegExp]> = [
    [{ kind: "command", argv: ["bash", "x"] }, /executable is not a safe portable no-shell command name/],
    [{ kind: "command", argv: ["node", "a;b"] }, /contains shell syntax/],
    [{ kind: "command", argv: ["node", "--token", "x=abc"] }, /contains a credential-style argument/],
    [{ kind: "command", argv: ["node", "TOKEN=abc", "--token"] }, /contains an obvious credential or environment assignment/],
    [{ kind: "command", argv: ["node", "x"], cwd: "../up" }, /cwd is unsafe/],
    [{ kind: "command", argv: ["node", "x"], cwd: 3 }, /cwd is unsafe/],
    [{ kind: "command", argv: ["node", "x"], extra: true }, /unsupported field "extra"/],
  ];
  for (const [method, expected] of cases) {
    assert.throws(() => parsePortableInstallationMethod(method), expected);
  }
});

test("rejects fixed versions and resolved versions that disagree with the Source ref", () => {
  const selection = validManifest().skills[1]!;
  const other = "b".repeat(40);
  assert.throws(
    () => parseProjectManifest({ version: 1, skills: [{ ...selection, version: { policy: "fixed", version: other } }] }),
    /version must match source\.ref so a fixed policy pins the selected commit/,
  );
  const pinned = { ...selection, version: { policy: "fixed", version: "a".repeat(40) } };
  assert.throws(
    () => parseProjectManifest({
      version: 1,
      skills: [{
        ...pinned,
        installation: {
          path: ".agents/skills/demo",
          adopted: false,
          resolvedVersion: { kind: "git-commit", commit: other },
          baseline: { algorithm: "sha256", digest: "c".repeat(64) },
        },
      }],
    }),
    /resolvedVersion\.commit must match the immutable Source ref/,
  );
});
