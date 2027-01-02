# Providers

## Choose the integration shape

Generic [ACP](../user/providers-acp.md) follows the spec. No per-agent branches, private APIs or
vendor credential and history readers. Report violations upstream with a minimal transcript and
spec section. Fix misleading T3 permission claims here.

A dedicated driver needs explicit maintainer approval. Precedent grants no exception.
Reserve [ACP flavors](../../packages/provider-acp) for first-party extensions and native
[adapters](../../packages/provider-core/src/server/ProviderAdapter.ts) for non-ACP protocols.
Use `ProviderHost` instead of importing the server. Keep client exports browser and mobile safe.

## Review boundaries

- Isolate caches, sessions and credentials by instance. Strip unconfigured ambient credentials.
  Scope native IDs to session and thread. Route late updates by subagent. Never settle its parent.
- Pass the thread's authenticated T3 MCP server to the provider. Keep turns running if it's unreachable.
- [Shared processes](../../packages/provider-acp/src/server/SharedAcpProcess.ts) must isolate cwd,
  MCP credentials, cancellation and cleanup. Never put thread credentials in shared env.
  Give `agy` a private process for MCP commands because it keeps them alive past session close.
- Expose only permission modes the provider enforces natively. Never emulate a mode by
  auto-answering approvals. Fall back to Supervised if a saved mode disappears.
  Preserve native option IDs and always allow users to decline.
- Advertise only supported capabilities. Plan mode requires plan cards.
  Wait for advertised options. `Default` clears model selection.
- Keep probes passive. Never start MCP, hooks or login in background checks. Update only proven
  installer-owned binaries. Keep uploads outside the workspace.
- Gate Stop on the provider's turn-start signal. Settle pending tools, subagents and requests
  on every exit. Check pending work and listening servers before recycling a process.
- Report quota limits as `usage_limit` with the reset time when known. When the provider tells a
  short rate limit apart, keep the ordinary failure class and set `rateLimited` on the event.
- Bump `updatedAt` on every [manifest](../../apps/server/src/provider/model-manifest.json) edit.
  Replay real recordings through orchestration. Register every adapter in `adapterContract`.
- OpenCode prelaunch (fork): `prelaunchCommand` runs a shell line to completion before T3-owned
  OpenCode work that needs the model backend (chat sessions and text generation, never background
  status probes or workspace scans): in
  [`OpenCodeRuntime.ts`](../../packages/provider-opencode/src/server/OpenCodeRuntime.ts) for 1.x
  sessions, [`OpenCodeServerOwner.ts`](../../packages/provider-opencode/src/server/OpenCodeServerOwner.ts)
  for 1.x text generation, and
  [`OpenCode2Server.ts`](../../packages/provider-opencode/src/server/v2/OpenCode2Server.ts) for
  OpenCode 2.x borrows (serialized per server). It runs before the port is claimed and outside the
  server-startup budget, with its own 5-minute budget, so a slow local-model boot cannot eat the
  handshake timeout; a non-zero exit aborts the borrow, and it runs non-detached so backgrounded
  daemons survive scope close. Because it runs on every borrow the command must be idempotent
  (probe health, start only if down). The session's model arrives as `T3_OPENCODE_MODEL`, unset
  when unknown, which means "do the setup". It is skipped when `serverUrl` points at an externally
  managed server.
- A captain only talks and coordinates. Leave out T3's general instructions and remove the agent's own
  tools where the provider allows it. Never narrow the modes of the threads it runs.
