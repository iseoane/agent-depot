import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Zero-width and bidi format characters hide or reorder text in an editor or diff (Trojan Source), so source spells them as
// escapes. The ranges are U+200B-U+200F, U+202A-U+202E, U+2066-U+2069 and U+FEFF.
const HIDDEN_CHARACTER = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u;

/** `path:line` for every line of `text` that holds a raw hidden character. */
function hiddenCharacterLines(path: string, text: string): string[] {
  return text.split("\n").flatMap((line, index) => (HIDDEN_CHARACTER.test(line) ? [`${path}:${index + 1}`] : []));
}

test("the guard reports path:line for a raw bidi override built from its code point", () => {
  const text = `clean\nname${String.fromCodePoint(0x202e)}end\nclean`;
  assert.deepEqual(hiddenCharacterLines("tests/fixture.ts", text), ["tests/fixture.ts:2"]);
  assert.deepEqual(hiddenCharacterLines("tests/fixture.ts", "name\\u202eend"), []);
});

test("tracked source, test and markdown files under src and tests hold no raw bidi or zero-width character", () => {
  const files = execFileSync("git", ["ls-files", "-z", "--", "src", "tests"], { encoding: "utf8" })
    .split("\0")
    .filter((file) => /\.(?:tsx?|mjs|md)$/u.test(file));
  assert.ok(files.length > 0);
  const hits = files.flatMap((file) => hiddenCharacterLines(file, readFileSync(file, "utf8")));
  assert.deepEqual(hits, []);
});
