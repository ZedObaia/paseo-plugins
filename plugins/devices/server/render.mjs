import { spawn, execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Keep only the newest pose during motion. Request one Retina pass even if
// capture stops delivering frames as soon as the simulator becomes idle.
export function renderQueue(write) {
  let latest, pending, timer;
  let busy = false;
  function flush() {
    if (busy || !pending) return;
    busy = true;
    const frame = pending;
    pending = undefined;
    write(frame);
  }
  return {
    render(jpeg, panel, hingeDegrees, rollDegrees) {
      if (
        latest?.panel === panel &&
        latest.hingeDegrees === hingeDegrees &&
        latest.rollDegrees === rollDegrees &&
        latest.jpeg.equals(jpeg)
      )
        return;
      clearTimeout(timer);
      // SimCapture reuses its Uint8Array after the callback returns. Keep an owned
      // Buffer for comparison, queued renders and the delayed Retina pass.
      latest = { jpeg: Buffer.from(jpeg), panel, hingeDegrees, rollDegrees };
      pending = { ...latest, fullResolution: false };
      timer = setTimeout(() => {
        pending = { ...latest, fullResolution: true };
        flush();
      }, 150);
      flush();
    },
    complete() {
      busy = false;
      flush();
    },
    pause() {
      clearTimeout(timer);
      latest = pending = undefined;
    },
  };
}

// The model stays inside Xcode. serve-sim renders it offscreen using RealityKit.
export function renderer(onFrame, onError) {
  const root =
    process.env.DEVELOPER_DIR || execFileSync("/usr/bin/xcode-select", ["-p"], { encoding: "utf8" }).trim();
  const model = join(
    root,
    "../SharedFrameworks/DeviceKit.framework/Versions/A/PlugIns/CoreDevicePopDeviceKitExtension.devicekitplugin/Contents/Resources/V68.usdz",
  );
  const child = spawn(
    fileURLToPath(new URL("../node_modules/serve-sim/dist/simduo/serve-sim-duo-render", import.meta.url)),
    [model],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  let closed = false,
    buffer = Buffer.alloc(0),
    received = 0,
    expected = 0,
    timeout;
  function close() {
    closed = true;
    queue.pause();
    clearTimeout(timeout);
    child.kill();
  }
  function fail() {
    if (!closed) {
      close();
      onError();
    }
  }
  child.once("error", fail);
  child.once("exit", fail);
  child.stdin.on("error", fail);
  child.stdout.on("data", (chunk) => {
    if (closed) return;
    // After reading the header, copy large Retina PNGs directly into the final buffer.
    if (expected) {
      chunk.copy(buffer, received);
      received += chunk.length;
      if (received < expected) return;
    } else buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    if (buffer.length < 4) return;
    const n = buffer.readUInt32BE();
    if (n > 65536) return fail();
    if (buffer.length < 4 + n) return;
    let meta;
    try {
      meta = JSON.parse(buffer.subarray(4, 4 + n));
    } catch {
      return fail();
    }
    if (!Number.isSafeInteger(meta.jpegLength) || meta.jpegLength < 1 || meta.jpegLength > 32000000)
      return fail();
    if (buffer.length < n + 4 + meta.jpegLength) {
      received = buffer.length;
      expected = n + 4 + meta.jpegLength;
      const frame = Buffer.allocUnsafe(expected);
      buffer.copy(frame);
      buffer = frame;
      return;
    }
    received = expected = 0;
    clearTimeout(timeout);
    const frame = buffer;
    buffer = Buffer.alloc(0);
    onFrame(frame, meta);
    if (!closed) queue.complete();
  });
  const queue = renderQueue(({ jpeg, ...options }) => {
    const header = Buffer.from(JSON.stringify({ jpegLength: jpeg.length, ...options }));
    const size = Buffer.alloc(4);
    size.writeUInt32BE(header.length);
    timeout = setTimeout(fail, 16000);
    child.stdin.write(Buffer.concat([size, header, jpeg]));
  });
  return { close, pause: queue.pause, render: queue.render };
}
