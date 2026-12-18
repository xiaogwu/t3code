// oxlint-disable effecttsgo/node-builtin-import -- main-module detection compares realpathSync of argv[1] at import time, before any runtime exists
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

/** Fallback for supported Node 22.16, 22.17 and 23.11, where import.meta.main is undefined. */
export const isEntrypoint = (input: {
  readonly moduleUrl: string;
  readonly entryPath: string | undefined;
  readonly runtimeMain: boolean | undefined;
}): boolean => {
  if (input.runtimeMain !== undefined) {
    return input.runtimeMain;
  }
  if (input.entryPath === undefined || input.entryPath === "") {
    return false;
  }
  if (input.moduleUrl === NodeURL.pathToFileURL(input.entryPath).href) {
    return true;
  }
  // npm and npx install the CLI as a symlink. Without `--preserve-symlinks` the
  // module URL is the resolved real path while `process.argv[1]` keeps the link
  // path, so the comparison above misses. Canonicalize both paths because macOS
  // can also expose the same temporary file through `/var` and `/private/var`.
  try {
    return (
      NodeFS.realpathSync(NodeURL.fileURLToPath(input.moduleUrl)) ===
      NodeFS.realpathSync(input.entryPath)
    );
  } catch {
    return false;
  }
};
