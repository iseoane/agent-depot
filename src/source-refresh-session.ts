import { gitSourceSelection, type GitSource, type GitSourceRefreshOptions } from "./git-source.js";
import { projectSourceOf, resolveProjectSource, type SourceOperations, type SourceRefreshOptions } from "./sources.js";

export type SourceRefreshStatus = "not-refreshed" | "refreshing" | "refreshed" | "failed";

/** Views read this by Source id, so it is the latest refresh of any selection of the Source. */
export interface SourceRefreshState {
  readonly status: SourceRefreshStatus;
  readonly startedAt?: number;
  readonly finishedAt?: number;
  readonly error?: string;
  /** Of a finished refresh: false when the Source's resolved commit is the one it had before, true otherwise or when that could not be compared. */
  readonly changed?: boolean;
}

export interface SourceRefreshSessionOptions {
  /** Injectable clock in milliseconds. */
  readonly now?: () => number;
}

/** In-memory refresh state of one TUI process; it never writes files. */
export interface SourceRefreshSession {
  /**
   * Shares a pending user refresh of the same selection (a forced call only a forced one); otherwise waits
   * until no refresh of the Source runs, then reuses a success of that selection younger than an hour unless
   * forced, or refreshes in the foreground. A call that may prompt shares a pending `noPrompt` refresh only if
   * it succeeds. A failure with `willRetry` leaves the Source shown as refreshing.
   */
  refresh(source: GitSource, options?: Pick<SourceRefreshOptions, "force" | "noPrompt" | "willRetry">): Promise<void>;
  /** When the selection of `source` last refreshed successfully. */
  refreshedAt(source: GitSource): number | undefined;
  /** Queues refreshes that cannot prompt; callers never wait for the queue and failures only update the state. */
  refreshInBackground(sources: readonly GitSource[]): void;
  /** Immutable snapshot keyed by Source id; replaced on every change. Absent means not refreshed. */
  snapshot(): ReadonlyMap<string, SourceRefreshState>;
  subscribe(listener: () => void): () => void;
  now(): number;
  /** Drops queued background refreshes; refreshes already running finish. */
  stop(): void;
  /**
   * Keeps queued background refreshes from starting until the returned release has run and the
   * foreground has stayed quiet for a moment, so a fetch never shares the CPU and process
   * starts of a view's load. Refreshes already running finish; user refreshes are never held.
   */
  hold(): () => void;
  /** Resolves once every refresh running now has finished, whatever its outcome. */
  settled(): Promise<void>;
}

/** How long a refresh made by this process stands in for the one a preview needs. */
const FRESHNESS_WINDOW_MS = 60 * 60 * 1000;
const BACKGROUND_CONCURRENCY = 2;
const USER_CONCURRENCY = 4;
/** The next read of the same load usually follows a released one within this time. */
const QUIET_AFTER_HOLD_MS = 500;

