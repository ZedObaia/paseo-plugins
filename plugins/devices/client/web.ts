import { createElement } from "react";
import { Platform } from "react-native";
export type Notice = { origin: string; data?: { stream?: string; state?: string } };
declare const window: {
  addEventListener(name: "message", handler: (e: Notice) => void): void;
  removeEventListener(name: "message", handler: (e: Notice) => void): void;
};

export function listen(handler: (e: Notice) => void) {
  if (Platform.OS !== "web") return () => {};
  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}
export function Viewer({ src }: { src: string }) {
  if (Platform.OS !== "web") return null;
  return createElement("iframe", {
    title: "iOS Simulator",
    src,
    style: { width: "100%", flex: 1, border: 0, pointerEvents: "auto" },
  });
}
export async function localProbe(origin: string, probe: string) {
  if (Platform.OS !== "web") return false;
  const options = { credentials: "omit", redirect: "error" } as const;
  const res = await fetch(origin + "/probe", options);
  return res.ok && (await res.text()) === probe;
}
