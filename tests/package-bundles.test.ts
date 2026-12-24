import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  buildComponentInventory,
  bundleOwnedSkillMatcher,
  bundleOwnedSkillNameMatcher,
  claudeMarketplaceName,
  discoverBundlesInSnapshot,
  PackageManifestError,
  parseClaudeMarketplace,
  parseClaudePluginManifest,
  parsePiPackageManifest,
} from "../src/package-bundles.js";
import { DEFERRED_COMPONENT_KINDS, type BundleDescriptor } from "../src/package-model.js";
import { createSourceContentAccess, type SourceContentFile } from "../src/skill-discovery.js";
import { describePackageComponent } from "../src/tui/package-rows.js";

async function readFixtureFiles(fixtureName: string): Promise<readonly SourceContentFile[]> {
  const root = path.resolve("tests", "fixtures", "packages", fixtureName);
  const files: SourceContentFile[] = [];
  async function walk(directory: string, relative: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const rel = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(path.join(directory, entry.name), rel);
      } else if (entry.isFile()) {
        files.push({ path: rel, content: await readFile(path.join(directory, entry.name), "utf8") });
      }
    }
  }
  await walk(root, "");
  return files;
}

test("a dual-format pstack repository yields one Pi and one Claude descriptor over the shared skills", async () => {
  const descriptors = discoverBundlesInSnapshot(await readFixtureFiles("pstack"), {});
  assert.equal(descriptors.length, 2);
  const pi = descriptors.find((descriptor) => descriptor.host === "pi");
  const claude = descriptors.find((descriptor) => descriptor.host === "claude");
  assert.ok(pi);
  assert.ok(claude);

  const piSkills = pi.components.find((component) => component.kind === "skills");
  const claudeSkills = claude.components.find((component) => component.kind === "skills");
  assert.deepEqual(piSkills?.paths, ["plugins/pstack/skills"]);
  assert.deepEqual(claudeSkills?.paths, ["plugins/pstack/skills"]);
  assert.deepEqual(piSkills?.skillNames, ["how", "poteto-mode"]);
  assert.deepEqual(claudeSkills?.skillNames, ["how", "poteto-mode"]);
});

test("the Claude descriptor reports twelve agents as deferred and no skill is folded in", async () => {
  const claude = discoverBundlesInSnapshot(await readFixtureFiles("pstack"), {})
    .find((descriptor) => descriptor.host === "claude");
  assert.ok(claude);
  const deferred = new Set<string>(DEFERRED_COMPONENT_KINDS);
  const agents = claude.components.find((component) => component.kind === "agents");
  assert.ok(agents);
  assert.equal(agents.ownership, "host-only");
  assert.equal(agents.paths.length, 12);
  assert.equal(deferred.has("agents"), true);

  const skills = claude.components.find((component) => component.kind === "skills");
  assert.equal(skills?.ownership, "skill-category");
  assert.equal(deferred.has("skills"), false);
  for (const component of claude.components) {
    if (deferred.has(component.kind)) {
      assert.equal(component.ownership, "host-only");
    }
  }
});

test("Agent Depot declares its agent panel as a Pi Package without exposing Skills", async () => {
  const raw = await readFile(path.resolve("package.json"), "utf8");
  const bundle = parsePiPackageManifest(raw, "");
  assert.equal(bundle.name, "@iseoane/agent-depot");
  assert.equal(bundle.installable, true);
  assert.deepEqual(bundle.components.map((component) => component.kind), ["extensions"]);
  assert.deepEqual(bundle.components[0]?.paths, ["resources/pi/agents-panel/index.ts"]);
});

test("a Pi package with no pi key discovers the same inventory as the explicit manifest", async () => {
  const explicit = discoverBundlesInSnapshot(await readFixtureFiles("pi-explicit"), {})[0];
  const conventional = discoverBundlesInSnapshot(await readFixtureFiles("pi-conventional"), {})[0];
  assert.ok(explicit);
  assert.ok(conventional);
  assert.deepEqual(conventional.components, explicit.components);
  assert.deepEqual(explicit.components.map((component) => component.kind), ["skills", "extensions", "prompts", "themes"]);
  assert.deepEqual(explicit.components[0], {
    kind: "skills",
    ownership: "skill-category",
    effect: "instruction",
    paths: ["skills"],
    skillNames: ["foo"],
  });
});

