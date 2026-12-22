import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useOnline } from "../data/online";
import { loadingView } from "../lib/loadingView";
import { size, space, useTheme } from "../theme";
import { GradientIcon } from "./GradientIcon";
import type { IconName } from "./Icon";
import { Text } from "./Text";
import { useWideMain } from "./wideMain";

// Laden en leeg (design.md §6). Beide staan in het inhoudsgebied; de kop van
// het scherm blijft staan.

// Zonder internet blijft een live query wachten: dan geen eindeloze spinner,
// maar "Geen internet". Is het netwerk terug, dan komt de spinner terug en
// daarna de inhoud, zonder tik. `keepSpinner`: voor een lopende handeling en
// voor een plek met een eigen melding (bv. over een filmpje heen).
export function LoadingState({ label, keepSpinner = false }: { label?: string; keepSpinner?: boolean }) {
  const { colors } = useTheme();
  const view = loadingView({ online: useOnline(), label, keepSpinner });
  if (view.kind === "offline") {
    return (
      <View accessibilityLiveRegion="polite">
        <EmptyState icon="offline" title={view.title} text={view.text} />
      </View>
    );
  }
  return (
    <View style={styles.loading} accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      <ActivityIndicator size="large" color={colors.primary} />
      {label && <Text color="muted">{label}</Text>}
    </View>
  );
}

type EmptyProps = {
  icon: IconName;
  title: string;
  // Eén zin uitleg. WP50: mag ontbreken (alleen de kop).
  text?: string;
  // De zichtbare hoofdknop, bv. "Nieuw album".
  children?: ReactNode;
};

export function EmptyState({ icon, title, text, children }: EmptyProps) {
  // Breed, in de rechterkolom: verticaal in het midden van de ruimte die over is.
  const wideMain = useWideMain();
  return (
    <View style={[styles.empty, wideMain && styles.emptyWide]}>
      {/* WP38 (feedback na besluit 27, punt 2; derde ronde): geen cirkel met
          verloop meer, het icoon zelf in het verloop (GradientIcon). */}
      <View style={styles.badge}>
        <GradientIcon name={icon} size={56} />
      </View>
      <Text variant="emptyTitle" style={styles.center} accessibilityRole="header">
        {title}
      </Text>
      {text ? (
        <Text color="muted" style={styles.center}>
          {text}
        </Text>
      ) : null}
      {children && <View style={styles.action}>{children}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { alignItems: "center", gap: space.m + 2, paddingVertical: 56, paddingHorizontal: space.l },
  emptyWide: { flexGrow: 1, justifyContent: "center" },
  empty: { alignItems: "center", gap: space.s + 2, paddingVertical: space.xxl, paddingHorizontal: space.xl },
  badge: {
    width: size.emptyIcon,
    height: size.emptyIcon,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: space.xs,
  },
  center: { textAlign: "center" },
  action: { alignSelf: "stretch", marginTop: space.s },
});
