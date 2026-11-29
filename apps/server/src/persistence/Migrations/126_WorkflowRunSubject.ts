import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Upstream ships this as 119. Idempotent because the fork renumbers upstream
// migrations; a database that already ran it under another id must not fail on re-apply.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The one thing a run declares it is about. Kind and key find runs of a subject, the url finds
  // them by the address a person has; the JSON is what a client needs to show and open it.
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(workflow_runs)`;
  const has = (name: string) => columns.some((column) => column.name === name);
  if (!has("subject_kind")) {
    yield* sql`ALTER TABLE workflow_runs ADD COLUMN subject_kind TEXT`;
  }
  if (!has("subject_key")) {
    yield* sql`ALTER TABLE workflow_runs ADD COLUMN subject_key TEXT`;
  }
  if (!has("subject_url")) {
    yield* sql`ALTER TABLE workflow_runs ADD COLUMN subject_url TEXT`;
  }
  if (!has("subject_json")) {
    yield* sql`ALTER TABLE workflow_runs ADD COLUMN subject_json TEXT`;
  }
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_subject ON workflow_runs (subject_key)
    WHERE subject_key IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_runs_subject_url ON workflow_runs (subject_url)
    WHERE subject_url IS NOT NULL
  `;
});