test("a shared skill repository with a plain package.json is one Claude bundle, not a Pi bundle or a duplicate", async () => {
  const descriptors = discoverBundlesInSnapshot(await readFixtureFiles("matt-skills"), {});
  assert.equal(descriptors.length, 1);
  const claude = descriptors[0];
  assert.equal(claude.host, "claude");
  assert.deepEqual(claude.coordinates, { host: "claude", marketplaceRoot: "", pluginName: "mattpocock-skills" });
  assert.deepEqual(claude.version, { kind: "manifest-version", version: "1.3.1", declaredBy: "bundle" });
  assert.deepEqual(claude.warnings, []);
  assert.equal(descriptors.some((descriptor) => descriptor.host === "pi"), false);
  const skills = claude.components.find((component) => component.kind === "skills");
  assert.deepEqual(skills?.skillNames, ["tdd", "teach"]);
});

test("the guard attributes a shared skill to the one bound Claude bundle", async () => {
  const descriptors = discoverBundlesInSnapshot(await readFixtureFiles("matt-skills"), {});
  const ownedByPath = bundleOwnedSkillMatcher(descriptors);
  const ownedByName = bundleOwnedSkillNameMatcher(descriptors);
  assert.equal(ownedByPath("skills/engineering/tdd")?.host, "claude");
  assert.equal(ownedByName("tdd")?.host, "claude");
});

test("a root package.json with only a shared skills directory is not a Pi package", () => {
  const files: readonly SourceContentFile[] = [
    { path: "package.json", content: JSON.stringify({ name: "skills-repo", version: "1.0.0" }) },
    { path: "skills/foo/SKILL.md", content: "---\nname: foo\ndescription: foo\n---\n" },
  ];
  assert.deepEqual(discoverBundlesInSnapshot(files, {}), []);
});

test("the pi-package keyword makes a skills-only conventional package a Pi bundle", () => {
  const files: readonly SourceContentFile[] = [
    { path: "package.json", content: JSON.stringify({ name: "pi-skills", keywords: ["pi-package"], version: "1.0.0" }) },
    { path: "skills/foo/SKILL.md", content: "---\nname: foo\ndescription: foo\n---\n" },
  ];
  const descriptors = discoverBundlesInSnapshot(files, {});
  assert.equal(descriptors.length, 1);
  assert.equal(descriptors[0].host, "pi");
  assert.equal(descriptors[0].name, "pi-skills");
});

test("a Pi-native extensions directory alone is enough to recognize a conventional Pi bundle", () => {
  const files: readonly SourceContentFile[] = [
    { path: "package.json", content: JSON.stringify({ name: "pi-ext", version: "1.0.0" }) },
    { path: "extensions/index.ts", content: "export default {};\n" },
  ];
  const descriptors = discoverBundlesInSnapshot(files, {});
  assert.equal(descriptors.length, 1);
  assert.equal(descriptors[0].host, "pi");
  assert.deepEqual(descriptors[0].components.map((component) => component.kind), ["extensions"]);
});

test("a marketplace source of the root binds the root plugin once", () => {
  const pluginRaw = JSON.stringify({ name: "p", version: "1.3.1", skills: ["./skills/tdd"] });
  for (const source of [".", "./"]) {
    const marketplaceRaw = JSON.stringify({ name: "m", plugins: [{ name: "p", source }] });
    const descriptors = parseClaudeMarketplace(marketplaceRaw, "", (root) => root === "" ? pluginRaw : undefined);
    assert.equal(descriptors.length, 1, `source ${source}`);
    assert.deepEqual(descriptors[0].coordinates, { host: "claude", marketplaceRoot: "", pluginName: "p" });
    assert.deepEqual(descriptors[0].version, { kind: "manifest-version", version: "1.3.1", declaredBy: "bundle" });
    assert.deepEqual(descriptors[0].warnings, []);
  }
});

