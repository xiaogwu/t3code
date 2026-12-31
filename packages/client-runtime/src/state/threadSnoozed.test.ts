// oxlint-disable effecttsgo/global-date -- Tests exercise local calendar snooze boundaries.
import * as DateTime from "effect/DateTime";
import { RunId, RuntimeRequestId, ThreadId, TurnId } from "@t3tools/contracts/baseSchemas";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  canSnooze,
  effectiveSnoozed,
  hasUnseenRunFailure,
  resolveSnoozeDuration,
  resolveSnoozePresets,
  resolveSnoozeForDefault,
  snoozeForTimeError,
  snoozeWakeLabel,
  threadWokeAt,
  isThreadWokeUnseen,
  type ThreadSnoozeShell,
} from "./threadSettled.ts";
import { isExpiredSnoozeRestoreFailure, planThreadUndo, restoreSnooze } from "./threadUndo.ts";

const NOW = "2026-04-10T12:00:00.000Z";
const SNOOZED_AT = "2026-04-10T09:00:00.000Z";
const FUTURE_WAKE = "2026-04-11T09:00:00.000Z";
const PAST_WAKE = "2026-04-10T10:00:00.000Z";

function localDate(year: number, month: number, day: number, hour: number, minute = 0): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

function makeShell(input: {
  readonly snoozedUntil?: string | null;
  readonly snoozedAt?: string | null;
  readonly sessionStatus?: "starting" | "running" | "ready" | "error";
  readonly pending?: "approval" | "user-input";
  readonly pendingUserInputAt?: string | null;
  readonly turnRequestedAt?: string | null;
  readonly turnCompletedAt?: string | null;
}): ThreadSnoozeShell {
  const threadId = ThreadId.make("thread-1");
  return {
    snoozedUntil: input.snoozedUntil ?? null,
    snoozedAt: input.snoozedAt ?? (input.snoozedUntil != null ? SNOOZED_AT : null),
    hasPendingApprovals: input.pending === "approval",
    hasPendingUserInput: input.pending === "user-input",
    pendingUserInputAt: input.pendingUserInputAt ?? null,
    session:
      input.sessionStatus === undefined
        ? null
        : {
            threadId,
            status: input.sessionStatus,
            providerName: "Codex",
            runtimeMode: "full-access",
            activeTurnId: null,
            lastError: input.sessionStatus === "error" ? "boom" : null,
            updatedAt: "2026-04-10T11:00:00.000Z",
          },
    latestTurn:
      input.turnCompletedAt === undefined
        ? null
        : {
            turnId: TurnId.make("turn-1"),
            state: "completed",
            requestedAt: input.turnRequestedAt === undefined ? SNOOZED_AT : input.turnRequestedAt,
            startedAt: null,
            completedAt: input.turnCompletedAt,
            assistantMessageId: null,
          },
  };
}

