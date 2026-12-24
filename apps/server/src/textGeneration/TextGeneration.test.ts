import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { TextGenerationError } from "@t3tools/contracts/git";
import { DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import type { ManagedServerProvider } from "@t3tools/provider-core/server/snapshot";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import { createModelSelection } from "@t3tools/shared/model";
import * as Quiescence from "@t3tools/shared/Quiescence";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { describe, expect } from "vite-plus/test";

import * as Calls from "../../testkit/story/Calls.ts";
import * as StubAdapter from "../../testkit/story/StubAdapter.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as TextGeneration from "./TextGeneration.ts";
import * as TextGenerators from "./TextGenerators.ts";

const makeStubTextGeneration = (
  overrides: Partial<TextGeneration.TextGeneration["Service"]>,
): TextGeneration.TextGeneration["Service"] =>
  TextGeneration.TextGeneration.of({
    generateCommitMessage: () =>
      Effect.die("generateCommitMessage stub not configured for this test"),
    generatePrContent: () => Effect.die("generatePrContent stub not configured for this test"),
    generateBranchName: () => Effect.die("generateBranchName stub not configured for this test"),
    generateThreadTitle: () => Effect.die("generateThreadTitle stub not configured for this test"),
    generateReviewGuide: () => Effect.die("generateReviewGuide stub not configured for this test"),
    generateTranscriptionPostProcessing: () =>
      Effect.die("generateTranscriptionPostProcessing stub not configured for this test"),
    ...overrides,
  });

const makeStubInstance = (
  instanceId: ProviderInstanceId,
  textGeneration: TextGeneration.TextGeneration["Service"],
): ProviderInstance =>
  ({
    instanceId,
    driverKind: instanceId as unknown as ProviderInstance["driverKind"],
    continuationIdentity: {
      driverKind: instanceId as unknown as ProviderInstance["driverKind"],
      continuationKey: `${instanceId}:test`,
    },
    displayName: undefined,
    enabled: true,
    snapshot: {} as ProviderInstance["snapshot"],
    orchestrationAdapter: {} as ProviderInstance["orchestrationAdapter"],
    textGeneration,
  }) satisfies ProviderInstance;

const makeStubRegistry = (
  instances: ReadonlyArray<ProviderInstance>,
): ProviderInstanceRegistry.ProviderInstanceRegistry["Service"] => {
  const byId = new Map(instances.map((instance) => [instance.instanceId, instance] as const));
  return {
    getInstance: (id) => Effect.succeed(byId.get(id)),
    listInstances: Effect.succeed(instances),
    listUnavailable: Effect.succeed([]),
    streamChanges: Stream.empty,
    subscribeChanges: Effect.flatMap(PubSub.unbounded<void>(), (pubsub) =>
      PubSub.subscribe(pubsub),
    ),
  };
};

describe("makeTextGenerationFromRegistry fallback models", () => {
  it.effect("falls back to the next candidate when the primary fails", () =>
    Effect.gen(function* () {
      const primaryId = ProviderInstanceId.make("codex_primary");
      let primaryCalls = 0;
      const primary = makeStubInstance(
        primaryId,
        makeStubTextGeneration({
          generateBranchName: () => {
            primaryCalls++;
            return Effect.fail(
              new TextGenerationError({
                operation: "generateBranchName",
                detail: "primary request timed out",
              }),
            );
          },
        }),
      );

      const fallbackId = ProviderInstanceId.make("codex_fallback");
      let fallbackCalls = 0;
      const fallback = makeStubInstance(
        fallbackId,
        makeStubTextGeneration({
          generateBranchName: () => {
            fallbackCalls++;
            return Effect.succeed({ branch: "fallback-branch" });
          },
        }),
      );

      const tg = TextGeneration.makeTextGenerationFromRegistry(
        makeStubRegistry([primary, fallback]),
      );

      const child = yield* tg
        .generateBranchName({
          cwd: process.cwd(),
          message: "Refactor the routing layer",
          modelSelection: createModelSelection(primaryId, "gpt-5"),
          fallbackModelSelections: [createModelSelection(fallbackId, "gpt-5")],
        })
        .pipe(Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      const result = yield* Fiber.join(child);

      expect(result.branch).toBe("fallback-branch");
      // Initial attempt plus the one retry the runner gives each candidate.
      expect(primaryCalls).toBe(2);
      expect(fallbackCalls).toBe(1);
    }),
  );

  it.effect("fails naming every candidate once the whole chain is exhausted", () =>
    Effect.gen(function* () {
      const primaryId = ProviderInstanceId.make("codex_primary");
      const primary = makeStubInstance(
        primaryId,
        makeStubTextGeneration({
          generateBranchName: () =>
            Effect.fail(
              new TextGenerationError({
                operation: "generateBranchName",
                detail: "primary request timed out",
              }),
            ),
        }),
      );

      const fallbackId = ProviderInstanceId.make("codex_fallback");
      const fallback = makeStubInstance(
        fallbackId,
        makeStubTextGeneration({
          generateBranchName: () =>
            Effect.fail(
              new TextGenerationError({
                operation: "generateBranchName",
                detail: "fallback CLI crashed",
              }),
            ),
        }),
      );

      const tg = TextGeneration.makeTextGenerationFromRegistry(
        makeStubRegistry([primary, fallback]),
      );

      const child = yield* tg
        .generateBranchName({
          cwd: process.cwd(),
          message: "Refactor the routing layer",
          modelSelection: createModelSelection(primaryId, "gpt-5"),
          fallbackModelSelections: [createModelSelection(fallbackId, "gpt-5")],
        })
        .pipe(Effect.result, Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      const result = yield* Fiber.join(child);

      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("TextGenerationError");
        expect(result.failure.operation).toBe("generateBranchName");
        expect(result.failure.detail).toContain(primaryId);
        expect(result.failure.detail).toContain("primary request timed out");
        expect(result.failure.detail).toContain(fallbackId);
        expect(result.failure.detail).toContain("fallback CLI crashed");
      }
    }),
  );

  it.effect("does not attempt a fallback that duplicates the primary selection", () =>
    Effect.gen(function* () {
      const instanceId = ProviderInstanceId.make("codex_primary");
      let calls = 0;
      const instance = makeStubInstance(
        instanceId,
        makeStubTextGeneration({
          generateBranchName: () => {
            calls++;
            return Effect.fail(
              new TextGenerationError({
                operation: "generateBranchName",
                detail: "always fails",
              }),
            );
          },
        }),
      );

      const tg = TextGeneration.makeTextGenerationFromRegistry(makeStubRegistry([instance]));

      const child = yield* tg
        .generateBranchName({
          cwd: process.cwd(),
          message: "Refactor the routing layer",
          modelSelection: createModelSelection(instanceId, "gpt-5"),
          // Same instance + model as the primary: should collapse to one candidate.
          fallbackModelSelections: [createModelSelection(instanceId, "gpt-5")],
        })
        .pipe(Effect.result, Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      const result = yield* Fiber.join(child);

      // Initial attempt plus one retry for the single deduped candidate, not two candidates'
      // worth of attempts.
      expect(calls).toBe(2);
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure.detail).toContain("All 1 candidate model(s) failed");
      }
    }),
  );

  it.effect("skips a fallback naming an unregistered instance instead of failing outright", () =>
    Effect.gen(function* () {
      const primaryId = ProviderInstanceId.make("codex_primary");
      let primaryCalls = 0;
      const primary = makeStubInstance(
        primaryId,
        makeStubTextGeneration({
          generateBranchName: () => {
            primaryCalls++;
            return Effect.fail(
              new TextGenerationError({
                operation: "generateBranchName",
                detail: "primary request timed out",
              }),
            );
          },
        }),
      );

      const workingFallbackId = ProviderInstanceId.make("codex_fallback_working");
      let workingFallbackCalls = 0;
      const workingFallback = makeStubInstance(
        workingFallbackId,
        makeStubTextGeneration({
          generateBranchName: () => {
            workingFallbackCalls++;
            return Effect.succeed({ branch: "fallback-branch" });
          },
        }),
      );

      const unregisteredFallbackId = ProviderInstanceId.make("codex_fallback_missing");

      const tg = TextGeneration.makeTextGenerationFromRegistry(
        makeStubRegistry([primary, workingFallback]),
      );

      const child = yield* tg
        .generateBranchName({
          cwd: process.cwd(),
          message: "Refactor the routing layer",
          modelSelection: createModelSelection(primaryId, "gpt-5"),
          fallbackModelSelections: [
            createModelSelection(unregisteredFallbackId, "gpt-5"),
            createModelSelection(workingFallbackId, "gpt-5"),
          ],
        })
        .pipe(Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      const result = yield* Fiber.join(child);

      expect(result.branch).toBe("fallback-branch");
      expect(primaryCalls).toBe(2);
      expect(workingFallbackCalls).toBe(1);
    }),
  );

  it.effect("skips a fallback whose provider instance is disabled", () =>
    Effect.gen(function* () {
      const primaryId = ProviderInstanceId.make("codex_primary");
      let primaryCalls = 0;
      const primary = makeStubInstance(
        primaryId,
        makeStubTextGeneration({
          generateBranchName: () => {
            primaryCalls++;
            return Effect.fail(
              new TextGenerationError({
                operation: "generateBranchName",
                detail: "primary request timed out",
              }),
            );
          },
        }),
      );

      const disabledFallbackId = ProviderInstanceId.make("codex_fallback_disabled");
      let disabledFallbackCalls = 0;
      const disabledFallback = {
        ...makeStubInstance(
          disabledFallbackId,
          makeStubTextGeneration({
            generateBranchName: () => {
              disabledFallbackCalls++;
              return Effect.succeed({ branch: "disabled-branch" });
            },
          }),
        ),
        enabled: false,
      } satisfies ProviderInstance;

      const workingFallbackId = ProviderInstanceId.make("codex_fallback_working");
      const workingFallback = makeStubInstance(
        workingFallbackId,
        makeStubTextGeneration({
          generateBranchName: () => Effect.succeed({ branch: "fallback-branch" }),
        }),
      );

      const tg = TextGeneration.makeTextGenerationFromRegistry(
        makeStubRegistry([primary, disabledFallback, workingFallback]),
      );

      const child = yield* tg
        .generateBranchName({
          cwd: process.cwd(),
          message: "Refactor the routing layer",
          modelSelection: createModelSelection(primaryId, "gpt-5"),
          fallbackModelSelections: [
            createModelSelection(disabledFallbackId, "gpt-5"),
            createModelSelection(workingFallbackId, "gpt-5"),
          ],
        })
        .pipe(Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      const result = yield* Fiber.join(child);

      expect(result.branch).toBe("fallback-branch");
      expect(primaryCalls).toBe(2);
      // A provider the user switched off never generates text, even as a fallback.
      expect(disabledFallbackCalls).toBe(0);
    }),
  );

  it.effect("behaves exactly like a single-candidate call when no fallbacks are configured", () =>
    Effect.gen(function* () {
      const primaryId = ProviderInstanceId.make("codex_primary");
      let calls = 0;
      const primary = makeStubInstance(
        primaryId,
        makeStubTextGeneration({
          generateBranchName: (input) => {
            calls++;
            return Effect.succeed({ branch: `branch-for-${input.message}` });
          },
        }),
      );

      const tg = TextGeneration.makeTextGenerationFromRegistry(makeStubRegistry([primary]));

      const result = yield* tg.generateBranchName({
        cwd: process.cwd(),
        message: "Refactor the routing layer",
        modelSelection: createModelSelection(primaryId, "gpt-5"),
      });

      expect(result.branch).toBe("branch-for-Refactor the routing layer");
      // No fallbackModelSelections and no failure: exactly one attempt, no retry delay.
      expect(calls).toBe(1);
    }),
  );

  it.effect("advances immediately without retrying non-retryable quota or auth failures", () =>
    Effect.gen(function* () {
      const primaryId = ProviderInstanceId.make("codex_primary_quota");
      let primaryCalls = 0;
      const primary = makeStubInstance(
        primaryId,
        makeStubTextGeneration({
          generateBranchName: () => {
            primaryCalls++;
            return Effect.fail(
              new TextGenerationError({
                operation: "generateBranchName",
                detail: "primary is out of quota",
              }),
            );
          },
        }),
      );
      const fallbackId = ProviderInstanceId.make("codex_fallback_quota");
      const fallback = makeStubInstance(
        fallbackId,
        makeStubTextGeneration({
          generateBranchName: () => Effect.succeed({ branch: "fallback-branch" }),
        }),
      );
      const tg = TextGeneration.makeTextGenerationFromRegistry(
        makeStubRegistry([primary, fallback]),
      );
      const result = yield* tg.generateBranchName({
        cwd: process.cwd(),
        message: "Refactor the routing layer",
        modelSelection: createModelSelection(primaryId, "gpt-5"),
        fallbackModelSelections: [createModelSelection(fallbackId, "gpt-5")],
      });
      expect(result.branch).toBe("fallback-branch");
      expect(primaryCalls).toBe(1);
    }),
  );
});

const makeStaticSnapshot = (snapshot: ServerProvider): ManagedServerProvider => ({
  resolveMaintenance: () =>
    Effect.succeed({ provider: snapshot.driver, packageName: null, update: null }),
  getSnapshot: Effect.succeed(snapshot),
  refresh: Effect.succeed(snapshot),
  streamChanges: Stream.empty,
  applyUsageLimits: () => Effect.void,
});

const makeTestOrchestrationAdapter = (instanceId: ProviderInstanceId, driver: ProviderDriverKind) =>
  StubAdapter.make({
    key: instanceId,
    config: { driver },
    calls: Calls.make(Quiescence.makeController().tracker),
    turns: new Map(),
  });

const makeRecordingTextGeneration = (
  calls: ModelSelection[],
  replyJson: string,
  options: { readonly investigatesCheckout?: boolean } = {},
) => {
  const runner: TextGenerationOperations.Runner = (request) =>
    Effect.sync(() => {
      calls.push(request.modelSelection);
    }).pipe(Effect.andThen(TextGenerationOperations.decodeJsonReply(request, "Test", replyJson)));
  return TextGenerationOperations.fromRunner(
    "Test",
    options.investigatesCheckout === false
      ? TextGenerationOperations.withoutInvestigation("Test", runner)
      : runner,
  );
};

const layerProviderInstanceRegistry = (instances: ReadonlyArray<ProviderInstance>) =>
  Layer.effect(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
    Effect.map(ProviderInstanceRegistry.ProviderInstanceRegistry, (empty) =>
      ProviderInstanceRegistry.ProviderInstanceRegistry.of({
        ...empty,
        listInstances: Effect.succeed(instances),
        getInstance: (id) =>
          Effect.succeed(instances.find((instance) => instance.instanceId === id)),
      }),
    ),
  ).pipe(Layer.provide(ProviderInstanceRegistry.layerEmpty));

const layerEmptySourceControlRegistry = Layer.effect(
  SourceControlProviderRegistry.SourceControlProviderRegistry,
  SourceControlProviderRegistry.makeWithProviders([]),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer)),
      TestSourceControlHost.layer(),
      ServerConfig.layerTest(process.cwd(), { prefix: "t3code-text-generation-test-" }),
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const PREFLIGHT_PRIMARY_STATES = [
  "ready",
  "pending",
  "exhausted",
  "not installed",
  "disabled",
  "disabled, thread default model cannot generate text",
  "disabled, fallback disabled for project",
] as const;

it.effect.each(PREFLIGHT_PRIMARY_STATES)("text generation preflight: %s", (primaryState) =>
  Effect.gen(function* () {
    const primary = ProviderInstanceId.make("codex");
    const fallback = ProviderInstanceId.make("claude_work");
    const projectId = ProjectId.make("project-a");
    const selection = {
      instanceId: primary,
      model: "chat-model",
      options: [{ id: "effort", value: "high" }],
    };
    const threadDefault = {
      instanceId: fallback,
      model: "z-ai/glm-5.3-flash",
      options: [{ id: "thinking", value: false }],
    };
    const calls: ModelSelection[] = [];
    const instances: ProviderInstance[] = [primary, fallback].map((instanceId) => {
      const driver = ProviderDriverKind.make(instanceId === primary ? "codex" : "claudeAgent");
      const snapshot: ServerProvider = {
        instanceId,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
        ...(primaryState === "pending" && instanceId === primary
          ? { installed: false, status: "warning", auth: { status: "unknown" } }
          : {}),
        ...(primaryState === "not installed" && instanceId === primary
          ? { installed: false, status: "error", auth: { status: "unknown" } }
          : {}),
        ...(primaryState === "disabled, thread default model cannot generate text" &&
        instanceId === fallback
          ? {
              models: [
                {
                  slug: threadDefault.model,
                  name: threadDefault.model,
                  isCustom: true,
                  supportsTextGeneration: false,
                  capabilities: null,
                },
              ],
            }
          : {}),
        ...(primaryState.startsWith("disabled") && instanceId === primary
          ? { enabled: false, status: "disabled" }
          : {}),
        ...(primaryState === "exhausted" && instanceId === primary
          ? {
              usageLimits: {
                checkedAt: "1970-01-01T00:00:00Z",
                windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 100 }],
              },
            }
          : {}),
      };
      return {
        instanceId,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: instanceId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(snapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(instanceId, driver),
        textGeneration: makeRecordingTextGeneration(
          calls,
          JSON.stringify({ title: "Generated title" }),
        ),
      };
    });
    const settingsLayer = ServerSettings.layerTest({
      providerInstances: {
        [fallback]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          config: { customModels: [threadDefault.model] },
        },
      },
      defaultModelSelection: threadDefault,
      ...(primaryState === "disabled, fallback disabled for project"
        ? {
            projectSettingsOverrides: {
              [projectId]: { providerInstances: { [fallback]: { enabled: false } } },
            },
          }
        : {}),
    });
    const service = yield* TextGeneration.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          layerProviderInstanceRegistry(instances),
          TextGenerators.layer.pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("unexpected http request")),
              ),
            ),
            Layer.provide(NodeServices.layer),
            Layer.provide(NodeCrypto.layer),
          ),
          layerEmptySourceControlRegistry,
          ProviderInstallationGate.layer,
        ).pipe(Layer.provideMerge(settingsLayer)),
      ),
    );
    const generated = yield* service
      .generateThreadTitle({
        cwd: "/tmp",
        message: "hello",
        linkedContext: "",
        modelSelection:
          primaryState === "disabled, thread default model cannot generate text"
            ? threadDefault
            : selection,
        projectId,
      })
      .pipe(Effect.exit);
    if (primaryState === "disabled, fallback disabled for project") {
      expect(Exit.isFailure(generated)).toBe(true);
      expect(calls).toEqual([]);
      return;
    }
    expect(generated).toEqual(Exit.succeed({ title: "Generated title" }));
    expect(calls).toEqual([
      primaryState === "ready" || primaryState === "pending"
        ? selection
        : primaryState === "disabled, thread default model cannot generate text"
          ? {
              instanceId: fallback,
              model:
                DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[ProviderDriverKind.make("claudeAgent")],
            }
          : threadDefault,
    ]);
  }),
);

