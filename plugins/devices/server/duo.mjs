import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";

// The primary screen at an intermediate angle depends on the direction of folding.
// Watch only SpringBoard display-role events and keep no guest log data.
const filter =
  'process == "SpringBoard" AND category == "DisplayContentMode" AND (eventMessage CONTAINS ".cover:pri" OR eventMessage CONTAINS ".inner:pri")';
// log stream echoes the predicate before its first event. Treating that
// header as a live cover swap would invalidate the boot history lookup.
export function panelOf(line) {
  if (!line.includes("SpringBoard[") || !line.includes(":DisplayContentMode]")) return;
  // A transition like ".cover:pri→aux" describes the outgoing panel.
  return /\.(cover|inner):pri(?=\s|$)/.exec(line)?.[1];
}
const dimensions = { cover: [1398, 2034], inner: [2007, 2853] };
// Clockwise quarter turns from the native portrait framebuffer.
export function orientations(text) {
  const turns = new Map([
    ["Portrait", 0],
    ["Landscape Left", 1],
    ["Portrait Upside Down", 2],
    ["Landscape Right", 3],
  ]);
  const result = {};
  for (const block of text.split(/(?=^\s*\(\d+\)[^\n]*:)/m)) {
    const name = /Device Name:\s*(primary(?:-1)?)\s*$/m.exec(block)?.[1];
    const turn = turns.get(/UI Orientation:\s*([^\r\n]+)/.exec(block)?.[1]?.trim());
    if (name && turn !== undefined) result[name === "primary" ? "cover" : "inner"] = turn;
  }
  return result;
}
export function followDuo(id, cap, hid, notify) {
  let primary,
    angle,
    alive = true,
    stream,
    seed,
    timer,
    generation = 0;
  let rotation = {},
    pending,
    poll;
  const state = () => ({ duo: true, primary, angle, rotation });
  function readOrientation() {
    if (!alive || pending) return;
    clearTimeout(poll);
    pending = execFile("/usr/bin/xcrun", ["simctl", "io", id, "enumerate"], { timeout: 3000 }, (err, out) => {
      pending = undefined;
      if (!alive) return;
      if (!err) {
        const next = { ...rotation, ...orientations(out) };
        if (next.cover !== rotation.cover || next.inner !== rotation.inner) {
          rotation = next;
          notify(state());
        }
      }
      poll = setTimeout(readOrientation, 1200);
    });
  }
  readOrientation();
  async function follow(panel) {
    if (!alive || !panel || primary === panel) return;
    primary = panel;
    readOrientation();
    try {
      await cap.setPreferredScreenSize(...dimensions[panel]);
      notify(state());
    } catch {
      primary = undefined;
      notify({ error: "Could not switch display" });
    }
  }
  const args = ["simctl", "spawn", id, "log"];
  const format = ["--style", "compact", "--predicate", filter];
  function watch() {
    const version = generation;
    stream = spawn("/usr/bin/xcrun", [...args, "stream", ...format], { stdio: ["ignore", "pipe", "ignore"] });
    createInterface({ input: stream.stdout }).on("line", (line) => {
      const panel = panelOf(line);
      if (panel) {
        generation++;
        void follow(panel);
      }
    });
    stream.on("error", () => {});
    stream.once("close", () => {
      if (alive) timer = setTimeout(watch, 3000);
    });
    seed = execFile(
      "/usr/bin/xcrun",
      [...args, "show", "--last", "boot", ...format],
      { timeout: 10000, maxBuffer: 4194304 },
      (err, out) => {
        if (!err && generation === version) void follow(out.split("\n").reverse().map(panelOf).find(Boolean));
      },
    );
  }
  watch();
  return {
    state,
    async set(degrees) {
      if (!Number.isFinite(degrees) || degrees < 0 || degrees > 180) return;
      const before = generation;
      if (!(await hid.hinge(degrees))) {
        notify({ error: "Hinge command failed" });
        return;
      }
      angle = degrees;
      if (generation === before && !primary) await follow(degrees < 90 ? "cover" : "inner");
      notify(state());
    },
    close() {
      alive = false;
      clearTimeout(timer);
      clearTimeout(poll);
      pending?.kill();
      stream?.kill();
      seed?.kill();
    },
  };
}