describe("effectiveSnoozed", () => {
  it("defers an existing question until the timer, but wakes for a new question", () => {
    const shell = makeShell({
      snoozedUntil: FUTURE_WAKE,
      pending: "user-input",
      pendingUserInputAt: SNOOZED_AT,
    });
    expect(effectiveSnoozed(shell, { now: NOW })).toBe(true);
    expect(threadWokeAt(shell, { now: NOW })).toBeNull();
    expect(effectiveSnoozed(shell, { now: FUTURE_WAKE })).toBe(false);
    expect(threadWokeAt(shell, { now: FUTURE_WAKE })).toBe(FUTURE_WAKE);

    const newQuestion = { ...shell, pendingUserInputAt: "2026-04-10T10:00:00.000Z" };
    expect(effectiveSnoozed(newQuestion, { now: NOW })).toBe(false);
    expect(threadWokeAt(newQuestion, { now: NOW })).toBe(newQuestion.pendingUserInputAt);
    expect(effectiveSnoozed({ ...shell, pendingUserInputAt: "invalid" }, { now: NOW })).toBe(false);
  });

  it.each([false])(
    "snoozes existing source questions with blocking=%s and wakes for newer ones",
    (blocking) => {
      const shell: ThreadSnoozeShell = {
        ...makeShell({ snoozedUntil: FUTURE_WAKE }),
        source: {
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("question"),
            kind: "user_input",
            blocking,
            createdAt: DateTime.makeUnsafe(SNOOZED_AT),
          },
        },
      };
      expect(canSnooze(shell, { now: NOW })).toBe(true);
      expect(effectiveSnoozed(shell, { now: NOW })).toBe(true);
      const newQuestion = {
        ...shell,
        source: {
          pendingRuntimeRequest: {
            ...shell.source!.pendingRuntimeRequest!,
            createdAt: DateTime.makeUnsafe("2026-04-10T10:00:00.000Z"),
          },
        },
      };
      expect(effectiveSnoozed(newQuestion, { now: NOW })).toBe(false);
      expect(threadWokeAt(newQuestion, { now: NOW })).toBe("2026-04-10T10:00:00.000Z");
      const approval = {
        ...shell,
        source: {
          pendingRuntimeRequest: {
            ...shell.source!.pendingRuntimeRequest!,
            kind: "command" as const,
          },
        },
      };
      expect(canSnooze(approval, { now: NOW })).toBe(false);
      expect(effectiveSnoozed(approval, { now: NOW })).toBe(false);
    },
  );

  it.each([
    {
      reason: "stale failure",
      completedAt: "2026-04-10T08:00:00.000Z",
      pending: undefined,
      wokeAt: null,
    },
    {
      reason: "fresh failure",
      completedAt: "2026-04-10T10:00:00.000Z",
      pending: undefined,
      wokeAt: "2026-04-10T10:00:00.000Z",
    },
  ] as const)(
    "uses the wake event time for $reason despite newer metadata",
    ({ completedAt, pending, wokeAt }) => {
      const shell: ThreadSnoozeShell = {
        ...makeShell({ snoozedUntil: FUTURE_WAKE }),
        hasPendingApprovals: pending === "approval",
        hasPendingUserInput: pending === "user-input",
        runtime: { status: "failed", updatedAt: "2026-04-10T11:00:00.000Z" },
        latestRun: { status: "failed", requestedAt: "2026-04-10T07:00:00.000Z", completedAt },
      };
      expect(effectiveSnoozed(shell, { now: NOW })).toBe(wokeAt === null);
      expect(threadWokeAt(shell, { now: NOW })).toBe(wokeAt);
    },
  );

  it("stays snoozed when a run requested after the snooze completes", () => {
    const shell = {
      ...makeShell({ snoozedUntil: FUTURE_WAKE }),
      latestRun: {
        status: "completed",
        requestedAt: "2026-04-10T09:00:00.001Z",
        startedAt: "2026-04-10T09:15:00.000Z",
        completedAt: "2026-04-10T10:30:00.000Z",
      },
    };

    expect(effectiveSnoozed(shell, { now: NOW })).toBe(true);
    expect(threadWokeAt(shell, { now: NOW })).toBe(null);
  });
});

describe("hasUnseenRunFailure", () => {
  it("dates a failure by its run, falling back to the run's start when it never completed", () => {
    const run = {
      runId: RunId.make("run-failed"),
      status: "failed" as const,
      requestedAt: "2026-04-10T09:00:00.000Z",
      startedAt: "2026-04-10T09:01:00.000Z",
      completedAt: "2026-04-10T09:05:00.000Z",
      assistantMessageId: null,
    };
    const visitedAt = "2026-04-10T09:06:00.000Z";

    expect(hasUnseenRunFailure({ latestRun: run, lastVisitedAt: null })).toBe(true);
    expect(hasUnseenRunFailure({ latestRun: run, lastVisitedAt: visitedAt })).toBe(false);
    const failedAgain = { ...run, completedAt: "2026-04-10T09:10:00.000Z" };
    expect(hasUnseenRunFailure({ latestRun: failedAgain, lastVisitedAt: visitedAt })).toBe(true);

    const undated = { ...run, completedAt: null };
    expect(hasUnseenRunFailure({ latestRun: undated, lastVisitedAt: visitedAt })).toBe(false);
    expect(
      hasUnseenRunFailure({ latestRun: undated, lastVisitedAt: "2026-04-10T09:00:30.000Z" }),
    ).toBe(true);
  });
});

