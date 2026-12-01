import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { withLock } from "./with-dist-build.mjs";

const tempLock = () => path.join(mkdtempSync(path.join(tmpdir(), "dist-lock-")), "lock");

test("serializes concurrent holders of the same lock", async () => {
  const lock = tempLock();
  const events = [];
  const hold = (name) => withLock(lock, async () => {
    events.push(`${name}:start`);
    await delay(100);
    events.push(`${name}:end`);
  }, { pollMs: 10 });
  await Promise.all([hold("a"), hold("b")]);
  assert.equal(events.length, 4);
  assert.equal(events[0].split(":")[0], events[1].split(":")[0], `overlapping holders: ${events.join(", ")}`);
  assert.equal(existsSync(lock), false);
});

test("releases the lock when the task throws", async () => {
  const lock = tempLock();
  await assert.rejects(withLock(lock, () => { throw new Error("boom"); }), /boom/u);
  assert.equal(existsSync(lock), false);
});

test("reclaims a lock left by a process that no longer exists", async () => {
  const lock = tempLock();
  const child = spawn(process.execPath, ["-e", ""]);
  await new Promise((resolve) => child.on("exit", resolve));
  mkdirSync(lock);
  writeFileSync(path.join(lock, "pid"), String(child.pid));
  assert.equal(await withLock(lock, () => "ran", { pollMs: 10 }), "ran");
});

test("waits for a lock held by a live process", async () => {
  const lock = tempLock();
  mkdirSync(lock);
  writeFileSync(path.join(lock, "pid"), String(process.pid));
  let ran = false;
  const pending = withLock(lock, () => { ran = true; }, { pollMs: 10 });
  await delay(80);
  assert.equal(ran, false);
  const { rmSync } = await import("node:fs");
  rmSync(lock, { recursive: true, force: true });
  await pending;
  assert.equal(ran, true);
});
