import { Platform, Pressable, StyleSheet, View } from "react-native";
import { radius, size, space, useTheme } from "../theme";
import { Gradient } from "./Gradient";
import { Text } from "./Text";

type Props<K extends string> = {
  tabs: readonly { key: K; title: string }[];
  selected: K;
  onSelect: (key: K) => void;
  // Direct onder de groepstabs (smal). Breed staan die in de linkerkolom.
  underTabs?: boolean;
};

// Zichtbaar ±32 pt hoog; het aanraakvlak groeit met hitSlop tot 44 pt (design.md §4).
// Op het web werkt hitSlop niet: daar is de tab zelf 44 pt hoog (F8).
const VISIBLE_HEIGHT = Platform.OS === "web" ? size.touchMin : 32;
const SLOP = Math.max(0, (size.touchMin - VISIBLE_HEIGHT) / 2);
const STRIPE = 3;

// WP48 besluit 1: de subtabs van Geld (Declaraties, Afrekeningen). Lichter dan
// de groepstabs (SegmentedTabs): tekst met een streep eronder, geen tweede
// pillenbalk. Compact, dicht onder de groepstabs. Gekozen: vet in `primary`
// met het verloopstreepje eronder. Bij grote tekst groeit de rij mee en
// breekt een titel over regels, nooit afgekapt.
export function MoneySubtabs<K extends string>({ tabs, selected, onSelect, underTabs = true }: Props<K>) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, underTabs && styles.underTabs, { borderBottomColor: colors.line }]}
    >
      {tabs.map((tab) => {
        const on = tab.key === selected;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onSelect(tab.key)}
            hitSlop={{ top: SLOP, bottom: SLOP }}
            style={({ pressed }) => [styles.tab, pressed && !on && styles.pressed]}
          >
            <Text variant={on ? "segTabCompactActive" : "fieldLabel"} color={on ? "primary" : "muted"} style={styles.title}>
              {tab.title}
            </Text>
            {on && (
              <View style={styles.stripe}>
                <Gradient from={colors.gradStart} to={colors.gradEnd} radius={STRIPE / 2} angle={90} />
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth },
  // Dicht onder de groepstabs: de afstand van Screen (space.l) min space.s.
  underTabs: { marginTop: -space.s },
  tab: {
    flex: 1,
    minHeight: VISIBLE_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.s,
    paddingBottom: space.xs,
  },
  title: { textAlign: "center" },
  stripe: {
    position: "absolute",
    left: "18%",
    right: "18%",
    bottom: -StyleSheet.hairlineWidth,
    height: STRIPE,
    borderRadius: radius.pill,
    overflow: "hidden",
  },
  pressed: { opacity: 0.6 },
});
