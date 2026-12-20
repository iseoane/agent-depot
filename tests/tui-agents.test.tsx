import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { render } from "ink-testing-library";

import { createAgentOperations, type AgentOperations } from "../src/agent-flow.js";
import type { GitSource } from "../src/git-source.js";
import type { SourceContentAccess } from "../src/skill-discovery.js";
import type { Source, SourceOperations } from "../src/sources.js";
import { App } from "../src/tui/app.js";
import { AgentsView } from "../src/tui/agents-view.js";
import { confirmAtEnd } from "./preview-footer.js";
import { deferCleanup } from "./test-cleanup.js";
import { waitForFrame, waitForSettled } from "./wait-for-frame.js";

const source: Source = { id: "git:1234567890abcdef12345678", kind: "git", url: "https://github.com/example/agents.git" };
const claudeAgent = "---\nname: reviewer\ndescription: Reviews code\n---\nYou review code.\n";

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-agents-"));
  const home = path.join(base, "home");
  await mkdir(home);
  const access: SourceContentAccess = { readSnapshot: async () => [{ path: ".claude/agents/reviewer.md", content: claudeAgent }] };
  const real = createAgentOperations({ homeDirectory: home, stateDirectory: path.join(base, "state"), sourceContentAccess: access });
  const calls = { installs: 0, removals: 0, refreshes: 0 };
  const agents: AgentOperations = {
    ...real,
    install: (plan, options) => { calls.installs += 1; return real.install(plan, options); },
    remove: (plan, options) => { calls.removals += 1; return real.remove(plan, options); },
  };
  const operations = {
    listSources: async () => [source],
    refreshSource: async () => { calls.refreshes += 1; return source as GitSource; },
  } as unknown as SourceOperations;
  const view = render(<AgentsView operations={operations} environment={{ homeDirectory: home, agents }} />);
  deferCleanup(t, async () => {
    await waitForSettled(view.lastFrame);
    view.unmount();
    await rm(base, { recursive: true, force: true });
  });
  return { view, calls, destination: path.join(home, ".claude", "agents", "reviewer.md"), home };
}

const exists = (file: string) => lstat(file).then(() => true, () => false);

test("the Agents view lists definitions and Pi as unsupported", async (t) => {
  const { view } = await fixture(t);
  const frame = await waitForFrame(view.lastFrame, /reviewer/u);
  assert.match(frame, /claude/u);
  assert.match(frame, /Reviews code/u);
  assert.match(frame, /Pi documents no native agent definition file/u);
});

test("install previews first, writes nothing on n, and writes only after the preview is read and confirmed", async (t) => {
  const { view, calls, destination } = await fixture(t);
  await waitForFrame(view.lastFrame, /reviewer/u);

  view.stdin.write("i");
  const preview = await waitForFrame(view.lastFrame, /Destination:/u);
  assert.match(preview.replace(/[│\n]/gu, ""), /Create the file, copied byte for byte/u);
  assert.equal(calls.refreshes, 1, "the Source is refreshed before the preview");
  assert.equal(await exists(destination), false, "the preview writes nothing");
  view.stdin.write("n");
  await waitForFrame(view.lastFrame, (frame) => !/Destination:/u.test(frame));
  assert.equal(await exists(destination), false);
  assert.equal(calls.installs, 0);

  view.stdin.write("i");
  await waitForFrame(view.lastFrame, /Destination:/u);
  await confirmAtEnd(view, 24, /Install reviewer/u, () => calls.installs > 0);
  await waitForFrame(view.lastFrame, /Installed reviewer/u);
  assert.equal(await readFile(destination, "utf8"), claudeAgent);
  await waitForFrame(view.lastFrame, /reviewer.*installed/u);
});

test("remove previews and deletes the managed file only after confirmation", async (t) => {
  const { view, calls, destination } = await fixture(t);
  await waitForFrame(view.lastFrame, /reviewer/u);
  view.stdin.write("i");
  await waitForFrame(view.lastFrame, /Destination:/u);
  await confirmAtEnd(view, 24, /Install reviewer/u, () => calls.installs > 0);
  await waitForFrame(view.lastFrame, /reviewer.*installed/u);

  view.stdin.write("u");
  const preview = await waitForFrame(view.lastFrame, /Delete the file/u);
  assert.match(preview, /Destination:/u);
  assert.equal(await exists(destination), true);
  view.stdin.write("n");
  await waitForFrame(view.lastFrame, (frame) => !/Delete the file/u.test(frame));
  assert.equal(await exists(destination), true);
  assert.equal(calls.removals, 0);

  view.stdin.write("u");
  await waitForFrame(view.lastFrame, /Delete the file/u);
  await confirmAtEnd(view, 24, /Remove reviewer/u, () => calls.removals > 0);
  await waitForFrame(view.lastFrame, /Removed reviewer/u);
  assert.equal(await exists(destination), false);
});

test("a conflicting file is shown as a conflict and y replaces it only through the overwrite question", async (t) => {
  const { view, calls, destination } = await fixture(t);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, "mine\n");
  await waitForFrame(view.lastFrame, /reviewer/u);

  view.stdin.write("i");
  const preview = await waitForFrame(view.lastFrame, /different content/u);
  assert.match(preview, /different content/u);
  await confirmAtEnd(view, 24, /Overwrite/u, () => calls.installs > 0);
  await waitForFrame(view.lastFrame, /Installed reviewer/u);
  assert.equal(await readFile(destination, "utf8"), claudeAgent);
});

test("key 6 opens the Agents view without adding a header tab", async (t) => {
  const app = render(<App operations={{ listSources: async () => [] } as unknown as SourceOperations} />);
  deferCleanup(t, async () => { await waitForSettled(app.lastFrame); app.unmount(); });
  app.stdin.write("6");
  const frame = await waitForFrame(app.lastFrame, /Agent definitions/u);
  assert.doesNotMatch(frame, /\[6\]/u);
});
