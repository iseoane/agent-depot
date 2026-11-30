import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

import { formatProgressLabel, type FlowProgress } from "../flow-progress.js";
import { errorText } from "./batch.js";
import type { TuiEnvironment } from "./environment.js";
import type { SourceOperations } from "../sources.js";
import { BROWSE, type UpdatesMode } from "./updates-mode.js";
import type { UpdatesSnapshot } from "./updates-keys.js";
import { CHECKING, emptyData, PHASE_LABEL, REFRESHING, type LoadState, type UpdatesMessage } from "./updates-model.js";
import { busy } from "./working-model.js";
import { dataChangedBy, type DataKind } from "./reload-scope.js";
import { appliedActions, loadUpdateRows, prepareUpdates, runUpdates, type PreparedUpdates, type ScopedPath, type UpdatesData, type UpdatesPhase } from "./updates.js";

/** What loading, previewing and applying updates need from the Updates view. */
export interface UpdatesFlowInputs {
  readonly operations: SourceOperations;
  readonly env: TuiEnvironment;
  readonly clock: () => number;
  readonly mounted: MutableRefObject<boolean>;
  readonly checkedRef: MutableRefObject<readonly string[]>;
  readonly latest: () => UpdatesSnapshot;
  readonly setChecked: (next: readonly string[]) => void;
  readonly setCursor: (next: number) => void;
  readonly setMode: (next: UpdatesMode) => void;
  /** The mode as of now, so a check that continues an action keeps its clock. */
  readonly modeRef: MutableRefObject<UpdatesMode>;
  readonly setMessage: (next: UpdatesMessage | undefined) => void;
}

export interface UpdatesFlow {
  readonly state: LoadState;
  /**
   * Checks for updates, fetching the Git sources first when `refresh` is set; `force` skips a recent refresh.
   * `kinds` limits the check to those kinds of item and keeps the rest of the list as it was.
   */
  readonly load: (refresh: boolean, force?: boolean, kinds?: ReadonlySet<DataKind>) => Promise<void>;
  /** Prepares the preview of the selected updates. */
  readonly startPreview: () => Promise<void>;
  readonly apply: (prepared: PreparedUpdates, confirmedPaths: readonly ScopedPath[]) => Promise<void>;
}

export function useUpdatesFlow(inputs: UpdatesFlowInputs): UpdatesFlow {
  const { operations, env, clock, mounted, checkedRef, latest, setChecked, setCursor, setMode, modeRef, setMessage } = inputs;
  const [state, setState] = useState<LoadState>(() => ({ status: "loading", label: REFRESHING, startedAt: clock() }));
  const loadToken = useRef(0);
  // The list as of the latest render, which a check of some kinds keeps for the others.
  const shown = useRef<UpdatesData | undefined>(undefined);
  shown.current = state.status === "ready" ? state.data : undefined;
  const pendingAnswer = useRef<((done: boolean) => void) | undefined>(undefined);
  useEffect(() => () => {
    pendingAnswer.current?.(false);
  }, []);

  const load = useCallback(async (refresh: boolean, force = false, kinds?: ReadonlySet<DataKind>) => {
    const token = ++loadToken.current;
    const previous = shown.current;
    // The check after an applied update continues that update's clock; a check from browsing starts one.
    const running = busy(refresh ? REFRESHING : CHECKING, modeRef.current, clock);
    const phase = (next: UpdatesPhase) => {
      if (!mounted.current || token !== loadToken.current) return;
      setState({ status: "loading", label: PHASE_LABEL[next], startedAt: running.startedAt });
    };
    setChecked([]);
    setCursor(0);
    setMode(running);
    let next: LoadState;
    try {
      next = { status: "ready", data: await loadUpdateRows(operations, env, { refresh, force, onPhase: phase, now: clock, kinds, previous }) };
    } catch (error) {
      // The scopes are read separately, so this is unexpected; show it as the check's result.
      next = { status: "ready", data: emptyData(errorText(error), clock()) };
    }
    // A newer check (`r`) supersedes this one.
    if (!mounted.current || token !== loadToken.current) return;
    setState(next);
    setMode(BROWSE);
  }, [operations, env, mounted, setMode, modeRef, setChecked, setCursor, clock]);

  const startPreview = async () => {
    const { data: current, updatable: listed } = latest();
    if (!current) return;
    const selected = listed.filter((row) => checkedRef.current.includes(row.key));
    if (selected.length === 0) {
      setMessage({ kind: "error", lines: ["Select at least one update with space or a"] });
      return;
    }
    setMessage(undefined);
    setMode(busy("Preparing preview…", undefined, clock));
    try {
      const prepared = await prepareUpdates(current, selected);
      if (mounted.current) setMode({ kind: "preview", prepared, cursor: 0 });
    } catch (error) {
      if (!mounted.current) return;
      setMessage({ kind: "error", lines: [errorText(error)] });
      setMode(BROWSE);
    }
  };

  const apply = async (prepared: PreparedUpdates, confirmedPaths: readonly ScopedPath[]) => {
    const running = busy("Applying updates…", undefined, clock);
    setMode(running);
    let result: UpdatesMessage;
    try {
      const progress = (event: FlowProgress) => {
        if (mounted.current) setMode(busy(formatProgressLabel(event), running, clock));
      };
      const outcome = await runUpdates(prepared, confirmedPaths, (plan, reason) => new Promise<boolean>(resolve => {
        if (!mounted.current) { resolve(false); return; }
        const answer = (done: boolean) => {
          pendingAnswer.current = undefined;
          resolve(done);
        };
        pendingAnswer.current = answer;
        setMode({ kind: "manual", plan, reason, answer, cursor: 0, startedAt: running.startedAt });
      }), progress);
      result = { kind: outcome.failed === 0 ? "ok" : "error", lines: outcome.lines };
    } catch (error) {
      result = { kind: "error", lines: [errorText(error)] };
    }
    if (!mounted.current) return;
    // The sources were fetched for the check that was just applied; only the kinds applied changed.
    // The summary lands with the refreshed list, so no check is still writing when the view reports done.
    await load(false, false, dataChangedBy(appliedActions(prepared)));
    if (!mounted.current) return;
    setMessage(result);
  };

  return { state, load, startPreview, apply };
}
