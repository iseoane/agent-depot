import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { runCli } from "../src/cli.js";
import { sourceIdForUrl } from "../src/git-source.js";
import { groupSourcesByCategory } from "../src/source-categories.js";
import { createSourceRefreshSession, withRefreshSession } from "../src/source-refresh-session.js";
import { BUILT_IN_SOURCE, createSourceOperations, type SourceOperations } from "../src/sources.js";

const ALPHA = "https://github.com/example/alpha.git";
const BETA = "https://github.com/example/beta.git";
const ALPHA_ID = sourceIdForUrl(ALPHA);
const BETA_ID = sourceIdForUrl(BETA);

const STARTERS = [
  ["Development", "Code generation, repository analysis, frontend, backend and mobile."],
  ["Testing and quality", "Tests, end-to-end journeys, code review, debugging and performance."],
  ["DevOps and infrastructure", "Deployment, containers, environment automation, databases and systems."],
  ["Data and analytics", "Dataset cleaning, queries, visualization, metrics and reports."],
  ["Research", "Search backed by sources, document analysis and conclusions."],
  ["Writing and content", "Texts, summaries, technical documentation, copywriting and multimedia."],
  ["UI/UX design", "Interfaces, visual systems, diagrams and creative work."],
  ["Productivity and automation", "Working methods for agents, connecting tools, task management and repetitive work."],
  ["Business and marketing", "Strategy, SEO, customer support, CRM and communications."],
  ["Security and compliance", "Code and configuration audits, risk detection and regulations."],
] as const;

interface Run {
  readonly code: number;
  readonly out: readonly string[];
  readonly err: readonly string[];
}

interface Sandbox {
  readonly directory: string;
  readonly statePath: string;
  readonly categoriesPath: string;
  readonly operations: SourceOperations;
  readonly run: (...argv: string[]) => Promise<Run>;
}

