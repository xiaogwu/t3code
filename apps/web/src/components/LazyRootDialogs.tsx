import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense } from "react";

import { mcpAppDialogRequestAtom } from "./mcp/useInAnotherAppDialogStore";

// The fork's snooze dialog (`SnoozeForDialog`, Until/For) replaces upstream's lazily loaded
// custom snooze dialog, so only the MCP setup dialog is deferred here.
const LazyUseInAnotherAppDialog = lazy(() =>
  import("./mcp/UseInAnotherAppDialog").then((module) => ({
    default: module.UseInAnotherAppDialog,
  })),
);

/** Hosted once at the root, so Cmd-K and Settings can open it from anywhere. */
export function UseInAnotherAppDialogHost() {
  const request = useAtomValue(mcpAppDialogRequestAtom);
  if (request === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyUseInAnotherAppDialog requested={request.environmentId} />
    </Suspense>
  );
}
