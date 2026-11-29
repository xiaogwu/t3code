import "../../index.css";

import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { SidebarEdgeTrigger } from "../SidebarEdgeTrigger";
import { Sidebar, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar } from "./sidebar";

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
      <SidebarProvider autoHide={autoHide} defaultOpen={defaultOpen}>
        <OpenCapture />
      </SidebarProvider>,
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

function CollapseFromInside() {
  const { setOpen } = useSidebar();
  return (
    <button type="button" onClick={() => setOpen(false)}>
      Collapse
    </button>
  );
}

function Harness(props: { readonly onResize?: (width: number) => void }) {
  return (
    <SidebarProvider defaultOpen>
      <Sidebar
        collapsible="offcanvas"
        resizable={{
          collapseOnResize: true,
          minWidth: 200,
          maxWidth: 600,
          ...(props.onResize ? { onResize: props.onResize } : {}),
        }}
      >
        <CollapseFromInside />
        <SidebarRail />
      </Sidebar>
      <SidebarTrigger />
    </SidebarProvider>
  );
}

describe("Sidebar", () => {
  it("hands focus to the outside trigger when it collapses around the focused control", async () => {
    await page.viewport(1280, 800);
    await using screen = await render(<Harness />, { router: false /* no routes involved */ });

    await userEvent.click(screen.getByRole("button", { name: "Collapse" }));

    const sidebar = screen.container.querySelector<HTMLElement>('[data-slot="sidebar"]')!;
    await vi.waitFor(() => expect(sidebar.inert).toBe(true));
    const trigger = screen.container.querySelector('[data-slot="sidebar-trigger"]');
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("abandons a rail drag when the sidebar collapses mid-drag", async () => {
    await page.viewport(1280, 800);
    const onResize = vi.fn();
    await using screen = await render(<Harness onResize={onResize} />, {
      router: false /* no routes involved */,
    });
    const rail = screen.container.querySelector<HTMLElement>('[data-sidebar="rail"]')!;
    const { left, top } = rail.getBoundingClientRect();
    const pointer = { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientY: top + 10 };
    const dragTo = (clientX: number) => {
      rail.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientX: left }));
      rail.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX }));
    };
    // A completed drag commits, so the abandoned one below is a real drag too.
    dragTo(left + 40);
    rail.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: left + 40 }));
    expect(onResize).toHaveBeenCalledTimes(1);

    dragTo(left + 80);
    await userEvent.click(
      screen.container.querySelector<HTMLElement>('[data-slot="sidebar-trigger"]')!,
    );
    rail.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: left + 80 }));

    expect(onResize).toHaveBeenCalledTimes(1);
  });
  it("commits drag hiding and edge restoration only on release, with reversal before release", async () => {
    await page.viewport(1280, 800);
    const onResize = vi.fn();
    await using screen = await render(<Harness onResize={onResize} />, {
      router: false /* no routes involved */,
    });
    const sidebar = screen.container.querySelector<HTMLElement>('[data-slot="sidebar"]')!;
    const wrapper = sidebar.closest<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    wrapper.dataset.panelAnimations = "true";
    wrapper.style.setProperty("--panel-animation-duration", "1s");
    const container = sidebar.querySelector<HTMLElement>('[data-slot="sidebar-container"]')!;
    const rail = sidebar.querySelector<HTMLElement>('[data-sidebar="rail"]')!;
    const pointer = {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      button: 0,
      pointerType: "mouse",
    };
    const dispatch = (target: HTMLElement, type: string, clientX: number) =>
      target.dispatchEvent(new PointerEvent(type, { ...pointer, clientX }));
    dispatch(rail, "pointerdown", 255);
    dispatch(rail, "pointermove", 50);
    await vi.waitFor(() =>
      expect(
        sidebar.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().width,
      ).toBe(200),
    );
    expect(
      sidebar.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().left,
    ).toBe(0);
    dispatch(rail, "pointermove", 48);
    await vi.waitFor(() =>
      expect(
        sidebar.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().right,
      ).toBe(0),
    );
    expect(sidebar.dataset.state).toBe("expanded");
    expect(onResize).not.toHaveBeenCalled();
    dispatch(rail, "pointermove", 280);
    await vi.waitFor(() =>
      expect(
        sidebar.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().left,
      ).toBe(0),
    );
    dispatch(rail, "pointerup", 280);
    expect(onResize).toHaveBeenLastCalledWith(281);
    expect(sidebar.dataset.state).toBe("expanded");
    dispatch(rail, "pointerdown", 280);
    dispatch(rail, "pointermove", 0);
    await vi.waitFor(() => expect(container.getBoundingClientRect().right).toBe(0));
    dispatch(rail, "pointerup", 0);
    await vi.waitFor(() => expect(sidebar.dataset.state).toBe("collapsed"));
    expect(container.getBoundingClientRect().right).toBe(0);
    expect(onResize).toHaveBeenLastCalledWith(200);
    expect(sidebar.inert).toBe(true);
    const handle = screen.container.querySelector<HTMLElement>(
      '[data-slot="sidebar-restore-handle"]',
    )!;
    const edge = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-restore-edge"]')!;
    await userEvent.hover(edge);
    const bounds = edge.getBoundingClientRect();
    const startX = bounds.right - 1;
    const endX = startX + 258;
    const y = bounds.top + bounds.height / 2;
    expect(handle.contains(document.elementFromPoint(startX, y))).toBe(true);
    expect(edge.contains(document.elementFromPoint(2, y))).toBe(false);
    dispatch(handle, "pointerdown", startX);
    dispatch(handle, "pointermove", endX);
    await vi.waitFor(() =>
      expect(
        sidebar.querySelector('[data-slot="sidebar-gap"]')!.getBoundingClientRect().width,
      ).toBe(258),
    );
    expect(sidebar.dataset.state).toBe("collapsed");
    expect(
      sidebar.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().left,
    ).toBe(0);
    dispatch(handle, "pointermove", startX);
    await vi.waitFor(() =>
      expect(
        sidebar.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().right,
      ).toBe(0),
    );
    expect(sidebar.querySelector('[data-slot="sidebar-gap"]')!.getBoundingClientRect().width).toBe(
      0,
    );
    dispatch(handle, "pointerup", startX);
    expect(sidebar.dataset.state).toBe("collapsed");
    expect(onResize).toHaveBeenCalledTimes(2);
    dispatch(handle, "pointerdown", startX);
    dispatch(handle, "pointermove", endX);
    await vi.waitFor(() =>
      expect(
        sidebar.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().left,
      ).toBe(0),
    );
    dispatch(handle, "pointerup", endX);
    await vi.waitFor(() => expect(sidebar.dataset.state).toBe("expanded"));
    expect(container.getBoundingClientRect().left).toBe(0);
    expect(onResize).toHaveBeenLastCalledWith(258);
    expect(sidebar.inert).toBe(false);
  });

  it.each(["pointercancel", "lostpointercapture", "blur"])(
    "abandons hide intent on %s",
    async (eventType) => {
      await page.viewport(1280, 800);
      const onResize = vi.fn();
      await using screen = await render(<Harness onResize={onResize} />, {
        router: false /* no routes involved */,
      });
      const rail = screen.container.querySelector<HTMLElement>('[data-sidebar="rail"]')!;
      const sidebar = screen.container.querySelector<HTMLElement>('[data-slot="sidebar"]')!;
      const pointer = {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        button: 0,
        pointerType: "mouse",
        clientX: 255,
      };
      rail.dispatchEvent(new PointerEvent("pointerdown", pointer));
      rail.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX: 0 }));
      await vi.waitFor(() =>
        expect(
          sidebar.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().right,
        ).toBe(0),
      );
      if (eventType === "blur") window.dispatchEvent(new Event("blur"));
      else rail.dispatchEvent(new PointerEvent(eventType, { ...pointer, clientX: 0 }));
      rail.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: 0 }));
      expect(sidebar.dataset.state).toBe("expanded");
      expect(onResize).not.toHaveBeenCalled();
      expect(
        sidebar.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().left,
      ).toBe(0);
    },
  );
});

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

