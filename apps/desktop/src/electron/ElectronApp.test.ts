import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { beforeEach, vi } from "vite-plus/test";

const { createFromDataURLMock, getSystemLocaleMock, getUserDefaultMock, setDockIconMock } =
  vi.hoisted(() => ({
    createFromDataURLMock: vi.fn(() => ({ themed: true })),
    getSystemLocaleMock: vi.fn(() => "en-GB"),
    getUserDefaultMock: vi.fn((_key: string) => false),
    setDockIconMock: vi.fn(),
  }));

vi.mock("electron", () => ({
  nativeImage: {
    createFromDataURL: createFromDataURLMock,
  },
  app: {
    getSystemLocale: getSystemLocaleMock,
    dock: {
      setIcon: setDockIconMock,
    },
  },
  systemPreferences: {
    getUserDefault: getUserDefaultMock,
  },
}));

import * as ElectronApp from "./ElectronApp.ts";

describe("ElectronApp", () => {
  beforeEach(() => {
    createFromDataURLMock.mockClear();
    setDockIconMock.mockClear();
    getSystemLocaleMock.mockReset();
    getUserDefaultMock.mockReset();
  });

  it.effect("decodes a renderer-generated Dock icon before applying it", () =>
    Effect.gen(function* () {
      const electronApp = yield* ElectronApp.ElectronApp;
      yield* electronApp.setDockIcon("data:image/png;base64,grove");

      assert.deepEqual(createFromDataURLMock.mock.calls, [["data:image/png;base64,grove"]]);
      assert.deepEqual(setDockIconMock.mock.calls, [[{ themed: true }]]);
    }).pipe(Effect.provide(ElectronApp.layer)),
  );

  it("keeps the macOS region override and hour cycle in the locale tag", () => {
    assert.strictEqual(ElectronApp.toSystemLocaleTag("en_GB"), "en-GB");
    assert.strictEqual(ElectronApp.toSystemLocaleTag("en-US@rg=nlzzzz", "h12"), "en-NL-u-hc-h12");
    assert.strictEqual(ElectronApp.toSystemLocaleTag("en_US@rg=nlzzzz"), "en-NL");
    assert.strictEqual(ElectronApp.toSystemLocaleTag("en-GB", "h23"), "en-GB-u-hc-h23");
  });
});
