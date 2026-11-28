import type { Day } from "../lib/groupAdmin";
import { AndroidDayField } from "./AndroidDayField";

// `label`: de naam van het veld voor de schermlezer (WP48: "Datum" bij een
// declaratie). Op het web standaard "Einddatum"; Android leest de gekozen dag voor.
type Props = { day: Day; min: Day; max: Day; label?: string; onChange: (day: Day) => void };

// WP42 A4: de einddatum van een filmproject op Android (WP48: ook de datum
// van een declaratie). Een veld met de gekozen dag; tikken opent de
// datumkiezer van Android, met dezelfde eerste en laatste dag als het wiel op
// iOS (DayPicker.tsx).
export function DayPicker({ day, min, max, onChange }: Props) {
  return <AndroidDayField day={day} min={min} max={max} onChange={onChange} />;
}