test("manifestDigest changes when any manifest byte changes and is stable across a rebuild", async () => {
  const files = await readFixtureFiles("pstack");
  const packageRaw = files.find((file) => file.path === "package.json")!.content;
  const first = parsePiPackageManifest(packageRaw, "");
  const second = parsePiPackageManifest(packageRaw, "");
  assert.equal(first.manifestDigest, second.manifestDigest);
  assert.notEqual(first.manifestDigest, parsePiPackageManifest(`${packageRaw}\n`, "").manifestDigest);

  const marketplaceRaw = files.find((file) => file.path === ".claude-plugin/marketplace.json")!.content;
  const pluginRaw = files.find((file) => file.path === "plugins/pstack/.claude-plugin/plugin.json")!.content;
  const bound = parseClaudeMarketplace(marketplaceRaw, "", (root) => root === "plugins/pstack" ? pluginRaw : undefined)[0];
  const changed = parseClaudeMarketplace(marketplaceRaw, "", (root) =>
    root === "plugins/pstack" ? `${pluginRaw}\n` : undefined)[0];
  assert.notEqual(bound.manifestDigest, changed.manifestDigest);
});

test("a scoped Source refuses a Pi package with a warning rather than a throw", () => {
  const files: readonly SourceContentFile[] = [
    { path: "plugins/pstack/package.json", content: JSON.stringify({ name: "p", pi: { skills: ["./skills"] } }) },
    { path: "plugins/pstack/skills/a/SKILL.md", content: "---\nname: a\ndescription: a\n---\n" },
  ];
  const descriptors = discoverBundlesInSnapshot(files, { directory: "plugins/pstack" });
  assert.equal(descriptors.length, 1);
  assert.ok(descriptors[0].warnings.some((warning) => warning.includes("scoped Source")));
});

test("a Pi manifest below the scope root is not a bundle", () => {
  const files: readonly SourceContentFile[] = [
    { path: "package.json", content: JSON.stringify({ name: "root" }) },
    { path: "nested/package.json", content: JSON.stringify({ name: "nested", pi: { skills: ["./skills"] } }) },
  ];
  const descriptors = discoverBundlesInSnapshot(files, {});
  assert.deepEqual(descriptors, []);
});

test("a Claude plugin with no in-repo marketplace binding is reported but not installable", async () => {
  const descriptors = discoverBundlesInSnapshot(await readFixtureFiles("claude-unbound"), {});
  assert.equal(descriptors.length, 1);
  assert.equal(descriptors[0].host, "claude");
  assert.ok(descriptors[0].warnings.some((warning) => warning.includes("no in-repo marketplace binding")));
  assert.equal(descriptors[0].installable, false);
});

test("a bundle-declared command marketplace source yields a warning", () => {
  const marketplaceRaw = JSON.stringify({ name: "m", plugins: [{ name: "p", source: { command: "echo hi" } }] });
  const descriptors = parseClaudeMarketplace(marketplaceRaw, "", () => undefined);
  assert.equal(descriptors.length, 1);
  assert.ok(descriptors[0].warnings.some((warning) => warning.includes("command source")));
  assert.equal(descriptors[0].installable, false);
});

test("a marketplace source outside the repository yields a warning", () => {
  const marketplaceRaw = JSON.stringify({ name: "m", plugins: [{ name: "p", source: { github: { repo: "owner/repo" } } }] });
  const descriptors = parseClaudeMarketplace(marketplaceRaw, "", () => undefined);
  assert.ok(descriptors[0].warnings.some((warning) => warning.includes("outside the registered repository")));
  assert.equal(descriptors[0].installable, false);
});

test("installability is a descriptor field, not parsed from warning text", async () => {
  const matt = discoverBundlesInSnapshot(await readFixtureFiles("matt-skills"), {})[0];
  assert.equal(matt?.installable, true);
  const conventional = discoverBundlesInSnapshot(await readFixtureFiles("pi-conventional"), {});
  assert.equal(conventional[0]?.installable, true);
  const scopedFiles: readonly SourceContentFile[] = [
    { path: "nested/package.json", content: JSON.stringify({ name: "p", pi: { skills: ["./skills"] } }) },
    { path: "nested/skills/foo/SKILL.md", content: "---\nname: foo\ndescription: foo\n---\n" },
  ];
  const scopedRefused = discoverBundlesInSnapshot(scopedFiles, { directory: "nested" });
  assert.equal(scopedRefused.length, 1);
  assert.equal(scopedRefused[0]?.installable, false);
});

