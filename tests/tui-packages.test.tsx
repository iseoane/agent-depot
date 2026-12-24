import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { render } from "ink-testing-library";

import type { PackageOperations } from "../src/package-flow.js";
import type {
  BundleDescriptor,
  InstalledPackage,
  PackageAction,
  PackageInspection,
  PackageLifecyclePlan,
  PackageLifecycleResult,
  PackageSelection,
} from "../src/package-model.js";
import { BUILT_IN_SOURCE, type SourceOperations } from "../src/sources.js";
import { InstallationsView } from "../src/tui/installations-view.js";
import { fakePackageOperations } from "./fake-package-operations.js";
import { pagedRows, pageToEnd } from "./package-panel.js";
import { confirmAtEnd, PREVIEW_SIZES, resizeTerminal, readPreview } from "./preview-footer.js";
import { squash, waitForFrame } from "./wait-for-frame.js";
import { deferCleanup } from "./test-cleanup.js";

const ENTER = "\r";
const ESC = "\u001B";

const selection: PackageSelection = {
  host: "pi",
  root: "plugins/pstack",
  source: { kind: "builtin", id: BUILT_IN_SOURCE.id },
  version: { policy: "latest" },
};

const descriptor: BundleDescriptor = {
  host: "pi",
  coordinates: { host: "pi", root: "plugins/pstack" },
  name: "pstack",
  version: { kind: "manifest-version", version: "1.1.0", declaredBy: "bundle" },
  components: [
    { kind: "skills", ownership: "skill-category", effect: "instruction", paths: ["plugins/pstack/skills"], skillNames: ["how"] },
    { kind: "extensions", ownership: "host-only", effect: "executable", paths: ["plugins/pstack/extensions/index.ts"] },
  ],
  warnings: [],
  installable: true,
  manifestDigest: "a".repeat(64),
};

const record: InstalledPackage = {
  selection,
  installId: "pi:github.com/iseoane/pstack",
  verified: { kind: "manifest-version", version: "1.0.0", declaredBy: "bundle" },
  verifiedAt: "2026-01-01T00:00:00.000Z",
};

function plan(action: PackageAction): PackageLifecyclePlan {
  const args = action === "install" || action === "update" || action === "uninstall"
    ? [action === "uninstall" ? "remove" : action, "github.com/iseoane/pstack"]
    : [];
  return {
    selection,
    action,
    descriptor,
    commands: args.length === 0 ? [] : [{
      purpose: action === "uninstall" ? "remove" : "apply",
      executable: "pi",
      resolvedPath: "/usr/bin/pi",
      args,
      summary: `pi ${action}`,
    }],
    affects: [{ host: "pi", root: "plugins/pstack" }],
    warnings: [],
    cwd: "/home/user",
    environment: "linux",
    origin: { manifestDigest: descriptor.manifestDigest, installId: record.installId, resolvedCommit: "b".repeat(40) },
  };
}

const resultOf = (action: PackageAction): PackageLifecycleResult => {
  if (action === "uninstall") return { status: "removed" };
  if (action === "update") {
    return { status: "updated", previous: { kind: "installed", version: "1.0.0" }, verified: { kind: "installed", version: "1.1.0" } };
  }
  return { status: "installed", verified: { kind: "installed", version: "1.0.0" } };
};

interface Fixture {
  readonly view: ReturnType<typeof render>;
  readonly calls: string[];
}

/** A fake PackageOperations that records every lifecycle call; the reads are scripted. */
function scripted(calls: string[], overrides: Partial<PackageOperations>): PackageOperations {
  return fakePackageOperations({
    list: async () => [record],
    inspect: async (): Promise<PackageInspection> => ({
      descriptor,
      installed: { kind: "installed", version: "1.0.0" },
      available: { kind: "git-commit", commit: "abcdef1234567890" },
      approval: "needs approval",
    }),
    planLifecycle: async (_selection, action) => {
      calls.push(`plan:${action}`);
      return plan(action);
    },
    approvalStatus: async (_selection, action = "install") => {
      calls.push(`approval:${action}`);
      return action === "install" ? "needs approval" : "approved";
    },
    approve: async (_selection, action = "install") => {
      calls.push(`approve:${action}`);
    },
    executeLifecycle: async (lifecycle) => {
      calls.push(`execute:${lifecycle.action}`);
      return resultOf(lifecycle.action);
    },
    forget: async () => {
      calls.push("forget");
    },
    ...overrides,
  });
}

