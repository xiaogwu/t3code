import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Migrator from "effect/sql/Migrator";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Ref from "effect/Ref";
import * as CliError from "effect/cli/CliError";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import {
  DATABASE_MIGRATIONS_FINISHED_MESSAGE,
  DATABASE_MIGRATIONS_STARTED_MESSAGE,
  formatDatabaseMigrationProgress,
} from "@t3tools/shared/databaseMigrationLog";

export const migrationEntries = [
  [1, "OrchestrationEvents", () => import("./Migrations/001_OrchestrationEvents.ts")],
  [
    2,
    "OrchestrationCommandReceipts",
    () => import("./Migrations/002_OrchestrationCommandReceipts.ts"),
  ],
  [3, "CheckpointDiffBlobs", () => import("./Migrations/003_CheckpointDiffBlobs.ts")],
  [4, "ProviderSessionRuntime", () => import("./Migrations/004_ProviderSessionRuntime.ts")],
  [5, "Projections", () => import("./Migrations/005_Projections.ts")],
  [
    6,
    "ProjectionThreadSessionRuntimeModeColumns",
    () => import("./Migrations/006_ProjectionThreadSessionRuntimeModeColumns.ts"),
  ],
  [
    7,
    "ProjectionThreadMessageAttachments",
    () => import("./Migrations/007_ProjectionThreadMessageAttachments.ts"),
  ],
  [
    8,
    "ProjectionThreadActivitySequence",
    () => import("./Migrations/008_ProjectionThreadActivitySequence.ts"),
  ],
  [9, "ProviderSessionRuntimeMode", () => import("./Migrations/009_ProviderSessionRuntimeMode.ts")],
  [
    10,
    "ProjectionThreadsRuntimeMode",
    () => import("./Migrations/010_ProjectionThreadsRuntimeMode.ts"),
  ],
  [
    11,
    "OrchestrationThreadCreatedRuntimeMode",
    () => import("./Migrations/011_OrchestrationThreadCreatedRuntimeMode.ts"),
  ],
  [
    12,
    "ProjectionThreadsInteractionMode",
    () => import("./Migrations/012_ProjectionThreadsInteractionMode.ts"),
  ],
  [
    13,
    "ProjectionThreadProposedPlans",
    () => import("./Migrations/013_ProjectionThreadProposedPlans.ts"),
  ],
  [
    14,
    "ProjectionThreadProposedPlanImplementation",
    () => import("./Migrations/014_ProjectionThreadProposedPlanImplementation.ts"),
  ],
  [
    15,
    "ProjectionTurnsSourceProposedPlan",
    () => import("./Migrations/015_ProjectionTurnsSourceProposedPlan.ts"),
  ],
  [
    16,
    "CanonicalizeModelSelections",
    () => import("./Migrations/016_CanonicalizeModelSelections.ts"),
  ],
  [
    17,
    "ProjectionThreadsArchivedAt",
    () => import("./Migrations/017_ProjectionThreadsArchivedAt.ts"),
  ],
  [
    18,
    "ProjectionThreadsArchivedAtIndex",
    () => import("./Migrations/018_ProjectionThreadsArchivedAtIndex.ts"),
  ],
  [
    19,
    "ProjectionSnapshotLookupIndexes",
    () => import("./Migrations/019_ProjectionSnapshotLookupIndexes.ts"),
  ],
  [20, "AuthAccessManagement", () => import("./Migrations/020_AuthAccessManagement.ts")],
  [21, "AuthSessionClientMetadata", () => import("./Migrations/021_AuthSessionClientMetadata.ts")],
  [
    22,
    "AuthSessionLastConnectedAt",
    () => import("./Migrations/022_AuthSessionLastConnectedAt.ts"),
  ],
  [
    23,
    "ProjectionThreadShellSummary",
    () => import("./Migrations/023_ProjectionThreadShellSummary.ts"),
  ],
  [
    24,
    "BackfillProjectionThreadShellSummary",
    () => import("./Migrations/024_BackfillProjectionThreadShellSummary.ts"),
  ],
  [
    25,
    "CleanupInvalidProjectionPendingApprovals",
    () => import("./Migrations/025_CleanupInvalidProjectionPendingApprovals.ts"),
  ],
  [
    26,
    "CanonicalizeModelSelectionOptions",
    () => import("./Migrations/026_CanonicalizeModelSelectionOptions.ts"),
  ],
  [
    27,
    "ProviderSessionRuntimeInstanceId",
    () => import("./Migrations/027_ProviderSessionRuntimeInstanceId.ts"),
  ],
  [
    28,
    "ProjectionThreadSessionInstanceId",
    () => import("./Migrations/028_ProjectionThreadSessionInstanceId.ts"),
  ],
  [
    29,
    "ProjectionThreadDetailOrderingIndexes",
    () => import("./Migrations/029_ProjectionThreadDetailOrderingIndexes.ts"),
  ],
  [
    30,
    "ProjectionThreadShellArchiveIndexes",
    () => import("./Migrations/030_ProjectionThreadShellArchiveIndexes.ts"),
  ],
  [31, "AuthAuthorizationScopes", () => import("./Migrations/031_AuthAuthorizationScopes.ts")],
  [
    32,
    "AuthPairingProofKeyThumbprint",
    () => import("./Migrations/032_AuthPairingProofKeyThumbprint.ts"),
  ],
  [33, "ProjectionThreadsSettled", () => import("./Migrations/033_ProjectionThreadsSettled.ts")],
  [34, "ProjectionThreadsSnoozed", () => import("./Migrations/034_ProjectionThreadsSnoozed.ts")],
  [
    35,
    "ProjectionThreadTitleRegeneration",
    () => import("./Migrations/035_ProjectionThreadTitleRegeneration.ts"),
  ],
  [36, "ProjectionThreadsPinned", () => import("./Migrations/036_ProjectionThreadsPinned.ts")],
  [
    37,
    "ProjectionTurnsKeysetIndex",
    () => import("./Migrations/037_ProjectionTurnsKeysetIndex.ts"),
  ],
  [
    38,
    "ProjectionThreadsPinOrderKey",
    () => import("./Migrations/038_ProjectionThreadsPinOrderKey.ts"),
  ],
  [
    39,
    "ProjectionProjectsDefaultThreadEnvMode",
    () => import("./Migrations/039_ProjectionProjectsDefaultThreadEnvMode.ts"),
  ],
  [
    40,
    "ProjectionProjectFaviconPath",
    () => import("./Migrations/040_ProjectionProjectFaviconPath.ts"),
  ],
  [
    41,
    "AuthSessionClientConnection",
    () => import("./Migrations/041_AuthSessionClientConnection.ts"),
  ],
  [
    42,
    "ProjectionThreadLinkedPullRequest",
    () => import("./Migrations/042_ProjectionThreadLinkedPullRequest.ts"),
  ],
  [
    43,
    "ProjectionThreadsUnsettledAt",
    () => import("./Migrations/043_ProjectionThreadsUnsettledAt.ts"),
  ],
  [
    44,
    "ReconcileForkMigrationCollisions",
    () => import("./Migrations/044_ReconcileForkMigrationCollisions.ts"),
  ],
  [
    45,
    "ProjectionThreadMessageReplies",
    () => import("./Migrations/045_ProjectionThreadMessageReplies.ts"),
  ],
  [
    46,
    "ProjectionThreadsTitlePolicy",
    () => import("./Migrations/046_ProjectionThreadsTitlePolicy.ts"),
  ],
  [
    47,
    "ClearAutomaticProjectModelDefaults",
    () => import("./Migrations/047_ClearAutomaticProjectModelDefaults.ts"),
  ],
  [
    48,
    "ProjectionProjectsAutoPull",
    () => import("./Migrations/048_ProjectionProjectsAutoPull.ts"),
  ],
  [
    49,
    "RepairAutomaticSettlementTimestamps",
    () => import("./Migrations/049_RepairAutomaticSettlementTimestamps.ts"),
  ],
  [50, "ProjectionProjectIcon", () => import("./Migrations/050_ProjectionProjectIcon.ts")],
  [51, "ProjectionThreadBookmarks", () => import("./Migrations/051_ProjectionThreadBookmarks.ts")],
  [
    52,
    "ProjectionThreadBranchPullRequest",
    () => import("./Migrations/052_ProjectionThreadBranchPullRequest.ts"),
  ],
  [
    53,
    "ProjectionThreadsActiveOrderKey",
    () => import("./Migrations/053_ProjectionThreadsActiveOrderKey.ts"),
  ],
  [
    54,
    "ProjectionThreadPullRequests",
    () => import("./Migrations/054_ProjectionThreadPullRequests.ts"),
  ],
  [
    55,
    "ProjectionThreadDelegation",
    () => import("./Migrations/055_ProjectionThreadDelegation.ts"),
  ],
  [
    56,
    "ProjectionThreadsAgentSettle",
    () => import("./Migrations/056_ProjectionThreadsAgentSettle.ts"),
  ],
  [
    57,
    "ProjectionThreadMessageContext",
    () => import("./Migrations/057_ProjectionThreadMessageContext.ts"),
  ],
  [
    58,
    "ProjectionThreadsSnoozedTurn",
    () => import("./Migrations/058_ProjectionThreadsSnoozedTurn.ts"),
  ],
  [
    59,
    "ProjectionThreadTitleState",
    () => import("./Migrations/059_ProjectionThreadTitleState.ts"),
  ],
  [60, "PullRequestFilesViewed", () => import("./Migrations/060_PullRequestFilesViewed.ts")],
  [
    61,
    "ProjectionThreadsAutoSettleDisabledAt",
    () => import("./Migrations/061_ProjectionThreadsAutoSettleDisabledAt.ts"),
  ],
  // Upstream ships these two as 55 and 56. The fork already recorded 55 and 56
  // (delegation, agent settle) on live databases, and the migrator skips any id
  // at or below the highest recorded one, so they land past the fork's range.
  // Preserve this migration's schema. Future V2 schema changes need new migrations.
  [62, "OrchestrationV2", () => import("./Migrations/062_OrchestrationV2.ts")],
  [
    63,
    "RemoveRedundantProjectionIndexes",
    () => import("./Migrations/063_RemoveRedundantProjectionIndexes.ts"),
  ],
  // Upstream ships these as 57-61. Every upstream migration after 56 lands 7 ids
  // later here, because the fork's ledger already holds 57-63.
  [64, "ScheduledTaskWebhooks", () => import("./Migrations/064_ScheduledTaskWebhooks.ts")],
  [65, "WebhookRelayDeliveries", () => import("./Migrations/065_WebhookRelayDeliveries.ts")],
  [66, "McpAppModelContext", () => import("./Migrations/066_McpAppModelContext.ts")],
  [
    67,
    "ThreadSnapshotWindowIndexes",
    () => import("./Migrations/067_ThreadSnapshotWindowIndexes.ts"),
  ],
  [68, "PullRequestReviewGuides", () => import("./Migrations/068_PullRequestReviewGuides.ts")],
  [69, "ThreadFailureLookupIndex", () => import("./Migrations/069_ThreadFailureLookupIndex.ts")],
  // Upstream ships these as 63-66.
  [70, "DropUnusedV1Projections", () => import("./Migrations/070_DropUnusedV1Projections.ts")],
  [
    71,
    "CanonicalizeThreadPullRequestLinks",
    () => import("./Migrations/071_CanonicalizeThreadPullRequestLinks.ts"),
  ],
  [72, "CodexUsageNativeTurnIndex", () => import("./Migrations/072_CodexUsageNativeTurnIndex.ts")],
  [
    73,
    "RepairClientSettlementTimestamps",
    () => import("./Migrations/073_RepairClientSettlementTimestamps.ts"),
  ],
  // Upstream ships this as 67.
  [74, "WebhookDedupe", () => import("./Migrations/074_WebhookDedupe.ts")],
  // Upstream ships this as 68.
  [75, "ShellStopRequestIndex", () => import("./Migrations/075_ShellStopRequestIndex.ts")],
  // Upstream ships this as 69.
  [76, "ThreadMessageSearch", () => import("./Migrations/076_ThreadMessageSearch.ts")],
  // Upstream ships these as 70-72.
  [77, "PeerLinks", () => import("./Migrations/077_PeerLinks.ts")],
  [78, "PeerLinkFence", () => import("./Migrations/078_PeerLinkFence.ts")],
  [79, "WaitingLinkRequestIndex", () => import("./Migrations/079_WaitingLinkRequestIndex.ts")],
  // Upstream ships these as 73-78.
  [80, "ActiveTurnItemIndexes", () => import("./Migrations/080_ActiveTurnItemIndexes.ts")],
  [
    81,
    "ExcludeAttachmentPlaceholdersFromSearch",
    () => import("./Migrations/081_ExcludeAttachmentPlaceholdersFromSearch.ts"),
  ],
  [82, "SubagentDeliveryState", () => import("./Migrations/082_SubagentDeliveryState.ts")],
  [
    83,
    "ProjectionProjectsPinArchive",
    () => import("./Migrations/083_ProjectionProjectsPinArchive.ts"),
  ],
  [
    84,
    "RepairBooleanSettledOverride",
    () => import("./Migrations/084_RepairBooleanSettledOverride.ts"),
  ],
  [
    85,
    "DropOrchestrationEventCorrelationIndex",
    () => import("./Migrations/085_DropOrchestrationEventCorrelationIndex.ts"),
  ],
  // Upstream ships this as 79.
  [86, "DelegatedRecoveryIndexes", () => import("./Migrations/086_DelegatedRecoveryIndexes.ts")],
  // Upstream ships this as 80.
  [87, "ScheduledTaskThreadMode", () => import("./Migrations/087_ScheduledTaskThreadMode.ts")],
  // Upstream ships this as 81.
  [
    88,
    "ProjectionMessageSearchText",
    () => import("./Migrations/088_ProjectionMessageSearchText.ts"),
  ],
  // Upstream ships this as 82.
  [89, "TurnItemConversationIndex", () => import("./Migrations/089_TurnItemConversationIndex.ts")],
  // Upstream ships these as 83-89.
  [90, "CommandReadIndexes", () => import("./Migrations/090_CommandReadIndexes.ts")],
  [91, "LastExecutedRunIndex", () => import("./Migrations/091_LastExecutedRunIndex.ts")],
  [92, "TurnItemCounts", () => import("./Migrations/092_TurnItemCounts.ts")],
  [93, "QueuedTurnInputIndex", () => import("./Migrations/093_QueuedTurnInputIndex.ts")],
  [
    94,
    "ProjectionProjectsCustomTitle",
    () => import("./Migrations/094_ProjectionProjectsCustomTitle.ts"),
  ],
  [95, "TurnItemTypeStatusIndex", () => import("./Migrations/095_TurnItemTypeStatusIndex.ts")],
  [96, "ShellThreadReadIndexes", () => import("./Migrations/096_ShellThreadReadIndexes.ts")],
  // Upstream ships these as 90-96.
  [97, "AuthConnectDevices", () => import("./Migrations/097_AuthConnectDevices.ts")],
  [98, "AuthConnectDeniedRequests", () => import("./Migrations/098_AuthConnectDeniedRequests.ts")],
  [
    99,
    "QueuedTurnInputIndexJsonValid",
    () => import("./Migrations/099_QueuedTurnInputIndexJsonValid.ts"),
  ],
  [100, "ProviderTurnAttemptIndex", () => import("./Migrations/100_ProviderTurnAttemptIndex.ts")],
  [
    101,
    "TurnItemMessageOrdinalIndex",
    () => import("./Migrations/101_TurnItemMessageOrdinalIndex.ts"),
  ],
  [102, "TurnItemInlineWorkOutput", () => import("./Migrations/102_TurnItemInlineWorkOutput.ts")],
  [
    103,
    "RepairStaleTitleRegeneration",
    () => import("./Migrations/103_RepairStaleTitleRegeneration.ts"),
  ],
  // Upstream ships these as 97-98.
  [104, "IssueTrackerBindings", () => import("./Migrations/104_IssueTrackerBindings.ts")],
  [105, "ActiveShellIndexIndexes", () => import("./Migrations/105_ActiveShellIndexIndexes.ts")],
  // Upstream ships these as 99-100.
  [106, "BackgroundRecoveryIndexes", () => import("./Migrations/106_BackgroundRecoveryIndexes.ts")],
  [107, "TurnStartReadIndexes", () => import("./Migrations/107_TurnStartReadIndexes.ts")],
  // Upstream ships these as 101-102.
  [108, "DelegatedTaskReadIndexes", () => import("./Migrations/108_DelegatedTaskReadIndexes.ts")],
  [109, "ThreadItemCounts", () => import("./Migrations/109_ThreadItemCounts.ts")],
  // Upstream ships these as 103-120.
  [
    110,
    "IssueTrackerAdditionalScopes",
    () => import("./Migrations/110_IssueTrackerAdditionalScopes.ts"),
  ],
  [
    111,
    "ProjectionProjectsTrackedFolders",
    () => import("./Migrations/111_ProjectionProjectsTrackedFolders.ts"),
  ],
  [112, "TaskFolders", () => import("./Migrations/112_TaskFolders.ts")],
  [113, "WorktreePathKeyIndex", () => import("./Migrations/113_WorktreePathKeyIndex.ts")],
  [114, "DeferredSlashCommandIndex", () => import("./Migrations/114_DeferredSlashCommandIndex.ts")],
  [115, "AgentFeedback", () => import("./Migrations/115_AgentFeedback.ts")],
  [116, "IssueTrackerAccounts", () => import("./Migrations/116_IssueTrackerAccounts.ts")],
  [117, "Workflows", () => import("./Migrations/117_Workflows.ts")],
  [118, "SupersededRunAttemptIndex", () => import("./Migrations/118_SupersededRunAttemptIndex.ts")],
  [119, "LayoutCommandApprovals", () => import("./Migrations/119_LayoutCommandApprovals.ts")],
  [120, "WorkflowSkippedRuns", () => import("./Migrations/120_WorkflowSkippedRuns.ts")],
  [121, "WorkflowRunIndexes", () => import("./Migrations/121_WorkflowRunIndexes.ts")],
  [122, "WorkflowRunTags", () => import("./Migrations/122_WorkflowRunTags.ts")],
  [123, "ForkHistoryMembership", () => import("./Migrations/123_ForkHistoryMembership.ts")],
  [124, "WorkflowMailSender", () => import("./Migrations/124_WorkflowMailSender.ts")],
  [125, "WorkflowPools", () => import("./Migrations/125_WorkflowPools.ts")],
  [126, "WorkflowRunSubject", () => import("./Migrations/126_WorkflowRunSubject.ts")],
  [
    127,
    "PeerLinkReachabilityErrors",
    () => import("./Migrations/127_PeerLinkReachabilityErrors.ts"),
  ],
  // Upstream ships this as 121.
  [128, "AgentFeedbackErrorCode", () => import("./Migrations/128_AgentFeedbackErrorCode.ts")],
  // Upstream ships these as 122-133.
  [129, "WorkflowOpenedRunReceipts", () => import("./Migrations/129_WorkflowOpenedRunReceipts.ts")],
  [130, "WorkflowRunTagIndex", () => import("./Migrations/130_WorkflowRunTagIndex.ts")],
  [131, "PullRequestThreadIndex", () => import("./Migrations/131_PullRequestThreadIndex.ts")],
  [
    132,
    "WorkflowRunReferenceLookup",
    () => import("./Migrations/132_WorkflowRunReferenceLookup.ts"),
  ],
  [
    133,
    "ScheduledTaskPendingOutcome",
    () => import("./Migrations/133_ScheduledTaskPendingOutcome.ts"),
  ],
  [134, "ScheduledRunPromptIndex", () => import("./Migrations/134_ScheduledRunPromptIndex.ts")],
  [
    135,
    "RunRestartContinuationIndex",
    () => import("./Migrations/135_RunRestartContinuationIndex.ts"),
  ],
  [136, "PendingSettleScripts", () => import("./Migrations/136_PendingSettleScripts.ts")],
  [137, "CleanMessageSearchIndex", () => import("./Migrations/137_CleanMessageSearchIndex.ts")],
  [138, "WorkflowRunResultPreviews", () => import("./Migrations/138_WorkflowRunResultPreviews.ts")],
  [
    139,
    "DropCommandReceiptSequenceIndex",
    () => import("./Migrations/139_DropCommandReceiptSequenceIndex.ts"),
  ],
  [
    140,
    "StripStoredToolOutputImageBytes",
    () => import("./Migrations/140_StripStoredToolOutputImageBytes.ts"),
  ],
  // Upstream ships these as 134-161.
  [
    141,
    "RefreshLinkLabelSearchText",
    () => import("./Migrations/141_RefreshLinkLabelSearchText.ts"),
  ],
  [142, "ScheduledTaskGateScript", () => import("./Migrations/142_ScheduledTaskGateScript.ts")],
  [
    143,
    "DropUnusedNodeAndTurnItemIndexes",
    () => import("./Migrations/143_DropUnusedNodeAndTurnItemIndexes.ts"),
  ],
  [144, "EffectClaimIndex", () => import("./Migrations/144_EffectClaimIndex.ts")],
  [
    145,
    "ActiveShellIndexDelegatedFrom",
    () => import("./Migrations/145_ActiveShellIndexDelegatedFrom.ts"),
  ],
  [
    146,
    "TurnItemFoldPlanningIndexes",
    () => import("./Migrations/146_TurnItemFoldPlanningIndexes.ts"),
  ],
  [147, "LimitRecoveryWakeIndex", () => import("./Migrations/147_LimitRecoveryWakeIndex.ts")],
  [148, "PendingHandoffIndex", () => import("./Migrations/148_PendingHandoffIndex.ts")],
  [149, "ThreadWorktreeLookupIndex", () => import("./Migrations/149_ThreadWorktreeLookupIndex.ts")],
  [150, "IssueThreadIndex", () => import("./Migrations/150_IssueThreadIndex.ts")],
  [151, "ScheduledTaskSendMode", () => import("./Migrations/151_ScheduledTaskSendMode.ts")],
  [
    152,
    "SubagentResultTransferIndex",
    () => import("./Migrations/152_SubagentResultTransferIndex.ts"),
  ],
  [153, "EffectOutboxPruneIndex", () => import("./Migrations/153_EffectOutboxPruneIndex.ts")],
  [154, "WorkflowStepThreadIndex", () => import("./Migrations/154_WorkflowStepThreadIndex.ts")],
  [155, "HomeWidgets", () => import("./Migrations/155_HomeWidgets.ts")],
  [
    156,
    "HomeWidgetInlineWorkOutput",
    () => import("./Migrations/156_HomeWidgetInlineWorkOutput.ts"),
  ],
  [157, "ActiveThreadGroupIndex", () => import("./Migrations/157_ActiveThreadGroupIndex.ts")],
  [158, "WebhookTaskDueIndex", () => import("./Migrations/158_WebhookTaskDueIndex.ts")],
  [159, "GuestShareLookupIndex", () => import("./Migrations/159_GuestShareLookupIndex.ts")],
  [160, "RunUpdatedEventIndex", () => import("./Migrations/160_RunUpdatedEventIndex.ts")],
  [
    161,
    "WorkflowRunsByWorkflowIndex",
    () => import("./Migrations/161_WorkflowRunsByWorkflowIndex.ts"),
  ],
  [162, "WorkflowExpiryIndexes", () => import("./Migrations/162_WorkflowExpiryIndexes.ts")],
  [163, "WorkflowRunningStepIndex", () => import("./Migrations/163_WorkflowRunningStepIndex.ts")],
  [164, "FreshContextRunIndex", () => import("./Migrations/164_FreshContextRunIndex.ts")],
  [
    165,
    "WorkflowRunsParentWaitIndex",
    () => import("./Migrations/165_WorkflowRunsParentWaitIndex.ts"),
  ],
  [166, "LiveRunForkIndex", () => import("./Migrations/166_LiveRunForkIndex.ts")],
  [
    167,
    "ProjectSettledThreadsIndex",
    () => import("./Migrations/167_ProjectSettledThreadsIndex.ts"),
  ],
  [
    168,
    "TimelineHistoryReadIndexes",
    () => import("./Migrations/168_TimelineHistoryReadIndexes.ts"),
  ],
  // Upstream ships these as 162-173.
  [
    169,
    "LegacyCommandReceiptsIndex",
    () => import("./Migrations/169_LegacyCommandReceiptsIndex.ts"),
  ],
  [170, "ThreadMessageCjkSearch", () => import("./Migrations/170_ThreadMessageCjkSearch.ts")],
  [
    171,
    "ProviderThreadNativeIdIndex",
    () => import("./Migrations/171_ProviderThreadNativeIdIndex.ts"),
  ],
  [172, "ProviderTurnUsageIndex", () => import("./Migrations/172_ProviderTurnUsageIndex.ts")],
  [
    173,
    "PendingMergeBackTransferIndex",
    () => import("./Migrations/173_PendingMergeBackTransferIndex.ts"),
  ],
  [174, "RemoteDelegatedTaskIndex", () => import("./Migrations/174_RemoteDelegatedTaskIndex.ts")],
  [175, "TurnPlanningIndexes", () => import("./Migrations/175_TurnPlanningIndexes.ts")],
  [176, "LiveWindowReadIndexes", () => import("./Migrations/176_LiveWindowReadIndexes.ts")],
  [177, "TaskFolderBaseBranch", () => import("./Migrations/177_TaskFolderBaseBranch.ts")],
  [
    178,
    "DeletedThreadWorktreeIndex",
    () => import("./Migrations/178_DeletedThreadWorktreeIndex.ts"),
  ],
  [
    179,
    "PullRequestWatchCandidateIndex",
    () => import("./Migrations/179_PullRequestWatchCandidateIndex.ts"),
  ],
  [180, "RemoteResultIndex", () => import("./Migrations/180_RemoteResultIndex.ts")],
  // Upstream ships these as 174-181.
  [181, "DeletedThreadIndex", () => import("./Migrations/181_DeletedThreadIndex.ts")],
  [182, "RunProviderInstanceIndex", () => import("./Migrations/182_RunProviderInstanceIndex.ts")],
  [183, "WorkflowStepThreadIndexes", () => import("./Migrations/183_WorkflowStepThreadIndexes.ts")],
  [
    184,
    "ProviderAutoUpdateReleases",
    () => import("./Migrations/184_ProviderAutoUpdateReleases.ts"),
  ],
  [185, "ScheduledTaskCreatedFrom", () => import("./Migrations/185_ScheduledTaskCreatedFrom.ts")],
  [186, "ContextHandoffWindowIndex", () => import("./Migrations/186_ContextHandoffWindowIndex.ts")],
  [
    187,
    "ScopedMessageSearchThreadTriggers",
    () => import("./Migrations/187_ScopedMessageSearchThreadTriggers.ts"),
  ],
  [188, "RefreshEscapeSearchText", () => import("./Migrations/188_RefreshEscapeSearchText.ts")],
  // Upstream ships this as 182.
  [189, "WorkflowStepMessage", () => import("./Migrations/189_WorkflowStepMessage.ts")],
  // Upstream ships this as 183.
  [
    190,
    "DeletedThreadCleanupClaims",
    () => import("./Migrations/190_DeletedThreadCleanupClaims.ts"),
  ],
  // Upstream ships this as 184.
  [
    191,
    "LatestAuthoredMessageIndex",
    () => import("./Migrations/191_LatestAuthoredMessageIndex.ts"),
  ],
  // Upstream ships this as 185.
  [192, "FewerEventIndexWrites", () => import("./Migrations/192_FewerEventIndexWrites.ts")],
  // Upstream ships this as 186.
  [193, "ResumingMessageIndex", () => import("./Migrations/193_ResumingMessageIndex.ts")],
  // Upstream ships this as 187.
  [
    194,
    "RunningNativeSubagentIndex",
    () => import("./Migrations/194_RunningNativeSubagentIndex.ts"),
  ],
  // Upstream ships this as 188.
  [
    195,
    "RefreshMultilineInlineCodeSearchText",
    () => import("./Migrations/195_RefreshMultilineInlineCodeSearchText.ts"),
  ],
  // Upstream ships this as 189.
  [
    196,
    "SharedSessionSubagentIndexes",
    () => import("./Migrations/196_SharedSessionSubagentIndexes.ts"),
  ],
  // Upstream ships this as 190.
  [197, "LaunchNotices", () => import("./Migrations/197_LaunchNotices.ts")],
  // Upstream ships this as 191.
  [198, "SubagentThreadIndex", () => import("./Migrations/198_SubagentThreadIndex.ts")],
  // Upstream ships this as 192.
  [
    199,
    "RunInstanceExecutionOrder",
    () => import("./Migrations/199_RunInstanceExecutionOrder.ts"),
  ],
  // Upstream ships this as 193.
  [200, "FewerTurnItemIndexes", () => import("./Migrations/200_FewerTurnItemIndexes.ts")],
] as const;