it("keeps the mobile sheet closed and leaves the saved desktop state alone", async () => {
  await page.viewport(390, 844);
  const storageKey = "sidebar_mobile_persistence_test";
  localStorage.setItem(storageKey, "false");
  {
    await using screen = await render(
      <SidebarProvider storageKey={storageKey}>
        <SidebarTrigger />
      </SidebarProvider>,
      { router: false /* no routes involved */ },
    );
    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(trigger);
    await expect.element(trigger).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem(storageKey)).toBe("false");
  }
  await using screen = await render(
    <SidebarProvider storageKey={storageKey}>
      <SidebarTrigger />
    </SidebarProvider>,
    { router: false /* no routes involved */ },
  );
  await expect
    .element(screen.getByRole("button", { name: "Toggle Sidebar" }))
    .toHaveAttribute("aria-pressed", "false");
  localStorage.removeItem(storageKey);
});

function MobileSheetMountedProbe() {
  const { mobileSheetMounted } = useSidebar();
  return <output aria-label="Sheet mounted">{String(mobileSheetMounted)}</output>;
}

it("keeps closed mobile sheet contents mounted and reports the sheet only while it shows", async () => {
  await page.viewport(390, 844);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar>
        <span>Sheet contents</span>
      </Sidebar>
      <SidebarTrigger />
      <MobileSheetMountedProbe />
    </SidebarProvider>,
    { router: false /* no routes involved */ },
  );
  const sheetMounted = screen.getByLabelText("Sheet mounted");
  // Window shortcuts registered by sidebar children only work while they stay mounted.
  expect(document.querySelector('[data-mobile="true"]')?.textContent).toContain("Sheet contents");
  await expect.element(sheetMounted).toHaveTextContent("false");

  await userEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
  await expect.element(sheetMounted).toHaveTextContent("true");

  await userEvent.keyboard("{Escape}");
  await expect.element(sheetMounted).toHaveTextContent("false");
  expect(document.querySelector('[data-mobile="true"]')?.textContent).toContain("Sheet contents");
});

it("opens the mobile sheet without a transition while panel animations are off", async () => {
  await page.viewport(390, 844);
  await using screen = await render(
    <div data-panel-animations="false">
      <SidebarProvider>
        <Sidebar>
          <span>Sheet contents</span>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>
    </div>,
    { router: false /* no routes involved */ },
  );
  await userEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
  const popup = document.querySelector<HTMLElement>('[data-mobile="true"][data-sidebar="sidebar"]');
  expect(popup).not.toBeNull();
  expect(getComputedStyle(popup!).transitionDuration).toBe("0s");
});
