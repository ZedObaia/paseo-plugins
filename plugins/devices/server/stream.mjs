import { setTimeout as sleep } from "node:timers/promises";
import { renderer } from "./render.mjs";
import { followDuo } from "./duo.mjs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
const native = new URL("../node_modules/serve-sim/dist/", import.meta.url);
const { SimHID, SimCapture } = createRequire(import.meta.url)(
  fileURLToPath(new URL("native/serve-sim-native.node", native)),
);
const id = process.argv[2];
const path = "/" + randomBytes(32).toString("hex") + "/";
const page = readFileSync(new URL("view.html", import.meta.url));
let host;
const probe = randomBytes(16).toString("hex");
const http = createServer((req, res) => {
  if (req.headers.host === host && req.url === "/probe" && req.method === "GET") {
    return res.writeHead(200, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }).end(probe);
  }
  if (req.headers.host !== host || req.url !== path || req.method !== "GET") return res.writeHead(404).end();
  res
    .writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src ws://" + host,
    })
    .end(page);
});
const wss = new WebSocketServer({
  server: http,
  path,
  maxPayload: 512,
  verifyClient: ({ origin, req }) => req.headers.host === host && origin === "http://" + host,
});
let width = 0,
  height = 0,
  stopTimer,
  hid,
  cap;
const idle = () => (stopTimer = setTimeout(() => process.exit(), 20000));
idle();
process.stdin.on("end", () => process.exit()).resume();
async function capture() {
  cap = new SimCapture(id);
  hid = new SimHID(id, fileURLToPath(new URL("simduo/serve-sim-duo-hid", native)));
  await cap.start();
  // Wait for native HID initialization before accepting gestures.
  if (await hid.isFoldable()) duo = followDuo(id, cap, hid, broadcast);
}
let start, duo;
process.on("exit", () => duo?.close());
process.on("SIGTERM", () => process.exit());
function broadcast(info) {
  for (const client of wss.clients) if (client.readyState === 1) client.send(JSON.stringify(info));
}

wss.on("connection", (ws, req) => {
  clearTimeout(stopTimer);
  let finger = null,
    edge = 0;
  const keys = new Set();
  let queue = Promise.resolve();
  let scene,
    texture,
    camera = 0,
    warming = false;
  function pauseModel() {
    scene?.pause();
    warming = false;
    texture?.then((stop) => stop()).catch(() => {});
    texture = undefined;
  }
  function stopModel() {
    pauseModel();
    scene?.close();
    scene = undefined;
  }
  function failed() {
    const silent = warming;
    stopModel();
    if (!silent && ws.readyState === 1) ws.send(JSON.stringify({ modelFailed: true }));
  }
  function model(enabled, physicalTurns, warm = false) {
    if (!enabled) return pauseModel();
    camera = physicalTurns;
    warming = warm;
    if (texture) return;
    try {
      scene ??= renderer((frame, info) => {
        if (warming) {
          pauseModel();
          return;
        }
        if (!texture) return;
        if (ws.readyState === 1 && (info.width > 1000 || ws.bufferedAmount < 512000))
          ws.send(Buffer.concat([Buffer.from([254]), frame]));
      }, failed);
      const current = scene;
      texture = cap.subscribe(0, async (bytes, w, h) => {
        if (!texture || scene !== current || ws.readyState !== 1 || ws.bufferedAmount > 512000) return;
        const { angle } = duo.state();
        const panel = Math.min(w, h) > 1700 ? "inner" : "cover";
        // The inner texture has different UV axes. The physical hinge must not rotate with the texture.
        const roll = -90 * camera;
        current.render(bytes, panel, angle ?? (panel === "inner" ? 180 : 0), roll);
      });
      texture.catch(() => {
        if (scene === current) failed();
      });
    } catch {
      failed();
    }
  }
  ws.once("close", stopModel);
  function input(raw) {
    const [kind, a, b, c, d] = JSON.parse(raw);
    if (kind === "warm" && duo && !scene) return model(true, 0, true);
    if (kind === "model" && duo && typeof a === "boolean" && Number.isInteger(b) && b >= 0 && b <= 3)
      return model(a, b);
    if (kind === "hinge" && duo) return duo.set(a);
    if (kind === "button" && ["lock", "louder", "quieter"].includes(a))
      return hid.buttonHid(12, { lock: 48, louder: 233, quieter: 234 }[a], "press");
    if (!width) return;
    const unit = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
    if (["begin", "move", "end"].includes(kind) && unit(a) && unit(b)) {
      if (!finger && kind !== "begin") return;
      if (kind === "begin") edge = [1, 2, 3, 4].includes(c) ? c : 0;
      finger = kind === "end" ? null : [a, b];
      return hid.touch(kind, a, b, width, height, edge).then(() => {
        if (kind === "begin" && ws.readyState === 1) ws.send("touch");
      });
    }
    if (
      kind === "wheel" &&
      unit(a) &&
      unit(b) &&
      Number.isFinite(c) &&
      Number.isFinite(d) &&
      Math.abs(c) <= 5 &&
      Math.abs(d) <= 5
    )
      return hid.scroll(c * width, d * height, a, b, width, height);
    // Consumer Menu is a real Home press. Let iOS recognize double clicks.
    if (kind === "home")
      return hid.buttonHid(12, 64, "down").then(async () => {
        await sleep(55);
        await hid.buttonHid(12, 64, "up");
      });
    if (["down", "up"].includes(kind) && Number.isInteger(a) && a >= 4 && a <= 231) {
      if (kind === "down") keys.add(a);
      else keys.delete(a);
      return hid.key(kind, a);
    }
  }
  ws.on("error", () => ws.terminate());
  ws.on("message", (raw) => {
    queue = queue.then(() => input(raw)).catch(() => ws.close(1008));
  });
  ws.once("close", () => {
    queue
      .then(async () => {
        if (finger) await hid.touch("end", ...finger, width, height, edge);
        for (const key of keys) await hid.key("up", key);
      })
      .catch(() => {});
    if (!wss.clients.size) idle();
  });

  start ??= capture().catch((e) => {
    console.error(e);
    process.exit(1);
  });
  start.then(() => {
    if (duo && ws.readyState === 1) ws.send(JSON.stringify(duo.state()));
  });
  const codec = req.url.endsWith("?jpeg") ? 0 : 1;
  const subscription = start.then(() =>
    cap.subscribe(codec, async (data, w, h) => {
      width = w;
      height = h;
      if (ws.readyState !== 1) return;
      // JPEG frames are independent. H.264 frames must stay in order.
      if (!codec && ws.bufferedAmount > 256 * 1024) return;
      if (ws.bufferedAmount > 8 * 1024 * 1024) return ws.terminate();
      ws.send(Buffer.from(data));
    }),
  );
  subscription.catch(() => ws.close(1011));
  ws.once("close", () => subscription.then((stop) => stop()).catch(() => {}));
});
http.listen(0, "127.0.0.1", () => {
  host = "127.0.0.1:" + http.address().port;
  console.log("http://" + host + path + " " + probe);
});
