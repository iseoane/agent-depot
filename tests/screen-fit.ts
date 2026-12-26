import assert from "node:assert/strict";

const TOP = /^╭─+╮$/u;
const BOTTOM = /^╰─+╯$/u;
const INSIDE = /^│.*│$/u;
const WINDOW = /^(\d+)–(\d+) of \d+$/u;

export interface ScreenParts {
  /** Matches the last rows of the screen: the key hints of the App. */
  readonly footer: RegExp;
  /** Texts the screen must show, such as each option of a step. */
  readonly shows?: readonly (string | RegExp)[];
  /** Matches a row of the windowed list; with it, the rows drawn must be those its `3–14 of 29` line names. */
  readonly listRow?: RegExp;
}

/**
 * Fails when a part of an App frame is cut or drawn over another. Ink cuts a frame at the terminal height and draws overlapping
 * parts on the same rows, so the number of lines proves nothing: the borders, the footer and the list window have to be whole.
 */
export function assertScreenFits(frame: string, { footer, shows = [], listRow }: ScreenParts): void {
  const lines = frame.split("\n").map((line) => line.trimEnd());
  const fail = (what: string) => `${what}:\n${frame}`;
  assert.match(lines[0] ?? "", TOP, fail("the header does not start the screen"));
  assert.match(lines[1] ?? "", /^│ AGENT DEPOT .*│$/u, fail("the title of the header is not on its row"));
  let inside = false;
  lines.forEach((line, row) => {
    if (/[╭╮]/u.test(line)) {
      assert.match(line, TOP, fail(`row ${row + 1} overwrites the top of a panel`));
      assert.equal(inside, false, fail(`the panel above row ${row + 1} has no bottom`));
      inside = true;
    } else if (/[╰╯]/u.test(line)) {
      assert.match(line, BOTTOM, fail(`row ${row + 1} overwrites the bottom of a panel`));
      assert.equal(inside, true, fail(`the panel that ends at row ${row + 1} has no top`));
      inside = false;
    } else if (inside) assert.match(line, INSIDE, fail(`row ${row + 1} overwrites the inside of a panel`));
  });
  assert.equal(inside, false, fail("the last panel has no bottom"));
  assert.match(frame.trimEnd(), new RegExp(`(?:${footer.source})$`, "u"), fail("the footer does not end the screen"));
  for (const text of shows) {
    if (typeof text === "string") assert.ok(frame.includes(text), fail(`"${text}" is not shown`));
    else assert.match(frame, text, fail(`${String(text)} is not shown`));
  }
  if (listRow === undefined) return;
  // A list can sit inside a panel.
  const drawn = lines.map((line) => line.replace(/^│ (.*?) *│$/u, "$1")).filter((line) => listRow.test(line));
  assert.equal(drawn.filter((line) => line.startsWith("> ")).length, 1, fail("the highlighted row is not shown"));
  const window = lines.map((line) => WINDOW.exec(line)).find((match) => match !== null);
  assert.ok(window, fail("a full list has no window line"));
  assert.equal(drawn.length, Number(window[2]) - Number(window[1]) + 1, fail("rows of the list are missing"));
}
