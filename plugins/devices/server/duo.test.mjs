import test from "node:test";
import assert from "node:assert/strict";
import { orientations, panelOf } from "./duo.mjs";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

test("Duo orientation is independent for each integrated screen", () => {
  assert.deepEqual(
    orientations(`(1) LCD:
  Device Name: primary
  UI Orientation: Portrait Upside Down
(2) External:
  Device Name: external-0
  UI Orientation: Ambiguous
(3) LCD-1:
  Device Name: primary-1
  UI Orientation: Landscape Left`),
    { cover: 2, inner: 1 },
  );
});
test("transient unknown orientations do not overwrite the previous rotation", () => {
  assert.deepEqual(orientations("Device Name: primary\nUI Orientation: Ambiguous"), {});
});
test("inline device viewer parses as a browser script", () => {
  const source = readFileSync(new URL("./view.html", import.meta.url), "utf8").match(
    /<script>([\s\S]+?)<\/script>/,
  );
  assert.ok(source);
  new Script(source[1]);
});

import { renderQueue } from "./render.mjs";

test("Duo renders one sharp frame after motion even without another capture", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const frames = [];
  const queue = renderQueue((frame) => frames.push(frame));
  const send = (angle) => queue.render(Buffer.from("still"), "inner", angle, 0);
  send(90);
  send(95);
  send(100);
  queue.complete();
  queue.complete();
  t.mock.timers.tick(100);
  send(100);
  t.mock.timers.tick(50);
  queue.complete();
  send(100);
  t.mock.timers.tick(500);
  assert.deepEqual(
    frames.map((f) => [f.hingeDegrees, f.fullResolution]),
    [
      [90, false],
      [100, false],
      [100, true],
    ],
  );
});

test("Duo drops stale settle passes on content changes and pause", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const frames = [];
  const queue = renderQueue((frame) => frames.push(frame));
  queue.render(Buffer.from("old"), "inner", 90, 0);
  t.mock.timers.tick(200);
  queue.render(Buffer.from("new"), "inner", 90, 0);
  queue.complete();
  queue.pause();
  queue.complete();
  t.mock.timers.tick(200);
  queue.render(Buffer.from("new"), "inner", 90, 0);
  assert.deepEqual(
    frames.map((f) => [f.jpeg.toString(), f.fullResolution]),
    [
      ["old", false],
      ["new", false],
      ["new", false],
    ],
  );
  queue.pause();
});

test("Duo ignores the log predicate echo and outgoing display when reconnecting", () => {
  const header =
    'Filtering the log data using "process == "SpringBoard" AND category == "DisplayContentMode" AND (composedMessage CONTAINS ".cover:pri" OR composedMessage CONTAINS ".inner:pri")"';
  const event = "Df SpringBoard[123:456] [com.apple.SpringBoard:DisplayContentMode] ";
  assert.equal(panelOf(header), undefined);
  assert.equal(panelOf(event + "STARTING: .inner:off→pri .cover:pri→aux"), undefined);
  assert.equal(panelOf(event + "COMPLETED: .inner:pri .cover:aux | 102.9°"), "inner");
  assert.equal(panelOf(event + "transitioning .inner:aux .cover:pri"), "cover");
});

test("Duo snapshots native Uint8Array frames before capture reuses the same storage", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const frames = [];
  const queue = renderQueue((frame) => frames.push(frame));
  const bytes = new Uint8Array([1, 2]);
  const capture = () => queue.render(bytes, "inner", 110, 0);
  capture();
  bytes[0] = 3;
  capture();
  queue.complete();
  capture();
  bytes.fill(0);
  queue.complete();
  t.mock.timers.tick(150);
  assert.deepEqual(
    frames.map((f) => [Array.from(f.jpeg), f.fullResolution]),
    [
      [[1, 2], false],
      [[3, 2], false],
      [[3, 2], true],
    ],
  );
});

test("the Home indicator maps to the native bottom edge in each rotation", () => {
  const html = readFileSync(new URL("./view.html", import.meta.url), "utf8");
  const source = html.match(/function homeEdge\([\s\S]+?\n  \}/);
  assert.ok(source);
  const edge = new Script("(" + source[0] + ")").runInNewContext();
  for (const [turns, point, expected] of [
    [0, [0.5, 0.99], 3],
    [1, [0.98, 0.5], 4],
    [2, [0.5, 0.02], 2],
    [3, [0.01, 0.5], 1],
  ]) {
    assert.equal(edge(point, turns), expected);
    assert.equal(edge(point, (turns + 2) % 4), 0);
    assert.equal(edge([0.5, 0.5], turns), 0);
  }
  assert.equal(edge([0.5, 0.96], 0), 0);
});
