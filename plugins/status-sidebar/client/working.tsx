// The Working button: one press swaps the workspaces for every one an agent is working in, across all
// projects, latest first; another press brings everything back.

import { Pressable, Text, View } from "react-native";
import { useWorkspaces, type WorkspaceRef } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { PressState } from "./menu";
import { compareStatusRows } from "./model";
import { GroupRows } from "./rows";
import { useUi } from "./styles";

export function useWorking(
  scope: readonly string[] | undefined,
  showBackground: boolean,
): readonly WorkspaceRef[] {
  return useWorkspaces({
    hosts: scope,
    where: (workspace) => workspace.indicator === "running" && (showBackground || !workspace.background),
    orderBy: compareStatusRows,
  });
}

export function WorkingButton({ on, count, onPress }: { on: boolean; count: number; onPress(): void }) {
  const { s, c } = useUi();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={on ? "Show everything" : `Show what's working, ${count}`}
      onPress={onPress}
      style={(state: PressState) => [s.headerButton, (on || state.hovered) && (on ? s.selected : s.hover)]}
    >
      {(state: PressState) => (
        <>
          <Icon name="Activity" size={14} color={on || state.hovered ? c.foreground : c.foregroundMuted} />
          {count ? (
            <View style={s.count}>
              <Text style={s.countText}>{count > 99 ? "99+" : count}</Text>
            </View>
          ) : null}
        </>
      )}
    </Pressable>
  );
}

export function WorkingList({ refs }: { refs: readonly WorkspaceRef[] }) {
  const { s } = useUi();
  if (!refs.length) return <Text style={s.emptyNote}>Nothing is working right now.</Text>;
  return <GroupRows refs={refs} limit={50} withProject />;
}