describe("canSnooze", () => {
  it("allows deferring user input while refusing approvals and subagent requests", () => {
    expect(
      canSnooze({ ...makeShell({ pending: "approval" }), latestUserMessageAt: null }, { now: NOW }),
    ).toBe(false);
    expect(
      canSnooze(
        { ...makeShell({ pending: "user-input" }), latestUserMessageAt: null },
        { now: NOW },
      ),
    ).toBe(true);
    expect(
      canSnooze(
        { ...makeShell({}), latestUserMessageAt: null, pendingSubagentRequest: "approval" },
        { now: NOW },
      ),
    ).toBe(false);
  });

  it("allows snoozing a failed v2 thread within the queued-turn start grace window", () => {
    const failedV2 = {
      ...makeShell({}),
      runtime: { status: "failed", updatedAt: "2026-04-10T11:59:30.000Z" },
      latestRun: {
        status: "failed",
        requestedAt: "2026-04-10T11:58:00.000Z",
        startedAt: "2026-04-10T11:58:05.000Z",
        completedAt: "2026-04-10T11:59:30.000Z",
      },
      latestUserMessageAt: "2026-04-10T11:59:45.000Z",
    };
    expect(canSnooze(failedV2, { now: NOW })).toBe(true);
  });
});

describe("threadWokeAt", () => {
  it("reports the timer wake even after an already-requested run completes", () => {
    expect(threadWokeAt(makeShell({ snoozedUntil: PAST_WAKE }), { now: NOW })).toBe(PAST_WAKE);
    const shell = makeShell({
      snoozedUntil: PAST_WAKE,
      turnCompletedAt: "2026-04-10T09:30:00.000Z",
    });
    expect(effectiveSnoozed(shell, { now: NOW })).toBe(false);
    expect(threadWokeAt(shell, { now: NOW })).toBe(PAST_WAKE);
  });

  it.each([
    { reason: "failure", sessionStatus: "error" },
    { reason: "approval", sessionStatus: "ready", pending: "approval" },
    { reason: "user input", sessionStatus: "ready", pending: "user-input" },
  ] as const)("reports $reason activity instead of an already-requested completion", (activity) => {
    const shell = makeShell({
      ...activity,
      snoozedUntil: FUTURE_WAKE,
      turnCompletedAt: "2026-04-10T10:30:00.000Z",
    });
    expect(effectiveSnoozed(shell, { now: NOW })).toBe(false);
    expect(threadWokeAt(shell, { now: NOW })).toBe("2026-04-10T11:00:00.000Z");
  });
});

describe("snoozeWakeLabel", () => {
  const now = "2026-06-02T00:00:00.000Z";

  it("formats remaining time coarsely", () => {
    expect(snoozeWakeLabel("2026-06-02T00:30:00.000Z", { now })).toBe("30m");
    expect(snoozeWakeLabel("2026-06-02T01:30:00.000Z", { now })).toBe("2h");
    expect(snoozeWakeLabel("2026-06-03T02:00:00.000Z", { now })).toBe("1d");
  });

  it("counts calendar days once the wake time is at least a day away", () => {
    expect(snoozeWakeLabel("2026-08-31T17:00:00.000Z", { now: "2026-08-27T16:54:06.737Z" })).toBe(
      "4d",
    );
  });

  it("never reads zero or negative while still snoozed", () => {
    expect(snoozeWakeLabel("2026-06-02T00:00:30.000Z", { now })).toBe("1m");
    expect(snoozeWakeLabel("2026-06-01T23:59:59.000Z", { now })).toBe("now");
    expect(snoozeWakeLabel("not-a-date", { now })).toBe("now");
    expect(snoozeWakeLabel("2026-06-02T09:00:00.000Z", { now: "bad" })).toBe("now");
  });
});

