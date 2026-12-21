import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Idempotent because the fork renumbers upstream migrations.
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(task_folders)`;
  if (!columns.some((column) => column.name === "base_branch")) {
    yield* sql`ALTER TABLE task_folders ADD COLUMN base_branch TEXT`;
  }
});