test("the plugin manifest version overrides the marketplace entry like Claude's computed cache version", () => {
  const pluginRaw = JSON.stringify({ name: "p", version: "0.9.0", agents: ["./a.md"] });
  const marketplaceRaw = JSON.stringify({ name: "m", plugins: [{ name: "p", source: "./p", version: "1.0.0" }] });
  const descriptor = parseClaudeMarketplace(marketplaceRaw, "", (root) => root === "p" ? pluginRaw : undefined)[0];
  assert.deepEqual(descriptor.version, { kind: "manifest-version", version: "0.9.0", declaredBy: "bundle" });
  assert.equal(descriptor.name, "p");
  assert.deepEqual(descriptor.coordinates, { host: "claude", marketplaceRoot: "", pluginName: "p" });
});

test("Claude uses the marketplace version only when the plugin declares no version", () => {
  const marketplace = JSON.stringify({ name: "m", plugins: [{ name: "p", source: "./p", version: "1.0.0" }] });
  const descriptor = parseClaudeMarketplace(marketplace, "", () => JSON.stringify({ name: "p" }))[0];
  assert.deepEqual(descriptor.version, { kind: "manifest-version", version: "1.0.0", declaredBy: "marketplace-entry" });
});

test("the owned-skill matcher applies the lifecycle segment filter", async () => {
  const descriptors = discoverBundlesInSnapshot(await readFixtureFiles("pstack"), {});
  const owned = bundleOwnedSkillMatcher(descriptors);
  assert.notEqual(owned("plugins/pstack/skills/poteto-mode"), undefined);
  assert.equal(owned("plugins/pstack/skills/deprecated/old-skill"), undefined);
  assert.equal(owned("other/loose-skill"), undefined);
});

test("buildComponentInventory surfaces deferred kinds as host-only exactly once", () => {
  const manifest = { name: "p", agents: ["./a.md"], mcpServers: ["./.mcp.json"], skills: ["./custom"] };
  const components = buildComponentInventory("claude", manifest);
  const deferred = new Set<string>(DEFERRED_COMPONENT_KINDS);
  assert.deepEqual(components.map((component) => component.kind), ["skills", "agents", "mcp-servers"]);
  const skills = components.find((component) => component.kind === "skills");
  assert.equal(skills?.ownership, "skill-category");
  assert.deepEqual(skills?.paths, ["skills", "custom"]);
  for (const component of components) {
    if (deferred.has(component.kind)) {
      assert.equal(component.ownership, "host-only");
    }
  }
});

test("parsePiPackageManifest falls back to the conventional directories without a pi key", () => {
  const descriptor = parsePiPackageManifest(JSON.stringify({ name: "p" }), "");
  assert.deepEqual(descriptor.components.map((component) => component.kind), ["skills", "extensions", "prompts", "themes"]);
  assert.deepEqual(descriptor.components.map((component) => component.paths), [["skills"], ["extensions"], ["prompts"], ["themes"]]);
});

test("malformed manifests fail closed with a PackageManifestError", () => {
  assert.throws(() => parsePiPackageManifest("{ not json", ""), PackageManifestError);
  assert.throws(() => parseClaudePluginManifest(JSON.stringify({ version: "1.0.0" }), ""), PackageManifestError);
  assert.throws(() => parseClaudeMarketplace(JSON.stringify({ name: "m" }), "", () => undefined), PackageManifestError);
});

test("every exported descriptor has a stable typed shape", () => {
  const descriptor: BundleDescriptor = parsePiPackageManifest(JSON.stringify({ name: "p", pi: { skills: ["./skills"] } }), "");
  assert.equal(descriptor.host, "pi");
  assert.equal(descriptor.name, "p");
  assert.equal(typeof descriptor.manifestDigest, "string");
  assert.equal(descriptor.manifestDigest.length, 64);
});

test("the marketplace name is read from the marketplace's own manifest", () => {
  assert.equal(claudeMarketplaceName(JSON.stringify({ name: "pstack-claude", owner: { name: "Example" } })), "pstack-claude");
  assert.equal(claudeMarketplaceName(JSON.stringify({ name: "  " })), undefined);
  assert.equal(claudeMarketplaceName(JSON.stringify({ owner: { name: "Example" } })), undefined);
  assert.throws(() => claudeMarketplaceName("{ not json"), PackageManifestError);
});

const PLUGIN = "plugins/p";

