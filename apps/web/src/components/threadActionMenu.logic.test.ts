import { describe, expect, it } from "vite-plus/test";

import type { ContextMenuItem } from "@t3tools/contracts/ipc";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  canShare: false,
  branch: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

function ids(state: ThreadActionMenuState): string[] {
  return buildThreadActionMenuItems(state).map((item) => item.id);
}

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });

  it("offers Reveal in sidebar only where the caller can scroll the sidebar", () => {
    expect(ids(baseState)).not.toContain("reveal-in-sidebar");
    expect(ids({ ...baseState, canRevealInSidebar: true })).toContain("reveal-in-sidebar");
    expect(
      buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        canRevealInSidebar: true,
      }).find((item) => item.id === "reveal-in-sidebar")?.disabled,
    ).not.toBe(true);
  });

  it("offers Markdown, HTML, and PDF export as a submenu", () => {
    const exportItem = buildThreadActionMenuItems(baseState).find((item) => item.id === "export");
    expect(exportItem?.children?.map((child) => child.id)).toEqual([
      "export-markdown",
      "export-html",
      "export-pdf",
    ]);
  });

  it("offers Share only when the browser can share files", () => {
    const children = (canShare: boolean) =>
      buildThreadActionMenuItems({ ...baseState, canShare })
        .find((item) => item.id === "export")
        ?.children?.map((child) => child.id);
    expect(children(false)).not.toContain("export-share");
    expect(children(true)).toEqual([
      "export-markdown",
      "export-html",
      "export-pdf",
      "export-share",
    ]);
  });

  it("offers Mark read instead of Mark unread once a thread reads as unread", () => {
    expect(
      buildThreadActionMenuItems({ ...baseState, isUnread: true }).find(
        (item) => item.id === "mark-read",
      ),
    ).toMatchObject({ label: "Mark read", icon: "mail-open" });
    expect(ids({ ...baseState, isUnread: true })).not.toContain("mark-unread");
    expect(ids(baseState)).toContain("mark-unread");
  });

  it("offers the Until… custom snooze after the presets", () => {
    const snooze = buildThreadActionMenuItems({ ...baseState, canSnoozeNow: false }).find(
      (item) => item.id === "snooze",
    );
    expect(snooze?.children?.map((child) => child.id)).toEqual(["snooze:hour", "snooze-for"]);
    expect(snooze?.children?.at(-1)?.label).toBe("Until…");
  });
});

describe("buildSidebarThreadMenuItems", () => {
  it("keeps guest sharing, copying and triage open to read-only clients", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      canOperate: false,
      canTriage: true,
      grouped: false,
      branch: "main",
      canShareWithGuest: true,
      canContinueElsewhere: true,
      canMoveWorkspace: true,
      confirmsDelete: true,
    });
    const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
      list.flatMap((item) => [
        ...(item.disabled ? [item.id] : []),
        ...disabled(item.children ?? []),
      ]);
    expect(disabled(items)).toEqual([
      "pin",
      "rename",
      "regenerate-title",
      "organize",
      "group",
      "move-workspace",
      "continue-elsewhere",
      "archive",
      "delete",
    ]);
  });
});
