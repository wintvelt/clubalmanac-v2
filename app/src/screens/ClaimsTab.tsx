import type { FunctionReturnType } from "convex/server";
import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { ListSection } from "../components/ListRow";
import { FadeIn, useArrivals } from "../components/Motion";
import { LoadingState } from "../components/States";
import { Text } from "../components/Text";
import { api } from "../convexApi";
import { useLiveQuery } from "../data/useLiveQuery";
import { claimAmounts, claimsForList, claimStatusView, type ClaimStatus, type ClaimTone } from "../lib/claims";
import { claimPath, newClaimPath } from "../lib/groupRoutes";
import { formatEuro, formatShortDate } from "../lib/settlements";
import { radius, size, space, useTheme, type ColorTokens } from "../theme";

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
  return (
    <View style={styles.tab}>
      <Button title="Nieuwe declaratie" icon="plus" onPress={() => router.push(newClaimPath(groupId))} />
      {list === undefined ? (
        <LoadingState label="Declaraties laden…" />
      ) : claims.length > 0 ? (
        <ListSection>
          {claims.map((claim) => (
            <FadeIn key={claim._id} active={arrivals.has(claim._id)}>
              <ClaimRow claim={claim} onPress={() => router.push(claimPath(groupId, claim._id))} />
            </FadeIn>
          ))}
        </ListSection>
      ) : null}
    </View>
  );
}

function ClaimRow({ claim, onPress }: { claim: MyClaim; onPress: () => void }) {
  const { colors } = useTheme();
  const status = claimStatusView(claim.status);
  const { shown, struck } = claimAmounts(claim);
  const date = formatShortDate(claim.expenseDate);
  const spoken = [
    claim.title,
    date,
    formatEuro(shown),
    struck !== null ? `gedeclareerd ${formatEuro(struck)}` : null,
    status.label,
  ]
    .filter(Boolean)
    .join(", ");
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
      </View>
      <View style={styles.right}>
        <View style={styles.amounts}>
          {struck !== null && (
            <Text variant="albumMeta" color="muted" style={[styles.figures, styles.struck]}>
              {formatEuro(struck)}
            </Text>
          )}
          <Text variant="bodyStrong" style={styles.figures}>
            {formatEuro(shown)}
          </Text>
        </View>
        <ClaimStatusPill status={claim.status} />
      </View>
      <Icon name="chevron" size={20} color={colors.muted} />
    </Pressable>
  );
}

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
    <View style={[styles.pill, { backgroundColor: colors[tone.bg] }]}>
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
  // Bij grote tekst gaat het doorgestreepte bedrag boven het verwerkte; een
  // bedrag zelf breekt niet (harde spatie in formatEuro).
  amounts: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "baseline",
    columnGap: space.s,
  },
  figures: { fontVariant: ["tabular-nums"] },
  struck: { textDecorationLine: "line-through" },
  pill: {
    alignSelf: "flex-end",
    borderRadius: radius.pill,
    paddingHorizontal: space.s + space.xs / 2,
    paddingVertical: space.xs / 2,
  },
});
