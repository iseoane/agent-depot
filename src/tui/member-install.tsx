import type { Key } from "ink";

import { describeAgentInstallPlan, type AgentInstallPlan, type AgentOperations } from "../agent-flow.js";
import { describeMcpPlan, type McpOperations } from "../mcp-flow.js";
import type { Source, SourceOperations } from "../sources.js";
import { errorText } from "./batch.js";
import { singleLine } from "./catalog-tree.js";
import { answerPaged } from "./mode-keys.js";
import { PagedPreview } from "./panel-parts.js";
import { usePreviewGeometry, type PreviewChrome, type PreviewGeometry } from "./preview-window.js";
import type { ViewMessage } from "./view-state.js";
import { busy, type Busy } from "./working-model.js";

/** The preview of one agent or MCP server install; `confirm` is the only thing that writes or runs a Host command. */
export interface MemberPreviewMode {
  readonly kind: "member-preview";
  readonly member: "agent" | "mcp";
  readonly lines: readonly string[];
  readonly chrome: PreviewChrome;
  readonly cursor: number;
  /** What the busy line says while `confirm` runs. */
  readonly running: string;
  readonly confirm: () => Promise<ViewMessage>;
}

/** What a view gives the install flow, so the Agents view and the Catalog both run it. */
export interface MemberInstallHost {
  setMode(mode: MemberPreviewMode | Busy): void;
  /** Returns the view to browsing after a cancel. */
  browse(): void;
  setMessage(message: ViewMessage | undefined): void;
  isMounted(): boolean;
  /** Reports the result and reloads the view's listings. */
  finish(result: ViewMessage): Promise<void>;
}

/** Either a preview waiting for `y`, or a result when there is nothing to confirm. */
type Prepared =
  | { readonly preview: Omit<MemberPreviewMode, "kind" | "cursor"> }
  | { readonly result: ViewMessage };

async function startInstall(host: MemberInstallHost, label: string, prepare: () => Promise<Prepared>): Promise<void> {
  host.setMessage(undefined);
  host.setMode(busy(label));
  try {
    const prepared = await prepare();
    if (!host.isMounted()) return;
    if ("result" in prepared) await host.finish(prepared.result);
    else host.setMode({ kind: "member-preview", cursor: 0, ...prepared.preview });
  } catch (error) {
    await host.finish({ kind: "error", text: errorText(error) });
  }
}

/** A Git Source is refreshed before the preview, so `y` installs what the preview shows. */
async function refreshed(operations: SourceOperations, source: Source): Promise<Source> {
  if (source.kind !== "git") return source;
  try {
    return await operations.refreshSource(source.id);
  } catch (error) {
    throw new Error(`Source ${source.id} could not be refreshed, so nothing was installed: ${errorText(error)}`);
  }
}

function agentChrome(plan: AgentInstallPlan): PreviewChrome {
  const name = singleLine(plan.candidate.name);
  return plan.outcome === "conflict"
    ? { title: "Install Agent definition", action: `Overwrite the existing file with ${name}`, consequence: `Overwrite the existing file with ${name}? y/n` }
    : { title: "Install Agent definition", action: `Install ${name}`, consequence: `Install ${name}? y/n` };
}

/** Installs the Agent definition at `definition.path` of `source`, as the Source offers it after the refresh. */
export function startAgentInstall(
  host: MemberInstallHost,
  { operations, agents }: { readonly operations: SourceOperations; readonly agents: AgentOperations },
  source: Source,
  definition: { readonly name: string; readonly path: string },
): Promise<void> {
  const { path } = definition;
  const name = singleLine(definition.name);
  return startInstall(host, `Refreshing the Source and preparing the install of ${name}…`, async () => {
    const current = await refreshed(operations, source);
    const candidate = (await agents.discover([current])).candidates.find((entry) => entry.path === path);
    if (candidate === undefined) throw new Error(`${singleLine(path)} is no longer offered by Source ${current.id}`);
    const plan = await agents.planInstall(current, candidate);
    if (plan.outcome === "unchanged") return { result: { kind: "ok", text: `${name} is already installed and unchanged` } };
    const planned = singleLine(plan.candidate.name);
    return {
      preview: {
        member: "agent",
        lines: describeAgentInstallPlan(plan),
        chrome: agentChrome(plan),
        running: `Installing ${planned}…`,
        confirm: async () => {
          const result = await agents.install(plan, { overwrite: plan.outcome === "conflict" });
          return result.status === "refused"
            ? { kind: "error", text: result.reason! }
            : { kind: "ok", text: `Installed ${planned} (${plan.candidate.host}): ${singleLine(plan.destination)}` };
        },
      },
    };
  });
}

/** Adds the server `name` of `source` to Claude Code, the only Host with a documented MCP CLI. */
export function startMcpInstall(
  host: MemberInstallHost,
  { operations, mcp }: { readonly operations: SourceOperations; readonly mcp: McpOperations },
  source: Source,
  declaredName: string,
): Promise<void> {
  const name = singleLine(declaredName);
  return startInstall(host, `Refreshing the Source and preparing the install of ${name}…`, async () => {
    const current = await refreshed(operations, source);
    const plan = await mcp.planInstall(current.id, declaredName, "claude");
    return {
      preview: {
        member: "mcp",
        lines: describeMcpPlan(plan),
        chrome: { title: "Install MCP server", action: `Install ${name}`, consequence: `Install ${name} on claude? y/n` },
        running: `Adding ${name} to Claude Code…`,
        confirm: async () => {
          const result = await mcp.execute(plan, true);
          return result.status === "failed"
            ? { kind: "error", text: `MCP server ${name}: failed: ${result.reason}` }
            : { kind: "ok", text: `MCP server ${name}: ${result.status}` };
        },
      },
    };
  });
}

/** `y` runs only once the whole preview has been shown; `n` and Esc change nothing. */
export function handleMemberPreviewKey(
  host: MemberInstallHost,
  previewGeometry: PreviewGeometry,
  mode: MemberPreviewMode,
  input: string,
  key: Key,
): void {
  answerPaged(previewGeometry(mode.lines, mode.cursor, mode.chrome), mode.cursor, input, key, {
    moveTo: (cursor) => host.setMode({ ...mode, cursor }),
    yes: () => {
      host.setMode(busy(mode.running));
      void mode.confirm().then(
        (result) => host.finish(result),
        (error: unknown) => host.finish({ kind: "error", text: errorText(error) }),
      );
    },
    no: () => {
      host.setMessage({ kind: "ok", text: "Cancelled; nothing changed" });
      host.browse();
    },
  });
}

export function MemberPreviewPanel({ mode }: { readonly mode: MemberPreviewMode }) {
  const viewport = usePreviewGeometry()(mode.lines, mode.cursor, mode.chrome);
  return <PagedPreview lines={mode.lines} viewport={viewport} />;
}
