import { resolveSnoozeForDefault } from "@t3tools/client-runtime/state/thread-settled";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// The popup sits above the dialog's backdrop only with the app's styles.
import "~/index.css";

import { act, fakeTimers, render } from "../../test/render";
import {
  closeSnoozeForDialog,
  openSnoozeForDialog,
  readSnoozeForDialogState,
} from "../snoozeForDialog";
import { SnoozeForDialogHost } from "./SnoozeForDialog";

const NOW = new Date(2026, 5, 1, 10, 0, 0);

async function openDialog(onSnooze: (snoozedUntil: string) => void) {
  await act(() => openSnoozeForDialog({ onSnooze }));
  await expect.element(page.getByRole("heading", { name: "Snooze" })).toBeVisible();
}

describe("SnoozeForDialog", () => {
  it("snoozes until the picked date and time", async () => {
    using stack = new DisposableStack();
    stack.defer(closeSnoozeForDialog);
    using _clock = fakeTimers({ toFake: ["Date"], now: NOW });
    const onSnooze = vi.fn();
    await using _screen = await render(<SnoozeForDialogHost />);
    await openDialog(onSnooze);

    await page.getByLabelText("Date and time").click();
    await page.getByRole("button", { name: "15", exact: true }).click();
    await page.getByRole("button", { name: "Minute 30" }).first().click();
    // The picker has its own submit button, linked to the dialog's form.
    await page.getByRole("button", { name: "Snooze", exact: true }).first().click();

    const fallback = resolveSnoozeForDefault(NOW);
    const picked = new Date(NOW);
    picked.setHours(fallback.getHours(), 30, 0, 0);
    picked.setDate(15);
    expect(onSnooze).toHaveBeenCalledExactlyOnceWith(picked.toISOString());
    expect(readSnoozeForDialogState().status).toBe("idle");
  });

  it("snoozes for the chosen duration from the moment it is confirmed", async () => {
    using stack = new DisposableStack();
    stack.defer(closeSnoozeForDialog);
    using _clock = fakeTimers({ toFake: ["Date"], now: NOW });
    const onSnooze = vi.fn();
    await using _screen = await render(<SnoozeForDialogHost />);
    await openDialog(onSnooze);

    await page.getByRole("button", { name: "Duration" }).click();
    await page.getByRole("button", { name: "Increase duration" }).click();
    await page.getByRole("button", { name: "Snooze", exact: true }).click();

    expect(onSnooze).toHaveBeenCalledOnce();
    // The fake clock keeps running, so the confirm moment is a little after NOW.
    const snoozedUntil = new Date(onSnooze.mock.lastCall![0]).getTime();
    const expected = new Date(2026, 5, 1, 13, 0, 0).getTime();
    expect(snoozedUntil).toBeGreaterThanOrEqual(expected);
    expect(snoozedUntil).toBeLessThan(expected + 60_000);
  });

  it("requests nothing when cancelled", async () => {
    using stack = new DisposableStack();
    stack.defer(closeSnoozeForDialog);
    const onSnooze = vi.fn();
    await using _screen = await render(<SnoozeForDialogHost />);
    await openDialog(onSnooze);

    await page.getByRole("button", { name: "Cancel" }).click();

    expect(onSnooze).not.toHaveBeenCalled();
    expect(readSnoozeForDialogState().status).toBe("idle");
  });
});