/** The `p` plugin in a subfolder, with `manifest` added to its name and `files` below its root. */
function pluginWith(manifest: Record<string, unknown>, files: Readonly<Record<string, string>>): BundleDescriptor {
  const entries = Object.entries({ ".claude-plugin/plugin.json": JSON.stringify({ name: "p", ...manifest }), ...files })
    .map(([file, content]) => ({ path: `${PLUGIN}/${file}`, content }));
  return discoverBundlesInSnapshot(entries)[0]!;
}

function componentOf(descriptor: BundleDescriptor, kind: string) {
  return descriptor.components.find((component) => component.kind === kind);
}

function membersOf(descriptor: BundleDescriptor, kind: string) {
  return componentOf(descriptor, kind)?.memberNames;
}

const agentFile = (name: string) => `---\nname: ${name}\ndescription: Helps\ntools:\n  - Read\n---\nBody\n`;
const inlineServer = { command: "secret-command", args: ["secret-argument"], env: { TOKEN: "secret-value" } };

test("agents in the default folder and its subfolders are named from their frontmatter or their file", () => {
  const descriptor = pluginWith({}, {
    "agents/alpha.md": agentFile("alpha-agent"),
    "agents/deep/beta.md": "---\ndescription: No name\n---\n",
    "agents/notes.txt": "not an agent",
  });
  assert.deepEqual(membersOf(descriptor, "agents"), ["alpha-agent", "beta"]);
  assert.deepEqual(componentOf(descriptor, "agents")?.paths, [`${PLUGIN}/agents`]);
  assert.equal(componentOf(descriptor, "agents")?.ownership, "host-only");
});

test("an agents key replaces the default folder", () => {
  const descriptor = pluginWith({ agents: ["./custom/one.md", "./agents/alpha.md"] }, {
    "agents/alpha.md": agentFile("alpha-agent"),
    "agents/ignored.md": agentFile("ignored"),
  });
  assert.deepEqual(membersOf(descriptor, "agents"), ["alpha-agent", "one"]);
});

test("MCP servers of an inline object and of .mcp.json are named once, and nothing else of them", () => {
  const descriptor = pluginWith({ mcpServers: { inline: inlineServer, shared: inlineServer } }, {
    ".mcp.json": JSON.stringify({ mcpServers: { filed: inlineServer, shared: inlineServer } }),
  });
  assert.deepEqual(membersOf(descriptor, "mcp-servers"), ["filed", "inline", "shared"]);
  assert.doesNotMatch(descriptor.components.map(describePackageComponent).join("\n"), /secret/u);
});

test("MCP servers are read from a file without the wrapper and from a declared list of paths and objects", () => {
  const flat = pluginWith({}, { ".mcp.json": JSON.stringify({ flat: inlineServer }) });
  assert.deepEqual(membersOf(flat, "mcp-servers"), ["flat"]);
  const listed = pluginWith({ mcpServers: ["./.claude-plugin/marketplace.json", { inline: inlineServer }, "./elsewhere.json"] }, {
    ".claude-plugin/marketplace.json": JSON.stringify({ name: "m", plugins: [], mcpServers: { carried: inlineServer } }),
  });
  assert.deepEqual(membersOf(listed, "mcp-servers"), ["carried", "inline"]);
  assert.ok(componentOf(listed, "mcp-servers")?.paths.includes(`${PLUGIN}/elsewhere.json`));
});

test("hook events of hooks/hooks.json and of an inline object are named once, without their commands", () => {
  const event = [{ hooks: [{ type: "command", command: "secret-command" }] }];
  const descriptor = pluginWith({ hooks: ["./hooks/hooks.json", { PreToolUse: event, Stop: event }] }, {
    "hooks/hooks.json": JSON.stringify({ description: "d", hooks: { PreToolUse: event, PostToolUse: event } }),
  });
  assert.deepEqual(membersOf(descriptor, "hooks"), ["PostToolUse", "PreToolUse", "Stop"]);
  const line = describePackageComponent(componentOf(descriptor, "hooks")!);
  assert.match(line, /runs a host process/u);
  assert.match(line, /PostToolUse, PreToolUse, Stop/u);
  assert.doesNotMatch(line, /secret/u);
});

test("a hooks folder without hooks/hooks.json and no declaration is no hooks", () => {
  const descriptor = pluginWith({}, { "hooks/run.sh": "echo", "agents/a.md": agentFile("a") });
  assert.deepEqual(membersOf(descriptor, "agents"), ["a"]);
  assert.equal(componentOf(descriptor, "hooks"), undefined);
});

