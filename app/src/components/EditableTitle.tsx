import { useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { size, space, typography, useTheme } from "../theme";
import { Icon } from "./Icon";
import { Text } from "./Text";

export type TitleEdit = {
  // Het label voor VoiceOver, bv. "Bewerk groep".
  label: string;
  onPress: () => void;
  // WP40: tijdens de selectiestand onzichtbaar, maar met zijn plek; zo
  // verspringt de titel niet.
  hidden?: boolean;
};

// De titel van een groep of album, met daarnaast een klein potlood (WP50
// fix-cyclus 8 en 9). De rij is bovenaan uitgelijnd: bij een titel van twee
// regels blijft het potlood bij de eerste regel. Het vak van het potlood is
// precies één titelregel hoog, zodat het icoon verticaal in het midden van die
// regel staat; het tikvlak blijft minstens 44 pt via `hitSlop`.
export function EditableTitle({ title, edit }: { title: string; edit?: TitleEdit }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  // Schatting vóór de eerste opmaak (en op het web, waar `onTextLayout` niet
  // komt): de standaard regelhoogte is ongeveer 1,2× de lettergrootte.
  const estimate = Math.round(typography.title.fontSize * fontScale * 1.2);
  const [measured, setMeasured] = useState<{ scale: number; height: number } | null>(null);
  const lineHeight = measured && measured.scale === fontScale ? measured.height : estimate;
  if (!edit) {
    return (
      <Text variant="title" accessibilityRole="header">
        {title}
      </Text>
    );
  }
  const slop = Math.max(0, Math.ceil((size.touchMin - lineHeight) / 2));
  const hidden = edit.hidden === true;
  return (
    <View style={styles.row}>
      <Text
        variant="title"
        accessibilityRole="header"
        style={styles.text}
        onTextLayout={(e) => {
          const first = e.nativeEvent.lines[0]?.height;
          if (first && Math.abs(first - lineHeight) > 0.5) setMeasured({ scale: fontScale, height: first });
        }}
      >
        {title}
      </Text>
      <View
        style={hidden && styles.hidden}
        pointerEvents={hidden ? "none" : undefined}
        accessibilityElementsHidden={hidden || undefined}
        importantForAccessibility={hidden ? "no-hide-descendants" : undefined}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={edit.label}
          onPress={edit.onPress}
          hitSlop={{ top: slop, bottom: slop }}
          style={({ pressed }) => [styles.icon, { height: lineHeight }, pressed && styles.pressed]}
        >
          <Icon name="edit" size={24} color={colors.primary} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: space.xs },
  text: { flex: 1 },
  icon: { width: size.touchMin, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
  hidden: { opacity: 0 },
});
