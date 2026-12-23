import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Idempotent because the fork renumbers upstream migrations.
  yield* sql`
    CREATE TABLE IF NOT EXISTS provider_auto_update_releases (
      installation TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      install_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL
    )
  `;
});
