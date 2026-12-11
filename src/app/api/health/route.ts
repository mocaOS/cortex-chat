import { NextResponse } from "next/server";
import { getBackendUrl } from "@/lib/backend";
import { sqlite } from "@/lib/db/client";

export const dynamic = "force-dynamic";

// Public, lightweight readiness probe for container orchestration and uptime
// checks. Deliberately unauthenticated and secret-free: it reports whether
// THIS app can serve (local SQLite) and whether the Cortex v2 daemon answers
// its own /health. No URLs, keys, counts or error strings are ever echoed —
// a probe is a status code, not a debug dump.
const CORTEX_HEALTH_TIMEOUT_MS = 3_000;

interface CortexHealth {
  reachable: boolean;
  /** HTTP status of the daemon's /health (null when the call failed). */
  status: number | null;
  version: string | null;
  tier: string | null;
}

interface HealthReport {
  /** App readiness: the local database opened and answered. */
  ok: boolean;
  db: "ok" | "error";
  cortex: CortexHealth;
}

function databaseHealthy(): boolean {
  try {
    sqlite.prepare("SELECT 1").get();
    return true;
  } catch {
    return false;
  }
}

async function cortexHealth(): Promise<CortexHealth> {
  const unreachable: CortexHealth = {
    reachable: false,
    status: null,
    version: null,
    tier: null,
  };
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (process.env.BACKEND_ADMIN_API_KEY) {
      headers["X-API-Key"] = process.env.BACKEND_ADMIN_API_KEY;
    }
    const res = await fetch(`${getBackendUrl()}/health`, {
      headers,
      signal: AbortSignal.timeout(CORTEX_HEALTH_TIMEOUT_MS),
    });
    if (!res.ok) {
      // It answered, but is not healthy: report the code, not the body.
      return { ...unreachable, status: res.status };
    }
    const data = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const capabilities = data?.capabilities as
      | Record<string, unknown>
      | undefined;
    return {
      reachable: true,
      status: res.status,
      version: typeof data?.version === "string" ? data.version : null,
      tier:
        typeof capabilities?.tier === "string"
          ? capabilities.tier
          : typeof data?.tier === "string"
            ? data.tier
            : null,
    };
  } catch {
    return unreachable;
  }
}

export async function GET(request: Request) {
  const strict = new URL(request.url).searchParams.get("strict") === "1";
  const dbOk = databaseHealthy();
  const cortex = await cortexHealth();
  const report: HealthReport = {
    ok: dbOk,
    db: dbOk ? "ok" : "error",
    cortex,
  };
  // 200 while this app can serve; `strict=1` additionally requires Cortex,
  // which is how a deployment gates traffic on the whole pipeline.
  const status = !dbOk || (strict && !cortex.reachable) ? 503 : 200;
  return NextResponse.json(report, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