it.effect.each(["openrouter", "opencode"] as const)(
  "a review guide aimed at %s falls back to an agent that can read the checkout",
  (writer) =>
    Effect.gen(function* () {
      const claude = ProviderInstanceId.make("claudeAgent");
      const driver = ProviderDriverKind.make("claudeAgent");
      const calls: ModelSelection[] = [];
      const claudeSnapshot: ServerProvider = {
        instanceId: claude,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
      };
      const instance = {
        instanceId: claude,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: claude },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(claudeSnapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(claude, driver),
        investigatesCheckout: true,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] })),
      } satisfies ProviderInstance;
      const writerId = ProviderInstanceId.make(writer);
      const openCodeDriver = ProviderDriverKind.make("opencode");
      const openCode = {
        ...instance,
        instanceId: writerId,
        driverKind: openCodeDriver,
        continuationIdentity: { driverKind: openCodeDriver, continuationKey: writerId },
        snapshot: makeStaticSnapshot({
          ...claudeSnapshot,
          instanceId: writerId,
          driver: openCodeDriver,
          supportsTextGeneration: true,
        }),
        orchestrationAdapter: makeTestOrchestrationAdapter(writerId, openCodeDriver),
        investigatesCheckout: false,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] }), {
          investigatesCheckout: false,
        }),
      } satisfies ProviderInstance;
      const serviceWith = (instances: ReadonlyArray<ProviderInstance>) =>
        TextGeneration.make.pipe(
          Effect.provide(
            Layer.mergeAll(
              layerProviderInstanceRegistry(instances),
              TextGenerators.layer.pipe(
                Layer.provide(
                  Layer.succeed(
                    HttpClient.HttpClient,
                    HttpClient.make(() => Effect.die("a text generator cannot investigate")),
                  ),
                ),
                Layer.provide(NodeServices.layer),
                Layer.provide(NodeCrypto.layer),
              ),
              layerEmptySourceControlRegistry,
              ProviderInstallationGate.layer,
            ).pipe(
              Layer.provideMerge(
                ServerSettings.layerTest({
                  textGenerators: {
                    [ProviderInstanceId.make("openrouter")]: {
                      kind: "openaiCompatible",
                      baseUrl: "https://openrouter.test/v1",
                      apiKey: "test-key",
                      enabled: true,
                    },
                  },
                }),
              ),
            ),
          ),
        );
      const input = {
        cwd: "/tmp",
        projectCwd: "/tmp",
        number: 1,
        title: "Change",
        description: "",
        baseBranch: "main",
        baseCommit: "abc",
        settledReview: "",
        modelSelection: { instanceId: writerId, model: "some/model" },
      };
      const writers = writer === "opencode" ? [openCode] : [];
      yield* (yield* serviceWith([...writers, instance])).generateReviewGuide(input);
      expect(calls.map((selection) => selection.instanceId)).toEqual([claude]);

      // With no agent ready, it says what is missing instead of calling the selected writer.
      const failure = yield* Effect.flip((yield* serviceWith(writers)).generateReviewGuide(input));
      expect(failure.detail).toMatch(
        /^Review guides need a coding agent that can read the checkout/,
      );
    }),
);

