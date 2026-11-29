import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Upstream ships this as 116. Idempotent because the fork renumbers upstream
// migrations; a database that already ran it under another id must not fail on re-apply.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Pruned lifecycle events cannot establish complete membership; historical forks keep the timestamp fallback.
  const columns = yield* sql<{
    readonly name: string;
  }>`PRAGMA table_info(orchestration_v2_projection_threads)`;
  const has = (name: string) => columns.some((column) => column.name === name);
  if (!has("fork_run_ids_json")) {
    yield* sql`ALTER TABLE orchestration_v2_projection_threads ADD COLUMN fork_run_ids_json TEXT`;
  }
});
