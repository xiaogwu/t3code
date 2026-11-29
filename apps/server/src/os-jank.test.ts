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
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The fake login shell is a script the real probe spawns.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The fake login shell is a script the real probe spawns.
import * as NodePath from "node:path";
import { assert, it, vi } from "vite-plus/test";

import {
  fixPath,
  hydratePosixHome,
  refreshPathFromLoginShell,
  refreshWindowsPath,
  retryLoginShellPath,
} from "./os-jank.ts";

vi.mock("node:child_process", { spy: true });

it("hydrates HOME independently of a blank process HOME", () => {
  const originalHome = process.env.HOME;
  const env: NodeJS.ProcessEnv = { HOME: " " };

  try {
    process.env.HOME = " ";
    hydratePosixHome(env);
  } finally {
    if (originalHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = originalHome;
    }
  }

  assert.equal(env.HOME, NodeOS.userInfo().homedir);
});

it("preserves an explicitly configured HOME", () => {
  const env: NodeJS.ProcessEnv = { HOME: "/custom/home" };

  hydratePosixHome(env, () => {
    throw new Error("HOME lookup should not run");
  });

  assert.equal(env.HOME, "/custom/home");
});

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

effectIt.effect("waits longer for only one hung login shell", () =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      vi.spyOn(NodeChildProcess, "execFileSync").mockImplementation((file) => {
        throw timedOut(String(file));
      }),
    ),
    (probe) =>
      Effect.gen(function* () {
        const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };

        yield* fixPath().pipe(
          Effect.provideService(HostProcess.Platform, "linux"),
          Effect.provideService(HostProcess.Environment, env),
          Effect.provide(NodeServices.layer),
        );

        const timeouts = probe.mock.calls.map(([, , options]) => options?.timeout);
        assert.equal(timeouts.filter((timeout) => (timeout ?? 0) > 5_000).length, 1);
        assert.equal(env.PATH, "/usr/bin");
      }),
    (probe) => Effect.sync(() => probe.mockRestore()),
  ),
);

effectIt.effect("keeps mise's PATH record with the login shell PATH", () =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      vi
        .spyOn(NodeChildProcess, "execFileSync")
        .mockReturnValue(
          [
            "__T3CODE_ENV_PATH_START__",
            "/home/me/.local/bin:/mise/installs/claude/latest:/mise/shims",
            "__T3CODE_ENV_PATH_END__",
            "__T3CODE_ENV___MISE_DIFF_START__",
            "mise-diff",
            "__T3CODE_ENV___MISE_DIFF_END__",
          ].join("\n"),
        ),
    ),
    () =>
      Effect.gen(function* () {
        const env: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };

        yield* fixPath().pipe(
          Effect.provideService(HostProcess.Platform, "linux"),
          Effect.provideService(HostProcess.Environment, env),
          Effect.provide(NodeServices.layer),
        );

        assert.equal(env.__MISE_DIFF, "mise-diff");
      }),
    (probe) => Effect.sync(() => probe.mockRestore()),
  ),
);

effectIt.effect(
  "hydrates missing JAVA_HOME and feature flags from the login shell and keeps explicit ones",
  () =>
    Effect.acquireUseRelease(
      Effect.sync(() =>
        vi
          .spyOn(NodeChildProcess, "execFileSync")
          .mockReturnValue(
            [
              "__T3CODE_ENV_PATH_START__",
              "/opt/homebrew/bin",
              "__T3CODE_ENV_PATH_END__",
              "__T3CODE_ENV_JAVA_HOME_START__",
              "/opt/homebrew/opt/openjdk@17",
              "__T3CODE_ENV_JAVA_HOME_END__",
              "__T3CODE_ENV_T3CODE_FEATURE_FLAGS_START__",
              "tanstack_source",
              "__T3CODE_ENV_T3CODE_FEATURE_FLAGS_END__",
            ].join("\n"),
          ),
      ),
      () =>
        Effect.gen(function* () {
          const missing: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };
          const explicit: NodeJS.ProcessEnv = {
            SHELL: "/bin/zsh",
            PATH: "/usr/bin",
            JAVA_HOME: "/custom/jdk",
            T3CODE_FEATURE_FLAGS: "",
          };

          for (const env of [missing, explicit]) {
            yield* fixPath().pipe(
              Effect.provideService(HostProcess.Platform, "darwin"),
              Effect.provideService(HostProcess.Environment, env),
              Effect.provide(NodeServices.layer),
            );
          }

          assert.equal(missing.JAVA_HOME, "/opt/homebrew/opt/openjdk@17");
          assert.equal(explicit.JAVA_HOME, "/custom/jdk");
          assert.equal(missing.T3CODE_FEATURE_FLAGS, "tanstack_source");
          assert.equal(explicit.T3CODE_FEATURE_FLAGS, "");
        }),
      (probe) => Effect.sync(() => probe.mockRestore()),
    ),
);

// Like a profile running `eval "$(fnm env)"`: each login shell gets a new multishell folder.
const fnmLoginShell = (dir: string) => {
  const shell = NodePath.join(dir, "bash");
  NodeFS.writeFileSync(
    shell,
    [
      "#!/bin/sh",
      `n=$(cat "${dir}/count" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "${dir}/count"`,
      `multishell="/run/user/1000/fnm_multishells/$((1000 + n))_17956/bin"`,
      // `fnm env` prepends to the server's PATH the shell inherited (handed over in `path`).
      `path="$multishell:/home/me/.local/share/fnm:$(cat "${dir}/path")"`,
      'printf "__T3CODE_ENV_PATH_START__\\n%s\\n__T3CODE_ENV_PATH_END__\\n" "$path"',
      'printf "__T3CODE_ENV_FNM_MULTISHELL_PATH_START__\\n%s\\n__T3CODE_ENV_FNM_MULTISHELL_PATH_END__\\n" "${multishell%/bin}"',
    ].join("\n"),
    { mode: 0o755 },
  );
  return shell;
};

effectIt.effect("re-reading an fnm login shell does not pile up its multishell folders", () =>
  Effect.gen(function* () {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fnm-"));
    const env: NodeJS.ProcessEnv = { SHELL: fnmLoginShell(dir), PATH: "/usr/bin" };

    for (let read = 0; read < 3; read++) {
      NodeFS.writeFileSync(NodePath.join(dir, "path"), env.PATH ?? "");
      yield* refreshPathFromLoginShell().pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.Environment, env),
        Effect.provide(NodeServices.layer),
      );
    }
    NodeFS.rmSync(dir, { recursive: true, force: true });

    const multishells = (env.PATH ?? "")
      .split(":")
      .filter((entry) => entry.includes("fnm_multishells"));
    assert.isAtMost(multishells.length, 1, env.PATH);
  }),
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
      assert.equal(second.PATH, "/opt/tools/bin:/usr/bin");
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

effectIt.effect("a prepared desktop environment saves its PATH and makes no shell calls", () =>
  withTempStateDir((stateDir) =>
    Effect.gen(function* () {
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
      assert.deepEqual(yield* savedPathFile(stateDir), { PATH: "/opt/homebrew/bin:/usr/bin" });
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
