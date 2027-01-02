import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationEntries, runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layer({ filename: ":memory:" })));

// The fork renumbers every upstream migration past its own ids. Live fork
// databases have recorded these exact ids, so moving one silently skips it.
layer("062_OrchestrationV2", (it) => {
  it.effect("keeps released migrations contiguous", () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        migrationEntries.map(([id]) => id),
        Array.from({ length: 200 }, (_, index) => index + 1),
      );
    }),
  );

  it.effect("upgrades fork schema 61 through the latest migrations", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 61 });

      const executed = yield* runMigrations();
      assert.deepStrictEqual(executed, [
        [62, "OrchestrationV2"],
        [63, "RemoveRedundantProjectionIndexes"],
        [64, "ScheduledTaskWebhooks"],
        [65, "WebhookRelayDeliveries"],
        [66, "McpAppModelContext"],
        [67, "ThreadSnapshotWindowIndexes"],
        [68, "PullRequestReviewGuides"],
        [69, "ThreadFailureLookupIndex"],
        [70, "DropUnusedV1Projections"],
        [71, "CanonicalizeThreadPullRequestLinks"],
        [72, "CodexUsageNativeTurnIndex"],
        [73, "RepairClientSettlementTimestamps"],
        [74, "WebhookDedupe"],
        [75, "ShellStopRequestIndex"],
        [76, "ThreadMessageSearch"],
        [77, "PeerLinks"],
        [78, "PeerLinkFence"],
        [79, "WaitingLinkRequestIndex"],
        [80, "ActiveTurnItemIndexes"],
        [81, "ExcludeAttachmentPlaceholdersFromSearch"],
        [82, "SubagentDeliveryState"],
        [83, "ProjectionProjectsPinArchive"],
        [84, "RepairBooleanSettledOverride"],
        [85, "DropOrchestrationEventCorrelationIndex"],
        [86, "DelegatedRecoveryIndexes"],
        [87, "ScheduledTaskThreadMode"],
        [88, "ProjectionMessageSearchText"],
        [89, "TurnItemConversationIndex"],
        [90, "CommandReadIndexes"],
        [91, "LastExecutedRunIndex"],
        [92, "TurnItemCounts"],
        [93, "QueuedTurnInputIndex"],
        [94, "ProjectionProjectsCustomTitle"],
        [95, "TurnItemTypeStatusIndex"],
        [96, "ShellThreadReadIndexes"],
        [97, "AuthConnectDevices"],
        [98, "AuthConnectDeniedRequests"],
        [99, "QueuedTurnInputIndexJsonValid"],
        [100, "ProviderTurnAttemptIndex"],
        [101, "TurnItemMessageOrdinalIndex"],
        [102, "TurnItemInlineWorkOutput"],
        [103, "RepairStaleTitleRegeneration"],
        [104, "IssueTrackerBindings"],
        [105, "ActiveShellIndexIndexes"],
        [106, "BackgroundRecoveryIndexes"],
        [107, "TurnStartReadIndexes"],
        [108, "DelegatedTaskReadIndexes"],
        [109, "ThreadItemCounts"],
        [110, "IssueTrackerAdditionalScopes"],
        [111, "ProjectionProjectsTrackedFolders"],
        [112, "TaskFolders"],
        [113, "WorktreePathKeyIndex"],
        [114, "DeferredSlashCommandIndex"],
        [115, "AgentFeedback"],
        [116, "IssueTrackerAccounts"],
        [117, "Workflows"],
        [118, "SupersededRunAttemptIndex"],
        [119, "LayoutCommandApprovals"],
        [120, "WorkflowSkippedRuns"],
        [121, "WorkflowRunIndexes"],
        [122, "WorkflowRunTags"],
        [123, "ForkHistoryMembership"],
        [124, "WorkflowMailSender"],
        [125, "WorkflowPools"],
        [126, "WorkflowRunSubject"],
        [127, "PeerLinkReachabilityErrors"],
        [128, "AgentFeedbackErrorCode"],
        [129, "WorkflowOpenedRunReceipts"],
        [130, "WorkflowRunTagIndex"],
        [131, "PullRequestThreadIndex"],
        [132, "WorkflowRunReferenceLookup"],
        [133, "ScheduledTaskPendingOutcome"],
        [134, "ScheduledRunPromptIndex"],
        [135, "RunRestartContinuationIndex"],
        [136, "PendingSettleScripts"],
        [137, "CleanMessageSearchIndex"],
        [138, "WorkflowRunResultPreviews"],
        [139, "DropCommandReceiptSequenceIndex"],
        [140, "StripStoredToolOutputImageBytes"],
        [141, "RefreshLinkLabelSearchText"],
        [142, "ScheduledTaskGateScript"],
        [143, "DropUnusedNodeAndTurnItemIndexes"],
        [144, "EffectClaimIndex"],
        [145, "ActiveShellIndexDelegatedFrom"],
        [146, "TurnItemFoldPlanningIndexes"],
        [147, "LimitRecoveryWakeIndex"],
        [148, "PendingHandoffIndex"],
        [149, "ThreadWorktreeLookupIndex"],
        [150, "IssueThreadIndex"],
        [151, "ScheduledTaskSendMode"],
        [152, "SubagentResultTransferIndex"],
        [153, "EffectOutboxPruneIndex"],
        [154, "WorkflowStepThreadIndex"],
        [155, "HomeWidgets"],
        [156, "HomeWidgetInlineWorkOutput"],
        [157, "ActiveThreadGroupIndex"],
        [158, "WebhookTaskDueIndex"],
        [159, "GuestShareLookupIndex"],
        [160, "RunUpdatedEventIndex"],
        [161, "WorkflowRunsByWorkflowIndex"],
        [162, "WorkflowExpiryIndexes"],
        [163, "WorkflowRunningStepIndex"],
        [164, "FreshContextRunIndex"],
        [165, "WorkflowRunsParentWaitIndex"],
        [166, "LiveRunForkIndex"],
        [167, "ProjectSettledThreadsIndex"],
        [168, "TimelineHistoryReadIndexes"],
        [169, "LegacyCommandReceiptsIndex"],
        [170, "ThreadMessageCjkSearch"],
        [171, "ProviderThreadNativeIdIndex"],
        [172, "ProviderTurnUsageIndex"],
        [173, "PendingMergeBackTransferIndex"],
        [174, "RemoteDelegatedTaskIndex"],
        [175, "TurnPlanningIndexes"],
        [176, "LiveWindowReadIndexes"],
        [177, "TaskFolderBaseBranch"],
        [178, "DeletedThreadWorktreeIndex"],
        [179, "PullRequestWatchCandidateIndex"],
        [180, "RemoteResultIndex"],
        [181, "DeletedThreadIndex"],
        [182, "RunProviderInstanceIndex"],
        [183, "WorkflowStepThreadIndexes"],
        [184, "ProviderAutoUpdateReleases"],
        [185, "ScheduledTaskCreatedFrom"],
        [186, "ContextHandoffWindowIndex"],
        [187, "ScopedMessageSearchThreadTriggers"],
        [188, "RefreshEscapeSearchText"],
        [189, "WorkflowStepMessage"],
        [190, "DeletedThreadCleanupClaims"],
        [191, "LatestAuthoredMessageIndex"],
        [192, "FewerEventIndexWrites"],
        [193, "ResumingMessageIndex"],
        [194, "RunningNativeSubagentIndex"],
        [195, "RefreshMultilineInlineCodeSearchText"],
        [196, "SharedSessionSubagentIndexes"],
        [197, "LaunchNotices"],
        [198, "SubagentThreadIndex"],
        [199, "RunInstanceExecutionOrder"],
        [200, "FewerTurnItemIndexes"],
      ]);
      assert.deepStrictEqual(yield* runMigrations(), []);

      const migrations = yield* sql<{
        readonly migration_id: number;
        readonly name: string;
      }>`
        SELECT migration_id, name
        FROM effect_sql_migrations
        WHERE migration_id >= 55 AND migration_id <= 61
        ORDER BY migration_id
      `;
      assert.deepStrictEqual(migrations, [
        { migration_id: 55, name: "ProjectionThreadDelegation" },
        { migration_id: 56, name: "ProjectionThreadsAgentSettle" },
        { migration_id: 57, name: "ProjectionThreadMessageContext" },
        { migration_id: 58, name: "ProjectionThreadsSnoozedTurn" },
        { migration_id: 59, name: "ProjectionThreadTitleState" },
        { migration_id: 60, name: "PullRequestFilesViewed" },
        { migration_id: 61, name: "ProjectionThreadsAutoSettleDisabledAt" },
      ]);
    }),
  );
});
