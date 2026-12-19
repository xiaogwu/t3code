import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { AppRouteModal } from "../AppRouteModal";
import { SidebarProvider } from "../ui/sidebar";
import { SettingsPageContainer, SettingsRow } from "./settingsLayout";
import { SettingsSidebarNav } from "./SettingsSidebarNav";
import { type SettingsSearchItem } from "./settingsSearch";

const THEME_ITEM: SettingsSearchItem = { id: "theme", title: "Theme", to: "/settings/appearance" };
const settingsSearch = vi.hoisted((): { items: ReadonlyArray<SettingsSearchItem> } => ({
  items: [],
}));

function setup(items: ReadonlyArray<SettingsSearchItem> = [THEME_ITEM]) {
  settingsSearch.items = items;
}

vi.mock("./useAvailableSettingsSearchItems", () => ({
  useAvailableSettingsSearchItems: () => settingsSearch.items,
  useHasSecretProvidersEnvironment: () => false,
  useHasMcpGatewayEnvironment: () => false,
}));
vi.mock("../chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));

it("ignores composing keys in the search", async () => {
  setup();
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");
  await expect.element(page.getByRole("option", { name: /Appearance/ })).toBeVisible();

  for (const composition of [
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "Escape", isComposing: false, keyCode: 229 },
    { key: "ArrowDown", isComposing: true, keyCode: 40 },
    { key: "ArrowUp", isComposing: true, keyCode: 38 },
  ]) {
    const event = new KeyboardEvent("keydown", { ...composition, bubbles: true, cancelable: true });
    await act(() => search.element().dispatchEvent(event));
    expect(event.defaultPrevented, JSON.stringify(composition)).toBe(false);
    expect(screen.router?.state.location.pathname).toBe("/settings/general");
    await expect.element(search).toHaveValue("theme");
  }

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
  await expect.element(search).toHaveValue("");
});

it("keeps the query after opening a result on a wide layout and clears it when narrowed", async () => {
  const accent: SettingsSearchItem = {
    id: "theme-accent",
    title: "Theme accent",
    to: "/settings/general",
  };
  setup([THEME_ITEM, accent]);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1280, 800);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");

  await page.getByRole("option", { name: /^Theme\s*Appearance/ }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("theme"));
  expect(screen.router?.state.location.pathname).toBe("/settings/appearance");
  await expect.element(search).toHaveValue("theme");

  await page.getByRole("option", { name: /Theme accent/ }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("theme-accent"));
  expect(screen.router?.state.location.pathname).toBe("/settings/general");
  await expect.element(search).toHaveValue("theme");

  await search.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(page.getByRole("option", { name: /Theme accent/ })).not.toBeInTheDocument();

  let documentEscapes = 0;
  const countEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") documentEscapes += 1;
  };
  document.addEventListener("keydown", countEscape);
  using _listener = {
    [Symbol.dispose]: () => document.removeEventListener("keydown", countEscape),
  };
  await search.fill("theme");
  await userEvent.keyboard("{Tab}");
  await expect.element(page.getByRole("button", { name: "Clear settings search" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(search).toHaveFocus();
  expect(documentEscapes).toBe(0);

  await search.fill("theme");
  await page.getByRole("option", { name: /Theme accent/ }).click();
  await page.viewport(640, 800);
  await expect.element(search).toHaveValue("");
  await expect.element(page.getByRole("option", { name: /Theme accent/ })).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Appearance" })).toBeInTheDocument();
  await page.getByRole("button", { name: "Search settings" }).click();
  await search.fill("theme");
  await expect.element(page.getByRole("option", { name: /Theme accent/ })).toBeVisible();
});

it("navigates from a section label in the compact search overlay and closes on blank space or Escape", async () => {
  setup();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(640, 800);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  await page.getByRole("button", { name: "Search settings" }).click();
  await expect.element(page.getByRole("combobox", { name: "Search settings" })).toHaveFocus();

  await page.getByText("Appearance").click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
  await expect.element(page.getByRole("button", { name: "Search settings" })).toBeVisible();

  await page.getByRole("button", { name: "Search settings" }).click();
  await page.getByRole("heading", { name: "Agents" }).click();
  await expect.element(page.getByRole("button", { name: "Search settings" })).toBeVisible();

  let documentEscapes = 0;
  const countEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") documentEscapes += 1;
  };
  document.addEventListener("keydown", countEscape);
  using _listener = {
    [Symbol.dispose]: () => document.removeEventListener("keydown", countEscape),
  };
  const searchButton = page.getByRole("button", { name: "Search settings" });
  const search = page.getByRole("combobox", { name: "Search settings" });
  await searchButton.click();
  await search.fill("theme");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  await expect.element(searchButton).toHaveFocus();
  expect(documentEscapes).toBe(0);

  await page.viewport(1280, 800);
  await search.click();
  await userEvent.keyboard("{Escape}");
  expect(documentEscapes).toBe(1);
});

