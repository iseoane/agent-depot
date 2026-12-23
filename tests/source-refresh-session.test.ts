import assert from "node:assert/strict";
import { test } from "node:test";

import { sourceIdForUrl, type GitSource } from "../src/git-source.js";
import { createSourceRefreshSession, refreshConcurrently, withRefreshSession } from "../src/source-refresh-session.js";
import { BUILT_IN_SOURCE, type SourceOperations, type SourceRefreshOptions } from "../src/sources.js";

const HOUR = 60 * 60 * 1000;

function gitSource(name: string): GitSource {
  const url = `https://github.com/example/${name}.git`;
  return { id: sourceIdForUrl(url), kind: "git", url };
}

interface Call {
  readonly sourceId: string;
  readonly background: boolean;
  readonly noPrompt: boolean;
  resolve(): void;
  reject(error: Error): void;
}

/** Real refreshes are held until the test settles them, so overlap is observable. */
function deferredOperations(sources: readonly GitSource[]) {
  const calls: Call[] = [];
  const start = (sourceId: string, options: SourceRefreshOptions | undefined) => new Promise<void>((resolve, reject) => {
    const noPrompt = options !== undefined && "noPrompt" in options && options.noPrompt === true;
    calls.push({ sourceId, background: options?.background === true, noPrompt, resolve, reject });
  });
  const operations: SourceOperations = {
    async addGitSource() {
      throw new Error("unused");
    },
    async listSources() {
      return [BUILT_IN_SOURCE, ...sources];
    },
    async refreshSource(sourceId, options) {
      await start(sourceId, options);
      return sources.find((source) => source.id === sourceId)!;
    },
    async refreshProjectSource(projectSource, options) {
      if (!("url" in projectSource)) throw new Error("built-in");
      const id = sourceIdForUrl(projectSource.url);
      await start(id, options);
      return sources.find((source) => source.id === id)!;
    },
    async selectSources() {
      return [];
    },
  };
  return { operations, calls };
}

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setImmediate(resolve));
}

test("concurrent user refreshes share one real refresh, and forced ones share among themselves after it", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  const session = createSourceRefreshSession(operations);

  const first = session.refresh(skills);
  const second = session.refresh(skills);
  const forced = session.refresh(skills, { force: true });
  const forcedAgain = session.refresh(skills, { force: true });
  await settle();
  assert.equal(calls.length, 1);
  calls[0]!.resolve();
  await Promise.all([first, second]);
  await settle();
  assert.equal(calls.length, 2, "the forced calls refresh once more, together");
  calls[1]!.resolve();
  await Promise.all([forced, forcedAgain]);
  assert.equal(calls.length, 2);
});

test("a registered and a project refresh of the same Source share one real refresh through the wrapper", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  const wrapped = withRefreshSession(operations, createSourceRefreshSession(operations));

  const registered = wrapped.refreshSource(skills.id);
  const project = wrapped.refreshProjectSource!({ kind: "external", url: skills.url, ref: "refs/tags/v1" });
  await settle();
  assert.equal(calls.length, 1);
  calls[0]!.resolve();
  assert.deepEqual(await registered, skills);
  assert.deepEqual(await project, { ...skills, ref: "refs/tags/v1" });
});

test("a call that may prompt shares a promptless refresh that succeeds and runs its own after one that fails", { timeout: 5_000 }, async () => {
  const [ok, locked] = [gitSource("ok"), gitSource("locked")];
  const { operations, calls } = deferredOperations([ok, locked]);
  const session = createSourceRefreshSession(operations);
  const wrapped = withRefreshSession(operations, session);
  const promptless = { force: true, noPrompt: true };
  const outcome = (run: Promise<unknown>) => run.then(() => "refreshed", () => "failed");

  const first = outcome(wrapped.refreshSource(ok.id, promptless));
  await settle();
  const sharing = outcome(session.refresh(ok));
  await settle();
  assert.deepEqual(calls.map((call) => call.noPrompt), [true]);
  calls[0]!.resolve();
  assert.deepEqual(await Promise.all([first, sharing]), ["refreshed", "refreshed"]);
  assert.equal(calls.length, 1);

  const unattended = outcome(wrapped.refreshSource(locked.id, promptless));
  await settle();
  const attended = [outcome(session.refresh(locked)), outcome(session.refresh(locked))];
  await settle();
  calls[1]!.reject(new Error("terminal prompts disabled"));
  assert.equal(await unattended, "failed");
  await settle();
  assert.deepEqual(calls.slice(1).map((call) => call.noPrompt), [true, false], "both callers that may prompt share one refresh of their own");
  calls[2]!.resolve();
  assert.deepEqual(await Promise.all(attended), ["refreshed", "refreshed"]);
});

