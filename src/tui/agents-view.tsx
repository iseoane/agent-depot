import { Box } from "ink";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { AgentCandidate, AgentDiscovery } from "../agent-discovery.js";
import {
  createAgentOperations, describeAgentInstallPlan, describeAgentRemovalPlan,
  type AgentInstallation, type AgentInstallPlan, type AgentRemovalPlan,
} from "../agent-flow.js";
import type { Source, SourceOperations } from "../sources.js";
import type { TuiEnvironment } from "./environment.js";
import { errorText } from "./batch.js";
import { useKeys } from "./keys.js";
import { answerPaged, moveCursor } from "./mode-keys.js";
import { BorderPanel, ListFooter, PagedPreview, Working } from "./panel-parts.js";
import { usePreviewGeometry, type PreviewChrome } from "./preview-window.js";
import { Text } from "./safe-text.js";
import { rowStyle, theme } from "./theme.js";
import { useMirrored, useMounted, type ViewMessage } from "./view-state.js";
import { computeWindow, useListHeight } from "./window.js";
import { busy, type Busy } from "./working-model.js";

/** One listed Agent definition: what a Source offers, what is installed, or both. */
interface AgentRow {
  readonly candidate?: AgentCandidate;
  readonly installation?: AgentInstallation;
}

type Mode =
  | { readonly kind: "browse" }
  | Busy
  | { readonly kind: "install"; readonly plan: AgentInstallPlan; readonly cursor: number }
  | { readonly kind: "remove"; readonly plan: AgentRemovalPlan; readonly cursor: number };

interface Loaded {
  readonly rows: readonly AgentRow[];
  readonly discovery: AgentDiscovery;
  readonly sources: readonly Source[];
}

function buildRows(discovery: AgentDiscovery, installed: readonly AgentInstallation[]): readonly AgentRow[] {
  const matches = (candidate: AgentCandidate, entry: AgentInstallation) =>
    entry.host === candidate.host && entry.sourceId === candidate.sourceId && entry.sourcePath === candidate.path;
  const offered = discovery.candidates.map((candidate): AgentRow => {
    const installation = installed.find((entry) => matches(candidate, entry));
    return installation === undefined ? { candidate } : { candidate, installation };
  });
  const orphans = installed
    .filter((entry) => !discovery.candidates.some((candidate) => matches(candidate, entry)))
    .map((installation): AgentRow => ({ installation }));
  return [...offered, ...orphans];
}

function rowLabel({ candidate, installation }: AgentRow): string {
  const name = candidate?.name ?? installation!.name;
  const host = candidate?.host ?? installation!.host;
  const state = installation === undefined ? "" : installation.status === "ok" ? "  [installed]" : `  [installed, ${installation.status}]`;
  const detail = candidate === undefined ? "its Source no longer offers it" : candidate.description;
  return `${name}  ${host}${state}  ${detail}`;
}

function installChrome(plan: AgentInstallPlan): PreviewChrome {
  const { name } = plan.candidate;
  return plan.outcome === "conflict"
    ? { title: "Install Agent definition", action: `Overwrite the existing file with ${name}`, consequence: `Overwrite the existing file with ${name}? y/n` }
    : { title: "Install Agent definition", action: `Install ${name}`, consequence: `Install ${name}? y/n` };
}

function removeChrome(plan: AgentRemovalPlan): PreviewChrome {
  const { name } = plan.record;
  return plan.outcome === "modified"
    ? { title: "Remove Agent definition", action: `Remove the modified ${name}`, consequence: `Delete the modified file of ${name}? y/n` }
    : { title: "Remove Agent definition", action: `Remove ${name}`, consequence: `Remove ${name}? y/n` };
}