it("previews every highlighted result on arrow keys inside Settings without losing focus", async () => {
  setup([
    THEME_ITEM,
    { id: "theme-font", title: "Theme font", to: "/settings/chat" },
    { id: "theme-accent", title: "Theme accent", to: "/settings/appearance" },
  ]);
  function SettingsModalHarness() {
    const pathname = useLocation({ select: (location) => location.pathname });
    return (
      <AppRouteModal label="Settings">
        <div className="flex min-h-0 flex-1">
          <SidebarProvider defaultOpen>
            <SettingsSidebarNav pathname={pathname} />
          </SidebarProvider>
          <Outlet />
        </div>
      </AppRouteModal>
    );
  }
  const rootRoute = createRootRoute({ component: SettingsModalHarness });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/settings/general",
        component: () => <SettingsPageContainer>{null}</SettingsPageContainer>,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/settings/appearance",
        component: () => (
          <SettingsPageContainer>
            <SettingsRow id="theme" title="Theme" />
            <SettingsRow id="theme-accent" title="Theme accent" />
          </SettingsPageContainer>
        ),
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/settings/chat",
        component: () => (
          <SettingsPageContainer>
            <SettingsRow id="theme-font" title="Theme font" />
          </SettingsPageContainer>
        ),
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/settings/general"] }),
  });
  await using _screen = await render(<RouterProvider router={router} />, { router: false });
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");
  await expect.element(page.getByRole("option", { name: /Theme font/ })).toBeVisible();

  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/settings/chat");
    expect(document.getElementById("theme-font")).toHaveClass("settings-search-target-pulse");
  });
  await expect.element(search).toHaveFocus();
  await expect.element(search).toHaveValue("theme");
  await expect
    .element(search)
    .toHaveAttribute("aria-activedescendant", "settings-search-result-theme-font");

  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/settings/appearance");
    expect(document.getElementById("theme-accent")).toHaveClass("settings-search-target-pulse");
  });
  await expect.element(search).toHaveFocus();
  await expect
    .element(search)
    .toHaveAttribute("aria-activedescendant", "settings-search-result-theme-accent");

  // Wrap around to the first result on the same settings page.
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/settings/appearance");
    expect(document.getElementById("theme")).toHaveClass("settings-search-target-pulse");
  });
  await expect.element(search).toHaveFocus();
  await expect
    .element(search)
    .toHaveAttribute("aria-activedescendant", "settings-search-result-theme");

  // ArrowUp steps back across routes too.
  await userEvent.keyboard("{ArrowUp}{ArrowUp}");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/settings/chat");
    expect(document.getElementById("theme-font")).toHaveClass("settings-search-target-pulse");
  });
  await expect.element(search).toHaveFocus();
  await expect
    .element(search)
    .toHaveAttribute("aria-activedescendant", "settings-search-result-theme-font");
  await expect
    .element(page.getByRole("listbox", { name: "Settings search results" }))
    .toBeVisible();
});