test("a successful refresh is reused for one hour unless forced", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  let clock = 1_000_000;
  const session = createSourceRefreshSession(operations, { now: () => clock });
  const wrapped = withRefreshSession(operations, session);

  const initial = wrapped.refreshSource(skills.id);
  await settle();
  calls[0]!.resolve();
  await initial;

  clock += HOUR - 1;
  await wrapped.refreshSource(skills.id);
  await wrapped.refreshProjectSource!({ kind: "external", url: skills.url });
  assert.equal(calls.length, 1);

  const forced = wrapped.refreshSource(skills.id, { force: true });
  await settle();
  assert.equal(calls.length, 2);
  calls[1]!.resolve();
  await forced;

  clock += HOUR;
  const expired = wrapped.refreshSource(skills.id);
  await settle();
  assert.equal(calls.length, 3);
  calls[2]!.resolve();
  await expired;
});

test("a failed refresh reports its error, is never reused and the next call refreshes again", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  const session = createSourceRefreshSession(operations, { now: () => 5 });

  const failing = session.refresh(skills);
  await settle();
  calls[0]!.reject(new Error("network down"));
  await assert.rejects(failing, /network down/);
  assert.deepEqual(session.snapshot().get(skills.id), { status: "failed", startedAt: 5, finishedAt: 5, error: "network down" });

  const retry = session.refresh(skills);
  await settle();
  assert.equal(calls.length, 2);
  calls[1]!.resolve();
  await retry;
  assert.deepEqual(session.snapshot().get(skills.id), { status: "refreshed", startedAt: 5, finishedAt: 5, changed: true });
});

test("subscribers see each Source move from not refreshed to refreshing to refreshed", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  let clock = 10;
  const session = createSourceRefreshSession(operations, { now: () => clock });
  const seen: (string | undefined)[] = [session.snapshot().get(skills.id)?.status ?? "not-refreshed"];
  session.subscribe(() => seen.push(session.snapshot().get(skills.id)?.status));

  const pending = session.refresh(skills);
  await settle();
  assert.deepEqual(session.snapshot().get(skills.id), { status: "refreshing", startedAt: 10 });
  clock = 25;
  calls[0]!.resolve();
  await pending;
  assert.deepEqual(seen, ["not-refreshed", "refreshing", "refreshed"]);
  assert.deepEqual(session.snapshot().get(skills.id), { status: "refreshed", startedAt: 10, finishedAt: 25, changed: true });
});

test("background refreshes run two at a time without prompts, never reject, and a user refresh does not wait for the queue", { timeout: 5_000 }, async () => {
  const [one, two, three] = [gitSource("one"), gitSource("two"), gitSource("three")];
  const { operations, calls } = deferredOperations([one, two, three]);
  const session = createSourceRefreshSession(operations);

  session.refreshInBackground([one, two, three]);
  await settle();
  assert.deepEqual(calls.map((call) => [call.sourceId, call.background]), [[one.id, true], [two.id, true]]);

  const user = session.refresh(three);
  await settle();
  assert.deepEqual(calls.map((call) => [call.sourceId, call.background]), [[one.id, true], [two.id, true], [three.id, false]]);
  calls[2]!.resolve();
  await user;

  calls[0]!.reject(new Error("timed out"));
  calls[1]!.resolve();
  await settle();
  assert.equal(calls.length, 3, "the queued Source was already refreshed by the user, so the queue skips it");
  assert.equal(session.snapshot().get(one.id)?.status, "failed");
  assert.equal(session.snapshot().get(two.id)?.status, "refreshed");
  assert.equal(session.snapshot().get(three.id)?.status, "refreshed");
});

test("stopping the session drops the queued background refreshes and lets the running ones finish", { timeout: 5_000 }, async () => {
  const [one, two, three] = [gitSource("one"), gitSource("two"), gitSource("three")];
  const { operations, calls } = deferredOperations([one, two, three]);
  const session = createSourceRefreshSession(operations);

  session.refreshInBackground([one, two, three]);
  await settle();
  session.stop();
  calls[0]!.resolve();
  calls[1]!.resolve();
  await settle();

  assert.equal(calls.length, 2);
  assert.equal(session.snapshot().get(two.id)?.status, "refreshed");
  assert.equal(session.snapshot().get(three.id), undefined);
});

