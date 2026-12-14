import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  CommandAvailability,
  LoginShellProbeError,
  WindowsShellEnvironment,
} from "@t3tools/shared/shell";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Observe the existing synchronous shell probe without launching the user's login shell.
import * as NodeChildProcess from "node:child_process";
import { assert, vi } from "vite-plus/test";

import { fixPath, refreshWindowsPath, retryLoginShellPath } from "./os-jank.ts";

vi.mock("node:child_process", { spy: true });

effectIt.effect("hydrates PATH when the desktop handoff is absent", () =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      vi
        .spyOn(NodeChildProcess, "execFileSync")
        .mockReturnValue("__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n"),
    ),
    (probe) =>
      Effect.gen(function* () {
        const env: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };

        yield* fixPath().pipe(
          Effect.provideService(HostProcess.Platform, "linux"),
          Effect.provideService(HostProcess.Environment, env),
          Effect.provide(NodeServices.layer),
        );

        assert.equal(probe.mock.calls.length, 1);
        assert.equal(env.PATH, "/opt/tools/bin:/usr/bin");
      }),
    (probe) => Effect.sync(() => probe.mockRestore()),
  ),
);

// The inherited PATH already holds the absolute fallback dirs, so each case only
// depends on whether the fixture HOME has ~/.local/bin, not on this host.
effectIt.effect("falls back to existing CLI dirs when probes return no PATH", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const cases = [
      {
        localBin: true,
        inherited: (home: string) =>
          `${home}/.nvm/bin:/usr/local/bin:/usr/bin:/opt/homebrew/bin:/usr/bin`,
        probe: "",
        expected: (home: string) =>
          `${home}/.nvm/bin:/usr/local/bin:/usr/bin:/opt/homebrew/bin:${home}/.local/bin`,
      },
      {
        localBin: false,
        inherited: () => "/usr/local/bin:/opt/homebrew/bin:/usr/bin",
        probe: "",
        expected: () => "/usr/local/bin:/opt/homebrew/bin:/usr/bin",
      },
      {
        localBin: true,
        inherited: () => "/usr/bin",
        probe: "__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n",
        expected: () => "/opt/tools/bin:/usr/bin",
      },
    ];

    for (const testCase of cases) {
      const home = yield* fileSystem.makeTempDirectoryScoped();
      if (testCase.localBin) {
        yield* fileSystem.makeDirectory(`${home}/.local/bin`, { recursive: true });
      }
      const env: NodeJS.ProcessEnv = {
        HOME: home,
        SHELL: "/bin/zsh",
        PATH: testCase.inherited(home),
      };

      yield* Effect.acquireUseRelease(
        Effect.sync(() =>
          vi.spyOn(NodeChildProcess, "execFileSync").mockReturnValue(testCase.probe),
        ),
        () =>
          fixPath().pipe(
            Effect.provideService(HostProcess.Platform, "darwin"),
            Effect.provideService(HostProcess.Environment, env),
          ),
        (probe) => Effect.sync(() => probe.mockRestore()),
      );

      assert.equal(env.PATH, testCase.expected(home));
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const timedOut = (file: string) =>
  Object.assign(new Error(`spawnSync ${file} ETIMEDOUT`), { code: "ETIMEDOUT" });

effectIt.effect("waits longer for a login shell that times out at startup", () =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      vi.spyOn(NodeChildProcess, "execFileSync").mockImplementation((file, _args, options) => {
        // This profile takes 8 seconds while the machine is under load.
        if ((options?.timeout ?? 0) < 8_000) throw timedOut(String(file));
        return "__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n";
      }),
    ),
    () =>
      Effect.gen(function* () {
        const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };

        yield* fixPath().pipe(
          Effect.provideService(HostProcess.Platform, "linux"),
          Effect.provideService(HostProcess.Environment, env),
          Effect.provide(NodeServices.layer),
        );

        assert.equal(env.PATH, "/opt/tools/bin:/usr/bin");
      }),
    (probe) => Effect.sync(() => probe.mockRestore()),
  ),
);

effectIt.effect("replaces a Path-spelled Windows PATH instead of adding a second key", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { Path: "C:\\Windows" };

    yield* fixPath().pipe(
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(WindowsShellEnvironment, () => Effect.succeed({ PATH: "C:\\Tools" })),
      Effect.provideService(CommandAvailability, () => Effect.succeed(true)),
      Effect.provide(NodeServices.layer),
    );

    assert.deepEqual(env, { PATH: "C:\\Tools;C:\\Windows" });
  }),
);

const withTempStateDir = Effect.fn(function* <A, E, R>(
  use: (stateDir: string) => Effect.Effect<A, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectory();
  return yield* use(path.join(root, "userdata")).pipe(
    Effect.ensuring(fs.remove(root, { recursive: true, force: true }).pipe(Effect.ignore)),
  );
});

const savedPathFile = (stateDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return JSON.parse(yield* fs.readFileString(path.join(stateDir, "login-shell-path.json")));
  });

