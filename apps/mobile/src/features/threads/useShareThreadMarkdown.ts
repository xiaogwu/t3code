import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { MessageResolver } from "../../i18n/messages";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { orchestrationEnvironment } from "../../state/orchestration";

const THREAD_EXPORT_DIRECTORY = "t3-thread-exports";
const THREAD_EXPORT_RETENTION_MS = 15 * 60 * 1000;
const EXPORT_DIRECTORY_NAME = /^(\d+)-/;

let shareInFlight = false;

/**
 * Shares the whole thread, as the server renders it, as a cached `.md` file
 * through the native share sheet so large transcripts never overflow Android's
 * Binder IPC limit.
 */
export async function shareThreadMarkdown(
  target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  },
  m: MessageResolver,
): Promise<void> {
  if (shareInFlight) return;
  shareInFlight = true;
  try {
    const result = await runAtomCommand(
      appAtomRegistry,
      orchestrationEnvironment.exportThread,
      {
        environmentId: target.environmentId,
        input: { threadId: target.threadId },
      },
      { label: orchestrationEnvironment.exportThread.label, reportFailure: false },
    );
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          m(msg("Could not export thread")),
          error instanceof Error ? error.message : m(msg("An error occurred.")),
        );
      }
      return;
    }

    const Sharing = await import("expo-sharing");
    if (!(await Sharing.isAvailableAsync())) {
      Dialog.alert(
        m(msg("Could not export thread")),
        m(msg("Saving and sharing files is unavailable on this device.")),
      );
      return;
    }

    const { Directory, File, Paths } = await import("expo-file-system");
    const cache = new Directory(Paths.cache, THREAD_EXPORT_DIRECTORY);
    cache.create({ idempotent: true, intermediates: true });
    const now = Date.now();
    try {
      for (const entry of cache.list()) {
        const match = EXPORT_DIRECTORY_NAME.exec(entry.name);
        if (
          entry instanceof Directory &&
          match &&
          Number(match[1]) < now - THREAD_EXPORT_RETENTION_MS
        ) {
          entry.delete();
        }
      }
    } catch {}

    const directory = new Directory(cache, `${now}-${uuidv4()}`);
    directory.create();
    const fileName = result.value.fileName.replace(/[/\\]/g, "-") || "thread.md";
    const file = new File(directory, fileName);
    file.create();
    await file.write(result.value.markdown);

    const endHandoff = beginForegroundHandoff();
    try {
      await Sharing.shareAsync(file.uri, {
        mimeType: "text/markdown",
        dialogTitle: result.value.title,
        UTI: "net.daringfireball.markdown",
      });
    } finally {
      endHandoff();
    }
  } catch (error) {
    Dialog.alert(
      m(msg("Could not export thread")),
      error instanceof Error ? error.message : m(msg("An error occurred.")),
    );
  } finally {
    shareInFlight = false;
  }
}
