import { Children, Fragment, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { radius, size, space, useTheme } from "../theme";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

type RowProps = {
  title: string;
  // WP60: kleiner onder de titel, bv. "Trailer · 2026".
  subtitle?: string | null;
  // Zonder: een rij met een eigen knop erin (`accessory`), zoals een schakelaar.
  onPress?: () => void;
  // WP60: gekozen uit een lijst; rechts een vinkje in plaats van de pijl.
  selected?: boolean;
  // WP60: achter het label voor de schermlezer, bv. "alleen de oprichter".
  hint?: string;
  disabled?: boolean;
  icon?: IconName;
  // Gevaarlijke rij (Account verwijderen): in `danger`, in een eigen blok.
  danger?: boolean;
  // Uit voor een rij die niet naar een ander scherm gaat, zoals Uitloggen.
  chevron?: boolean;
  // WP50: rechts de stand of een aantal ("Aan", "214"), in `muted`.
  value?: string | null;
  // WP50: achter de titel, bv. de gele sleutel van de oprichter (decoratief).
  accessory?: ReactNode;
};

export function ListRow({
  title,
  subtitle,
  onPress,
  icon,
  danger = false,
  selected,
  chevron = onPress !== undefined && !danger && selected === undefined,
  value,
  accessory,
  hint,
  disabled = false,
}: RowProps) {
  const { colors } = useTheme();
  const tint = danger ? colors.danger : colors.primary;
  const body = (
    <>
      {icon && <Icon name={icon} color={tint} />}
      <View style={styles.title}>
        <Text variant="listRow" style={danger && { color: colors.danger }}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="albumMeta" color="muted">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {accessory}
      {value ? (
        <Text variant="meta" color="muted">
          {value}
        </Text>
      ) : null}
      {chevron && <Icon name="chevron" size={20} color={colors.muted} />}
      {selected && <Icon name="selected" color={colors.primary} />}
    </>
  );
  if (!onPress) return <View style={styles.row}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle, value, hint].filter(Boolean).join(", ")}
      accessibilityState={{ disabled, ...(selected === undefined ? {} : { selected }) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        pressed && { backgroundColor: colors.line },
        disabled && styles.disabled,
      ]}
    >
      {body}
    </Pressable>
  );
}

// Lijstblok zoals iOS-Instellingen: rijen op `surface` met een lijn ertussen.
export function ListSection({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const rows = Children.toArray(children);
  return (
    <View style={[styles.section, { backgroundColor: colors.surface }]}>
      {rows.map((row, i) => (
        <Fragment key={i}>
          {i > 0 && <View style={[styles.separator, { backgroundColor: colors.line }]} />}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderRadius: radius.listBlock, overflow: "hidden" },
  row: {
    minHeight: size.row,
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
  },
  title: { flex: 1, gap: space.xs },
  disabled: { opacity: 0.5 },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: space.l },
});
