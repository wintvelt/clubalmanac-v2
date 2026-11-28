import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import type { Id } from "../../../convex/_generated/dataModel";
import { showActionMenu } from "../components/ActionMenu";
import { Button } from "../components/Button";
import { DayPicker } from "../components/DayPicker";
import { Notice } from "../components/Notice";
import { QueryBoundary } from "../components/QueryBoundary";
import { Screen } from "../components/Screen";
import { LoadingState } from "../components/States";
import { Text } from "../components/Text";
import { TextField } from "../components/TextField";
import { api } from "../convexApi";
import { useAuthState } from "../data/authStateContext";
import { successTap } from "../data/haptics";
import { useLiveQuery } from "../data/useLiveQuery";
import type { Day } from "../lib/groupAdmin";
import {
  canWithdraw,
  claimAmountLines,
  claimAmountMuted,
  claimErrorMessage,
  claimFormProblem,
  codeOf,
  dayFromIso,
  FIRST_EXPENSE_DAY,
  isoFromDay,
  parseAmount,
  sentDate,
  todayInNetherlands,
  withdrawPrompt,
  type ClaimErrorCode,
} from "../lib/claims";
import { groupPath } from "../lib/groupRoutes";
import { groupErrorKind } from "../lib/groups";
import { formatEuro, formatShortDate } from "../lib/settlements";
import { border, LARGE_TEXT_SCALE, radius, size, space, typography, useTheme } from "../theme";
import { ClaimStatusPill, textWidth } from "./ClaimsTab";
import { backToMyGroups, LoadError } from "./GroupParts";

// WP48: Nieuwe declaratie (modaal, "Sluiten" rechtsboven, besluit 7) en het
// scherm van één declaratie, met intrekken. Spec:
// docs/work-packages/WP48-declaraties-app.md §Schermen, §A7. Geen uitlegtekst
// (besluit 4). Versturen en intrekken werken ook op het web (A1.8).

function backTo(path: string) {
  if (router.canGoBack()) router.back();
  else router.replace(path);
}

// Eén aanroep tegelijk, ook bij dubbel tikken (A1.6, A-keuze 5).
function useOnce() {
  const inFlight = useRef(false);
  return async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await work();
    } finally {
      inFlight.current = false;
    }
  };
}

function clampDay(day: Day, max: Day): Day {
  const iso = isoFromDay(day);
  if (iso > isoFromDay(max)) return max;
  if (iso < isoFromDay(FIRST_EXPENSE_DAY)) return FIRST_EXPENSE_DAY;
  return day;
}

// --- Nieuwe declaratie ---------------------------------------------------------------------

type Field = "title" | "date" | "amount";

const FIELD_OF: Partial<Record<string, Field>> = {
  TITLE_INVALID: "title",
  DATE_INVALID: "date",
  AMOUNT_INVALID: "amount",
};

export function NewClaimScreen() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const gid = String(groupId) as Id<"groups">;
  const submitNew = useMutation(api.expenseClaims.submitNew);
  // Vandaag in Nederland (A1.9): de standaard en de laatste dag van de kiezer.
  const [today] = useState(() => dayFromIso(todayInNetherlands(Date.now())));
  const [title, setTitle] = useState("");
  const [day, setDay] = useState<Day>(today);
  const [amountText, setAmountText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field: Field | null; text: string } | null>(null);
  const once = useOnce();

  // Een probleem vóór versturen (A-keuze 13) of een weigering: de melding uit
  // de code; wat het lid invulde blijft staan (invariant 7).
  const refuse = (error: unknown) => {
    setProblem({ field: FIELD_OF[codeOf(error) ?? ""] ?? null, text: claimErrorMessage(error, "send") });
  };

  const submit = () =>
    once(async () => {
      const form = { title, expenseDate: isoFromDay(day), amountText };
      const local: ClaimErrorCode | null = claimFormProblem(form, Date.now());
      const amountCents = parseAmount(amountText);
      if (local !== null || amountCents === null) {
        refuse(new ConvexError({ code: local ?? "AMOUNT_INVALID" }));
        return;
      }
      setBusy(true);
      setProblem(null);
      try {
        await submitNew({ groupId: gid, title: title.trim(), expenseDate: form.expenseDate, amountCents });
        successTap();
        backTo(groupPath(gid));
      } catch (error) {
        refuse(error);
      } finally {
        setBusy(false);
      }
    });

  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setProblem(null);
  };

  return (
    <Screen underHeader keepEndInView>
      <View style={styles.field}>
        <TextField
          label="Wat"
          value={title}
          onChangeText={edit(setTitle)}
          invalid={problem?.field === "title"}
          autoCapitalize="sentences"
          returnKeyType="done"
        />
      </View>
      <View style={styles.field}>
        <Text variant="fieldLabel">Datum</Text>
        <DayPicker
          day={day}
          min={FIRST_EXPENSE_DAY}
          max={today}
          label="Datum"
          onChange={(picked) => edit(setDay)(clampDay(picked, today))}
        />
      </View>
      <View style={styles.field}>
        <TextField
          label="Bedrag"
          value={amountText}
          onChangeText={edit(setAmountText)}
          invalid={problem?.field === "amount"}
          keyboardType="decimal-pad"
          inputMode="decimal"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
      </View>
      <View style={styles.field}>
        <Button title="Verstuur" busyTitle="Versturen…" busy={busy} onPress={() => void submit()} />
        {problem && <Notice kind="error" message={problem.text} />}
      </View>
    </Screen>
  );
}