/** Renders the Installations view over one recorded Package with a fake PackageOperations. */
async function fixture(t: TestContext, overrides: Partial<PackageOperations> = {}): Promise<Fixture> {
  const home = await mkdtemp(path.join(tmpdir(), "tui-packages-"));
  const calls: string[] = [];
  const packages = scripted(calls, overrides);
  const operations: SourceOperations = {
    async addGitSource() {
      throw new Error("unused");
    },
    async listSources() {
      return [BUILT_IN_SOURCE];
    },
    async refreshSource() {
      throw new Error("unused");
    },
    async selectSources() {
      return [BUILT_IN_SOURCE];
    },
    async listUserGlobalInstallations() {
      return [];
    },
  };
  const view = render(
    <InstallationsView operations={operations} environment={{ homeDirectory: home, projectRoot: home, packages }} listHeight={24} />,
  );
  deferCleanup(t, async () => {
    view.unmount();
    await rm(home, { recursive: true, force: true });
  });
  return { view, calls };
}

type Stdin = { write(data: string): void };

/** Presses j until the selected line matches, waiting for each move to render. */
async function moveDownTo(lastFrame: () => string | undefined, stdin: Stdin, pattern: RegExp): Promise<void> {
  for (let moves = 0; moves < 20; moves += 1) {
    const frame = lastFrame() ?? "";
    if ((frame.split("\n").find((line) => line.startsWith("> ")) ?? "").match(pattern)) return;
    stdin.write("j");
    await waitForFrame(lastFrame, (next) => next !== frame);
  }
  assert.fail("selection never reached the expected line");
}

/** Opens the Packages group and highlights the Package row. */
async function revealPackage(view: Fixture["view"]): Promise<void> {
  await waitForFrame(view.lastFrame, /Packages \(user-global\)/);
  await moveDownTo(view.lastFrame, view.stdin, /> .*Packages \(user-global\)/);
  view.stdin.write(ENTER);
  await waitForFrame(view.lastFrame, /pstack/);
  await moveDownTo(view.lastFrame, view.stdin, /> .*pstack/);
}

test("an unversioned Package row reports the host evidence and never guesses the status", async (t) => {
  const f = await fixture(t, {
    inspect: async (): Promise<PackageInspection> => ({
      descriptor,
      installed: { kind: "installed" },
      available: { kind: "git-commit", commit: "abcdef1234567890" },
      approval: "needs approval",
    }),
  });
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  const frame = await waitForFrame(f.view.lastFrame, /installed with no version evidence/);
  assert.match(frame, /pi {2}installed with no version evidence {2}available commit abcdef1 {2}cannot assess/);
});

test("a Package row shows the drift when the bundle no longer resolves", async (t) => {
  const f = await fixture(t, {
    inspect: async (): Promise<PackageInspection> => ({
      installed: { kind: "unknown", reason: "the bundle could not be resolved" },
      approval: "needs approval",
      drift: "Source \"git:1\" no longer provides a pi Package at \"plugins/pstack\"",
    }),
  });
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  const frame = await waitForFrame(f.view.lastFrame, /drift:/);
  assert.match(frame, /unknown \(the bundle could not be resolved\)/);
  assert.match(frame, /drift: Source "git:1" no longer provides a pi Package/);
});

