import assert from "node:assert/strict";
import { test } from "node:test";

import { runCli } from "../src/cli.js";

const INSTALL_USAGE = "Usage: agent-depot install --scope <project|user-global> --source <id> --skill <path> [--as <name>] --host <host>... --version <latest|version> [--ref <git-ref>] [--method <json>] --portable-v1 [--overwrite --yes] [--confirm-additional-host] [--project <path>]";

async function failure(argv: readonly string[]): Promise<string> {
  const errors: string[] = [];
  const code = await runCli(argv, {
    stdout: () => undefined,
    stderr: (line) => errors.push(line),
    operations: {
      listSources: async () => [],
      addGitSource: async () => { throw new Error("unexpected"); },
      refreshSource: async () => { throw new Error("unexpected"); },
    } as never,
  });
  assert.equal(code, 1);
  assert.equal(errors.length, 1);
  return errors[0]!;
}

const selected = ["--source", "s", "--skill", "p", "--host", "pi"];

test("install option parsing reports precise usage errors", async () => {
  const cases: ReadonlyArray<readonly [readonly string[], string]> = [
    [["install"], "Error: Installation scope must be explicit: use --scope project or --scope user-global"],
    [["install", "--scope", "elsewhere"], "Error: Installation scope must be explicit: use --scope project or --scope user-global"],
    [["install", "--bogus"], `Error: ${INSTALL_USAGE}`],
    [["install", "--scope"], "Error: Missing value for --scope"],
    [["install", "--scope", "--yes"], "Error: Missing value for --scope"],
    [["install", "--scope", "project", "--source"], "Error: Missing value for --source"],
    [["install", "--scope", "project", "--host", "pi,pi"], 'Error: Unsupported or duplicate Host "pi"'],
    [["install", "--scope", "project", "--host", "nope"], 'Error: Unsupported or duplicate Host "nope"'],
    [["install", "--scope", "project", "--method", "{"], "Error: --method must be valid JSON: Expected property name or '}' in JSON at position 1 (line 1 column 2)"],
    [["install", "--scope", "user-global", "--manifest"], "Error: --manifest is only supported with --scope project"],
    [["install", "--scope", "project", "--manifest", "--source", "s"], "Error: --manifest cannot be combined with --source, --skill, --host, --version, --ref, or --method"],
    [["install", "--scope", "project", ...selected], "Error: --version is required for a selected Skill"],
    [["install", "--scope", "project", ...selected, "--version", "latest", "--as", "Demo Copy"], "Error: --as must be a lowercase kebab-case name of 1 to 64 characters"],
    [["install", "--scope", "project", "--manifest", "--as", "demo"], "Error: --as cannot be combined with --manifest; install one Skill at a time"],
    [["install", "--scope", "project", "--version", "latest", "--as", "demo"], "Error: --as requires one --skill selection"],
    [["install", "--scope", "project", "--ref", "main"], "Error: --version is required for a selected Skill"],
    [["install", "--scope", "project"], `Error: ${INSTALL_USAGE}`],
    [["install", "--scope", "project", "--version", "fixed:"], "Error: --version fixed:<value> must provide a non-empty version without whitespace or control characters"],
    [["install", "--scope", "project", "--version", "fixed:a b"], "Error: --version fixed:<value> must provide a non-empty version without whitespace or control characters"],
    [["install", "--scope", "project", "--version", "a\u0007b"], "Error: --version fixed:<value> must provide a non-empty version without whitespace or control characters"],
  ];
  for (const [argv, expected] of cases) {
    const message = await failure(argv);
    if (expected.includes("in JSON at position")) {
      assert.match(message, /^Error: --method must be valid JSON: /u);
    } else {
      assert.equal(message, expected, argv.join(" "));
    }
  }
});

test("usage text shows --as as optional", async () => {
  assert.match(await failure(["bogus"]), /agent-depot install --scope <project\|user-global> --source <id> --skill <path> \[--as <name>\]/u);
});

test("command dispatch rejects unknown commands and subcommands with the full usage", async () => {
  for (const argv of [[], ["bogus"], ["source"], ["source", "bogus"], ["constructor"], ["source", "constructor"]]) {
    const message = await failure(argv);
    assert.match(message, /^Error: Usage:\n {2}agent-depot source list\n/u, argv.join(" "));
  }
});