test("malformed plugin files add a warning and keep the Package", () => {
  const descriptor = pluginWith({}, {
    ".mcp.json": "{nope",
    "hooks/hooks.json": "[]",
    "agents/broken.md": "no frontmatter",
    "agents/quoted.md": "---\nname: \"open\n---\n",
  });
  assert.equal(descriptor.name, "p");
  assert.deepEqual(membersOf(descriptor, "agents"), ["broken", "quoted"]);
  for (const file of [".mcp.json", "hooks/hooks.json", "agents/broken.md", "agents/quoted.md"]) {
    assert.ok(descriptor.warnings.some((warning) => warning.includes(`${PLUGIN}/${file}`)), file);
  }
});

test("files whose contents are not available name agents from the file and keep the other paths", () => {
  const missing = (file: string) => ({ path: `${PLUGIN}/${file}`, content: "", unavailable: true as const });
  const files = [
    { path: `${PLUGIN}/.claude-plugin/plugin.json`, content: "{\"name\":\"p\"}" },
    missing("agents/alpha.md"), missing(".mcp.json"), missing("hooks/hooks.json"),
  ];
  const descriptor = discoverBundlesInSnapshot(files)[0]!;
  assert.deepEqual(membersOf(descriptor, "agents"), ["alpha"]);
  assert.deepEqual(componentOf(descriptor, "mcp-servers")?.paths, [`${PLUGIN}/.mcp.json`]);
  assert.deepEqual(componentOf(descriptor, "hooks")?.paths, [`${PLUGIN}/hooks/hooks.json`]);
  assert.deepEqual(descriptor.warnings.filter((warning) => !warning.includes("marketplace binding")), []);
});

test("the built-in Source reader carries the plugin files of plugin roots only", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-builtin-plugin-"));
  try {
    const carried = ["p/.claude-plugin/plugin.json", "p/.mcp.json", "p/agents/deep/a.md", "p/hooks/hooks.json"];
    for (const file of [...carried, "p/hooks/run.sh", "p/docs/x.md", "other/agents/a.md", "other/hooks/hooks.json", "other/.mcp.json"]) {
      await mkdir(path.dirname(path.join(root, ...file.split("/"))), { recursive: true });
      await writeFile(path.join(root, ...file.split("/")), "{}");
    }
    const files = await createSourceContentAccess({ builtInRoot: root })
      .readSnapshot({ id: "builtin:agent-depot", kind: "builtin" } as never);
    assert.deepEqual(files.map((file) => file.path).sort(), carried);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a hooks file that only lists modules declares no events and is not malformed", () => {
  const descriptor = pluginWith({}, { "hooks/hooks.json": "{\"modules\":[\"./register.tsx\"]}", "agents/a.md": agentFile("a") });
  assert.equal(componentOf(descriptor, "hooks"), undefined);
  assert.deepEqual(descriptor.warnings.filter((warning) => warning.includes("hooks")), []);
});

test("a folder declared with a trailing slash names the same members as without it", () => {
  for (const agents of ["./custom", "./custom/"]) {
    const descriptor = pluginWith({ agents }, { "custom/one.md": agentFile("custom-agent") });
    assert.deepEqual(membersOf(descriptor, "agents"), ["custom-agent"], agents);
  }
  for (const skills of ["./extra", "./extra/"]) {
    const descriptor = pluginWith({ skills }, { "extra/one/SKILL.md": "---\nname: one\ndescription: One\n---\n" });
    assert.deepEqual(componentOf(descriptor, "skills")?.skillNames, ["one"], skills);
  }
});

test("a marketplace entry whose source ends in a slash finds its plugin", () => {
  const bundles = discoverBundlesInSnapshot([
    { path: ".claude-plugin/marketplace.json", content: JSON.stringify({ name: "m", plugins: [{ name: "p", source: "./plugins/p/" }] }) },
    { path: "plugins/p/.claude-plugin/plugin.json", content: JSON.stringify({ name: "p" }) },
  ]);
  assert.deepEqual(bundles.map(({ name, installable, warnings }) => ({ name, installable, warnings })), [{ name: "p", installable: true, warnings: [] }]);
});