/** Two registered Git Sources in a throwaway state directory. */
async function withSources(body: (sandbox: Sandbox) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(tmpdir(), "agent-depot-categories-"));
  try {
    const statePath = path.join(directory, "sources.json");
    const operations = createSourceOperations({ statePath });
    await operations.addGitSource(ALPHA);
    await operations.addGitSource(BETA);
    const run = async (...argv: string[]): Promise<Run> => {
      const out: string[] = [];
      const err: string[] = [];
      // New operations for each command, as each process has its own.
      const code = await runCli(argv, {
        operations: createSourceOperations({ statePath }),
        homeDirectory: directory,
        stdout: (line) => out.push(line),
        stderr: (line) => err.push(line),
      });
      return { code, out, err };
    };
    await body({ directory, statePath, categoriesPath: path.join(directory, "source-categories.json"), operations, run });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function ok(sandbox: Sandbox, ...argv: string[]): Promise<readonly string[]> {
  const result = await sandbox.run(...argv);
  assert.deepEqual([result.code, result.err], [0, []], argv.join(" "));
  return result.out;
}

/** The lines `source category list` prints under each heading, keyed by the category name. */
async function listed(sandbox: Sandbox): Promise<ReadonlyMap<string, readonly string[]>> {
  const groups = new Map<string, string[]>();
  let current: string[] = [];
  for (const line of await ok(sandbox, "source", "category", "list")) {
    if (line.startsWith("  ")) current.push(line.slice(2).split("\t")[0]!);
    else groups.set(line.slice(0, line.lastIndexOf(" (")), current = []);
  }
  return groups;
}

test("list shows the starter categories with their descriptions and writes nothing", async () => {
  await withSources(async (sandbox) => {
    assert.deepEqual(await ok(sandbox, "source", "category", "list"), [
      ...STARTERS.map(([name, description]) => `${name} (0 Sources): ${description}`),
      "Uncategorized (2 Sources)",
      `  ${ALPHA_ID}\t${ALPHA}`,
      `  ${BETA_ID}\t${BETA}`,
    ]);
    assert.deepEqual(await readdir(sandbox.directory), ["sources.json"]);
  });
});

test("set gives one category to several Sources and leaves sources.json as it was", async () => {
  await withSources(async (sandbox) => {
    const before = await readFile(sandbox.statePath);

    assert.deepEqual(await ok(sandbox, "source", "category", "set", "research", ALPHA_ID, BETA_ID), [
      `${ALPHA_ID}\tResearch`,
      `${BETA_ID}\tResearch`,
    ]);

    assert.deepEqual((await listed(sandbox)).get("Research"), [ALPHA_ID, BETA_ID]);
    assert.equal((await listed(sandbox)).has("Uncategorized"), false);
    assert.deepEqual(await readFile(sandbox.statePath), before);
  });
});

test("set creates an unknown category at the end and matches it later ignoring case", async () => {
  await withSources(async (sandbox) => {
    assert.deepEqual(await ok(sandbox, "source", "category", "set", "  My Tools ", ALPHA_ID), [
      "Created category: My Tools",
      `${ALPHA_ID}\tMy Tools`,
    ]);
    assert.deepEqual(await ok(sandbox, "source", "category", "set", "MY TOOLS", BETA_ID), [`${BETA_ID}\tMy Tools`]);

    const output = await ok(sandbox, "source", "category", "list");
    assert.deepEqual(output.slice(STARTERS.length), [
      "My Tools (2 Sources)",
      `  ${ALPHA_ID}\t${ALPHA}`,
      `  ${BETA_ID}\t${BETA}`,
    ]);
  });
});

test("an unregistered id or the built-in Source changes nothing for the others", async () => {
  await withSources(async (sandbox) => {
    await ok(sandbox, "source", "category", "set", "Research", BETA_ID);
    const before = await readFile(sandbox.categoriesPath);
    for (const argv of [
      ["set", "Development", ALPHA_ID, "git:000000000000000000000000"],
      ["set", "Development", BUILT_IN_SOURCE.id, ALPHA_ID],
      ["clear", BETA_ID, "git:000000000000000000000000"],
    ]) {
      const result = await sandbox.run("source", "category", ...argv);
      assert.equal(result.code, 1, argv.join(" "));
      assert.match(result.err.join("\n"), /not registered|Only Git Sources/u);
      assert.deepEqual(await readFile(sandbox.categoriesPath), before);
    }
  });
});

test("clear leaves the named Sources uncategorized", async () => {
  await withSources(async (sandbox) => {
    await ok(sandbox, "source", "category", "set", "Research", ALPHA_ID, BETA_ID);
    assert.deepEqual(await ok(sandbox, "source", "category", "clear", ALPHA_ID), [`${ALPHA_ID}\tUncategorized`]);
    const groups = await listed(sandbox);
    assert.deepEqual([groups.get("Research"), groups.get("Uncategorized")], [[BETA_ID], [ALPHA_ID]]);
  });
});

test("rename keeps the position and the Sources, and drops the starter description", async () => {
  await withSources(async (sandbox) => {
    await ok(sandbox, "source", "category", "set", "Development", ALPHA_ID);

    assert.deepEqual(await ok(sandbox, "source", "category", "rename", "development", "Coding"), ["Renamed category: Development -> Coding"]);
    assert.deepEqual((await ok(sandbox, "source", "category", "list")).slice(0, 2), ["Coding (1 Source)", `  ${ALPHA_ID}\t${ALPHA}`]);

    await ok(sandbox, "source", "category", "rename", "Coding", "CODING");
    assert.deepEqual((await listed(sandbox)).get("CODING"), [ALPHA_ID]);

    const before = await readFile(sandbox.categoriesPath);
    const taken = await sandbox.run("source", "category", "rename", "CODING", "research");
    assert.equal(taken.code, 1);
    assert.match(taken.err.join("\n"), /already exists/u);
    assert.deepEqual(await readFile(sandbox.categoriesPath), before);
  });
});

test("remove without --yes names the affected Sources and changes nothing", async () => {
  await withSources(async (sandbox) => {
    await ok(sandbox, "source", "category", "set", "Research", ALPHA_ID);
    const before = await readFile(sandbox.categoriesPath);

    const preview = await sandbox.run("source", "category", "remove", "research");

    assert.equal(preview.code, 1);
    assert.deepEqual(preview.out, [
      "Preview: remove category Research",
      "Sources that lose their category (1):",
      `  ${ALPHA_ID}\t${ALPHA}`,
    ]);
    assert.match(preview.err.join("\n"), /--yes/u);
    assert.deepEqual(await readFile(sandbox.categoriesPath), before);
  });
});

test("a removed starter category stays removed and its Sources become uncategorized", async () => {
  await withSources(async (sandbox) => {
    await ok(sandbox, "source", "category", "set", "Research", ALPHA_ID);
    await ok(sandbox, "source", "category", "remove", "Research", "--yes");
    await ok(sandbox, "source", "category", "set", "Development", BETA_ID);

    const groups = await listed(sandbox);
    assert.equal(groups.has("Research"), false);
    assert.deepEqual(groups.get("Uncategorized"), [ALPHA_ID]);
    const unknown = await sandbox.run("source", "category", "remove", "Research", "--yes");
    assert.equal(unknown.code, 1);
    assert.match(unknown.err.join("\n"), /no category/iu);
  });
});

test("refused names change nothing", async () => {
  await withSources(async (sandbox) => {
    const refused = ["", "   ", "x".repeat(41), "a\x1b[2J", "a\nb", "a\u202eb", "a\u200bb", "uncategorized", " Uncategorized "];
    for (const name of refused) {
      for (const argv of [["set", name, ALPHA_ID], ["rename", "Research", name]]) {
        const result = await sandbox.run("source", "category", ...argv);
        assert.equal(result.code, 1, JSON.stringify(argv));
        assert.match(result.err.join("\n"), /category name/iu, JSON.stringify(argv));
        assert.doesNotMatch(result.err.join(""), /[\p{Cc}\p{Cf}]/u);
      }
    }
    assert.deepEqual(await readdir(sandbox.directory), ["sources.json"]);

    // Forty characters count by code point, and text that only looks like an escape is allowed.
    for (const name of ["\u{1F600}".repeat(40), "C:\\x1b tools"]) {
      await ok(sandbox, "source", "category", "set", name, ALPHA_ID);
    }
  });
});

test("changes made at the same time are all kept", async () => {
  await withSources(async (sandbox) => {
    const names = ["One", "Two", "Three", "Four", "Five"];
    await Promise.all([
      ...names.map((name) => ok(sandbox, "source", "category", "set", name, ALPHA_ID)),
      ok(sandbox, "source", "category", "set", "Research", BETA_ID),
    ]);

    const groups = await listed(sandbox);
    for (const name of names) assert.equal(groups.has(name), true, name);
    assert.deepEqual(groups.get("Research"), [BETA_ID]);
  });
});

test("an invalid category file is refused and left as it is, and source list keeps working", async () => {
  const invalid = [
    "{ not json",
    "[]",
    JSON.stringify({ version: 2, categories: [], assignments: {} }),
    JSON.stringify({ version: 1, categories: [], assignments: {}, extra: true }),
    JSON.stringify({ version: 1, categories: ["A", "a"], assignments: {} }),
    JSON.stringify({ version: 1, categories: [" A"], assignments: {} }),
    JSON.stringify({ version: 1, categories: ["A"], assignments: { [ALPHA_ID]: "B" } }),
    JSON.stringify({ version: 1, categories: ["A"], assignments: [] }),
  ];
  await withSources(async (sandbox) => {
    await mkdir(sandbox.directory, { recursive: true });
    for (const contents of invalid) {
      await writeFile(sandbox.categoriesPath, contents);
      for (const argv of [["list"], ["set", "Research", ALPHA_ID], ["remove", "A", "--yes"]]) {
        const result = await sandbox.run("source", "category", ...argv);
        assert.equal(result.code, 1, contents);
        assert.match(result.err.join("\n"), /source-categories\.json.*are invalid.*not modified/u, contents);
      }
      assert.equal(await readFile(sandbox.categoriesPath, "utf8"), contents);
      assert.equal((await ok(sandbox, "source", "list")).length, 3);
    }
  });
});

test("the category operations reach the TUI through the refresh session", async () => {
  await withSources(async ({ operations }) => {
    const wrapped = withRefreshSession(operations, createSourceRefreshSession(operations));
    await wrapped.assignSourceCategory!("Research", [ALPHA_ID]);
    assert.equal((await wrapped.readSourceCategories!()).assignments.get(ALPHA_ID), "Research");
  });
});

test("grouping follows the category order, skips empty categories and puts uncategorized last", () => {
  const sources = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const state = {
    categories: ["Second", "Empty", "First"],
    assignments: new Map([["a", "First"], ["c", "Second"], ["d", "First"], ["gone", "Empty"]]),
  };
  assert.deepEqual(groupSourcesByCategory(sources, state), [
    { category: "Second", sources: [{ id: "c" }] },
    { category: "First", sources: [{ id: "a" }, { id: "d" }] },
    { sources: [{ id: "b" }] },
  ]);
});

test("a Source removed and added again has no category", async () => {
  await withSources(async (sandbox) => {
    await ok(sandbox, "source", "category", "set", "Research", ALPHA_ID, BETA_ID);

    await ok(sandbox, "source", "remove", ALPHA_ID, "--yes");
    await ok(sandbox, "source", "add", ALPHA);

    const groups = await listed(sandbox);
    assert.deepEqual([groups.get("Research"), groups.get("Uncategorized")], [[BETA_ID], [ALPHA_ID]]);
  });
});

test("a Source is still removed when its category cannot be dropped", async () => {
  await withSources(async (sandbox) => {
    await writeFile(sandbox.categoriesPath, "{ not json");

    await ok(sandbox, "source", "remove", ALPHA_ID, "--yes");

    assert.equal((await ok(sandbox, "source", "list")).length, 2);
    assert.equal(await readFile(sandbox.categoriesPath, "utf8"), "{ not json");
  });
});

test("uninstall --data previews and deletes the category file, also when there is none", async () => {
  await withSources(async (sandbox) => {
    await ok(sandbox, "source", "category", "set", "Research", ALPHA_ID);

    const preview = await sandbox.run("uninstall", "--data");
    assert.match(preview.out.join("\n"), /Source categories file/u);
    assert.deepEqual((await readdir(sandbox.directory)).sort(), ["source-categories.json", "sources.json"]);

    await ok(sandbox, "uninstall", "--data", "--yes");
    assert.deepEqual(await readdir(sandbox.directory), []);
    await ok(sandbox, "uninstall", "--data", "--yes");
  });
});

test("doctor reports an invalid category file and its stale lock, and --fix removes the lock", async () => {
  await withSources(async (sandbox) => {
    await writeFile(sandbox.categoriesPath, "{ not json");
    await mkdir(`${sandbox.categoriesPath}.lock`);
    const doctor = async (...flags: string[]) => {
      const out: string[] = [];
      const code = await runCli(["doctor", "--json", ...flags], {
        operations: sandbox.operations,
        homeDirectory: sandbox.directory,
        doctorOptions: {
          sourceStatePath: sandbox.statePath,
          packageStateDirectory: sandbox.directory,
          sourceCachePath: path.join(sandbox.directory, "cache"),
          packageRoot: sandbox.directory,
          environment: { PATH: "" },
        },
        stdout: (line) => out.push(line),
      });
      return { code, report: JSON.parse(out.join("\n")) as { findings: { id: string; message: string; action: string }[] } };
    };

    const broken = await doctor();
    assert.equal(broken.code, 1);
    assert.deepEqual(broken.report.findings.map(({ id }) => id), ["sources.invalid-categories", "sources.stale-lock"]);
    assert.match(broken.report.findings[0]!.message, /source-categories\.json.*malformed JSON/u);
    assert.match(broken.report.findings[0]!.action, /^Repair or delete .*source-categories\.json/u);

    await doctor("--fix", "--yes");
    assert.deepEqual((await readdir(sandbox.directory)).sort(), ["source-categories.json", "sources.json"]);
    assert.equal(await readFile(sandbox.categoriesPath, "utf8"), "{ not json");
  });
});