/** Agent definitions of every registered Source and the installed ones; writes go through the core Agent flow after a preview. */
export function AgentsView({ operations, environment = {}, onCapturingChange, listHeight }: {
  readonly operations: SourceOperations;
  readonly environment?: TuiEnvironment | undefined;
  readonly onCapturingChange?: (value: boolean) => void;
  readonly listHeight?: number;
}) {
  const agents = useMemo(() => environment.agents ?? createAgentOperations({
    ...(environment.homeDirectory === undefined ? {} : { homeDirectory: environment.homeDirectory }),
  }), [environment]);
  const mounted = useMounted();
  const previewGeometry = usePreviewGeometry();
  const [mode, modeRef, setModeState] = useMirrored<Mode>({ kind: "browse" });
  const setMode = useCallback((next: Mode) => {
    onCapturingChange?.(next.kind !== "browse");
    setModeState(next);
  }, [onCapturingChange, setModeState]);
  const [loaded, setLoaded] = useState<Loaded | undefined>(undefined);
  const [cursor, cursorRef, cursorTo] = useMirrored(0);
  const [message, setMessage] = useState<ViewMessage | undefined>(undefined);
  const height = useListHeight(listHeight, 5);

  const load = useCallback(async () => {
    try {
      const sources = await operations.listSources();
      const discovery = await agents.discover(sources);
      const rows = buildRows(discovery, await agents.list());
      if (mounted.current) setLoaded({ rows, discovery, sources });
    } catch (error) {
      if (mounted.current) setMessage({ kind: "error", text: errorText(error) });
    }
  }, [operations, agents, mounted]);
  useEffect(() => { void load(); }, [load]);

  const finish = async (result: ViewMessage) => {
    await load();
    if (!mounted.current) return;
    setMessage(result);
    setMode({ kind: "browse" });
  };

  const startInstall = async (candidate: AgentCandidate) => {
    setMessage(undefined);
    setMode(busy(`Refreshing the Source and preparing the install of ${candidate.name}…`));
    try {
      let source = loaded!.sources.find((entry) => entry.id === candidate.sourceId)!;
      let current = candidate;
      if (source.kind === "git") {
        source = await operations.refreshSource(source.id);
        const fresh = (await agents.discover([source])).candidates.find((entry) => entry.path === candidate.path);
        if (fresh === undefined) throw new Error(`${candidate.path} is no longer offered by Source ${source.id}`);
        current = fresh;
      }
      const plan = await agents.planInstall(source, current);
      if (!mounted.current) return;
      if (plan.outcome === "unchanged") await finish({ kind: "ok", text: `${candidate.name} is already installed and unchanged` });
      else setMode({ kind: "install", plan, cursor: 0 });
    } catch (error) {
      await finish({ kind: "error", text: errorText(error) });
    }
  };

  const startRemoval = async (installation: AgentInstallation) => {
    setMessage(undefined);
    setMode(busy(`Preparing the removal of ${installation.name}…`));
    try {
      const plan = await agents.planRemoval(installation.host, installation.destination);
      if (mounted.current) setMode({ kind: "remove", plan, cursor: 0 });
    } catch (error) {
      await finish({ kind: "error", text: errorText(error) });
    }
  };

  const confirmInstall = async (plan: AgentInstallPlan) => {
    setMode(busy(`Installing ${plan.candidate.name}…`));
    try {
      const result = await agents.install(plan, { overwrite: plan.outcome === "conflict" });
      await finish(result.status === "refused"
        ? { kind: "error", text: result.reason! }
        : { kind: "ok", text: `Installed ${plan.candidate.name} (${plan.candidate.host}): ${plan.destination}` });
    } catch (error) {
      await finish({ kind: "error", text: errorText(error) });
    }
  };

  const confirmRemoval = async (plan: AgentRemovalPlan) => {
    const { record } = plan;
    setMode(busy(`Removing ${record.name}…`));
    try {
      const result = await agents.remove(plan, { overwrite: plan.outcome === "modified" });
      await finish(result.status === "refused"
        ? { kind: "error", text: result.reason! }
        : { kind: "ok", text: `Removed ${record.name} (${record.host}): ${record.destination}` });
    } catch (error) {
      await finish({ kind: "error", text: errorText(error) });
    }
  };

  const rows = loaded?.rows ?? [];
  const installPreviewLines = mode.kind === "install" ? describeAgentInstallPlan(mode.plan) : [];
  const removePreviewLines = mode.kind === "remove" ? describeAgentRemovalPlan(mode.plan) : [];

  useKeys((input, key) => {
    const current = modeRef.current;
    if (current.kind === "busy") return;
    if (current.kind === "install" || current.kind === "remove") {
      const lines = current.kind === "install" ? describeAgentInstallPlan(current.plan) : describeAgentRemovalPlan(current.plan);
      const chrome = current.kind === "install" ? installChrome(current.plan) : removeChrome(current.plan);
      answerPaged(previewGeometry(lines, current.cursor, chrome), current.cursor, input, key, {
        moveTo: (next) => setMode({ ...current, cursor: next }),
        yes: () => { void (current.kind === "install" ? confirmInstall(current.plan) : confirmRemoval(current.plan)); },
        no: () => { setMessage({ kind: "ok", text: "Cancelled; nothing changed" }); setMode({ kind: "browse" }); },
      });
      return;
    }
    const next = moveCursor(cursorRef.current, rows.length, input, key);
    if (next !== undefined) {
      cursorTo(Math.max(0, next));
      return;
    }
    const row = rows[cursorRef.current];
    if (input === "r") void load();
    else if ((input === "i" || key.return) && row?.candidate !== undefined) void startInstall(row.candidate);
    else if (input === "u" && row?.installation !== undefined) void startRemoval(row.installation);
    else if (input === "i" || input === "u") setMessage({ kind: "error", text: input === "i" ? "Select an Agent definition a Source offers to install" : "Select an installed Agent definition to remove" });
  });

  if (mode.kind === "install") return <PagedPreview lines={installPreviewLines} viewport={previewGeometry(installPreviewLines, mode.cursor, installChrome(mode.plan))} />;
  if (mode.kind === "remove") return <PagedPreview lines={removePreviewLines} viewport={previewGeometry(removePreviewLines, mode.cursor, removeChrome(mode.plan))} />;
  const window = computeWindow(rows.length, cursor, height);
  return (
    <Box flexDirection="column">
      <BorderPanel title="Agent definitions">
        {loaded === undefined ? <Text color={theme.legend}>Loading…</Text> : rows.length === 0
          ? <Text color={theme.legend}>No Source offers an Agent definition in a Host directory.</Text>
          : rows.slice(window.start, window.end).map((row, offset) => {
            const index = window.start + offset;
            return <Text key={index} {...rowStyle(index === cursor)} color={theme.value} wrap="truncate-end">
              {index === cursor ? "> " : "  "}{rowLabel(row)}
            </Text>;
          })}
        {loaded?.discovery.unsupportedHosts.map((unsupported) =>
          <Text key={unsupported.host} color={theme.muted}>Unsupported host {unsupported.host}: {unsupported.reason}</Text>)}
        <Text color={theme.legend}>j/k move · i install · u remove · r reload</Text>
      </BorderPanel>
      {mode.kind === "busy" ? <Working label={mode.label} since={mode.startedAt} /> : null}
      <ListFooter indicator={window.indicator} selectedCount={0} message={message} />
    </Box>
  );
}