export const migrationManifest = migrationEntries.map(([id, name]) => [id, name] as const);

// Startup screens warn before steps that scan or rewrite every turn item, event, or message.
const LONG_MIGRATION_IDS: ReadonlySet<number> = new Set([
  67, 69, 71, 73, 75, 76, 79, 80, 88, 89, 92, 93, 95, 99, 101, 102, 106, 137, 140, 141, 146, 156,
  160, 168, 170, 172, 175, 188, 191, 192, 193, 195,
]);

// The newest migration that can outlast the fixed 30-minute deadline of older service launchers on
// a large database. Under one, a remote update refuses a large database with it pending. Move this
// to a newer migration that rebuilds indexes over every turn item, event, or message.
// Upstream's 139 (TurnItemFoldPlanningIndexes), renumbered in the fork.
export const LATEST_DEADLINE_BREAKING_MIGRATION_ID = 146;

// Node accounts for the process's cgroup limit. Leave room for the WAL and other allocations.
export const migrationPrefetchBytes = (availableBytes: number) => Math.floor(availableBytes * 0.75);

// SQLite skips overflow pages during index builds, defeating filesystem read-ahead.
// Closing another descriptor here would drop SQLite's POSIX locks. Only a child opens the file.
const migrationPrefetch = Effect.fn("migrationPrefetch")(
  function* () {
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin" && platform !== "linux") return;
    const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
    if (Option.isNone(spawner)) return;
    const sql = yield* SqlClient.SqlClient;
    const [db] = yield* sql<{ file: string; bytes: number }>`
      SELECT file, page_count * page_size AS bytes
      FROM pragma_database_list, pragma_page_count, pragma_page_size
      WHERE name = 'main'
    `;
    const MiB = 1024 * 1024;
    if (!db?.file || db.bytes < 128 * MiB) return;
    const readCommand = (skip: number, count: number) =>
      ChildProcess.make(
        "/bin/dd",
        [`if=${db.file}`, "of=/dev/null", `bs=${MiB}`, `skip=${skip}`, `count=${count}`],
        {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          ...(platform === "linux" ? { forceKillAfter: "2 seconds" } : {}),
        },
      );

    if (platform === "darwin") {
      const totalMemory = yield* HostProcess.TotalMemoryBytes;
      yield* spawner.value.spawn(readCommand(0, Math.floor(totalMemory() / 2 / MiB)));
      return;
    }

    const available = yield* HostProcess.AvailableMemoryBytes;
    const count = Math.min(
      Math.ceil(db.bytes / (4 * MiB)),
      Math.floor(migrationPrefetchBytes(available()) / (4 * MiB)),
    );
    if (count < 1) return;
    // exitCode scopes each child to its read so a failure stops the other readers before migrations run.
    const read = Effect.fn("Migrations.readRange")(function* (skip: number) {
      const code = yield* spawner.value.exitCode(readCommand(skip, count));
      if (code !== 0) return yield* Effect.fail(code);
    });
    return Effect.forEach([0, count, 2 * count, 3 * count], read, {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.ignore);
  },
  Effect.catch(() => Effect.undefined),
);

const makeMigrationLoader = (throughId?: number): Migrator.Loader<never> =>
  Effect.succeed(
    migrationEntries
      .filter(([id]) => throughId === undefined || id <= throughId)
      .map(([id, name, load]) => [id, name, Effect.promise(load)] as const),
  );

// V2's schema migrations start at 62 after the legacy and fork schema migrations
// (upstream: 55).
const FIRST_V2_MIGRATION_ID = 62;
const manifestNames = new Map<number, string>(migrationManifest);
export const BUILD_MIGRATION_HEAD = Math.max(...migrationManifest.map(([id]) => id));
type MigrationRow = { readonly id: number; readonly name: string };

// A track switch is safe only when this build knows the recorded V2 history. Older
// databases can have site-local migrations before V2, so those remain warnings.
export function checkMigrationHistory(
  recorded: ReadonlyArray<MigrationRow>,
  throughId = BUILD_MIGRATION_HEAD,
) {
  const unknown = recorded.findLast(
    ({ id }) => id >= FIRST_V2_MIGRATION_ID && !manifestNames.has(id),
  );
  if (unknown) {
    return {
      reason: `This T3 Code build does not support database migration ${unknown.id}_${unknown.name}. Its latest migration is ${BUILD_MIGRATION_HEAD}. Start the build that wrote the database or update to a release that includes this migration.`,
    };
  }

  // Upstream reconciles V2 preview ids here; the fork never does (see runMigrations).
  const history = recorded;
  const latest = history.at(-1)?.id ?? 0;
  const names = new Map(history.map(({ id, name }) => [id, name]));
  for (const [id, name] of migrationManifest) {
    if (id < FIRST_V2_MIGRATION_ID || id > latest || id > throughId) continue;
    const actual = names.get(id);
    if (actual !== name) {
      return {
        reason: `This database's migration history would skip ${id}_${name} (recorded: ${actual ?? "nothing"}). Start the build that wrote it, or report this migration history so an upgrade path can be added.`,
      };
    }
  }
  return { history, latest };
}

/**
 * Callers check the tag of Effect's error, so this extends it. The message says which build to
 * start, so the CLI prints it without a stack trace.
 */
class UnsupportedMigrationHistoryError extends Migrator.MigrationError {
  override get [CliError.userMessage]() {
    return this.message;
  }
}

export const checkMigrations = Effect.fn("checkMigrations")(function* (throughId?: number) {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (tables.length === 0) return { latest: 0 };
  const recorded = yield* sql<MigrationRow>`
    SELECT migration_id AS id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  const result = checkMigrationHistory(recorded, throughId);
  if (result.reason !== undefined) {
    return yield* new UnsupportedMigrationHistoryError({
      kind: "BadState",
      message: result.reason,
    });
  }
  const divergent = result.history.flatMap(({ id, name }) => {
    const expected = manifestNames.get(id);
    return expected === name ? [] : [`${id}:${name} (this build: ${expected ?? "unknown"})`];
  });
  if (divergent.length > 0) {
    yield* Effect.logWarning(
      "Database migration history diverges from this build; recorded migration ids are skipped, not reconciled by name.",
    ).pipe(Effect.annotateLogs({ divergent }));
  }
  return { latest: result.latest };
});

export const isDatabaseBusy = (cause: unknown) =>
  SqlError.isSqlError(cause) && cause.reason._tag === "LockTimeoutError";

// Closing a writer can checkpoint a WAL left by a crashed server, even without a single write.
export const checkDatabaseFile = Effect.fn("checkDatabaseFile")(function* (
  filename: string,
  options?: {
    readonly writerWorker?: boolean;
    readonly sqliteClientLayer?: typeof NodeSqliteClient.layer;
  },
) {
  const clientLayer = options?.sqliteClientLayer ?? NodeSqliteClient.layer;
  yield* checkMigrations().pipe(
    Effect.provide(
      clientLayer({
        ...(options?.writerWorker === undefined ? {} : { writerWorker: options.writerWorker }),
        filename,
        readonly: true,
      }),
    ),
  );
});

const run = Migrator.make({});

export interface RunMigrationsOptions {
  readonly toMigrationInclusive?: number | undefined;
}

export const runMigrations = Effect.fn("runMigrations")(function* ({
  toMigrationInclusive,
}: RunMigrationsOptions = {}) {
  // Upstream reconciles V2 preview ledgers (OrchestrationV2 at 53 or 54) here.
  // The fork drops it: no fork store recorded V2 there, and its renumbering
  // targets ids 54-56, which the fork already uses.
  const progress = yield* Effect.serviceOption(DatabaseMigrationProgress.DatabaseMigrationProgress);
  const { latest: latestRecordedId } = yield* checkMigrations(toMigrationInclusive);
  // The desktop waits past its readiness budget until the finished line follows this one.
  if (latestRecordedId < (toMigrationInclusive ?? BUILD_MIGRATION_HEAD)) {
    yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
  }
  const pending = migrationEntries.filter(
    ([id]) =>
      id > latestRecordedId && (toMigrationInclusive === undefined || id <= toMigrationInclusive),
  );
  // One transaction per migration: an index build on a large database can take minutes, and a
  // restart then resumes after the last finished migration instead of rolling all of them back.
  const executedMigrations: Array<readonly [id: number, name: string]> = [];
  yield* Effect.gen(function* () {
    const prefetch =
      latestRecordedId > 0 &&
      pending.some(([id]) => id === 146 || id === 156 || id === 160 || id === 192)
        ? yield* migrationPrefetch()
        : undefined;
    for (const [index, [id, name]] of pending.entries()) {
      const step = {
        current: index + 1,
        total: pending.length,
        ...(LONG_MIGRATION_IDS.has(id) || (index === 0 && prefetch) ? { long: true } : {}),
      };
      if (Option.isSome(progress)) {
        yield* Ref.set(progress.value.current, step);
      }
      if (latestRecordedId > 0) {
        yield* Effect.log(formatDatabaseMigrationProgress(step)).pipe(
          Effect.annotateLogs({
            migration: `${id}_${name}`,
            progress: `${index + 1} of ${pending.length}`,
          }),
        );
      }
      if (index === 0 && prefetch) yield* prefetch;
      executedMigrations.push(...(yield* run({ loader: makeMigrationLoader(id) })));
    }
  }).pipe(
    Effect.scoped,
    Effect.ensuring(Option.isSome(progress) ? Ref.set(progress.value.current, null) : Effect.void),
  );
  const migrations = executedMigrations.map(([id, name]) => `${id}_${name}`);
  yield* migrations.length === 0
    ? Effect.logDebug("Database schema is current")
    : Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE).pipe(Effect.annotateLogs({ migrations }));

  return executedMigrations;
});
