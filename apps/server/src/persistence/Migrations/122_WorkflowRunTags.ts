import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Upstream ships this as 115. Idempotent because the fork renumbers upstream
// migrations; a database that already ran it under another id must not fail on re-apply.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // What a workflow tags its run with, as a JSON list, for filtering runs.
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(workflow_runs)`;
  const has = (name: string) => columns.some((column) => column.name === name);
  if (!has("tags_json")) {
    yield* sql`ALTER TABLE workflow_runs ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'`;
  }
});
