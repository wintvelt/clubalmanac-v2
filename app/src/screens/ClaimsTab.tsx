import type { FunctionReturnType } from "convex/server";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { ListSection } from "../components/ListRow";
import { FadeIn, useArrivals } from "../components/Motion";
import { LoadingState } from "../components/States";
import { Text } from "../components/Text";
import { api } from "../convexApi";
import { useLiveQuery } from "../data/useLiveQuery";
import {
  claimAmountMuted,
  claimAmounts,
  claimsForList,
  claimStatusSpoken,
  claimStatusView,
  type ClaimStatus,
  type ClaimTone,
} from "../lib/claims";
import { claimPath, newClaimPath } from "../lib/groupRoutes";
import { formatEuro, formatShortDate } from "../lib/settlements";
import { LARGE_TEXT_SCALE, radius, size, space, typography, useTheme, type ColorTokens } from "../theme";

export type MyClaim = FunctionReturnType<typeof api.expenseClaims.listMine>[number];

// WP48: Geld → Declaraties. De knop "Nieuwe declaratie" en de eigen
// declaraties, nieuwste eerst, zonder concepten (A1.5). Leeg: alleen de knop,
// geen uitlegtekst (besluit 4). Live: een besluit van het clubboek staat er
// zonder verversen (invariant 8). Geen lid meer: NOT_MEMBER, opgevangen door
// de grens van de groep.
export function ClaimsTab({ groupId }: { groupId: Id<"groups"> }) {
  const list = useLiveQuery(api.expenseClaims.listMine, { groupId });
  const claims = claimsForList(list);
  const arrivals = useArrivals(list === undefined ? undefined : claims.map((c) => c._id));
  const [width, setWidth] = useState(0);
  return (
    <View style={styles.tab} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <Button title="Nieuwe declaratie" icon="plus" onPress={() => router.push(newClaimPath(groupId))} />
      {list === undefined ? (
        <LoadingState label="Declaraties laden…" />
      ) : claims.length > 0 ? (
        <ListSection>
          {claims.map((claim) => (
            <FadeIn key={claim._id} active={arrivals.has(claim._id)}>
              <ClaimRow claim={claim} width={width} onPress={() => router.push(claimPath(groupId, claim._id))} />
            </FadeIn>
          ))}
        </ListSection>
      ) : null}
    </View>
  );
}

// F1: een bedrag breekt nooit. Naast de titel alleen als het past: bij
// grote tekst (fontScale ≥ LARGE_TEXT_SCALE, design.md §3) of in een smal
// (web)venster staan bedrag en status onder de titel, over de hele breedte.
// De breedte van de lijst gemeten, het bedrag geschat aan de hand van zijn
// tekens (zoals de tegels van Geld). Een bedrag staat op één regel; past het
// zelfs over de hele breedte niet, dan krimpt het op iOS.
const NARROW_CHARS = new Set([".", ",", "\u00A0", " "]);

/** Geschatte breedte van een regel in de systeemletter, met marge. */
export function textWidth(text: string, fontSize: number): number {
  let em = 0;
  for (const c of text) em += NARROW_CHARS.has(c) ? 0.3 : 0.62;
  return em * fontSize * 1.05;
}

/** Een bedrag op één regel: nooit gebroken. */
export function Amount({ cents, variant, color, struck = false }: AmountProps) {
  return (
    <Text
      variant={variant}
      color={color}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.5}
      style={[styles.figures, struck && styles.struck]}
    >
      {formatEuro(cents)}
    </Text>
  );
}

type AmountProps = {
  cents: number;
  variant: "bodyStrong" | "body" | "albumMeta";
  color?: keyof ColorTokens;
  struck?: boolean;
};