test("i previews the frozen install declaration, approves it, then confirms before running", async (t) => {
  const f = await fixture(t);
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  f.view.stdin.write("i");
  await waitForFrame(f.view.lastFrame, /Approve this declaration and continue\? y\/n/);
  const preview = (await pageToEnd(f.view.lastFrame, f.view.stdin)).join("\n");
  assert.match(preview, /Step 1 \(apply\): \["pi","install","github\.com\/iseoane\/pstack"\]/);
  assert.match(preview, /Executable: \/usr\/bin\/pi/);
  assert.match(preview, /runs a host process/);
  assert.ok(squash(preview).includes("host-only:AgentDepotnevermanagesit"), "the host-only note is complete across the wrapped rows");
  assert.match(preview, /Blast radius: builtin:agent-depot::pi:plugins\/pstack/);
  assert.match(preview, /Approval: needs approval/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install"]);
  f.view.stdin.write("y");
  await readPreview(f.view, /install pstack\? y\/n/);
  const approved = (await pageToEnd(f.view.lastFrame, f.view.stdin)).join("\n");
  assert.match(approved, /Approval: approved/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install", "approve:install"]);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /pstack: installed \(installed 1\.0\.0\)/);
  assert.deepEqual(f.calls, ["plan:install", "approval:install", "approve:install", "execute:install"]);
});

test("U updates and u uninstalls an approved Package with one confirmation each", async (t) => {
  const f = await fixture(t);
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  f.view.stdin.write("U");
  await readPreview(f.view, /update pstack\? y\/n/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /pstack: updated \(installed 1\.0\.0 -> installed 1\.1\.0\)/);
  f.view.stdin.write("u");
  await readPreview(f.view, /uninstall pstack\? y\/n/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /pstack: removed/);
  assert.deepEqual(f.calls, [
    "plan:update", "approval:update", "execute:update",
    "plan:uninstall", "approval:uninstall", "execute:uninstall",
  ]);
});

test("f forgets only the selection record and runs no host command", async (t) => {
  const f = await fixture(t);
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  f.view.stdin.write("f");
  await readPreview(f.view, /Forget the selection record of pstack\? y\/n/);
  const preview = (await pageToEnd(f.view.lastFrame, f.view.stdin)).join("\n");
  assert.match(preview, /Forgetting drops the Agent Depot selection record only/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /Forgot pstack; no host command ran/);
  assert.deepEqual(f.calls, ["forget"]);
});

test("Enter approves the install declaration without executing it", async (t) => {
  const f = await fixture(t);
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  f.view.stdin.write(ENTER);
  await readPreview(f.view, /Approve this install declaration for pstack\? y\/n/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /Approved the install declaration of pstack/);
  assert.deepEqual(f.calls, ["plan:install", "approve:install"]);
});

test("approval and forget panels page inside a short terminal, and y waits for the end of the preview", async (t) => {
  const longDirectory = path.join("/home/user", "a-long-working-directory-name".repeat(3), "agent-depot");
  const f = await fixture(t, { planLifecycle: async (_selection, action) => ({ ...plan(action), cwd: longDirectory }) });
  resizeTerminal(f.view, { columns: 60, rows: 12 });
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\)/);
  await revealPackage(f.view);

  f.view.stdin.write(ENTER);
  const first = await waitForFrame(f.view.lastFrame, /Review 1 of \d+/);
  assert.match(first, /\[y\] Approve the install declaration/, "the footer names what y does on every page");
  assert.ok(first.split("\n").length <= 12, first);
  const approvePages = await pageToEnd(f.view.lastFrame, f.view.stdin, 12);
  assert.ok(approvePages.length > 1, "the declaration needs several pages at 12 rows");
  assert.ok(squash(pagedRows(approvePages).join("")).includes(squash(`Working directory: ${longDirectory}`)), "paging reveals the whole working directory");
  f.view.stdin.write(ESC);
  await waitForFrame(f.view.lastFrame, /Package action cancelled/);
  assert.deepEqual(f.calls, [], "cancelling approves nothing");

  f.view.stdin.write(ENTER);
  await confirmAtEnd(f.view, 12, /\[y\] Approve the install declaration/, () => f.calls.includes("approve:install"));
  await waitForFrame(f.view.lastFrame, /Approved the install declaration of pstack/);
  assert.deepEqual(f.calls, ["approve:install"], "y approves only at the end");

  f.view.stdin.write("f");
  await confirmAtEnd(f.view, 12, /\[y\] Forget the selection record/, () => f.calls.includes("forget"));
  await waitForFrame(f.view.lastFrame, /Forgot pstack; no host command ran/);
  assert.deepEqual(f.calls, ["approve:install", "forget"]);
});

for (const size of PREVIEW_SIZES) {
  test(`Package approval and forget accept y exactly when their footer reads to the end at ${size.columns}x${size.rows}`, async (t) => {
    const longDirectory = path.join("/home/user", "a-long-working-directory-name".repeat(3), "agent-depot");
    const f = await fixture(t, { planLifecycle: async (_selection, action) => ({ ...plan(action), cwd: longDirectory }) });
    resizeTerminal(f.view, size);
    await waitForFrame(f.view.lastFrame, /Packages \(user-global\)/);
    await revealPackage(f.view);
    f.view.stdin.write(ENTER);
    await confirmAtEnd(f.view, size.rows, /\[y\] Approve the install declaration/, () => f.calls.includes("approve:install"));
    await waitForFrame(f.view.lastFrame, frame => squash(frame).includes("Approvedtheinstalldeclarationofpstack"));
    f.view.stdin.write("f");
    await confirmAtEnd(f.view, size.rows, /\[y\] Forget the selection record/, () => f.calls.includes("forget"));
    await waitForFrame(f.view.lastFrame, frame => squash(frame).includes("Forgotpstack;nohostcommandran"));
  });

  test(`Package install confirmation accepts y exactly when its footer reads to the end at ${size.columns}x${size.rows}`, async (t) => {
    const longDirectory = path.join("/home/user", "a-long-working-directory-name".repeat(3), "agent-depot");
    const f = await fixture(t, { planLifecycle: async (_selection, action) => {
      f.calls.push(`plan:${action}`);
      return { ...plan(action), cwd: longDirectory };
    } });
    resizeTerminal(f.view, size);
    await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
    await revealPackage(f.view);
    f.view.stdin.write("i");
    await confirmAtEnd(f.view, size.rows, /\[y\] Approve and install pstack/, () => f.calls.includes("approve:install"));
    await confirmAtEnd(f.view, size.rows, /\[y\] Install pstack/, () => f.calls.includes("execute:install"));
    await waitForFrame(f.view.lastFrame, /pstack: installed/);
  });
}