test("a forced user refresh waits for a background refresh in flight and then refreshes in the foreground", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  const session = createSourceRefreshSession(operations);

  session.refreshInBackground([skills]);
  await settle();
  const forced = session.refresh(skills, { force: true });
  const again = session.refresh(skills, { force: true });
  await settle();
  assert.equal(calls.length, 1, "nothing runs beside the background refresh");
  calls[0]!.resolve();
  await settle();
  assert.deepEqual(calls.map((call) => call.background), [true, false], "concurrent user calls share one foreground refresh");
  calls[1]!.resolve();
  await Promise.all([forced, again]);
});

test("an unforced user refresh reuses a background refresh that succeeds and refreshes in the foreground after one that fails", { timeout: 5_000 }, async () => {
  const [ok, broken] = [gitSource("ok"), gitSource("broken")];
  const { operations, calls } = deferredOperations([ok, broken]);
  const session = createSourceRefreshSession(operations);

  session.refreshInBackground([ok, broken]);
  await settle();
  const reused = session.refresh(ok);
  const retried = session.refresh(broken);
  calls[0]!.resolve();
  calls[1]!.reject(new Error("terminal prompts disabled"));
  await reused;
  await settle();
  assert.deepEqual(calls.map((call) => [call.sourceId, call.background]), [[ok.id, true], [broken.id, true], [broken.id, false]]);
  calls[2]!.resolve();
  await retried;
  assert.equal(session.snapshot().get(broken.id)?.status, "refreshed");
});

test("settled resolves only after every running refresh has finished", { timeout: 5_000 }, async () => {
  const [one, two] = [gitSource("one"), gitSource("two")];
  const { operations, calls } = deferredOperations([one, two]);
  const session = createSourceRefreshSession(operations);
  session.refreshInBackground([one, two]);
  await settle();

  let done = false;
  const settled = session.settled().then(() => { done = true; });
  calls[0]!.reject(new Error("timed out"));
  await settle();
  assert.equal(done, false);
  calls[1]!.resolve();
  await settled;
  assert.equal(done, true);
});

test("a forced user refresh is not absorbed by an unforced one waiting on a background refresh", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  const session = createSourceRefreshSession(operations);

  session.refreshInBackground([skills]);
  await settle();
  const unforced = session.refresh(skills);
  const forced = session.refresh(skills, { force: true });
  calls[0]!.resolve();
  await unforced;
  await settle();
  assert.deepEqual(calls.map((call) => call.background), [true, false]);
  calls[1]!.resolve();
  await forced;
});

test("a user refresh never overlaps a background refresh that starts while it waits", { timeout: 5_000 }, async () => {
  const [skills, other] = [gitSource("skills"), gitSource("other")];
  const { operations, calls } = deferredOperations([skills, other]);
  const session = createSourceRefreshSession(operations);

  session.refreshInBackground([skills, other, skills]);
  await settle();
  const user = session.refresh(skills, { force: true });
  calls[0]!.reject(new Error("timed out"));
  calls[1]!.resolve();
  await settle();
  const pendingForSkills = () => calls.filter((call, index) => call.sourceId === skills.id && index >= 2);
  assert.equal(pendingForSkills().length, 1, "only one real refresh of the Source runs at a time");
  pendingForSkills()[0]!.reject(new Error("timed out"));
  await settle();
  assert.deepEqual(calls.map((call) => [call.sourceId, call.background]).slice(2), [[skills.id, true], [skills.id, false]]);
  calls[3]!.resolve();
  await user;
});

test("settled also waits for user refreshes still waiting on a background refresh", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  const session = createSourceRefreshSession(operations);
  session.refreshInBackground([skills]);
  await settle();
  const user = session.refresh(skills, { force: true });

  let done = false;
  const settled = session.settled().then(() => { done = true; });
  calls[0]!.resolve();
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(done, false);
  calls[1]!.resolve();
  await Promise.all([user, settled]);
  assert.equal(done, true);
});

test("background refreshes wait for the source reads of the views, then for a quiet moment, so they never share the first load", { timeout: 5_000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const [one, two] = [gitSource("one"), gitSource("two")];
  const { operations, calls } = deferredOperations([one, two]);
  const session = createSourceRefreshSession(operations);
  const reads: (() => void)[] = [];
  const read = () => new Promise<readonly never[]>((resolve) => reads.push(() => resolve([])));
  const wrapped = withRefreshSession({ ...operations, discoverSkills: read }, session);

  const discovering = wrapped.discoverSkills!([one.id]);
  session.refreshInBackground([one, two]);
  await settle();
  assert.equal(calls.length, 0, "a view is reading Source content");

  reads[0]!();
  await discovering;
  await settle();
  assert.equal(calls.length, 0, "the next read of the same load may follow at once");

  const next = wrapped.discoverSkills!([two.id]);
  t.mock.timers.tick(5_000);
  await settle();
  assert.equal(calls.length, 0, "a read that starts during the quiet moment holds the queue again");
  reads[1]!();
  await next;
  t.mock.timers.tick(5_000);
  await settle();
  assert.deepEqual(calls.map((call) => [call.sourceId, call.background]), [[one.id, true], [two.id, true]]);
});

