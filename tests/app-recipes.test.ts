import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_RECIPE_SCHEMA } from "../src/app-schema.js";
import { PROJECT_HOSTS } from "../src/project-manifest.js";
import { parseAppRecipe } from "../src/app-recipes.js";
export const recipe = {
  name: "example",
  install: { argv: ["npm", "install", "-g", "example"] },
  update: { manual: "update it" },
  uninstall: {
    argv: ["example", "remove"],
    manual: "remove it"
  },
  version: {
    argv: ["example", "--version"],
    pattern: "(\\d+\\.\\d+\\.\\d+)"
  },
};

test("recipes accept command, manual and combined steps and reject unsafe argv", () => {
  assert.equal(parseAppRecipe(recipe).name, "example");
  for (const argv of [["sh", "run"], ["npm", "--token", "secret"], ["npm", "a|b"]]) {
    assert.throws(() => parseAppRecipe({
      ...recipe,
      install: { argv }
    }));
  }
});

test("version patterns require exactly one valid capture and host maps are explicit", () => {
  for (const pattern of ["v\\d+", "(a)(b)", "("])
    assert.throws(() => parseAppRecipe({
      ...recipe,
      version: {
        ...recipe.version,
        pattern
      }
    }));
  assert.throws(() => parseAppRecipe({
    ...recipe,
    setup: { unknown: { manual: "do it" } }
  }));
  assert.throws(() => parseAppRecipe({
    ...recipe,
    latest: {
      npm: "example",
      github: "a/b"
    }
  }));
});

test("capture counting handles noncapturing, named, lookbehind, escaped and class parentheses", () => {
  for (const pattern of ["(?:a)(b)", "(?<v>\\d+)", "(?<=v)(\\d+)", "\\((\\d+)\\)", "[(](\\d+)"]) {
    assert.equal(parseAppRecipe({
      ...recipe,
      version: {
        ...recipe.version,
        pattern
      }
    }).version.pattern, pattern);
  }
  for (const pattern of ["(a)(b)", "(?:a)", "("]) {
    assert.throws(() => parseAppRecipe({
      ...recipe,
      version: {
        ...recipe.version,
        pattern
      }
    }), /version.pattern:/u);
  }
});

test("then sequences accept ordered commands on every lifecycle step and reject invalid sequences", () => {
  const sequence = [{ argv: ["example", "configure"] }, { argv: ["example", "wire", "--yes"] }];
  for (const field of ["install", "update", "uninstall"] as const) {
    const parsed = JSON.parse(JSON.stringify(parseAppRecipe({ ...recipe, [field]: { argv: ["example", "run"], then: sequence } })));
    assert.deepEqual(parsed[field], { argv: ["example", "run"], then: sequence });
  }
  for (const host of PROJECT_HOSTS) {
    for (const field of ["setup", "teardown"] as const) {
      const parsed = JSON.parse(JSON.stringify(parseAppRecipe({ ...recipe, [field]: { [host]: { argv: ["example", "run"], then: sequence } } })));
      assert.deepEqual(parsed[field][host], { argv: ["example", "run"], then: sequence });
    }
  }
  assert.equal("then" in parseAppRecipe(recipe).install, false);
  for (const [value, message] of [
    [{ manual: "install it", then: sequence }, /^install\.then: requires install\.argv$/u],
    [{ argv: ["example"], then: sequence }, /^install\.then: expected an array$/u],
    [{ argv: ["example"], then: { argv: ["example"] } }, /^install\.then: expected an array$/u],
    [{ argv: ["example"], then: [] }, /^install\.then: expected at least one command$/u],
    [{ argv: ["example"], then: [{}] }, /^install\.then\[1\]: command needs argv$/u],
    [{ argv: ["example"], then: [{ manual: "do it" }] }, /^install\.then\[1\]\.manual: unsupported recipe field$/u],
    [{ argv: ["example"], then: [{ argv: ["example"], then: sequence }] }, /^install\.then\[1\]\.then: unsupported recipe field$/u],
    [{ argv: ["example"], then: [{ argv: ["sh", "-c", "x"] }] }, /^install\.then\[1\]\.argv: /u],
    [{ argv: ["example"], then: [{ argv: ["npm", "--token", "secret"] }] }, /^install\.then\[1\]\.argv: /u],
    [{ argv: ["example"], then: [{ argv: ["npm", "a|b"] }] }, /^install\.then\[1\]\.argv: /u],
  ] as const) {
    assert.throws(() => parseAppRecipe({ ...recipe, install: value }), message);
  }
});

test("validation errors identify the failing recipe field", () => {
  assert.throws(() => parseAppRecipe({
    ...recipe,
    install: { argv: ["sh", "run"] }
  }), /install.argv:/u);
  assert.throws(() => parseAppRecipe({
    ...recipe,
    setup: { pi: { manual: "" } }
  }), /setup.pi.manual:/u);
  assert.throws(() => parseAppRecipe({
    ...recipe,
    skills: ["ok", ""]
  }), /skills\[1\]:/u);
  for (const platform of ["unknown", ["linux"]]) {
    assert.throws(() => parseAppRecipe({
      ...recipe,
      platform
    }), /platform:/u);
  }
});

