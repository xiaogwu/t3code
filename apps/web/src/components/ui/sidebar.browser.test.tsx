import "../../index.css";

import { GTProvider } from "gt-react";
import { useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { SidebarEdgeTrigger } from "../SidebarEdgeTrigger";
import { SharedTooltipProvider, SharedTooltipTrigger } from "./shared-tooltip";
import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "./sidebar";

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
  await page.viewport(1280, 900);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

// Turning auto-hide off must undo turning it on, which only shows up across a
// real re-render with effects.
let capturedOpen: boolean;

function OpenCapture() {
  const { open } = useSidebar();
  useLayoutEffect(() => {
    capturedOpen = open;
  });
  return null;
}

async function renderAutoHide(autoHide: boolean, defaultOpen: boolean) {
  await act(async () => {
    root.render(
      <GTProvider>
        <SidebarProvider autoHide={autoHide} defaultOpen={defaultOpen}>
          <OpenCapture />
        </SidebarProvider>
      </GTProvider>,
    );
  });
}

describe("SidebarProvider auto-hide reverse state", () => {
  beforeEach(() => {
    // `setOpen` persists to a cookie; stub it so the test leaves no state behind.
    vi.stubGlobal("cookieStore", { set: async () => {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("restores an open sidebar it force-closed once the mode is turned off", async () => {
    await renderAutoHide(false, true);
    expect(capturedOpen).toBe(true);

    await renderAutoHide(true, true);
    expect(capturedOpen).toBe(false);

    await renderAutoHide(false, true);
    expect(capturedOpen).toBe(true);
  });

  it("leaves a sidebar that was already closed closed after the mode is turned off", async () => {
    await renderAutoHide(false, false);
    expect(capturedOpen).toBe(false);

    await renderAutoHide(true, false);
    expect(capturedOpen).toBe(false); // Nothing to force closed; it already was.

    await renderAutoHide(false, false);
    expect(capturedOpen).toBe(false); // Must not force it open on the way out.
  });
});

describe("SidebarProvider auto-hide peek at narrow widths", () => {
  const panel = () => document.querySelector("[data-slot=sidebar]:not([data-mobile])");
  const edge = () => document.querySelector("[data-slot=sidebar-edge-trigger]")!;
  const panelLeft = () =>
    document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().left;

  function DrawerToggle() {
    const { toggleSidebar } = useSidebar();
    return <button onClick={toggleSidebar}>Toggle drawer</button>;
  }

  const renderNarrow = async () => {
    await page.viewport(600, 900);
    return render(
      <SidebarProvider autoHide defaultOpen={false}>
        <SidebarEdgeTrigger />
        <DrawerToggle />
        <Sidebar>
          <span>Threads</span>
        </Sidebar>
      </SidebarProvider>,
      // The sidebar needs no routing.
      { router: false },
    );
  };

  it("keeps one parked panel mounted so a peek slides in and out", async () => {
    await using screen = await renderNarrow();

    const parked = panel();
    expect(parked).not.toBeNull();
    expect(parked?.getAttribute("data-state")).toBe("collapsed");
    expect(parked?.hasAttribute("data-peek")).toBe(false);
    expect(parked?.hasAttribute("inert")).toBe(true);
    expect(document.querySelector("[data-mobile]")).toBeNull();
    expect(panelLeft()).toBeLessThan(0);

    await userEvent.hover(edge());
    await expect.poll(() => panel()?.getAttribute("data-peek")).toBe("true");
    expect(panel()).toBe(parked);
    expect(parked?.hasAttribute("inert")).toBe(false);
    await expect.element(screen.getByText("Threads")).toBeVisible();
    expect(panelLeft()).toBeGreaterThanOrEqual(0);

    await userEvent.unhover(document.body);
    await expect.poll(() => panel()?.hasAttribute("data-peek")).toBe(false);
    // The slide-out needs this same node; a remount would pop it away.
    expect(panel()).toBe(parked);
    expect(parked?.isConnected).toBe(true);
    expect(parked?.hasAttribute("inert")).toBe(true);
  });

  it("swaps the parked panel for the drawer while it is open", async () => {
    await using screen = await renderNarrow();

    await userEvent.click(screen.getByText("Toggle drawer"));

    await expect.poll(() => document.querySelector("[data-mobile]")).not.toBeNull();
    expect(panel()).toBeNull();

    // The drawer's overlay covers the edge, so a real hover cannot reach it; fire the event directly.
    await act(async () => {
      edge().dispatchEvent(
        new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
      );
    });
    expect(document.querySelector("[data-peek=true]")).toBeNull();
    expect(panel()).toBeNull();
  });
});

function SidebarLayoutProbe() {
  return <p>{useSidebar().isMobile ? "Narrow layout" : "Wide layout"}</p>;
}

it("restores collapsed and expanded desktop state after remounting", async () => {
  await page.viewport(1280, 800);
  const storageKey = "sidebar_persistence_test";
  localStorage.removeItem(storageKey);
  const layout = () => (
    <SidebarProvider storageKey={storageKey}>
      <SidebarTrigger />
    </SidebarProvider>
  );
  {
    await using screen = await render(layout(), { router: false /* no routes involved */ });
    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(trigger);
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
  }
  {
    await using screen = await render(layout(), { router: false /* no routes involved */ });
    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(trigger);
  }
  await using screen = await render(layout(), { router: false /* no routes involved */ });
  await expect
    .element(screen.getByRole("button", { name: "Toggle Sidebar" }))
    .toHaveAttribute("aria-pressed", "true");
  localStorage.removeItem(storageKey);
});

it("does not reopen the narrow sidebar after the window was widened", async () => {
  await page.viewport(504, 892);
  await using screen = await render(
    <SidebarProvider>
      <SidebarTrigger />
      <SidebarLayoutProbe />
    </SidebarProvider>,
    { router: false /* no routes involved */ },
  );
  const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
  await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(trigger);
  await expect.element(trigger).toHaveAttribute("aria-pressed", "true");

  await page.viewport(1440, 900);
  await expect.element(screen.getByText("Wide layout")).toBeVisible();
  await page.viewport(504, 892);
  await expect.element(screen.getByText("Narrow layout")).toBeVisible();
  await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
});

async function renderResizableSidebar() {
  await page.viewport(1280, 800);
  const onResize = vi.fn();
  const onReset = vi.fn();
  const screen = await render(
    <SidebarProvider data-panel-animations="false">
      <Sidebar resizable={{ collapseOnResize: true, minWidth: 208, maxWidth: 520, onResize }}>
        <SidebarRail onDoubleClick={onReset} />
      </Sidebar>
    </SidebarProvider>,
    { router: false /* no routes involved */ },
  );
  const rail = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-rail"]')!;
  // Synthetic pointer events have no browser pointer to capture.
  rail.setPointerCapture = () => {};
  const pointer = (type: string, clientX: number) =>
    act(() => rail.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX })));
  return {
    onResize,
    onReset,
    rail,
    pointer,
    sidebar: screen.container.querySelector<HTMLElement>('[data-slot="sidebar"]')!,
    [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
  };
}

it("keeps the dragged width when a resize is interrupted, unless it was about to collapse", async () => {
  await using h = await renderResizableSidebar();
  const interruptions = [
    () => act(() => window.dispatchEvent(new Event("blur"))),
    () => h.pointer("pointercancel", 0),
  ];
  for (const interrupt of interruptions) {
    h.onResize.mockClear();
    const start = h.sidebar.querySelector('[data-slot="sidebar-container"]')!.clientWidth;
    await h.pointer("pointerdown", 300);
    await h.pointer("pointermove", 340);
    await interrupt();
    expect(h.onResize).toHaveBeenCalledOnce();
    expect(h.onResize.mock.lastCall![0]).toBeCloseTo(start + 40, -1);

    h.onResize.mockClear();
    await h.pointer("pointerdown", 300);
    await h.pointer("pointermove", 0);
    await interrupt();
    expect(h.onResize).not.toHaveBeenCalled();
    expect(h.sidebar.dataset.state).toBe("expanded");
  }
});

it("resets the width on a double-click, but not on one that ended a drag", async () => {
  await using h = await renderResizableSidebar();
  const doubleClick = () =>
    act(() => h.rail.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));

  await h.pointer("pointerdown", 300);
  await h.pointer("pointermove", 340);
  await h.pointer("pointerup", 340);
  await doubleClick();
  expect(h.onReset).not.toHaveBeenCalled();

  h.onResize.mockClear();
  await h.pointer("pointerdown", 340);
  await h.pointer("pointerup", 340);
  await doubleClick();
  expect(h.onReset).toHaveBeenCalledOnce();
  expect(h.onResize).not.toHaveBeenCalled();
});

it("closes a sidebar row's tooltip as soon as the sidebar scrolls", async () => {
  await using screen = await render(
    <SharedTooltipProvider>
      <div className="flex h-48 w-64 flex-col">
        <SidebarContent>
          <SharedTooltipTrigger label="Thread details" render={<button type="button" />}>
            Thread
          </SharedTooltipTrigger>
          <div className="h-96 shrink-0" />
        </SidebarContent>
      </div>
    </SharedTooltipProvider>,
  );
  const row = screen.getByRole("button", { name: "Thread" });
  await userEvent.hover(row);
  await expect.element(page.getByText("Thread details")).toBeVisible();

  // One pixel keeps the pointer over the row, so only the scroll can close it.
  const viewport = row.element().closest('[data-slot="scroll-area-viewport"]')!;
  viewport.scrollTop = 1;
  await vi.waitFor(() => expect(viewport.scrollTop).toBe(1));
  await expect.element(page.getByText("Thread details")).not.toBeInTheDocument();
});