// --- Declaratie ----------------------------------------------------------------------------

export function ClaimScreen() {
  const params = useLocalSearchParams<{ groupId: string; claimId: string }>();
  const groupId = String(params.groupId) as Id<"groups">;
  const claimId = String(params.claimId);
  // In "reconnecting" toont Screen laden of een fout met "Opnieuw" (WP15a F1).
  const reconnecting = useAuthState() === "reconnecting";
  if (reconnecting) return <Screen underHeader>{null}</Screen>;
  return (
    <QueryBoundary
      key={`${groupId}:${claimId}`}
      fallback={(error, reset) =>
        groupErrorKind(error) === "notMember" ? (
          <NotMember />
        ) : codeOf(error) === "CLAIMS_DISABLED" ? (
          <BackWithoutNotice groupId={groupId} />
        ) : (
          <Screen underHeader>
            <LoadError title="Deze declaratie laden lukt niet" onRetry={reset} />
          </Screen>
        )
      }
    >
      <ClaimContent groupId={groupId} claimId={claimId} />
    </QueryBoundary>
  );
}

// Geen lid meer: zoals de groep (NOT_MEMBER).
function NotMember() {
  return (
    <Screen underHeader>
      <Notice
        kind="error"
        title="Je bent geen lid van deze groep"
        message="Misschien ben je uit de groep gehaald, of bestaat de groep niet meer."
      />
      <Button title="Naar Mijn groepen" icon="groups" onPress={backToMyGroups} />
    </Screen>
  );
}

// A1.7: niet (meer) in de lijst, of een vreemde link: zonder melding terug naar Geld.
function BackWithoutNotice({ groupId }: { groupId: Id<"groups"> }) {
  useEffect(() => {
    backTo(groupPath(groupId));
  }, [groupId]);
  return <Screen underHeader>{null}</Screen>;
}