describe("resolveSnoozePresets", () => {
  const formatTime = (date: Date) =>
    `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  const menu = (now: Date, presets?: ReadonlyArray<SnoozePresetSetting>) =>
    resolveSnoozePresets(now, { formatTime, ...(presets ? { presets } : {}) })
      .filter((preset) => preset.id !== "indefinite")
      .map((preset) => `${preset.label} ${preset.whenLabel}`);

  it("lists custom presets soonest first and names the day when the label does not", () => {
    // Wednesday 20:00.
    expect(
      menu(localDate(2026, 4, 8, 20), [
        { kind: "at", day: "monday", time: "18:00" },
        { kind: "at", day: "tomorrow", time: "21:00" },
        { kind: "after", minutes: 360 },
        { kind: "after", minutes: 180 },
      ]),
    ).toEqual(["In 3 hours 23:00", "In 6 hours Thu 2:00", "Tomorrow 21:00", "Next week Mon 18:00"]);
  });

  it("drops a today preset once its time passes and moves a weekday on that day to next week", () => {
    // Monday 18:30.
    const now = localDate(2026, 4, 13, 18, 30);
    const presets = resolveSnoozePresets(now, {
      presets: [
        { kind: "at", day: "today", time: "18:00" },
        { kind: "at", day: "monday", time: "09:00" },
      ],
    });
    expect(presets.map((preset) => preset.id)).toEqual(["at:monday:09:00", "indefinite"]);
    expect(new Date(presets[0]!.snoozedUntil)).toEqual(localDate(2026, 4, 20, 9));
  });

  it("keeps Tomorrow on the next calendar day across Nuuk's spring DST gap", () => {
    vi.stubEnv("TZ", "America/Nuuk");
    try {
      const presets = resolveSnoozePresets(localDate(2026, 3, 27, 23, 30), { formatTime });
      expect(presets.find((preset) => preset.id === "at:tomorrow:09:00")?.snoozedUntil).toBe(
        localDate(2026, 3, 28, 9).toISOString(),
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("custom snooze times", () => {
  it("defaults to at least an hour ahead on a 15-minute boundary", () => {
    const now = localDate(2026, 4, 8, 10, 7);
    const value = resolveSnoozeForDefault(now);

    expect(value.getTime()).toBeGreaterThanOrEqual(now.getTime() + 60 * 60 * 1_000);
    expect(value.getMinutes() % 15).toBe(0);
    expect(value.getSeconds()).toBe(0);
    expect(value.getMilliseconds()).toBe(0);
  });

  it("rejects invalid, equal, and past values", () => {
    const now = localDate(2026, 4, 8, 10);

    expect(snoozeForTimeError(new Date(Number.NaN), { now })).toBe("Choose a valid date and time.");
    expect(snoozeForTimeError(new Date(now), { now })).toBe("Choose a time in the future.");
    expect(snoozeForTimeError(localDate(2026, 4, 8, 9), { now })).toBe(
      "Choose a time in the future.",
    );
    expect(snoozeForTimeError(localDate(2026, 4, 8, 11), { now })).toBeNull();
  });
});

describe("resolveSnoozeDuration", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["minutes", "45", 45 * 60_000],
    ["hours", "1.5", 90 * 60_000],
    ["hours", " 2 ", 2 * 60 * 60_000],
  ] as const)("resolves %s from the moment it is confirmed", (unit, amount, elapsed) => {
    const now = localDate(2026, 4, 8, 10);
    const result = resolveSnoozeDuration({ amount, unit }, { now });

    expect(result.ok && result.value.getTime()).toBe(now.getTime() + elapsed);
  });

  it("keeps the wall-clock time when days cross a spring-forward boundary", () => {
    // Deliberately unlike upstream, which added a flat 24h per day and so woke
    // an hour late in local terms. "In 1 day" means this time tomorrow.
    vi.stubEnv("TZ", "America/Los_Angeles");
    const now = localDate(2027, 3, 13, 12);
    const result = resolveSnoozeDuration({ amount: "1", unit: "days" }, { now });

    expect(result.ok && result.value.getDate()).toBe(14);
    expect(result.ok && result.value.getHours()).toBe(12);
    // 23 hours of elapsed time, because that Sunday is 23 hours long.
    expect(result.ok && result.value.getTime() - now.getTime()).toBe(23 * 60 * 60_000);
  });

  it("carries a fractional day as elapsed time", () => {
    const now = localDate(2026, 4, 8, 10);
    const result = resolveSnoozeDuration({ amount: "1.5", unit: "days" }, { now });

    expect(result.ok && result.value.getDate()).toBe(9);
    expect(result.ok && result.value.getHours()).toBe(22);
  });

  it.each(["", "   ", "0", "-1", "abc", "NaN", "Infinity"])(
    "refuses %s with a message the form can show",
    (amount) => {
      const result = resolveSnoozeDuration(
        { amount, unit: "hours" },
        { now: localDate(2026, 4, 8, 10) },
      );

      expect(result).toEqual({ ok: false, error: "Enter how long to snooze for." });
    },
  );

  it.each(["hours", "days"] as const)("refuses a %s value that overflows the clock", (unit) => {
    const result = resolveSnoozeDuration(
      { amount: "1e300", unit },
      { now: localDate(2026, 4, 8, 10) },
    );

    expect(result).toEqual({ ok: false, error: "Choose a valid date and time." });
  });
});

it("dismisses a wake at its timestamp without hiding a later wake", () => {
  const firstWake = "2026-04-10T10:00:00.000Z";
  const state = {
    wokeAt: firstWake,
    settled: false,
    lastVisitedAt: null,
    latestRunCompletedAt: null,
  };
  expect(isThreadWokeUnseen(state)).toBe(true);
  expect(isThreadWokeUnseen({ ...state, lastVisitedAt: firstWake })).toBe(false);
  expect(isThreadWokeUnseen({ ...state, lastVisitedAt: firstWake, wokeAt: NOW })).toBe(true);
});

describe("planThreadUndo snooze restoration", () => {
  it("unsnoozes instead of restoring snooze when a snoozed thread woke early on a question or failure", () => {
    const newQuestion = makeShell({
      snoozedUntil: FUTURE_WAKE,
      snoozedAt: SNOOZED_AT,
      pending: "user-input",
      pendingUserInputAt: "2026-04-10T10:00:00.000Z",
    });
    expect(planThreadUndo("snooze", newQuestion, { now: NOW })).toEqual([{ action: "unsnooze" }]);
    expect(planThreadUndo("unpin", newQuestion, { now: NOW })).toEqual([
      { action: "pin", orderKey: null },
    ]);

    const sourceQuestion: ThreadSnoozeShell = {
      ...makeShell({ snoozedUntil: FUTURE_WAKE, snoozedAt: SNOOZED_AT }),
      source: {
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("question"),
          kind: "user_input",
          blocking: false,
          createdAt: DateTime.makeUnsafe("2026-04-10T10:00:00.000Z"),
        },
      },
    };
    expect(planThreadUndo("snooze", sourceQuestion, { now: NOW })).toEqual([
      { action: "unsnooze" },
    ]);

    const failedRun = makeShell({
      snoozedUntil: FUTURE_WAKE,
      snoozedAt: SNOOZED_AT,
      sessionStatus: "error",
    });
    expect(planThreadUndo("snooze", failedRun, { now: NOW })).toEqual([{ action: "unsnooze" }]);

    const snoozedExistingQuestion = makeShell({
      snoozedUntil: FUTURE_WAKE,
      snoozedAt: SNOOZED_AT,
      pending: "user-input",
      pendingUserInputAt: SNOOZED_AT,
    });
    expect(planThreadUndo("snooze", snoozedExistingQuestion, { now: NOW })).toEqual([
      { action: "snooze", snoozedUntil: FUTURE_WAKE },
    ]);

    const expired = makeShell({ snoozedUntil: PAST_WAKE, snoozedAt: SNOOZED_AT });
    expect(planThreadUndo("snooze", expired, { now: NOW })).toEqual([{ action: "unsnooze" }]);
  });

  it("restores a pinned thread's active order before its pin when undoing settle", () => {
    const pinned = {
      pinnedAt: SNOOZED_AT,
      pinOrderKey: "p1",
      activeOrderKey: "a1",
      unsettledAt: null,
    };
    // The server rejects active reorders on pinned threads, so the order must precede the pin.
    expect(planThreadUndo("settle", pinned, { now: NOW })).toEqual([
      { action: "unsettle", restoreUnsettledAt: null },
      { action: "reorderActive", orderKey: "a1" },
      { action: "pin", orderKey: "p1" },
    ]);
  });

  it("detects expired snooze restore rejections from server errors or elapsed deadlines", () => {
    expect(
      isExpiredSnoozeRestoreFailure(
        new Error("Thread t-1 snooze wake time 2099-01-01T00:00:00.000Z is not in the future."),
        "2099-01-01T00:00:00.000Z",
      ),
    ).toBe(true);
    expect(
      isExpiredSnoozeRestoreFailure(new Error("Network error"), "2099-01-01T00:00:00.000Z"),
    ).toBe(false);
    expect(isExpiredSnoozeRestoreFailure(new Error("Network error"), PAST_WAKE)).toBe(true);
  });

  it("wakes after an undone snooze and skips after other undos when the wake time has passed", async () => {
    const step = { action: "snooze", snoozedUntil: PAST_WAKE } as const;
    const send = vi.fn();
    expect(await restoreSnooze([step], step, send)).toBe("wake");
    expect(await restoreSnooze([{ action: "pin" }, step], step, send)).toBe("skip");
    expect(send).not.toHaveBeenCalled();
  });
});
