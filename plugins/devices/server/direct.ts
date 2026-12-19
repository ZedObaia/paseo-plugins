import { spawn, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { directRpc, directStateRpc, repairRpc } from "../shared/contracts";
import { holderOf } from "./state";
import { PLUGIN_DIR, ADDON_NODE } from "./paths";
import { isLandscape } from "./ios";
type Target = { deviceId: string; workspaceId: string };
const run = promisify(execFile);
const owns = (target: Target) => holderOf(target.deviceId)?.workspaceId === target.workspaceId;
function device(target: Target) {
  if (!owns(target)) throw Error("Simulator no longer assigned to this workspace");
  return target.deviceId.slice(4);
}
async function blocked(udid: string) {
  const key = "com.apple.coredevice.dtuhidd.active";
  const { stdout } = await run("/usr/bin/xcrun", ["simctl", "spawn", udid, "notifyutil", "-g", key], {
    timeout: 4000,
  });
  return stdout.trim() === key + " 1";
}
export function registerDirect(server: PluginServerContext, ready: Promise<unknown>) {
  const sessions = new Map<ChildProcess, Target>();
  const reaper = setInterval(() => {
    for (const [child, target] of sessions) if (!owns(target)) child.kill();
  }, 1000);
  server.handle(directStateRpc, async (target) => {
    await ready;
    const udid = device(target);
    return { blocked: await blocked(udid).catch(() => false), wide: isLandscape(udid) };
  });
  server.handle(repairRpc, async (target) => {
    await ready;
    const udid = device(target);
    if (await blocked(udid)) {
      device(target);
      await run(
        ADDON_NODE,
        [path.join(PLUGIN_DIR, "node_modules/serve-sim/dist/serve-sim.js"), "repair-input", "-d", udid],
        { timeout: 20000 },
      );
      await run("/usr/bin/xcrun", ["simctl", "bootstatus", udid], { timeout: 20000 });
    }
    return { blocked: await blocked(udid) };
  });
  server.handle(directRpc, async (target) => {
    await ready;
    const udid = device(target);
    return new Promise<{ url: string; probe: string }>((resolve, reject) => {
      const child = spawn(ADDON_NODE, [path.join(PLUGIN_DIR, "server/stream.mjs"), udid], {
        stdio: ["pipe", "pipe", "ignore"],
      });
      sessions.set(child, target);
      const timeout = setTimeout(() => {
        child.kill();
        reject(Error("Stream timeout"));
      }, 6000);
      child.once("error", reject);
      child.once("close", () => {
        clearTimeout(timeout);
        sessions.delete(child);
        reject(Error("Stream ended"));
      });
      let out = "";
      child.stdout.on("data", (chunk) => {
        out = (out + chunk).slice(-1024);
        const m = out.match(/(http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}\/) ([a-f0-9]{32})/);
        if (m) {
          clearTimeout(timeout);
          resolve({ url: m[1], probe: m[2] });
          out = "";
        }
      });
    });
  });
  return () => {
    clearInterval(reaper);
    for (const child of sessions.keys()) child.kill();
  };
}