export function createSourceRefreshSession(
  operations: SourceOperations,
  options: SourceRefreshSessionOptions = {},
): SourceRefreshSession {
  const now = options.now ?? Date.now;
  let states: ReadonlyMap<string, SourceRefreshState> = new Map();
  // One refresh per Source runs at a time, whatever its selection; freshness and sharing are per selection.
  const inFlight = new Map<string, { readonly key: string; readonly run: Promise<void> }>();
  const successes = new Map<string, number>();
  const keyOf = (source: GitSource) => JSON.stringify([source.id, gitSourceSelection(source)]);
  let stops = 0;
  const listeners = new Set<() => void>();
  const queue: GitSource[] = [];
  let backgroundRunning = 0;
  let holds = 0;
  let quiet: ReturnType<typeof setTimeout> | undefined;

  const setState = (sourceId: string, state: SourceRefreshState) => {
    states = new Map(states).set(sourceId, state);
    for (const listener of listeners) listener();
  };

  // The project refresh carries the Source's own URL, so it also covers Sources missing from the registry.
  const refreshReally = (source: GitSource, options: GitSourceRefreshOptions): Promise<unknown> => operations.refreshProjectSource
    ? operations.refreshProjectSource(projectSourceOf(source), options)
    : operations.refreshSource(source.id, options);

  const commitOf = async (source: GitSource): Promise<string | undefined> => {
    try {
      const version = await operations.resolveSourceVersion?.(source, { download: false });
      return version?.kind === "git-commit" ? version.commit : undefined;
    } catch {
      return undefined;
    }
  };

  const refreshAndCompare = async (source: GitSource, options: GitSourceRefreshOptions): Promise<boolean> => {
    // Without a way to resolve the commit the refresh starts at once and always counts as changed.
    const before = operations.resolveSourceVersion === undefined ? undefined : await commitOf(source);
    await refreshReally(source, options);
    return before === undefined || before !== await commitOf(source);
  };

  const start = (source: GitSource, options: GitSourceRefreshOptions, willRetry = false): Promise<void> => {
    const key = keyOf(source);
    const previous = states.get(source.id);
    const startedAt = (previous?.status === "refreshing" ? previous.startedAt : undefined) ?? now();
    setState(source.id, { status: "refreshing", startedAt });
    const running = refreshAndCompare(source, options).then(
      (changed) => {
        inFlight.delete(source.id);
        const finishedAt = now();
        successes.set(key, finishedAt);
        setState(source.id, { status: "refreshed", startedAt, finishedAt, changed });
      },
      (error: unknown) => {
        inFlight.delete(source.id);
        successes.delete(key);
        if (!willRetry) setState(source.id, { status: "failed", startedAt, finishedAt: now(), error: error instanceof Error ? error.message : String(error) });
        throw error;
      },
    );
    inFlight.set(source.id, { key, run: running });
    return running;
  };

  const isFresh = (key: string): boolean => {
    const finishedAt = successes.get(key);
    return finishedAt !== undefined && now() - finishedAt < FRESHNESS_WINDOW_MS;
  };

  // Background refreshes cannot prompt and are time-limited (D2), so a user call never joins one:
  // it waits for it to settle, then reuses its success (unless forced) or refreshes in the foreground.
  const userRuns = new Map<string, { readonly run: Promise<void>; readonly force: boolean; readonly noPrompt: boolean }>();

  const refreshInBackground = (source: GitSource): Promise<void> => {
    const key = keyOf(source);
    const running = inFlight.get(source.id);
    if (running) {
      if (running.key === key) return running.run;
      // Another selection of the Source is refreshing: this one follows it, unless the session stops first.
      const stopsBefore = stops;
      return running.run.catch(() => undefined).then(() => stops === stopsBefore ? refreshInBackground(source) : undefined);
    }
    if (isFresh(key)) return Promise.resolve();
    return start(source, { background: true });
  };

  const refreshForUser = (source: GitSource, force: boolean, noPrompt: boolean, willRetry: boolean): Promise<void> => {
    const key = keyOf(source);
    const pending = userRuns.get(key);
    // An unforced call may share any pending run; a forced one only another forced run.
    const shareable = pending !== undefined && (pending.force || !force);
    if (shareable && (noPrompt || !pending.noPrompt)) return pending.run;
    const run = (async () => {
      if (pending) {
        const succeeded = await pending.run.then(() => true, () => false);
        if (shareable && succeeded) return;
      }
      // A background refresh may start while this one waits, so wait until none is running.
      for (let running = inFlight.get(source.id); running; running = inFlight.get(source.id)) {
        await running.run.catch(() => undefined);
      }
      if (!force && isFresh(key)) return;
      await start(source, { background: false, ...(noPrompt ? { noPrompt } : {}) }, willRetry);
    })();
    const entry = { run, force, noPrompt };
    userRuns.set(key, entry);
    const forget = () => {
      if (userRuns.get(key) === entry) userRuns.delete(key);
    };
    run.then(forget, forget);
    return run;
  };

  const drain = () => {
    while (holds === 0 && quiet === undefined && backgroundRunning < BACKGROUND_CONCURRENCY && queue.length > 0) {
      const source = queue.shift()!;
      backgroundRunning += 1;
      void refreshInBackground(source)
        .catch(() => undefined)
        .finally(() => {
          backgroundRunning -= 1;
          drain();
        });
    }
  };

  return {
    refresh: (source, refreshOptions = {}) => refreshForUser(
      source, refreshOptions.force === true, refreshOptions.noPrompt === true, refreshOptions.willRetry === true),
    refreshedAt: (source) => successes.get(keyOf(source)),
    refreshInBackground(sources) {
      queue.push(...sources);
      drain();
    },
    snapshot: () => states,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    now,
    hold() {
      holds += 1;
      clearTimeout(quiet);
      quiet = undefined;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds -= 1;
        if (holds > 0) return;
        quiet = setTimeout(() => {
          quiet = undefined;
          drain();
        }, QUIET_AFTER_HOLD_MS);
        quiet.unref();
      };
    },
    stop() {
      stops += 1;
      queue.length = 0;
      clearTimeout(quiet);
      quiet = undefined;
    },
    async settled() {
      while (inFlight.size > 0 || userRuns.size > 0) {
        await Promise.allSettled([...inFlight.values(), ...userRuns.values()].map((entry) => entry.run));
      }
    },
  };
}

