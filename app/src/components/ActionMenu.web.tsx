import { useSyncExternalStore } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { radius, size, space, useTheme } from "../theme";
import { Text } from "./Text";
import type { ActionMenuOptions } from "./ActionMenu";

export type { ActionMenuOptions } from "./ActionMenu";

// WP48 (A1.8): het menu op het web. react-native-web heeft geen ActionSheetIOS;
// tot nu toe was er op het web geen menu (WP35 W5). Intrekken van een
// declaratie werkt wel op het web, dus hier het blad zoals op iOS: de titel en
// de opties in één blok, Annuleren eronder apart. Ernaast tikken of Escape
// telt als Annuleren. Het blad staat één keer in de boom (`ActionMenuHost` in
// App.tsx), zoals op Android.

type Open = { options: ActionMenuOptions; onSelect: (index: number) => void };

let current: Open | null = null;
const listeners = new Set<() => void>();

function set(next: Open | null) {
  current = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function showActionMenu(options: ActionMenuOptions, onSelect: (index: number) => void): void {
  set({ options, onSelect });
}

export function dismissActionMenu(): void {
  set(null);
}

function choose(open: Open, index: number) {
  // Alleen als dit menu nog open is: een tweede tik doet niets.
  if (current !== open) return;
  set(null);
  open.onSelect(index);
}

export function ActionMenuHost() {
  const open = useSyncExternalStore(subscribe, () => current);
  const { colors } = useTheme();
  if (!open) return null;
  const { title, options, cancelButtonIndex, destructiveButtonIndex } = open.options;
  const cancel = () => choose(open, cancelButtonIndex);
  const cancelLabel = options[cancelButtonIndex];
  return (
    <Modal transparent visible animationType="fade" onRequestClose={cancel}>
      <View style={styles.fill}>
        <Pressable style={[StyleSheet.absoluteFill, styles.scrim]} onPress={cancel} accessible={false} />
        <View style={styles.column}>
          <View style={[styles.block, { backgroundColor: colors.surface }]}>
            {title ? (
              <Text variant="albumMeta" color="muted" style={styles.title} accessibilityRole="header">
                {title}
              </Text>
            ) : null}
            <ScrollView bounces={false} accessibilityRole="menu">
              {options.map((label, index) =>
                index === cancelButtonIndex ? null : (
                  <Pressable
                    key={index}
                    accessibilityRole="menuitem"
                    onPress={() => choose(open, index)}
                    style={({ pressed }) => [
                      styles.row,
                      (title || index > 0) && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
                      pressed && { backgroundColor: colors.line },
                    ]}
                  >
                    <Text variant="listRow" color={index === destructiveButtonIndex ? "danger" : "primary"} style={styles.center}>
                      {label}
                    </Text>
                  </Pressable>
                ),
              )}
            </ScrollView>
          </View>
          {cancelLabel !== undefined && (
            <Pressable
              accessibilityRole="button"
              onPress={cancel}
              style={({ pressed }) => [
                styles.block,
                styles.row,
                { backgroundColor: colors.surface },
                pressed && { backgroundColor: colors.line },
              ]}
            >
              <Text variant="button" color="primary" style={styles.center}>
                {cancelLabel}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end", alignItems: "center" },
  scrim: { backgroundColor: "rgba(15, 23, 42, 0.35)" },
  column: { width: "100%", maxWidth: size.maxTextColumn, padding: space.s, gap: space.s },
  block: { borderRadius: radius.card, overflow: "hidden" },
  title: { textAlign: "center", paddingHorizontal: space.l, paddingVertical: space.m },
  row: { minHeight: size.row, justifyContent: "center", paddingHorizontal: space.l, paddingVertical: space.s },
  center: { textAlign: "center" },
});