function ClaimRow({ claim, width, onPress }: { claim: MyClaim; width: number; onPress: () => void }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const status = claimStatusView(claim.status);
  const { shown, struck } = claimAmounts(claim);
  const date = formatShortDate(claim.expenseDate);
  const spoken = [
    claim.title,
    date,
    formatEuro(shown),
    struck !== null ? `gedeclareerd ${formatEuro(struck)}` : null,
    claimStatusSpoken(claim.status),
  ]
    .filter(Boolean)
    .join(", ");
  const amountsWidth =
    textWidth(formatEuro(shown), typography.bodyStrong.fontSize * fontScale) +
    (struck === null ? 0 : space.s + textWidth(formatEuro(struck), typography.albumMeta.fontSize * fontScale));
  const pillWidth = textWidth(status.label, typography.badge.fontSize * fontScale) + 2 * PILL_PADDING;
  // De ruimte naast de titel: de rij min de marges, de pijl en de tussenruimtes.
  const inner = width - 2 * space.l - 20 - 2 * space.m;
  const stacked =
    fontScale >= LARGE_TEXT_SCALE || (width > 0 && Math.max(amountsWidth, pillWidth) > inner * 0.5);
  const amounts = (
    <View style={[styles.amounts, stacked && styles.amountsStacked]}>
      {struck !== null && <Amount cents={struck} variant="albumMeta" color="muted" struck />}
      {claimAmountMuted(claim.status) ? (
        <Amount cents={shown} variant="body" color="muted" />
      ) : (
        <Amount cents={shown} variant="bodyStrong" />
      )}
    </View>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.line }]}
    >
      <View style={styles.text}>
        <Text variant="albumName">{claim.title}</Text>
        <Text variant="albumMeta" color="muted" style={styles.figures}>
          {date}
        </Text>
        {stacked && (
          <View style={styles.stackedRight}>
            {amounts}
            <ClaimStatusPill status={claim.status} />
          </View>
        )}
      </View>
      {!stacked && (
        <View style={styles.right}>
          {amounts}
          <ClaimStatusPill status={claim.status} />
        </View>
      )}
      <Icon name="chevron" size={20} color={colors.muted} />
    </Pressable>
  );
}

const PILL_PADDING = space.s + space.xs / 2;

const PILL: Record<ClaimTone, { bg: keyof ColorTokens; fg: keyof ColorTokens }> = {
  sent: { bg: "pillSent", fg: "onPillSent" },
  done: { bg: "pillDone", fg: "onPillDone" },
  refused: { bg: "pillRefused", fg: "onPillRefused" },
  gone: { bg: "pillGone", fg: "onPillGone" },
};

/** De status als pil (A-keuze 9): lichtblauw, groen, rood of grijs. */
export function ClaimStatusPill({ status }: { status: ClaimStatus }) {
  const { colors } = useTheme();
  const view = claimStatusView(status);
  const tone = PILL[view.tone];
  return (
    <View
      accessible
      accessibilityLabel={claimStatusSpoken(status)}
      style={[styles.pill, { backgroundColor: colors[tone.bg] }]}
    >
      <Text variant="badge" color={tone.fg}>
        {view.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tab: { gap: space.s },
  row: {
    minHeight: size.row,
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.s + space.xs / 2,
  },
  text: { flex: 1, minWidth: 0, gap: space.xs / 2 },
  right: { flexShrink: 0, alignItems: "flex-end", gap: space.xs, maxWidth: "55%" },
  stackedRight: { alignSelf: "stretch", alignItems: "flex-start", gap: space.xs, paddingTop: space.xs },
  amounts: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "baseline",
    columnGap: space.s,
  },
  // Onder de titel: links, en het doorgestreepte bedrag zo nodig erboven.
  amountsStacked: { justifyContent: "flex-start", alignSelf: "stretch" },
  figures: { fontVariant: ["tabular-nums"] },
  struck: { textDecorationLine: "line-through" },
  pill: {
    borderRadius: radius.pill,
    paddingHorizontal: PILL_PADDING,
    paddingVertical: space.xs / 2,
  },
});
