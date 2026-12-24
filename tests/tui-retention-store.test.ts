import assert from "node:assert/strict";
import { test } from "node:test";

import type { InstallationsData } from "../src/tui/installations.js";
import { dataChangedBy } from "../src/tui/reload-scope.js";
import { createViewRetention, invalidateRetention } from "../src/tui/view-retention.js";

const data = { sources: [] } as unknown as InstallationsData;

test("invalidating drops what was kept and moves the generation past loads that began earlier", () => {
  const retention = createViewRetention();
  const began = retention.generation;
  retention.installations = data;
  retention.catalogKey = "all";
  invalidateRetention(retention);
  assert.equal(retention.installations, undefined);
  assert.equal(retention.catalogKey, undefined);
  assert.equal(retention.catalogSkills, undefined);
  assert.equal(retention.catalogApps, undefined);
  assert.equal(retention.installed, undefined);
  assert.notEqual(retention.generation, began, "a load that began before the invalidation must see a different generation");
});

test("invalidating without a retention is a no-op", () => {
  assert.doesNotThrow(() => invalidateRetention(undefined));
});

test("invalidating one data kind keeps what the other kinds are shown from", () => {
  const retention = createViewRetention();
  const catalog = { status: "ready", skills: [], bundles: [], activeBundles: [], warnings: [], sources: [], members: { agents: [], mcpServers: [] }, installedPackages: new Set<string>() } as const;
  retention.catalogKey = "all";
  retention.catalogSkills = catalog;
  retention.catalogApps = { status: "ready", rows: [] };
  retention.installed = { global: [], project: [], sources: [], unmanagedNames: new Set() };
  retention.installations = data;

  invalidateRetention(retention, dataChangedBy(["app"]));
  assert.equal(retention.catalogApps, undefined, "the Apps changed");
  assert.equal(retention.installations, undefined, "the Installations list mixes every kind");
  assert.equal(retention.catalogSkills, catalog, "an App action cannot change Source content or Package ownership");
  assert.notEqual(retention.installed, undefined, "an App action leaves the installed Skills");

  invalidateRetention(retention, dataChangedBy(["package"]));
  assert.equal(retention.catalogSkills, undefined, "Package ownership changed");
  assert.equal(retention.installed, undefined, "a Package action can move installed Skills");
});

test("an unknown or mixed action reloads every data kind", () => {
  assert.deepEqual([...dataChangedBy([])].sort(), ["apps", "packages", "skills"]);
  assert.deepEqual([...dataChangedBy(["skill", "app"])].sort(), ["apps", "skills"]);
});
