import { listen, Viewer, localProbe, type Notice } from "./web";
import { useEffect, useRef, useState } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { ActivityIndicator, Text, View } from "react-native";
import { directRpc, directStateRpc, repairRpc } from "../shared/contracts";
import { LiveScreen } from "./live";
import { Button } from "./ui";

type Props = Parameters<typeof LiveScreen>[0] & { workspaceId: string; landscape: boolean; more: boolean };
export function DirectScreen(props: Props) {
  const { deviceId, workspaceId, theme, landscape } = props;
  const attach = useRpc(directRpc),
    check = useRpc(directStateRpc),
    repair = useRpc(repairRpc);
  const actions = useRef({ attach, check, onShape: props.onShape });
  actions.current = { attach, check, onShape: props.onShape };
  const [url, setUrl] = useState(""),
    [failed, setFailed] = useState(false),
    [attempt, retry] = useState(0);
  const [blocked, setBlocked] = useState(false),
    [confirm, ask] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!props.more) ask(false);
  }, [props.more]);
  const target = { deviceId, workspaceId };
  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      if (active) setFailed(true);
    }, 7500);
    async function connect() {
      try {
        const info = await actions.current.attach({ deviceId, workspaceId });
        if (!active) return;
        const origin = info.url.split("/").slice(0, 3).join("/");
        // Check the host without sending the capability URL to a remote client's local service.
        if (!(await localProbe(origin, info.probe))) throw Error("Not local");
        if (active) {
          clearTimeout(timeout);
          setUrl(info.url);
        }
      } catch {
        if (active) setFailed(true);
      }
    }
    if (!failed) void connect();
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [deviceId, workspaceId, attempt, failed]);
  useEffect(() => {
    if (!url || failed) return;
    let active = true;
    const timeout = setTimeout(() => setFailed(true), 9500);
    function message(e: Notice) {
      if (!url.startsWith(e.origin + "/") || e.data?.stream !== "devices-live") return;
      if (e.data.state === "ready") clearTimeout(timeout);
      if (e.data.state === "closed") setFailed(true);
    }
    const stop = listen(message);
    async function refresh() {
      try {
        const state = await actions.current.check({ deviceId, workspaceId });
        if (!active) return;
        setBlocked(state.blocked);
        if (!state.blocked) ask(false);
        if (state.wide !== landscape) actions.current.onShape?.(state.wide);
      } catch {}
    }
    void refresh();
    const timer = setInterval(refresh, 10000);
    return () => {
      active = false;
      clearInterval(timer);
      clearTimeout(timeout);
      stop();
    };
  }, [url, deviceId, workspaceId, failed, landscape]);
  function restart() {
    setUrl("");
    setFailed(false);
    retry((i) => i + 1);
  }
  async function restore() {
    if (!confirm) {
      ask(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      if ((await repair({ ...target, closeApps: true })).blocked)
        throw Error("Device Hub is still active. Test touch before retrying.");
      setBlocked(false);
      restart();
    } catch (e) {
      setError(String(e));
    } finally {
      ask(false);
      setBusy(false);
    }
  }
  if (failed)
    return (
      <>
        <LiveScreen {...props} />
        <Button theme={theme} label="Retry local stream" onPress={restart} />
      </>
    );
  if (!url) return <ActivityIndicator color={theme.colors.foregroundMuted} />;
  return (
    <>
      {blocked && props.more ? (
        <View style={{ gap: 4 }}>
          <Text style={{ color: theme.colors.foreground }}>
            {confirm
              ? "Restart SpringBoard on this simulator? This closes all apps and can discard unsaved work."
              : "Only repair if taps or swipes stop working."}
          </Text>
          {error ? <Text style={{ color: theme.colors.statusDanger }}>{error}</Text> : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Button
              theme={theme}
              disabled={busy}
              danger={confirm}
              label={confirm ? "Close apps and repair" : "Repair touch…"}
              onPress={() => void restore()}
            />
            {confirm ? (
              <Button theme={theme} disabled={busy} label="Cancel" onPress={() => ask(false)} />
            ) : null}
          </View>
        </View>
      ) : null}
      <Viewer key={url + landscape} src={url + (landscape ? "#wide" : "")} />
    </>
  );
}
