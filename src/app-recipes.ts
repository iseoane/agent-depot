import {
  parsePortableInstallationMethod, PROJECT_HOSTS, type ProjectHost,
} from "./project-manifest.js";

export const APP_GITHUB_PATTERN = "^[\\w-][\\w.-]*/[\\w-][\\w.-]*$";
export const APP_NPM_PATTERN = "^(?:@[a-z0-9~-][a-z0-9._~-]*/)?[a-z0-9~-][a-z0-9._~-]*$";

export const APP_SKILL_PATTERN = "^(?!\\*+$)(?!\\s*$)[^/\\\\\\u0000]+$";

/** A command run after its step's main argv succeeds, in declaration order. */
export interface AppCommand {
  readonly argv: readonly [string, ...string[]];
}

export interface AppStep {
  readonly argv?: readonly [string, ...string[]];
  readonly manual?: string;
  readonly then?: readonly AppCommand[];
}

export interface AppVersion {
  readonly argv: readonly [string, ...string[]];
  readonly pattern: string;
}

export interface AppRecipe {
  readonly name: string;
  readonly platform?: "linux" | "windows" | "darwin";
  readonly homepage?: string;
  readonly install: AppStep;
  readonly update: AppStep;
  readonly uninstall: AppStep;
  readonly version: AppVersion;
  readonly latest?: AppVersion | { readonly github: string } | { readonly npm: string };
  readonly setup?: Partial<Record<ProjectHost, AppStep>>;
  readonly teardown?: Partial<Record<ProjectHost, AppStep>>;
  readonly skills?: readonly string[];
}

function object(value: unknown, keys: readonly string[], field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${field}: expected an object`);
  }
  const record = value as Record<string, unknown>;
  const unsupported = Object.keys(record).find((key) => !keys.includes(key));
  if (unsupported !== undefined) throw new Error(`${field}.${unsupported}: unsupported recipe field`);
  return record;
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field}: expected non-empty text`);
  return value;
}

function argv(value: unknown, field: string): readonly [string, ...string[]] {
  return parsePortableInstallationMethod({ kind: "command", argv: value }, { label: `${field}:` }).argv;
}

function then(value: unknown, field: string): readonly AppCommand[] {
  if (!Array.isArray(value)) throw new Error(`${field}: expected an array`);
  if (value.length === 0) throw new Error(`${field}: expected at least one command`);
  return value.map((entry, index) => {
    const label = `${field}[${index + 1}]`;
    const item = object(entry, ["argv"], label);
    if (item.argv === undefined) throw new Error(`${label}: command needs argv`);
    return { argv: argv(item.argv, `${label}.argv`) };
  });
}

function step(value: unknown, field: string): AppStep {
  const item = object(value, ["argv", "manual", "then"], field);
  if (item.argv === undefined && item.manual === undefined) {
    throw new Error(`${field}: step needs argv or manual`);
  }
  if (item.then !== undefined && item.argv === undefined) throw new Error(`${field}.then: requires ${field}.argv`);
  return {
    ...(item.argv === undefined ? {} : { argv: argv(item.argv, `${field}.argv`) }),
    ...(item.manual === undefined ? {} : { manual: text(item.manual, `${field}.manual`) }),
    ...(item.then === undefined ? {} : { then: then(item.then, `${field}.then`) }),
  };
}

function version(value: unknown, field: string): AppVersion {
  const item = object(value, ["argv", "pattern"], field);
  const pattern = text(item.pattern, `${field}.pattern`);
  try {
    new RegExp(pattern);
  } catch (error) {
    throw new Error(`${field}.pattern: ${error instanceof Error ? error.message : String(error)}`);
  }
  // Count captures while ignoring escapes, character classes and non-capturing/lookaround groups.
  let captures = 0;
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === "\\") {
      i++;
      continue;
    }
    if (pattern[i] === "[") inClass = true;
    if (pattern[i] === "]") inClass = false;
    const namedCapture = /^\?<[^=!]/u.test(pattern.slice(i + 1));
    if (!inClass && pattern[i] === "(" && (pattern[i + 1] !== "?" || namedCapture)) captures++;
  }
  if (captures !== 1) throw new Error(`${field}.pattern: expected exactly one capture group`);
  return { argv: argv(item.argv, `${field}.argv`), pattern };
}

function hosts(value: unknown, field: string): Partial<Record<ProjectHost, AppStep>> {
  return Object.fromEntries(Object.entries(object(value, PROJECT_HOSTS, field)).map(
    ([host, item]) => [host, step(item, `${field}.${host}`)],
  ));
}

function latest(value: unknown): AppRecipe["latest"] {
  const item = object(value, ["github", "npm", "argv", "pattern"], "latest");
  if (Object.keys(item).length === 1 && item.github !== undefined) {
    const github = text(item.github, "latest.github");
    if (!new RegExp(APP_GITHUB_PATTERN).test(github)) throw new Error("latest.github: expected owner/repo");
    return { github };
  }
  if (Object.keys(item).length === 1 && item.npm !== undefined) {
    const npm = text(item.npm, "latest.npm");
    if (npm.length > 214 || !new RegExp(APP_NPM_PATTERN).test(npm) || ["node_modules", "favicon.ico"].includes(npm)) {
      throw new Error("latest.npm: expected a valid npm package name");
    }
    return { npm };
  }
  return version(item, "latest");
}

export function parseAppRecipe(value: unknown): AppRecipe {
  const item = object(value, [
    "name", "platform", "homepage", "install", "update", "uninstall", "version",
    "latest", "setup", "teardown", "skills",
  ], "recipe");
  if (item.platform !== undefined && (
    typeof item.platform !== "string" || !["linux", "windows", "darwin"].includes(item.platform)
  )) {
    throw new Error("platform: unsupported platform");
  }
  let skills: string[] | undefined;
  if (item.skills !== undefined) {
    if (!Array.isArray(item.skills)) throw new Error("skills: expected a list");
    skills = [];
    for (const [index, skill] of item.skills.entries()) {
      const pattern = text(skill, `skills[${index}]`);
      if (!new RegExp(APP_SKILL_PATTERN, "u").test(pattern)) {
        throw new Error(`skills[${index}]: expected a non-empty name pattern without path separators or NUL, and not only stars`);
      }
      skills.push(pattern);
    }
  }
  return {
    name: text(item.name, "name"),
    install: step(item.install, "install"),
    update: step(item.update, "update"),
    uninstall: step(item.uninstall, "uninstall"),
    version: version(item.version, "version"),
    ...(item.platform === undefined ? {} : { platform: item.platform as AppRecipe["platform"] }),
    ...(item.homepage === undefined ? {} : { homepage: text(item.homepage, "homepage") }),
    ...(item.latest === undefined ? {} : { latest: latest(item.latest) }),
    ...(item.setup === undefined ? {} : { setup: hosts(item.setup, "setup") }),
    ...(item.teardown === undefined ? {} : { teardown: hosts(item.teardown, "teardown") }),
    ...(skills === undefined ? {} : { skills }),
  };
}
