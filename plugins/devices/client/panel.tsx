import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSettings, useWorkspace, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/react-native";
import { useState } from "react";
import { ActivityIndicator, Platform, Text, View } from "react-native";
import { agentSettings, inputRpc, screenshotRpc, type Assignment, type Device } from "../shared/contracts";
import { splitDevices } from "../shared/select";
import { canDuplicate, canTurnOff, canTurnOn, onFirst, useAction, useDeviceRpcs, useDevices } from "./data";
import { DeviceSettings } from "./controls";
import { DirectScreen } from "./direct";
import { LiveScreen } from "./live";
import { copyScreenshot } from "./screenshot";
import { AGENT_TOOLS } from "./settings";
import { Button, Card, DeviceRow, IconButton, StatusLine } from "./ui";

type Workspace = { workspaceId: string; workspaceName: string; directory: string };

export function DevicePanel({ theme, layout, host, workspaceId }: PluginWorkspacePanelProps) {
  const ws = useWorkspace(workspaceId, (w) => ({ name: w.title ?? w.name, directory: w.directory }));
  const devices = useDevices(host.id);
  const [more, setMore] = useState(false);
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // which way each device's last picture faced; a device not seen yet counts as portrait
  const [wide, setWide] = useState<Record<string, boolean>>({});
  // every device side by side, rather than one at a time
  const [grid, setGrid] = useState(false);
  const c = theme.colors;
  if (!ws || !devices.data) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: c.surface0 }}>
        {devices.error ? (
          <Text style={{ color: c.statusDanger }}>{String(devices.error)}</Text>
        ) : (
          <ActivityIndicator color={c.foregroundMuted} />
        )}
      </View>
    );
  }
  const workspace: Workspace = { workspaceId, workspaceName: ws.name, directory: ws.directory };
  const { assignments, devices: all } = devices.data;
  // this workspace's devices in the order they were added; the panel shows one at a time
  const mine = assignments
    .filter((a) => a.workspaceId === workspaceId)
    .flatMap((a) => all.filter((d) => d.id === a.deviceId));
  const device = mine.find((d) => d.id === selected) ?? mine[0];
  const landscape = device ? (wide[device.id] ?? false) : false;
  const onShape = (deviceId: string) => (landscape: boolean) =>
    setWide((all) => (all[deviceId] === landscape ? all : { ...all, [deviceId]: landscape }));
  const tiled = grid && mine.length > 1;
  const picker = (
    <DevicePicker
      theme={theme}
      hostId={host.id}
      workspace={workspace}
      devices={all}
      assignments={assignments}
      unavailable={[devices.data.ios, devices.data.android].filter((p) => !p.available).map((p) => p.reason)}
      onDone={(deviceId) => {
        setSelected(deviceId);
        setPicking(false);
      }}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.surface0, padding: layout.compact ? 8 : 12, gap: 8 }}>
      {device ? (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {mine.map((d) => (
              <Button
                key={d.id}
                theme={theme}
                // two of one model: the iOS version tells them apart
                label={
                  d.detail && mine.some((o) => o !== d && o.name === d.name)
                    ? `${d.name} · ${d.detail}`
                    : d.name
                }
                primary={d.id === device.id}
                onPress={() => setSelected(d.id)}
              />
            ))}
            <IconButton theme={theme} icon="Plus" label="Add device" onPress={() => setPicking(true)} />
            {mine.length > 1 ? (
              <IconButton
                theme={theme}
                icon={tiled ? "Square" : "LayoutGrid"}
                label={tiled ? "Show one device" : "Show every device side by side"}
                onPress={() => setGrid(!tiled)}
              />
            ) : null}
          </View>
          <Toolbar
            theme={theme}
            hostId={host.id}
            device={device}
            workspace={workspace}
            more={more}
            setMore={setMore}
            onRotated={() => onShape(device.id)(!landscape)}
            landscape={landscape}
            onAdd={() => setPicking(true)}
          />
          <AgentTools theme={theme} />
          {tiled ? (
            // every device streams; the selected one is what the toolbar and the keyboard act on
            // rows share the height when the tiles wrap, as in a narrow pane
            <View
              style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignContent: "stretch", gap: 8 }}
            >
              {mine.map((d) => (
                <View
                  key={d.id}
                  style={{
                    flex: 1,
                    minWidth: 160,
                    minHeight: 240,
                    gap: 4,
                    padding: 4,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: d.id === device.id ? c.accent : c.border,
                  }}
                >
                  <Text style={{ color: c.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                    {d.name}
                  </Text>
                  {d.state === "booted" ? (
                    <LiveScreen
                      key={d.id}
                      theme={theme}
                      deviceId={d.id}
                      onShape={onShape(d.id)}
                      onActivate={() => setSelected(d.id)}
                    />
                  ) : (
                    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                      {canTurnOn(d) ? <BootButton theme={theme} hostId={host.id} device={d} /> : null}
                      {d.state === "booting" ? <ActivityIndicator color={c.foregroundMuted} /> : null}
                    </View>
                  )}
                </View>
              ))}
            </View>
          ) : device.state === "booted" ? (
            // keyed: a new device starts with an empty picture, not taps on the old one's
            <>
              {Platform.OS === "web" && device.platform === "ios" ? (
                <DirectScreen
                  key={workspaceId + device.id}
                  more={more}
                  theme={theme}
                  workspaceId={workspaceId}
                  landscape={landscape}
                  deviceId={device.id}
                  onShape={onShape(device.id)}
                />
              ) : (
                <LiveScreen key={device.id} theme={theme} deviceId={device.id} onShape={onShape(device.id)} />
              )}
              {layout.compact && Platform.OS !== "web" ? (
                <Text style={{ color: c.foregroundMuted, fontSize: 12, textAlign: "center" }}>
                  Swipe sideways with two fingers: one finger moves Paseo's panels.
                </Text>
              ) : null}
            </>
          ) : (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 16 }}>
              {canTurnOn(device) ? <BootButton theme={theme} hostId={host.id} device={device} /> : null}
              {device.state === "booting" ? <ActivityIndicator color={c.foregroundMuted} /> : null}
            </View>
          )}
          <Modal title="Add a device to this workspace" open={picking} onOpenChange={setPicking}>
            <Modal.Content>{picker}</Modal.Content>
          </Modal>
        </>
      ) : (
        <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
          <Text style={{ color: c.foreground, fontSize: 16, fontWeight: "600" }}>
            Pick a device for {ws.name}
          </Text>
          <Text style={{ color: c.foregroundMuted }}>
            It stays with this workspace: other workspaces can't take it without asking. Once agent tools are
            on, agents you start here can drive it too.
          </Text>
          {picker}
        </ScrollView>
      )}
    </View>
  );
}