test("schema and parser agree on hosts, required fields, steps and latest variants", () => {
  const schema = APP_RECIPE_SCHEMA;
  assert.deepEqual(Object.keys(schema.properties.setup.properties), [...PROJECT_HOSTS]);
  assert.deepEqual(Object.keys(schema.properties.teardown.properties), [...PROJECT_HOSTS]);
  for (const host of PROJECT_HOSTS) {
    const parsed = parseAppRecipe({
      ...recipe,
      setup: { [host]: { manual: "setup" } }
    });
    assert.equal(parsed.setup?.[host]?.manual, "setup");
  }
  assert.equal(schema.properties.setup.additionalProperties, false);
  assert.throws(() => parseAppRecipe({
    ...recipe,
    setup: { foreign: { manual: "setup" } }
  }));
  assert.deepEqual(schema.required, ["name", "install", "update", "uninstall", "version"]);
  for (const field of schema.required) {
    const incomplete: Record<string, unknown> = { ...recipe };
    delete incomplete[field];
    assert.throws(() => parseAppRecipe(incomplete));
  }
  for (const field of ["install", "update", "uninstall"] as const) {
    const published = JSON.parse(JSON.stringify(APP_RECIPE_SCHEMA)).properties[field];
    assert.deepEqual(Object.keys(published.properties), ["argv", "manual", "then"]);
    assert.deepEqual(published.anyOf, [
      { required: ["argv"] },
      { required: ["manual"], not: { required: ["then"] } },
    ]);
    assert.equal(published.properties.then.minItems, 1);
    assert.deepEqual(Object.keys(published.properties.then.items.properties), ["argv"]);
    assert.deepEqual(published.properties.then.items.required, ["argv"]);
    assert.equal(published.properties.then.items.additionalProperties, false);
    for (const value of [{ argv: ["example", "run"] }, { manual: "do it" }, {
      argv: ["example"],
      manual: "fallback"
    }]) {
      assert.deepEqual(parseAppRecipe({
        ...recipe,
        [field]: value
      })[field], value);
    }
    assert.throws(() => parseAppRecipe({
      ...recipe,
      [field]: {}
    }));
    assert.throws(() => parseAppRecipe({
      ...recipe,
      [field]: {
        manual: "do it",
        extra: true
      }
    }));
  }
  assert.deepEqual(schema.properties.latest.oneOf.map(variant => variant.required), [["argv", "pattern"], ["github"], ["npm"],]);
  for (const value of [{
    argv: ["example", "latest"],
    pattern: "(v1)"
  }, { github: "owner/repo" }, { npm: "example" }]) {
    assert.deepEqual(parseAppRecipe({
      ...recipe,
      latest: value
    }).latest, value);
  }
  for (const latest of [{}, {
    github: "owner/repo",
    npm: "example"
  }, {
    npm: "example",
    argv: ["example"],
    pattern: "(v1)"
  }]) {
    assert.throws(() => parseAppRecipe({
      ...recipe,
      latest
    }));
  }
});

test("latest npm accepts registry package names but rejects credentials, paths and invalid names", () => {
  for (const npm of ["example", "@scope/example", "some-package.v2", "@scope-name/tool_name"]) {
    assert.deepEqual(parseAppRecipe({ ...recipe, latest: { npm } }).latest, { npm });
  }
  for (const npm of ["../example", "@scope/../example", "@scope", "UPPER", "a b", "https://registry.npmjs.org/a", "a?token=secret", "_hidden", ".hidden", "a".repeat(215)]) {
    assert.throws(() => parseAppRecipe({ ...recipe, latest: { npm } }), /latest.npm/u, npm);
  }
});

test("latest GitHub rejects dot-prefixed owner and repository segments", () => {
  for (const github of ["./repo", "../repo", ".owner/repo", "owner/.", "owner/..", "owner/.repo"]) {
    assert.throws(() => parseAppRecipe({ ...recipe, latest: { github } }), /latest.github/u, github);
  }
  assert.deepEqual(parseAppRecipe({ ...recipe, latest: { github: "owner-name/repo.name" } }).latest,
    { github: "owner-name/repo.name" });
});

test("owned-skill names reject separators, NUL and empty text in parser and schema", () => {
  const valid = ["owned-*", "literal?", "[ab]", "exact", "a**b"];
  const invalid = ["", "   ", "owned/path", "owned\\path", "owned\u0000name"];
  for (const skill of valid) {
    assert.deepEqual(parseAppRecipe({ ...recipe, skills: [skill] }).skills, [skill]);
  }
  for (const skill of invalid) {
    assert.throws(() => parseAppRecipe({ ...recipe, skills: [skill] }), /skills\[0\]/u, JSON.stringify(skill));
  }
  const items: { readonly minLength: number; readonly pattern?: string } = APP_RECIPE_SCHEMA.properties.skills.items;
  assert.ok(items.pattern, "schema must validate owned-skill names");
  const pattern = new RegExp(items.pattern, "u");
  for (const skill of valid) assert.equal(pattern.test(skill), true, skill);
  for (const skill of invalid) assert.equal(pattern.test(skill), false, JSON.stringify(skill));
});

test("star-only ownership patterns cannot hide the entire unmanaged inventory", () => {
  const schemaPattern = APP_RECIPE_SCHEMA.properties.skills.items.pattern;
  for (const skill of ["*", "**", "*****"]) {
    assert.throws(() => parseAppRecipe({ ...recipe, skills: [skill] }), /skills\[0\]/u, skill);
    assert.equal(new RegExp(schemaPattern, "u").test(skill), false, skill);
  }
  assert.deepEqual(parseAppRecipe({ ...recipe, skills: ["*specific*"] }).skills, ["*specific*"]);
});
