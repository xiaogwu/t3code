import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Upstream ships this as 117. Idempotent because the fork renumbers upstream
// migrations; a database that already ran it under another id must not fail on re-apply.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Who sent a kept signal and when, as the server saw it on receiving it. Null on one kept before.
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(workflow_mail)`;
  const has = (name: string) => columns.some((column) => column.name === name);
  if (!has("sender_json")) {
    yield* sql`ALTER TABLE workflow_mail ADD COLUMN sender_json TEXT`;
  }
});
