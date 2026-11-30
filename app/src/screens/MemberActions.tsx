import { useAuth } from "@clerk/expo";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
import { Alert } from "react-native";
import type { Id } from "../../../convex/_generated/dataModel";
import { showActionMenu } from "../components/ActionMenu";
import { api } from "../convexApi";
import { clearDeparting, markDeparting, setNotice } from "../data/adminState";
import { successTap } from "../data/haptics";
import { forgetLastGroup } from "../data/lastGroup";
import { memberActionLabel, memberConfirmation, memberSuccess, refusalOf, type MemberAction } from "../lib/groupAdmin";
import { toMyGroups } from "./AlbumParts";

// WP28b: de acties bij een lid (rol, oprichter, uit de groep halen,
// verlaten), met de vraag ervoor en de melding erna. WP50 C1: ook vanuit
// "Foto's met …" (Acties in de kop), dus los van de ledenlijst.

export type MemberStatus = { kind: "error" | "success"; text: string } | null;
export type MemberTarget = { userId: Id<"users">; name: string | null };

export function useMemberActions(groupId: Id<"groups">, groupName: string) {
  const { userId: clerkUserId } = useAuth();
  const updateRole = useMutation(api.groups.updateMemberRole);
  const transferFounder = useMutation(api.groups.transferFounder);
  const removeMember = useMutation(api.groups.removeMember);
  const [status, setStatus] = useState<MemberStatus>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function run(action: MemberAction, target: MemberTarget) {
    if (inFlight.current) return;
    const confirmation = memberConfirmation(action, target.name);
    if (confirmation && !(await ask(confirmation))) return;
    inFlight.current = true;
    setBusy(true);
    setStatus(null);
    const leaving = action === "leave";
    if (leaving) markDeparting(groupId);
    try {
      switch (action) {
        case "makeAdmin":
        case "makeMember":
          await updateRole({ groupId, userId: target.userId, role: action === "makeAdmin" ? "admin" : "member" });
          break;
        case "transferFounder":
          await transferFounder({ groupId, userId: target.userId });
          break;
        case "removeMember":
        case "leave":
          await removeMember({ groupId, userId: target.userId });
          break;
      }
      // WP33 invariant 10 (besluit 2): gelukt na een rode bevestigingsknop
      // (uit de groep halen, verlaten): een tik als de groene melding verschijnt.
      const tap = confirmation?.destructive === true;
      if (leaving) {
        if (clerkUserId) void forgetLastGroup(clerkUserId, groupId);
        setNotice("myGroups", `Je hebt ${groupName} verlaten`);
        toMyGroups();
        if (tap) successTap();
        return;
      }
      setStatus({ kind: "success", text: memberSuccess(action, target.name) });
      if (tap) successTap();
    } catch (error) {
      if (leaving) clearDeparting(groupId);
      setStatus({ kind: "error", text: refusalOf(error, action).text });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function openMenu(actions: MemberAction[], target: MemberTarget) {
    if (inFlight.current) return;
    setStatus(null);
    const options = [...actions.map(memberActionLabel), "Annuleren"];
    const destructive = actions.findIndex((a) => a === "removeMember" || a === "leave");
    showActionMenu(
      {
        title: target.name ?? "Naam onbekend",
        options,
        cancelButtonIndex: options.length - 1,
        ...(destructive >= 0 ? { destructiveButtonIndex: destructive } : {}),
      },
      (index) => {
        const action = actions[index];
        if (action) void run(action, target);
      },
    );
  }

  return { status, busy, openMenu };
}

function ask(c: { title: string; message: string; button: string; destructive: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      c.title,
      c.message,
      [
        { text: "Annuleren", style: "cancel", onPress: () => resolve(false) },
        { text: c.button, style: c.destructive ? "destructive" : "default", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