effectIt.effect("a login shell PATH is saved, then reused when a later probe fails", () =>
  withTempStateDir((stateDir) =>
    Effect.gen(function* () {
      const run = (env: NodeJS.ProcessEnv) =>
        fixPath({ stateDir }).pipe(
          Effect.provideService(HostProcess.Platform, "linux"),
          Effect.provideService(HostProcess.Environment, env),
        );
      const probe = vi.spyOn(NodeChildProcess, "execFileSync");
      yield* Effect.addFinalizer(() => Effect.sync(() => probe.mockRestore()));

      probe.mockReturnValue("__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n");
      const first: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };
      assert.equal(yield* run(first), false);
      assert.deepEqual(yield* savedPathFile(stateDir), { PATH: "/opt/tools/bin" });

      probe.mockImplementation(() => {
        throw new Error("timed out");
      });
      const second: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };
      assert.equal(yield* run(second), true);
      // Upstream's fallback also appends whichever common CLI dirs exist on this host.
      assert.isTrue(second.PATH?.startsWith("/opt/tools/bin:/usr/bin"));
    }),
  ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

effectIt.effect(
  "a failed desktop probe skips the blocking startup probe and uses the saved PATH",
  () =>
    withTempStateDir((stateDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fs.makeDirectory(stateDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(stateDir, "login-shell-path.json"),
          JSON.stringify({ PATH: "/saved/bin" }),
        );
        const probe = vi.spyOn(NodeChildProcess, "execFileSync");
        yield* Effect.addFinalizer(() => Effect.sync(() => probe.mockRestore()));
        const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };

        const pending = yield* fixPath({ shellEnvironmentPrepared: false, stateDir }).pipe(
          Effect.provideService(HostProcess.Platform, "darwin"),
          Effect.provideService(HostProcess.Environment, env),
        );

        assert.equal(pending, true);
        assert.equal(probe.mock.calls.length, 0);
        assert.equal(env.PATH, "/saved/bin:/usr/bin");
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

effectIt.effect(
  "a prepared desktop environment makes no shell calls and writes no CLI fallback file",
  () =>
    withTempStateDir((stateDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const probe = vi.spyOn(NodeChildProcess, "execFileSync");
        yield* Effect.addFinalizer(() => Effect.sync(() => probe.mockRestore()));
        const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/opt/homebrew/bin:/usr/bin" };

        const pending = yield* fixPath({ shellEnvironmentPrepared: true, stateDir }).pipe(
          Effect.provideService(HostProcess.Platform, "darwin"),
          Effect.provideService(HostProcess.Environment, env),
        );

        assert.equal(pending, false);
        assert.equal(probe.mock.calls.length, 0);
        assert.equal(env.PATH, "/opt/homebrew/bin:/usr/bin");
        assert.equal(yield* fs.exists(path.join(stateDir, "login-shell-path.json")), false);
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

effectIt.effect("the background retry adopts, saves, and refreshes once the shell answers", () =>
  withTempStateDir((stateDir) =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };
      const refreshed = yield* Deferred.make<void>();
      let refreshCount = 0;
      let shellAnswers = false;

      yield* retryLoginShellPath({
        stateDir,
        refreshProviders: Effect.sync(() => {
          refreshCount += 1;
        }).pipe(Effect.andThen(Deferred.succeed(refreshed, undefined))),
        readShell: () =>
          Effect.suspend(() =>
            shellAnswers
              ? Effect.succeed({ PATH: "/opt/homebrew/bin:/usr/bin" })
              : Effect.fail(new LoginShellProbeError({ cause: "timed out" })),
          ),
      }).pipe(
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.provideService(HostProcess.Environment, env),
        Effect.forkScoped,
      );

      yield* TestClock.adjust("10 seconds");
      assert.equal(env.PATH, "/usr/bin");
      yield* TestClock.adjust("30 seconds");
      assert.equal(env.PATH, "/usr/bin");
      shellAnswers = true;
      yield* TestClock.adjust("1 minute");
      yield* Deferred.await(refreshed);

      assert.equal(env.PATH, "/opt/homebrew/bin:/usr/bin");
      assert.deepEqual(yield* savedPathFile(stateDir), { PATH: "/opt/homebrew/bin:/usr/bin" });
      assert.equal(refreshCount, 1);
      yield* TestClock.adjust("10 minutes");
      assert.equal(refreshCount, 1);
    }),
  ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

effectIt.effect("adds a directory an installer wrote to the registry after launch", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { Path: "C:\\Tools;C:\\Windows" };
    const installed = "C:\\Users\\me\\AppData\\Local\\cursor-agent";

    yield* refreshWindowsPath().pipe(
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(WindowsShellEnvironment, () =>
        Effect.succeed({ PATH: `C:\\Windows;${installed}` }),
      ),
    );

    assert.deepEqual(env, { PATH: `C:\\Tools;C:\\Windows;${installed}` });
  }),
);