test("n and Esc cancel at every Package confirmation without approving or running", async (t) => {
  const f = await fixture(t);
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  f.view.stdin.write("i");
  await readPreview(f.view, /Approve this declaration and continue\? y\/n/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /install pstack\? y\/n/);
  f.view.stdin.write("n");
  await waitForFrame(f.view.lastFrame, /Package action cancelled/);
  assert.ok(!f.calls.some((call) => call.startsWith("execute")), "n must not execute");
  f.view.stdin.write("f");
  await waitForFrame(f.view.lastFrame, /Forget the selection record of pstack\? y\/n/);
  f.view.stdin.write(ESC);
  await waitForFrame(f.view.lastFrame, /Package action cancelled/);
  assert.ok(!f.calls.includes("forget"), "Esc must not forget");
  f.view.stdin.write("U");
  await waitForFrame(f.view.lastFrame, /update pstack\? y\/n/);
  f.view.stdin.write(ESC);
  await waitForFrame(f.view.lastFrame, /Package action cancelled/);
  assert.ok(!f.calls.includes("execute:update"), "Esc must not update");
});

test("listing and reloading Packages run no lifecycle step", async (t) => {
  const calls: string[] = [];
  const f = await fixture(t, {
    list: async () => [record],
    inspect: async (): Promise<PackageInspection> => ({ descriptor, installed: { kind: "absent" }, approval: "needs approval" }),
    planLifecycle: async () => {
      calls.push("plan");
      throw new Error("planLifecycle must not run while listing");
    },
    approve: async () => {
      calls.push("approve");
    },
    executeLifecycle: async () => {
      calls.push("execute");
      return { status: "not confirmed" };
    },
    forget: async () => {
      calls.push("forget");
    },
  });
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  assert.deepEqual(calls, []);
});

test("a Package list failure is confined to the Packages group", async (t) => {
  const f = await fixture(t, {
    list: async () => {
      throw new Error("packages.json is not readable");
    },
  });
  const frame = await waitForFrame(f.view.lastFrame, /packages\.json is not readable/);
  assert.match(frame, /Packages \(user-global\) \(0\)/);
});

test("a Package row is not markable for bulk actions", async (t) => {
  const f = await fixture(t);
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  f.view.stdin.write(" ");
  await waitForFrame(f.view.lastFrame, /Packages act from their own row; marking is not supported/);
  assert.ok(!f.view.lastFrame()!.includes("[x]"), "no Package row is marked");
});

test("the install preview lists the MCP and hook files the approval covers, with control characters escaped", async (t) => {
  const f = await fixture(t, {
    planLifecycle: async (_selection, action) => {
      const preview: PackageLifecyclePlan & { readonly mcpHookFiles: readonly string[] } = { ...plan(action), mcpHookFiles: [".mcp.json", "hooks/x\u001b[2J\u202e.json"] };
      return preview;
    },
  });
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  f.view.stdin.write("i");
  await waitForFrame(f.view.lastFrame, /Package install confirmation/);
  const preview = squash((await pageToEnd(f.view.lastFrame, f.view.stdin)).join("\n"));
  assert.ok(preview.includes("Alsocoveredbytheapproval,MCPandhookfiles:"), preview);
  assert.ok(preview.includes(".mcp.json"), preview);
  assert.ok(preview.includes("hooks/x\\x1b[2J\\u202e.json"), preview);
  assert.ok(!preview.includes("\u202e"));
});

test("a Package row says why its declaration cannot be approved", async (t) => {
  const f = await fixture(t, {
    inspect: async (): Promise<PackageInspection> => {
      const inspection: PackageInspection & { readonly approvalReason: string } = {
        descriptor,
        installed: { kind: "installed", version: "1.0.0" },
        approval: "needs approval",
        approvalReason: "The MCP or hook file \".mcp.json\" cannot be read",
      };
      return inspection;
    },
  });
  await waitForFrame(f.view.lastFrame, /Packages \(user-global\) \(1\)/);
  await revealPackage(f.view);
  const frame = await waitForFrame(f.view.lastFrame, /needs approval:/);
  assert.ok(squash(frame).includes("needsapproval:TheMCPorhookfile\".mcp.json\"cannotberead"), frame);
});