it.effect("a provider update does not hold a branch name past its timeout", () =>
  Effect.gen(function* () {
    const instanceId = ProviderInstanceId.make("codex");
    const driver = ProviderDriverKind.make("codex");
    const calls: ModelSelection[] = [];
    const instance = {
      instanceId,
      driverKind: driver,
      continuationIdentity: { driverKind: driver, continuationKey: instanceId },
      displayName: undefined,
      enabled: true,
      snapshot: makeStaticSnapshot({
        instanceId,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
      }),
      orchestrationAdapter: makeTestOrchestrationAdapter(instanceId, driver),
      textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ branch: "named" })),
    } satisfies ProviderInstance;
    const gate = ProviderInstallationGate.make({
      isInstalling: () => Effect.succeed(false),
      hold: () => Effect.void,
    });
    const service = yield* TextGeneration.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          layerProviderInstanceRegistry([instance]),
          TextGenerators.layer.pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("unexpected http request")),
              ),
            ),
            Layer.provide(NodeServices.layer),
            Layer.provide(NodeCrypto.layer),
          ),
          layerEmptySourceControlRegistry,
          Layer.succeed(ProviderInstallationGate.ProviderInstallationGate, gate),
        ).pipe(Layer.provideMerge(ServerSettings.layerTest({}))),
      ),
    );
    const installing = yield* Deferred.make<void>();
    const update = yield* gate
      .update(
        [instanceId],
        Deferred.succeed(installing, undefined).pipe(Effect.andThen(Effect.never)),
      )
      .pipe(Effect.forkChild);
    yield* Deferred.await(installing);
    const generate = service.generateBranchName({
      cwd: "/tmp",
      message: "hello",
      modelSelection: { instanceId, model: "chat-model" },
      responseTimeout: "20 seconds",
    });

    const blocked = yield* generate.pipe(Effect.flip, Effect.forkChild);
    yield* TestClock.adjust("20 seconds");
    expect((yield* Fiber.join(blocked)).detail).toBe("Timed out after 20 seconds.");
    expect(calls).toEqual([]);

    yield* Fiber.interrupt(update);
    expect((yield* generate).branch).toContain("named");
  }),
);