test("source refresh validates its arguments before touching Sources", async () => {
  for (const argv of [["source", "refresh"], ["source", "refresh", "a", "b"], ["source", "refresh", "a", "b", "c"]]) {
    assert.equal(await failure(argv), "Error: Usage: agent-depot source refresh <id> [--yes]", argv.join(" "));
  }
});

test("update option parsing handles --confirm-path", async () => {
  const cases: ReadonlyArray<readonly [readonly string[], string]> = [
    [["update", "apply", "--scope", "project", "--all", "--confirm-path"], "Error: Missing value for --confirm-path"],
    [["update", "apply", "--scope", "project", "--all", "--confirm-path", "--yes"], "Error: Missing value for --confirm-path"],
    [["update", "check", "--scope", "project", "--confirm-path", "a"], "Error: update check only accepts --scope and optional --package filters; use update apply to select and apply updates"],
    [["update", "apply", "--scope", "user-global", "--all", "--confirm-path", "a"], "Error: --confirm-path only applies to --scope project"],
  ];
  for (const [argv, expected] of cases) {
    assert.equal(await failure(argv), expected, argv.join(" "));
  }
});

test("usage text documents update apply --confirm-path", async () => {
  assert.match(await failure(["bogus"]), /agent-depot update apply --scope <project\|user-global> \(--all \| --skill <id\|path>\.\.\. \| --app <name>\.\.\. \| --package <selection>\.\.\.\) \[--yes\] \[--confirm-path <relative-path>\.\.\.\]/u);
});

test("package subcommand parsing reports precise usage errors", async () => {
  const usage = /^Error: Usage: agent-depot package list; package discover <source-id>/u;
  const cases: ReadonlyArray<readonly [readonly string[], RegExp]> = [
    [["package"], usage],
    [["package", "bogus"], usage],
    [["package", "list", "extra"], /^Error: Usage: agent-depot package list$/u],
    [["package", "discover"], usage],
    [["package", "discover", "a", "b"], usage],
    [["package", "inspect", "git:demo::."], /^Error: Package selection needs --host pi or --host claude unless the selection is host-qualified$/u],
    [["package", "inspect", "git:demo::.", "--host", "codex"], /^Error: Unsupported Package Host "codex"; expected pi or claude$/u],
    [["package", "inspect", "git:demo::.", "--host"], /^Error: Missing value for --host$/u],
    [["package", "inspect", "git:demo::.", "--host", "pi", "--yes"], usage],
    [["package", "approve", "git:demo::.", "--host", "pi", "--action", "select"], /^Error: Package approval action must be install, update, or uninstall$/u],
    [["package", "install", "git:demo::.", "--host", "pi", "--action", "install"], usage],
    [["package", "install", "git:demo::.", "--host", "pi", "--yes", "--bogus"], usage],
  ];
  for (const [argv, expected] of cases) {
    assert.match(await failure(argv), expected, argv.join(" "));
  }
});

test("help explains App batch execution order and project-scope exclusion", async () => {
  const lines: string[] = [];
  assert.equal(await runCli(["--help"], { stdout: line => lines.push(line) }), 0);
  assert.match(lines.join("\n"), /Apps and Packages run after Skills/u);
  assert.match(lines.join("\n"), /--all --scope project skips Apps and Packages/u);
});

test("the global --verbose flag is accepted anywhere and changes neither stdout nor the exit code", async () => {
  const run = async (argv: readonly string[]) => {
    const lines: string[] = [];
    const code = await runCli(argv, {
      stdout: (line) => lines.push(line),
      stderr: (line) => lines.push(`stderr: ${line}`),
      operations: { listSources: async () => [{ id: "builtin:agent-depot", kind: "builtin" }] } as never,
    });
    return { code, lines };
  };
  const plain = await run(["source", "list"]);

  assert.equal(plain.code, 0);
  assert.deepEqual(await run(["--verbose", "source", "list"]), plain);
  assert.deepEqual(await run(["source", "--verbose", "list"]), plain);
  assert.deepEqual(await run(["source", "list", "--verbose"]), plain);
});

test("the help text documents --verbose", async () => {
  const lines: string[] = [];
  assert.equal(await runCli(["--help"], { stdout: (line) => lines.push(line) }), 0);
  assert.match(lines.join("\n"), /--verbose.*child output.*stderr/u);
});
