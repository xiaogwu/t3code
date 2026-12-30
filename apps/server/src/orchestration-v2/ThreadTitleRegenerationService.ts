import { graphemePrefix } from "@t3tools/shared/graphemes";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { isAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import { CommandId, type MessageId, type RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { TextGenerationError } from "@t3tools/contracts/git";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerSettingsError } from "@t3tools/contracts/settings";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { finishTitle, planTitle, titleInstructions } from "../textGeneration/TitlePolicy.ts";
import type { OrchestratorV2Error } from "./Orchestrator.ts";
import * as ProjectStore from "./ProjectStore.ts";
import { forkInheritedRunOrdinals, ProjectionStoreThreadNotFoundError } from "./ProjectionStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

import { formatThreadTitleContext } from "@t3tools/provider-core/server/threadTitleContext";
import { timeoutResponse } from "@t3tools/provider-core/server/textGenerationOperations";

export class ThreadTitleRegenerationService extends Context.Service<
  ThreadTitleRegenerationService,
  {
    /**
     * `initial` and `regenerate` complete the in-flight marker `requestId` armed.
     * `policy` runs after each run, never arms a marker, and re-titles after the first run,
     * every `refreshEveryTurns`th run, or once the title stops matching its rule.
     */
    readonly execute: (input: {
      readonly threadId: ThreadId;
      readonly requestId: CommandId;
      readonly kind:
        | { readonly type: "initial"; readonly messageId: MessageId }
        | { readonly type: "regenerate" }
        | { readonly type: "policy"; readonly runOrdinal: number };
    }) => Effect.Effect<
      void,
      | OrchestratorV2Error
      | ProjectStore.ProjectStoreV2Error
      | ServerSettingsError
      | ThreadManagementService.ThreadManagementProviderInstanceDisabledError
    >;
  }
>()("t3/orchestration-v2/ThreadTitleRegenerationService") {}

type Outcome =
  | { readonly status: "renamed"; readonly title: string }
  | { readonly status: "unchanged" }
  | { readonly status: "failed"; readonly message: string };

const MAX_FAILURE_MESSAGE_LENGTH = 300;
// Bounds all initial-title attempts; runners otherwise wait minutes each, keeping the shimmer on.
const INITIAL_TITLE_TIMEOUT = "45 seconds";
const isTextGenerationError = Schema.is(TextGenerationError);
const isProjectionStoreThreadNotFoundError = Schema.is(ProjectionStoreThreadNotFoundError);
// An auth, permission or quota refusal fails the same way on every attempt.
const PROVIDER_REFUSAL = /\b(?:40[13]|forbidden|unauthori[sz]ed|quota|usage limit)\b/iu;

const isRetryableFailure = (error: unknown) =>
  !(isTextGenerationError(error) && PROVIDER_REFUSAL.test(error.detail));

function failureMessage(cause: Cause.Cause<unknown>): string {
  const error = Cause.squash(cause);
  const output = isTextGenerationError(error) ? error.detail.trimEnd() : "";
  if (output.length === 0) return "Title generation failed.";
  const detail = output.slice(output.lastIndexOf("\n") + 1).trimStart();
  if (detail.length <= MAX_FAILURE_MESSAGE_LENGTH) return detail;
  return `${graphemePrefix(detail, MAX_FAILURE_MESSAGE_LENGTH - 1)}…`;
}

const MAX_REFERENCE_SCAN_LENGTH = 8_000;
const MAX_REFERENCED_THREADS = 5;
const MIN_THREAD_ID_LENGTH = 32;

/** Ids the message may name threads by: its thread chips, then id-like words, which links end in. */
function referencedThreadIdCandidates(
  message: OrchestrationV2ConversationMessage,
): ReadonlyArray<ThreadId> {
  const ids = new Set<ThreadId>();
  for (const record of message.context?.records ?? []) {
    if (record.kind === "thread" && "threadId" in record) ids.add(record.threadId);
  }
  for (const [word] of message.text
    .slice(0, MAX_REFERENCE_SCAN_LENGTH)
    .matchAll(/\w+(?:[:%-]+\w+)*/g)) {
    if (word.length < MIN_THREAD_ID_LENGTH) continue;
    ids.add(ThreadId.make(word));
    // Hosted links escape the colons some ids hold.
    ids.add(ThreadId.make(word.replace(/%3A/gi, ":")));
  }
  ids.delete(message.threadId);
  return [...ids];
}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;

  type ExecuteResult =
    | Outcome
    | { readonly status: "stale" }
    | {
        readonly status: "policy";
        readonly expectedTitle: string;
        readonly title: string;
        readonly preserveManualTitle: boolean;
      };

  const complete = (input: {
    readonly threadId: ThreadId;
    readonly requestId: CommandId;
    readonly kind: { readonly type: "initial" | "regenerate" };
    readonly outcome: Outcome;
  }) =>
    threads
      .dispatch({
        type: "thread.title.regeneration.complete",
        commandId: CommandId.make(`${input.requestId}:title-complete`),
        threadId: input.threadId,
        requestId: input.requestId,
        ...(input.outcome.status === "renamed" ? { title: input.outcome.title } : {}),
        ...(input.kind.type === "regenerate"
          ? {
              outcome: {
                status: input.outcome.status,
                ...(input.outcome.status === "failed" ? { message: input.outcome.message } : {}),
              },
            }
          : {}),
      })
      .pipe(Effect.asVoid);

  const messagesThroughRun = Effect.fn("ThreadTitleRegenerationService.messagesThroughRun")(
    function* (threadId: ThreadId, runId: RunId, forkCreatedAt: DateTime.Utc) {
      const source = yield* threads.getThreadRecords(threadId, ["messages", "runs"], {
        messageRoles: ["user", "assistant"],
      });
      const ordinals = forkInheritedRunOrdinals(source.runs, forkCreatedAt);
      const forkOrdinal = ordinals.get(runId);
      if (forkOrdinal === undefined) return undefined;
      const messages = source.messages.filter((message) => {
        if (message.streaming) return false;
        if (message.runId === null) return source.thread.historyOrigin === "v1_import";
        return (ordinals.get(message.runId) ?? Infinity) <= forkOrdinal;
      });
      return { thread: source.thread, messages };
    },
  );

  // A fork starts with no messages of its own, so its subject lives in the history it inherited.
  const forkSource = Effect.fn("ThreadTitleRegenerationService.forkSource")(function* (
    thread: OrchestrationV2AppThread,
  ) {
    let title: string | undefined;
    const history: Array<ReadonlyArray<OrchestrationV2ConversationMessage>> = [];
    const seen = new Set([thread.id]);
    let current = thread;
    while (
      current.forkedFrom?.type === "run" &&
      current.lineage.sideChat !== true &&
      !seen.has(current.forkedFrom.threadId)
    ) {
      const { threadId, runId } = current.forkedFrom;
      seen.add(threadId);
      const source = yield* messagesThroughRun(threadId, runId, current.createdAt);
      if (source === undefined) break;
      history.push(source.messages);
      title ??= source.thread.title;
      current = source.thread;
    }
    const context = formatThreadTitleContext(history.reverse().flat());
    return title === undefined || context.message.length === 0
      ? undefined
      : { title, history: context.message };
  });

  // Forks keep the policy; side chats, workflow steps and delegated runs keep their own titles.
  const isPrimaryPolicyThread = (thread: OrchestrationV2AppThread) =>
    thread.lineage.sideChat !== true &&
    thread.lineage.workflowStep !== true &&
    thread.delegatedFrom === undefined;

  const isManualThreadTitle = (thread: OrchestrationV2AppThread) =>
    thread.titleProvenance === "manual" || thread.titleRenamed === true;

  const referencedThreadTitles = Effect.fn("ThreadTitleRegenerationService.referencedThreadTitles")(
    function* (message: OrchestrationV2ConversationMessage) {
      const ids = referencedThreadIdCandidates(message);
      if (ids.length === 0) return [];
      const titles = yield* threads.getThreadTitles(ids);
      return ids.flatMap((id) => titles[id] ?? []).slice(0, MAX_REFERENCED_THREADS);
    },
  );

  const execute: ThreadTitleRegenerationService["Service"]["execute"] = Effect.fn(
    "ThreadTitleRegenerationService.execute",
  )(function* (input) {
    const kind = input.kind;
    // The policy never reports outcomes: anything short of a new title is a no-op.
    const settle = (outcome: Outcome): ExecuteResult =>
      kind.type === "policy" ? { status: "stale" as const } : outcome;
    const rawSettings = yield* serverSettings.getSettings;
    if (kind.type === "policy" && !rawSettings.titlePolicy.enabled) {
      return;
    }
    const outerRetryTimes =
      kind.type === "initial" && rawSettings.textGenerationFallbackModelSelections.length === 0
        ? 2
        : 0;
    const outcome: ExecuteResult = yield* Effect.gen(function* () {
      const latestRawSettings = yield* serverSettings.getSettings;
      if (kind.type === "policy" && !latestRawSettings.titlePolicy.enabled) {
        return { status: "stale" as const };
      }

      const headerProjection =
        kind.type === "policy" ? yield* threads.getThreadRecords(input.threadId, []) : undefined;
      if (headerProjection !== undefined && kind.type === "policy") {
        const headerThread = headerProjection.thread;
        if (
          headerThread.titleRegeneration != null ||
          headerThread.archivedAt !== null ||
          !isPrimaryPolicyThread(headerThread)
        ) {
          return { status: "stale" as const };
        }
        const headerPolicy = resolveProjectSettings(latestRawSettings, headerThread.projectId)
          .settings.titlePolicy;
        if (
          !headerPolicy.enabled ||
          (headerPolicy.defaults.preserveManualTitles && isManualThreadTitle(headerThread))
        ) {
          return { status: "stale" as const };
        }
      }

      const policyDue =
        kind.type === "policy" && headerProjection !== undefined
          ? kind.runOrdinal === 1 ||
            kind.runOrdinal %
              resolveProjectSettings(latestRawSettings, headerProjection.thread.projectId).settings
                .titlePolicy.defaults.refreshEveryTurns ===
              0
          : false;

      const projection = yield* threads.getThreadRecords(
        input.threadId,
        ["messages"],
        kind.type === "initial"
          ? { messageIds: [kind.messageId] }
          : kind.type === "policy" && !policyDue
            ? { messageRoles: ["user"] }
            : { messageRoles: ["user", "assistant"] },
      );
      const thread = projection.thread;
      // The policy never races a requested title: that one lands on its own.
      if (
        kind.type === "policy"
          ? thread.titleRegeneration != null ||
            thread.archivedAt !== null ||
            !isPrimaryPolicyThread(thread)
          : thread.titleRegeneration?.requestId !== input.requestId
      ) {
        return { status: "stale" as const };
      }

      const settings = resolveProjectSettings(latestRawSettings, thread.projectId).settings;
      const policy = settings.titlePolicy;
      if (
        kind.type === "policy" &&
        (!policy.enabled || (policy.defaults.preserveManualTitles && isManualThreadTitle(thread)))
      ) {
        return { status: "stale" as const };
      }

      let context: {
        readonly message: string;
        readonly attachments: ReadonlyArray<ChatAttachment>;
      };
      // What the policy's rules match against: always a USER:/ASSISTANT: transcript.
      let policyContext: string;
      let referencedTitles: ReadonlyArray<string> = [];
      if (kind.type === "initial") {
        const messageId = kind.messageId;
        const message = projection.messages.find(
          (candidate) => candidate.id === messageId && !candidate.streaming,
        );
        context =
          message === undefined
            ? { message: "", attachments: [] }
            : {
                message: isAttachmentOnlyBootstrapPrompt(message.text) ? "" : message.text,
                attachments: message.attachments,
              };
        policyContext = `USER:\n${context.message.slice(0, 32_768)}`;
        if (message !== undefined) referencedTitles = yield* referencedThreadTitles(message);
      } else {
        context = formatThreadTitleContext(
          projection.messages.filter((message) => !message.streaming),
        );
        policyContext = context.message;
      }

      const currentTitle = thread.title.trim();
      // Stack members are sibling PRs, not this thread's own work.
      const linkedPullRequestUrls = [
        ...(thread.linkedPullRequest ? [thread.linkedPullRequest.url] : []),
        ...(thread.pullRequests ?? [])
          .filter((link) => link.source !== "stack" && link.source !== "stack-dismissed")
          .map((link) => link.url),
      ];
      const plan = planTitle(
        policy,
        policyContext,
        DateTime.toEpochMillis(thread.createdAt),
        linkedPullRequestUrls,
      );
      if (kind.type === "policy") {
        const due =
          kind.runOrdinal === 1 || kind.runOrdinal % policy.defaults.refreshEveryTurns === 0;
        const titleMissesRule =
          plan.type === "template"
            ? plan.title !== currentTitle
            : plan.prefix !== null && !currentTitle.startsWith(plan.prefix);
        if (!due && !titleMissesRule) return { status: "stale" as const };
        // Non-due rule misses loaded only user messages; fetch assistant turns before generating.
        if (!due && plan.type === "generate") {
          const fullProjection = yield* threads.getThreadRecords(input.threadId, ["messages"], {
            messageRoles: ["user", "assistant"],
          });
          context = formatThreadTitleContext(
            fullProjection.messages.filter((message) => !message.streaming),
          );
        }
      }

      const project = yield* projects.get(thread.projectId);
      if (Option.isNone(project)) {
        return settle({
          status: "failed" as const,
          message: "This thread's project no longer exists.",
        });
      }

      let title: string;
      if (plan.type === "template") {
        title = plan.title;
      } else {
        // A deleted source should not cost the fork its title.
        const inherited = yield* forkSource(thread).pipe(
          Effect.catchTags({
            OrchestratorProjectionError: (error) =>
              isProjectionStoreThreadNotFoundError(error.cause)
                ? Effect.undefined
                : Effect.fail(error),
          }),
        );
        if (
          context.message.length === 0 &&
          context.attachments.length === 0 &&
          inherited === undefined
        ) {
          return settle({
            status: "failed" as const,
            message: "This thread has no messages to title yet.",
          });
        }
        // Storage cleanup removes worktrees but keeps the path; CLIs cannot spawn in a missing cwd.
        const worktreePath = thread.worktreePath;
        const worktreeExists =
          worktreePath !== null &&
          (yield* fileSystem.exists(worktreePath).pipe(Effect.orElseSucceed(() => false)));
        const result = yield* textGeneration.generateThreadTitle({
          cwd: worktreeExists ? worktreePath : project.value.workspaceRoot,
          message: context.message,
          projectTitle: project.value.title,
          attachments: context.attachments,
          ...(kind.type === "initial" ? {} : { previousTitle: thread.title }),
          ...(inherited === undefined ? {} : { forkSource: inherited }),
          ...(referencedTitles.length === 0 ? {} : { referencedThreadTitles: referencedTitles }),
          instructions: titleInstructions(settings.threadTitleInstructions, plan.instructions),
          ...(plan.prefix !== null ? { hasPolicyPrefix: true } : {}),
          modelSelection: settings.textGenerationModelSelection,
          fallbackModelSelections: settings.textGenerationFallbackModelSelections,
          projectId: thread.projectId,
        });
        if (result.declined) {
          return settle({
            status: "failed" as const,
            message: "The model declined to write a title for this thread.",
          });
        }
        const generated = result.title.trim();
        if (generated === "New thread") {
          return settle({ status: "unchanged" as const });
        }
        title = finishTitle(plan, generated);
      }
      if (kind.type !== "initial" && title === currentTitle) {
        return settle({ status: "unchanged" as const });
      }
      return kind.type === "policy"
        ? {
            status: "policy" as const,
            expectedTitle: thread.title,
            title,
            preserveManualTitle: policy.defaults.preserveManualTitles,
          }
        : { status: "renamed" as const, title };
    }).pipe(
      Effect.retry({
        times: outerRetryTimes,
        schedule: Schedule.exponential("2 seconds"),
        while: isRetryableFailure,
      }),
      timeoutResponse({
        operation: "generateThreadTitle",
        responseTimeout: input.kind.type === "initial" ? INITIAL_TITLE_TIMEOUT : undefined,
      }),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("Thread title generation failed", {
              threadId: input.threadId,
              requestId: input.requestId,
              cause,
            }).pipe(
              Effect.as(settle({ status: "failed" as const, message: failureMessage(cause) })),
            ),
      ),
    );

    switch (outcome.status) {
      case "stale":
        return;
      case "policy":
        yield* threads.dispatch({
          type: "thread.title.policy.apply",
          commandId: CommandId.make(`${input.requestId}:title-policy`),
          threadId: input.threadId,
          expectedTitle: outcome.expectedTitle,
          title: outcome.title,
          preserveManualTitle: outcome.preserveManualTitle,
        });
        return;
      default:
        if (kind.type === "policy") return;
        yield* complete({ threadId: input.threadId, requestId: input.requestId, kind, outcome });
        return;
    }
  });

  return ThreadTitleRegenerationService.of({ execute });
});

export const layer = Layer.effect(ThreadTitleRegenerationService, make);
