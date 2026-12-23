import * as NodeNet from "node:net";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  CommandAvailability,
  LoginShellProbeError,
  PosixProbeTimeoutError,
  WindowsShellEnvironment,
} from "@t3tools/shared/shell";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import {
  fixPath,
  PosixAccountShell,
  PosixShellProbe,
  refreshWindowsPath,
  retryLoginShellPath,
} from "./os-jank.ts";

it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "keeps the event loop free while the login shell runs",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const directory = yield* fileSystem.makeTempDirectoryScoped();
      const node = yield* HostProcess.ExecutablePath;
      const server = yield* Effect.acquireRelease(
        Effect.sync(() => NodeNet.createServer((socket) => socket.end("answer"))),
        (server) => Effect.sync(() => server.close()),
      );
      yield* Effect.callback<void>((resume) => {
        server.listen(0, "127.0.0.1", () => resume(Effect.void));
      });
      const { port } = server.address() as NodeNet.AddressInfo;
      const shell = `${directory}/login-shell`;
      // The shell finishes only after this process answers it, which a blocking probe prevents.
      yield* fileSystem.writeFileString(
        shell,
        `#!/bin/sh
"${node}" -e 'require("node:net").connect(${port}, "127.0.0.1").resume()' || exit 1
PATH="/opt/tools/bin:$PATH"
export PATH
eval "$2"
`,
        { mode: 0o755 },
      );
      const env: NodeJS.ProcessEnv = { HOME: "/home/user", SHELL: shell, PATH: "/usr/bin" };

      yield* fixPath().pipe(Effect.provideService(HostProcess.Environment, env));

      assert.equal(env.PATH?.split(":")[0], "/opt/tools/bin");
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("hydrates PATH when the desktop handoff is absent", () =>
  Effect.gen(function* () {
    let calls = 0;
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };

    yield* fixPath().pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(PosixShellProbe, () => {
        calls += 1;
        return Effect.succeed(
          "__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n",
        );
      }),
      Effect.provide(NodeServices.layer),
    );

    assert.equal(calls, 1);
    assert.equal(env.PATH, "/opt/tools/bin:/usr/bin");
  }),
);

// The inherited PATH already holds the absolute fallback dirs, so each case only
// depends on whether the fixture HOME has ~/.local/bin, not on this host.
it.effect("falls back to existing CLI dirs when probes return no PATH", () =>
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

      yield* fixPath().pipe(
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.provideService(HostProcess.Environment, env),
        Effect.provideService(PosixShellProbe, () => Effect.succeed(testCase.probe)),
      );

      assert.equal(env.PATH, testCase.expected(home));
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("waits longer for a login shell that times out at startup", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };

    yield* fixPath().pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(PosixShellProbe, (file, _args, timeout) =>
        // This profile takes 8 seconds while the machine is under load.
        Duration.toSeconds(timeout) < 8
          ? Effect.fail(new PosixProbeTimeoutError({ file }))
          : Effect.succeed("__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n"),
      ),
      Effect.provide(NodeServices.layer),
    );

    assert.equal(env.PATH, "/opt/tools/bin:/usr/bin");
  }),
);

// WSL launches the server without SHELL; terminals must still open the account's shell.
it.effect("fills a missing SHELL from the account shell but keeps an explicit one", () =>
  Effect.gen(function* () {
    const missing: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
    const explicit: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };
    const probedShells: string[] = [];

    for (const env of [missing, explicit]) {
      yield* fixPath().pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.Environment, env),
        Effect.provideService(PosixAccountShell, () => "/bin/zsh"),
        Effect.provideService(PosixShellProbe, (file) => {
          probedShells.push(file);
          return Effect.succeed(
            "__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n",
          );
        }),
        Effect.provide(NodeServices.layer),
      );
    }

    assert.equal(missing.SHELL, "/bin/zsh");
    assert.equal(explicit.SHELL, "/bin/bash");
    assert.deepEqual(probedShells, ["/bin/zsh", "/bin/bash"]);
  }),
);

it.effect("leaves SHELL unset when the account shell is a disabled login", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
    yield* fixPath({ shellEnvironmentPrepared: true }).pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(PosixAccountShell, () => "/usr/sbin/nologin"),
      Effect.provide(NodeServices.layer),
    );

    assert.equal(env.SHELL, undefined);
  }),
);

it.effect("replaces a Path-spelled Windows PATH instead of adding a second key", () =>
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

it.effect("a login shell PATH is saved, then reused when a later probe fails", () =>
  withTempStateDir((stateDir) =>
    Effect.gen(function* () {
      let shellAnswers = true;
      const run = (env: NodeJS.ProcessEnv) =>
        fixPath({ stateDir }).pipe(
          Effect.provideService(HostProcess.Platform, "linux"),
          Effect.provideService(HostProcess.Environment, env),
          Effect.provideService(PosixShellProbe, (file) =>
            shellAnswers
              ? Effect.succeed("__T3CODE_ENV_PATH_START__\n/opt/tools/bin\n__T3CODE_ENV_PATH_END__\n")
              : Effect.fail(new PosixProbeTimeoutError({ file })),
          ),
        );

      const first: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };
      assert.equal(yield* run(first), false);
      assert.deepEqual(yield* savedPathFile(stateDir), { PATH: "/opt/tools/bin" });

      shellAnswers = false;
      const second: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };
      assert.equal(yield* run(second), true);
      // Upstream's fallback also appends whichever common CLI dirs exist on this host.
      assert.isTrue(second.PATH?.startsWith("/opt/tools/bin:/usr/bin"));
    }),
  ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "a failed desktop probe skips the startup probe and uses the saved PATH",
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
        let calls = 0;
        const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };

        const pending = yield* fixPath({ shellEnvironmentPrepared: false, stateDir }).pipe(
          Effect.provideService(HostProcess.Platform, "darwin"),
          Effect.provideService(HostProcess.Environment, env),
          Effect.provideService(PosixShellProbe, () => {
            calls += 1;
            return Effect.succeed("");
          }),
        );

        assert.equal(pending, true);
        assert.equal(calls, 0);
        assert.equal(env.PATH, "/saved/bin:/usr/bin");
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "a prepared desktop environment makes no shell calls and writes no CLI fallback file",
  () =>
    withTempStateDir((stateDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        let calls = 0;
        const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/opt/homebrew/bin:/usr/bin" };

        const pending = yield* fixPath({ shellEnvironmentPrepared: true, stateDir }).pipe(
          Effect.provideService(HostProcess.Platform, "darwin"),
          Effect.provideService(HostProcess.Environment, env),
          Effect.provideService(PosixShellProbe, () => {
            calls += 1;
            return Effect.succeed("");
          }),
        );

        assert.equal(pending, false);
        assert.equal(calls, 0);
        assert.equal(env.PATH, "/opt/homebrew/bin:/usr/bin");
        assert.equal(yield* fs.exists(path.join(stateDir, "login-shell-path.json")), false);
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("the background retry adopts, saves, and refreshes once the shell answers", () =>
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

it.effect("adds a directory an installer wrote to the registry after launch", () =>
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
