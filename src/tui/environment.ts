import { createAgentOperations, type AgentOperations } from "../agent-flow.js";
import type { AppEnvironment } from "../app-flow.js";
import { createMcpOperations, type McpOperations } from "../mcp-flow.js";
import { createPackageOperations, type PackageEnvironment, type PackageOperations } from "../package-flow.js";
import type { ProjectInstallationOptions, ProjectSkillTreeAccess } from "../project-installation.js";
import type { ProjectManifestStore } from "../project-manifest.js";
import type { SourceRefreshSession } from "../source-refresh-session.js";
import type { SourceOperations } from "../sources.js";

/** Package operations for the TUI; tests inject a fake, the default builds the real flow. */
export interface TuiPackagesEnvironment {
  readonly packages?: PackageOperations;
  /** Overrides for the default Package flow; the view's home directory is the base. */
  readonly packagesEnvironment?: PackageEnvironment;
}

/**
 * Where the TUI installs and reads installations. Every field is optional so
 * embedders and tests inject fakes; defaults mirror the CLI (real home and cwd).
 */
export interface TuiEnvironment extends TuiPackagesEnvironment {
  readonly appEnvironment?: AppEnvironment;
  /** Agent definition operations; defaults to the real flow over `homeDirectory`. */
  readonly agents?: AgentOperations;
  /** MCP server operations; defaults to the real flow over the view's Source operations. */
  readonly mcp?: McpOperations;
  readonly homeDirectory?: string;
  readonly projectRoot?: string;
  /** Directory the Profile import/export browser opens in; defaults to `projectRoot`, then cwd. */
  readonly startDirectory?: string;
  readonly sourceAccess?: ProjectSkillTreeAccess;
  readonly installationOptions?: Omit<ProjectInstallationOptions, "projectRoot" | "sourceAccess">;
  readonly projectManifestStore?: ProjectManifestStore;
  /** Lets Updates tell a reused recent refresh from a new one. */
  readonly refreshSession?: SourceRefreshSession;
  /** Refreshes the registered Git Sources in the background on start; defaults to true. */
  readonly refreshOnStart?: boolean;
}

/** The Package operations a view uses: the injected fake, or the real flow over this environment. */
export function packageOperationsOf(environment: TuiEnvironment): PackageOperations {
  return environment.packages ?? createPackageOperations({
    ...(environment.homeDirectory === undefined ? {} : { homeDirectory: environment.homeDirectory }),
    ...environment.packagesEnvironment,
  });
}

/** The Agent definition operations a view uses: the injected fake, or the real flow over this environment. */
export function agentOperationsOf(environment: TuiEnvironment): AgentOperations {
  return environment.agents ?? createAgentOperations({
    ...(environment.homeDirectory === undefined ? {} : { homeDirectory: environment.homeDirectory }),
  });
}

/** The MCP server operations a view uses: the injected fake, or the real flow over its Source operations. */
export function mcpOperationsOf(environment: TuiEnvironment, sourceOperations: SourceOperations): McpOperations {
  return environment.mcp ?? createMcpOperations({ sourceOperations });
}