function ClaimContent({ groupId, claimId }: { groupId: Id<"groups">; claimId: string }) {
  const { colors } = useTheme();
  const list = useLiveQuery(api.expenseClaims.listMine, { groupId });
  const withdraw = useMutation(api.expenseClaims.withdraw);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const once = useOnce();

  if (list === undefined) {
    return (
      <Screen underHeader>
        <LoadingState label="Declaratie laden…" />
      </Screen>
    );
  }
  // Geen concept: dat kent de app niet (besluit 3).
  const claim = list.find((c) => c._id === claimId && c.status !== "draft");
  if (!claim) return <BackWithoutNotice groupId={groupId} />;

  const lines = claimAmountLines(claim);
  const run = () =>
    once(async () => {
      setBusy(true);
      setError(null);
      try {
        await withdraw({ claimId: claim._id });
        successTap();
      } catch (e) {
        setError(claimErrorMessage(e, "withdraw"));
      } finally {
        setBusy(false);
      }
    });

  // Invariant 6: eerst de bevestiging; "Intrekken" in rood.
  const ask = () => {
    if (busy) return;
    setError(null);
    showActionMenu(
      { title: withdrawPrompt(claim.title), options: ["Intrekken", "Annuleren"], cancelButtonIndex: 1, destructiveButtonIndex: 0 },
      (index) => {
        if (index === 0) void run();
      },
    );
  };

  return (
    <Screen underHeader>
      <View style={styles.intro}>
        <Text variant="title" accessibilityRole="header">
          {claim.title}
        </Text>
        <Text variant="meta" color="muted" style={styles.figures}>
          {formatShortDate(claim.expenseDate)}
        </Text>
        <View style={styles.pill} accessibilityLiveRegion="polite">
          <ClaimStatusPill status={claim.status} />
        </View>
      </View>
      <Block>
        {lines.map((line, i) => (
          <Line
            key={line.label}
            first={i === 0}
            sum={lines.length > 1 && i === lines.length - 1}
            strong={lines.length === 1 && !claimAmountMuted(claim.status)}
            valueMuted={claimAmountMuted(claim.status)}
            label={line.label}
            value={formatEuro(line.cents)}
          />
        ))}
      </Block>
      {claim.note !== null && (
        <View style={styles.section}>
          <Text variant="fieldLabel" color="muted" accessibilityRole="header">
            Penningmeester
          </Text>
          <Block>
            <View style={styles.noteLine}>
              <Text>{claim.note}</Text>
            </View>
          </Block>
        </View>
      )}
      {claim.submittedAt !== null && (
        <Block>
          <Line first muted label="Verzonden" value={sentDate(claim.submittedAt)} />
        </Block>
      )}
      {canWithdraw(claim.status) && (
        <View style={styles.section}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={busy ? "Intrekken…" : "Intrekken"}
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={ask}
            style={({ pressed }) => [
              styles.danger,
              { backgroundColor: colors.surface },
              (pressed || busy) && styles.pressed,
            ]}
          >
            <Text variant="button" color="danger">
              {busy ? "Intrekken…" : "Intrekken"}
            </Text>
          </Pressable>
        </View>
      )}
      {/* F4: ook als de knop verdwijnt (al ingetrokken op een ander toestel, A1.13). */}
      {error && <Notice kind="error" message={error} />}
    </Screen>
  );
}

function Block({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <View style={[styles.block, { backgroundColor: colors.surface }]}>{children}</View>;
}

// Een regel: links de tekst, rechts het bedrag of de datum, dat nooit breekt.
function Line({
  label,
  value,
  first = false,
  sum = false,
  strong = false,
  muted = false,
  valueMuted = false,
}: {
  label: string;
  value: string;
  first?: boolean;
  sum?: boolean;
  strong?: boolean;
  muted?: boolean;
  // G1: alleen het bedrag grijs (Ingetrokken, Afgewezen).
  valueMuted?: boolean;
}) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const color = muted ? "muted" : "text";
  const labelVariant = sum ? "bodyStrong" : "body";
  const valueVariant = sum || strong ? "bodyStrong" : "body";
  // F1: naast elkaar alleen als het past; anders (grote tekst, smal venster)
  // het bedrag onder de tekst, over de hele breedte en op één regel.
  const needed =
    textWidth(label, typography[labelVariant].fontSize * fontScale) +
    space.m +
    textWidth(value, typography[valueVariant].fontSize * fontScale);
  const stacked = fontScale >= LARGE_TEXT_SCALE || (width > 0 && needed > width);
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${value}`}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[
        styles.line,
        stacked && styles.lineStacked,
        !first && {
          borderTopWidth: sum ? border.total : StyleSheet.hairlineWidth,
          borderTopColor: sum ? colors.fieldLine : colors.line,
        },
      ]}
    >
      <Text variant={labelVariant} color={color} style={styles.lineText}>
        {label}
      </Text>
      <Text
        variant={valueVariant}
        color={valueMuted ? "muted" : color}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.5}
        style={[styles.figures, !stacked && styles.value]}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.s },
  intro: { gap: space.xs },
  pill: { flexDirection: "row", paddingTop: space.xs },
  section: { gap: space.s },
  block: { borderRadius: radius.listBlock, paddingHorizontal: space.l },
  line: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.m,
    paddingVertical: space.s + space.xs / 2,
    minHeight: size.touchMin,
  },
  lineStacked: { flexDirection: "column", alignItems: "flex-start", gap: space.xs / 2 },
  lineText: { flexShrink: 1 },
  value: { marginLeft: "auto", textAlign: "right" },
  noteLine: { paddingVertical: space.s + space.xs / 2 },
  figures: { fontVariant: ["tabular-nums"] },
  danger: {
    minHeight: size.button,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.button,
    paddingHorizontal: space.l,
  },
  pressed: { opacity: 0.6 },
});