/**
 * Shown until the user turns agent tools on, once for every device, after being told what that
 * installs; they turn them off again in the plugin's settings.
 */
function AgentTools({ theme }: { theme: PluginTheme }) {
  const settings = useSettings(agentSettings);
  const [asking, setAsking] = useState(false);
  const c = theme.colors;
  if (settings.status === "loading" || settings.status === "error") return null;
  if (settings.status === "ready" && settings.values.agentTools) return null;
  const allow = async () => {
    if (await settings.save({ agentTools: true }, settings.revision)) setAsking(false);
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <Icon name="BotOff" size={14} color={c.foregroundMuted} />
      <Text style={{ color: c.foregroundMuted, fontSize: 12, flex: 1, minWidth: 160 }}>
        Agents can't drive devices yet.
      </Text>
      <Button theme={theme} icon="Bot" label="Set up agent tools" onPress={() => setAsking(true)} />
      <Modal
        title="Let agents drive devices?"
        open={asking}
        onOpenChange={(open) => !open && !settings.saving && setAsking(false)}
      >
        <Modal.Content>
          <Text style={{ color: c.foreground, lineHeight: 20 }}>{AGENT_TOOLS}</Text>
          <Text style={{ color: c.foregroundMuted, lineHeight: 20 }}>
            Agents that were started without device tools need a restart to get them. You can turn this off in
            the Devices plugin's settings; helpers already installed stay on the devices.
          </Text>
          {settings.saveError ? <Text style={{ color: c.statusDanger }}>{settings.saveError}</Text> : null}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button
              theme={theme}
              label="Not now"
              disabled={settings.saving}
              onPress={() => setAsking(false)}
            />
            <Button
              theme={theme}
              primary
              label="Allow agent tools"
              disabled={settings.saving}
              onPress={() => void allow()}
            />
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}

function BootButton({ theme, hostId, device }: { theme: PluginTheme; hostId: string; device: Device }) {
  const { power } = useDeviceRpcs();
  const { busy, perform } = useAction(hostId);
  return (
    <Button
      theme={theme}
      primary
      icon="Power"
      label="Turn on"
      disabled={busy}
      onPress={() => void perform(() => power({ deviceId: device.id, action: "boot" }))}
    />
  );
}

function Toolbar({
  theme,
  hostId,
  device,
  workspace,
  landscape,
  more,
  setMore,
  onRotated,
  onAdd,
}: {
  theme: PluginTheme;
  hostId: string;
  device: Device;
  workspace: Workspace;
  // from the last picture, so it is right after a remount too
  landscape: boolean;
  more: boolean;
  setMore(value: boolean): void;
  onRotated(): void;
  onAdd(): void;
}) {
  const { power, assign } = useDeviceRpcs();
  const input = useRpc(inputRpc);
  const shoot = useRpc(screenshotRpc);
  const { busy, perform } = useAction(hostId);
  const [typing, setTyping] = useState(false);
  const [tuning, setTuning] = useState(false);
  const [text, setText] = useState("");
  const c = theme.colors;
  const on = device.state === "booted";
  const key = (button: "home" | "back" | "appSwitch") =>
    void perform(
      () => input({ deviceId: device.id, input: { kind: "button", button } }).then(() => ({ message: "" })),
      true,
    );
  const rotate = () =>
    void perform(
      () =>
        input({
          deviceId: device.id,
          input: { kind: "rotate", orientation: landscape ? "portrait" : "landscape" },
        }).then(() => {
          if (device.platform === "ios") onRotated();
          return { message: "" };
        }),
      true,
    );
  async function sendText() {
    const value = text;
    if (!value) return;
    const ok = await perform(
      () =>
        input({ deviceId: device.id, input: { kind: "text", text: value } }).then(() => ({ message: "" })),
      true,
    );
    if (ok) {
      setText("");
      setTyping(false);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      {/* the device's own buttons, then More for the rest, on one line: the name gives way */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: c.foreground, fontWeight: "600" }} numberOfLines={1}>
            {device.name}
          </Text>
          <StatusLine theme={theme} device={device} lines={1} />
        </View>
        {on ? (
          <>
            <IconButton theme={theme} icon="House" label="Home" onPress={() => key("home")} />
            {device.platform === "android" ? (
              <IconButton theme={theme} icon="ArrowLeft" label="Back" onPress={() => key("back")} />
            ) : null}
            {device.platform === "android" ? (
              <IconButton theme={theme} icon="Layers" label="Recent apps" onPress={() => key("appSwitch")} />
            ) : null}
            <IconButton theme={theme} icon="RotateCw" label="Rotate" onPress={rotate} />
            <IconButton theme={theme} icon="Keyboard" label="Type text" onPress={() => setTyping(true)} />
            <IconButton
              theme={theme}
              icon="Camera"
              label="Copy a screenshot"
              disabled={busy}
              // started in the press: browsers only let a click write the clipboard
              onPress={() =>
                void perform(async () => ({
                  message: await copyScreenshot(
                    () => shoot({ deviceId: device.id }),
                    `${device.name} ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.png`,
                  ),
                }))
              }
            />
            <IconButton
              theme={theme}
              icon="SlidersHorizontal"
              label="Device settings"
              onPress={() => setTuning(true)}
            />
          </>
        ) : null}
        <IconButton
          theme={theme}
          icon={more ? "ChevronUp" : "Ellipsis"}
          label={more ? "Fewer actions" : "More actions"}
          onPress={() => setMore(!more)}
        />
      </View>
      {more ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button theme={theme} icon="Plus" label="Add device" onPress={onAdd} />
          {canTurnOff(device) ? (
            <Button
              theme={theme}
              icon="PowerOff"
              label="Turn off device"
              disabled={busy}
              onPress={() => void perform(() => power({ deviceId: device.id, action: "shutdown" }))}
            />
          ) : null}
          <Button
            theme={theme}
            icon="Unlink"
            label="Release device"
            disabled={busy}
            onPress={() =>
              void perform(() =>
                assign({ ...workspace, deviceId: device.id, takeOver: false, release: true }),
              )
            }
          />
        </View>
      ) : null}
      <Modal title={`Settings on ${device.name}`} open={tuning} onOpenChange={setTuning}>
        <Modal.Content>
          {tuning ? <DeviceSettings theme={theme} hostId={hostId} device={device} /> : null}
        </Modal.Content>
      </Modal>
      <Modal title="Type on the device" open={typing} onOpenChange={setTyping}>
        <Modal.Content>
          <Text style={{ color: c.foregroundMuted }}>Goes to whatever field has focus on the device.</Text>
          <TextInput
            value={text}
            onChangeText={setText}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={() => void sendText()}
            placeholder="Text to type"
            placeholderTextColor={c.foregroundMuted}
            style={{
              color: c.foreground,
              backgroundColor: c.surface2,
              borderColor: c.border,
              borderWidth: 1,
              borderRadius: 8,
              padding: 10,
            }}
          />
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button theme={theme} label="Cancel" onPress={() => setTyping(false)} />
            <Button
              theme={theme}
              primary
              label="Type"
              disabled={!text || busy}
              onPress={() => void sendText()}
            />
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}

function DevicePicker({
  theme,
  hostId,
  workspace,
  devices,
  assignments,
  unavailable,
  onDone,
}: {
  theme: PluginTheme;
  hostId: string;
  workspace: Workspace;
  devices: Device[];
  assignments: Assignment[];
  unavailable: string[];
  onDone(deviceId: string): void;
}) {
  const { assign, create, power } = useDeviceRpcs();
  const { busy, perform } = useAction(hostId);
  const [confirm, setConfirm] = useState<{ device: Device; holder: Assignment } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const c = theme.colors;
  const holderOf = (d: Device) => assignments.find((a) => a.deviceId === d.id);

  async function use(device: Device, takeOver: boolean) {
    const ok = await perform(() => assign({ ...workspace, deviceId: device.id, takeOver, release: false }));
    if (!ok) return;
    if (canTurnOn(device)) await perform(() => power({ deviceId: device.id, action: "boot" }), true);
    setConfirm(null);
    onDone(device.id);
  }
  async function duplicate(device: Device) {
    const created = await perform(() => create({ ...workspace, from: device.id }));
    if (created) onDone(created.deviceId);
  }

  const { main, rest } = splitDevices(devices, new Set(assignments.map((a) => a.deviceId)));
  const shown = showAll ? devices : main;
  const groups: [string, Device[]][] = [
    ["iOS", onFirst(shown.filter((d) => d.platform === "ios"))],
    ["Android", onFirst(shown.filter((d) => d.platform === "android"))],
  ];

  return (
    <View style={{ gap: 12 }}>
      {unavailable.map((reason) => (
        <Text key={reason} style={{ color: c.foregroundMuted, fontSize: 12 }}>
          {reason}
        </Text>
      ))}
      {groups.map(([title, list]) =>
        list.length ? (
          <View key={title} style={{ gap: 6 }}>
            <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{title}</Text>
            <Card theme={theme}>
              {list.map((d, index) => {
                const held = holderOf(d);
                // this workspace's own devices stay listed as sources for New copy
                const own = held?.workspaceId === workspace.workspaceId;
                const holder = own ? undefined : held;
                return (
                  <DeviceRow
                    key={d.id}
                    theme={theme}
                    device={d}
                    first={index === 0}
                    note={own ? "in this workspace" : holder && `in use by ${holder.workspaceName}`}
                    warn={Boolean(holder)}
                  >
                    {canDuplicate(d) ? (
                      <Button
                        theme={theme}
                        icon="Copy"
                        label="New copy"
                        disabled={busy}
                        onPress={() => void duplicate(d)}
                      />
                    ) : null}
                    {own ? null : (
                      <Button
                        theme={theme}
                        primary={!holder}
                        label={holder ? "Take over" : "Use"}
                        disabled={busy}
                        onPress={() => (holder ? setConfirm({ device: d, holder }) : void use(d, false))}
                      />
                    )}
                  </DeviceRow>
                );
              })}
            </Card>
          </View>
        ) : null,
      )}
      {rest.length ? (
        <View style={{ alignItems: "flex-start" }}>
          <Button
            theme={theme}
            label={showAll ? "Show fewer" : `Show all ${devices.length} devices`}
            onPress={() => setShowAll(!showAll)}
          />
        </View>
      ) : null}
      <Modal
        title="Take over this device?"
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
      >
        <Modal.Content>
          <Text style={{ color: c.foreground, lineHeight: 20 }}>
            {confirm?.device.name} belongs to {confirm?.holder.workspaceName}. Taking it moves it here; agents
            there lose it. "New copy" gives this workspace its own device instead.
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
            <Button theme={theme} label="Cancel" onPress={() => setConfirm(null)} />
            {confirm && canDuplicate(confirm.device) ? (
              <Button theme={theme} label="New copy" onPress={() => void duplicate(confirm.device)} />
            ) : null}
            <Button
              theme={theme}
              danger
              label="Take over"
              disabled={busy}
              onPress={() => confirm && void use(confirm.device, true)}
            />
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