test("a user refresh through the wrapper is not held back by the queue's hold", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  const session = createSourceRefreshSession(operations);
  const wrapped = withRefreshSession({ ...operations, discoverSkills: () => new Promise<readonly never[]>(() => undefined) }, session);

  void wrapped.discoverSkills!([skills.id]);
  const refreshed = wrapped.refreshSource(skills.id);
  await settle();
  assert.deepEqual(calls.map((call) => [call.sourceId, call.background]), [[skills.id, false]]);
  calls[0]!.resolve();
  await refreshed;
});

test("a finished refresh says whether the Source's resolved commit moved, and counts an unreadable one as moved", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const commits: (string | Error)[] = [];
  const base = deferredOperations([skills]);
  const operations: SourceOperations = {
    ...base.operations,
    async resolveSourceVersion() {
      const next = commits.shift();
      if (next instanceof Error) throw next;
      return next === undefined ? undefined : { kind: "git-commit", commit: next };
    },
  };
  const changedAfter = async (before: string | Error, after: string | Error): Promise<boolean | undefined> => {
    commits.push(before, after);
    const session = createSourceRefreshSession(operations);
    const refreshed = session.refresh(skills);
    await settle();
    base.calls.at(-1)!.resolve();
    await refreshed;
    return session.snapshot().get(skills.id)?.changed;
  };
  assert.equal(await changedAfter("a".repeat(40), "a".repeat(40)), false);
  assert.equal(await changedAfter("a".repeat(40), "b".repeat(40)), true);
  assert.equal(await changedAfter(new Error("no mirror yet"), "b".repeat(40)), true);
});

test("the wrapper's held reads keep the receiver of class-based Source operations", { timeout: 5_000 }, async () => {
  // The real operations are class instances whose methods read `this`; a detached method loses it.
  class ClassOperations {
    readonly sources: readonly GitSource[] = [];
    async listSources() { return this.sources; }
    async selectSources() { return this.sources; }
    async discoverSkills() { return this.sources.length === 0 ? [] : []; }
    async listUserGlobalInstallations() { return this.sources.length === 0 ? [] : []; }
  }
  const instance = new ClassOperations() as unknown as SourceOperations;
  const wrapped = withRefreshSession(instance, createSourceRefreshSession(instance));
  assert.deepEqual(await wrapped.listSources(), []);
  assert.deepEqual(await wrapped.selectSources([]), []);
  assert.deepEqual(await wrapped.discoverSkills!([]), []);
  assert.deepEqual(await wrapped.listUserGlobalInstallations!(), []);
});

test("a refresh of one ref neither makes another ref of the URL fresh nor satisfies its call, and they never overlap", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const tagged = { ...skills, ref: "refs/tags/v1" };
  const { operations, calls } = deferredOperations([skills]);
  const session = createSourceRefreshSession(operations);

  const main = session.refresh(skills);
  const tag = session.refresh(tagged);
  await settle();
  assert.equal(calls.length, 1, "one refresh of a Source at a time");
  calls[0]!.resolve();
  await main;
  await settle();
  assert.equal(calls.length, 2, "the other ref refreshes on its own");
  calls[1]!.resolve();
  await tag;
  await Promise.all([session.refresh(skills), session.refresh(tagged)]);
  assert.equal(calls.length, 2, "each ref is fresh for itself");
});

test("a promptless failure that will be retried stays shown as refreshing until the retry ends", { timeout: 5_000 }, async () => {
  const skills = gitSource("skills");
  const { operations, calls } = deferredOperations([skills]);
  const session = createSourceRefreshSession(operations);
  const wrapped = withRefreshSession(operations, session);
  const statuses: string[] = [];
  session.subscribe(() => statuses.push(session.snapshot().get(skills.id)!.status));

  const outcomes = refreshConcurrently([skills], (source) => source.id,
    (source, options) => wrapped.refreshSource(source.id, { force: true, ...options }));
  await settle();
  calls[0]!.reject(new Error("terminal prompts disabled"));
  await settle();
  assert.equal(calls.length, 2);
  calls[1]!.reject(new Error("denied"));
  assert.deepEqual((await outcomes).map((outcome) => outcome.ok), [false]);
  assert.deepEqual(statuses, ["refreshing", "refreshing", "failed"]);
});