export type RefreshOutcome<Item> =
  | { readonly item: Item; readonly ok: true }
  | { readonly item: Item; readonly ok: false; readonly error: unknown };

/**
 * Refreshes several Git Sources for a user and returns their final outcomes in the listed order.
 * The first pass runs a few at a time with `noPrompt`; items of one Source share its cache, so they
 * run one after another. Each failure is then retried once, one at a time, so at most one retry can
 * ask for credentials.
 */
export async function refreshConcurrently<Item>(
  items: readonly Item[],
  sourceIdOf: (item: Item) => string,
  refresh: (item: Item, options: Pick<SourceRefreshOptions, "noPrompt" | "willRetry">) => Promise<unknown>,
): Promise<readonly RefreshOutcome<Item>[]> {
  const attempt = (item: Item, options: Pick<SourceRefreshOptions, "noPrompt" | "willRetry">): Promise<RefreshOutcome<Item>> =>
    refresh(item, options).then(
      () => ({ item, ok: true }),
      (error: unknown) => ({ item, ok: false, error }),
    );

  const groups = new Map<string, number[]>();
  items.forEach((item, index) => {
    const sourceId = sourceIdOf(item);
    groups.set(sourceId, [...(groups.get(sourceId) ?? []), index]);
  });
  const outcomes = new Array<RefreshOutcome<Item>>(items.length);
  // The workers share one iterator, so each group is taken once.
  const pending = groups.values();
  await Promise.all(Array.from({ length: Math.min(USER_CONCURRENCY, groups.size) }, async () => {
    for (const indexes of pending) {
      for (const index of indexes) outcomes[index] = await attempt(items[index]!, { noPrompt: true, willRetry: true });
    }
  }));

  for (const [index, outcome] of outcomes.entries()) {
    if (!outcome.ok) outcomes[index] = await attempt(outcome.item, {});
  }
  return outcomes;
}

/**
 * Routes `refreshSource` and `refreshProjectSource` through the session, so previews, Updates and
 * Packages share and reuse refreshes. Built-in and unregistered ids keep the plain behavior and errors.
 */
export function withRefreshSession(operations: SourceOperations, session: SourceRefreshSession): SourceOperations {
  const refreshProjectSource = operations.refreshProjectSource;
  // The reads the views load Source content with hold the background queue while they run.
  const reading = <Args extends unknown[], Result>(read: (...args: Args) => Promise<Result>) => async (...args: Args): Promise<Result> => {
    const release = session.hold();
    try {
      return await read(...args);
    } finally {
      release();
    }
  };
  // Called through `operations`: the real operations are class instances whose methods need their receiver.
  return {
    ...operations,
    listSources: reading(() => operations.listSources()),
    selectSources: reading((sourceIds) => operations.selectSources(sourceIds)),
    ...(operations.resolveProjectSource === undefined ? {} : { resolveProjectSource: reading((source) => operations.resolveProjectSource!(source)) }),
    ...(operations.discoverSkills === undefined ? {} : { discoverSkills: reading((sourceIds) => operations.discoverSkills!(sourceIds)) }),
    ...(operations.resolveSourceVersion === undefined ? {} : { resolveSourceVersion: reading((...args: Parameters<NonNullable<SourceOperations["resolveSourceVersion"]>>) => operations.resolveSourceVersion!(...args)) }),
    ...(operations.readSkillTreeSnapshot === undefined ? {} : { readSkillTreeSnapshot: reading((source, skillPath) => operations.readSkillTreeSnapshot!(source, skillPath)) }),
    ...(operations.listUserGlobalInstallations === undefined ? {} : { listUserGlobalInstallations: reading(() => operations.listUserGlobalInstallations!()) }),
    async refreshSource(sourceId, options) {
      const source = (await operations.listSources()).find((candidate): candidate is GitSource => candidate.kind === "git" && candidate.id === sourceId);
      if (!source) return operations.refreshSource(sourceId, options);
      await session.refresh(source, options);
      return source;
    },
    ...(refreshProjectSource === undefined ? {} : {
      async refreshProjectSource(projectSource, options) {
        const source = resolveProjectSource(projectSource);
        if (source.kind !== "git") return refreshProjectSource(projectSource, options);
        await session.refresh(source, options);
        return source;
      },
    }),
  };
}
