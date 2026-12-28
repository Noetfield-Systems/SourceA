/**
 * SourceA Loop Specialist — CF cron dispatch → Railway FBE
 */
import { handleIntakePost, probeSsot } from "./nerve-probe/probes.js";
import { runNerveProbeCycle } from "./nerve-probe/cycle.js";
import { runGatewayWatchdog, runGatewayHeartbeat } from "./gateway-probe/cycle.js";
import { dispatchMeta, runDueDispatch, smokeAllJobs } from "./dispatch.js";
import { ownerIntentRequired, scheduledEventTime } from "./intent-review.mjs";

const HANDLERS = {
  loop_specialist_tick: (_env, event) => ownerIntentRequired(event),
  signal_factory_tick: (env) => runSignalFactoryTick(env),
  nerve_probe: (env) => runNerveProbeCycle(env),
  gateway_watchdog: (env) => runGatewayWatchdog(env),
  gateway_heartbeat: (env) => runGatewayHeartbeat(env),
  n8n_pulse: (env) => runN8nPulse(env),
};

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      runDueDispatch(env, HANDLERS, { trigger: "cloudflare_cron_loop_specialist", now: scheduledEventTime(event) }),
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }
    if (url.pathname === "/health") {
      const meta = dispatchMeta();
      return Response.json({
        ok: true,
        service: "loop-specialist-cron-v1",
        crons: meta.crons,
        dispatch: meta,
        nerve_probe: true,
        ops_motors: ["gmail-sweep", "signal-triage", "kaizen-nightly", "ops-heartbeat", "sg-gateway-watchdog", "sg-gateway-heartbeat", "n8n-pulse"],
        scheduled_loops: [
          "repo-health-daily",
          "security-sweep-weekly",
          "determinism-gate-6h",
        ],
        supabase_ready: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
        telegram_ready: Boolean(
          env.TELEGRAM_BOT_TOKEN && (env.TELEGRAM_ALERT_CHAT_ID || env.TELEGRAM_ALLOWED_CHAT_ID),
        ),
      });
    }
    if (url.pathname === "/dispatch/smoke" && request.method === "POST") {
      const row = await smokeAllJobs(env, HANDLERS);
      return Response.json(row, { status: row.ok ? 200 : 422 });
    }
    // These were public effectful endpoints. Neither a browser nor a secret
    // service identity is an owner action permit; keep manual execution closed.
    if (request.method === "POST" && ["/dispatch/run","/nerve/run","/tick"].includes(url.pathname)) {
      return Response.json({ok:false,error:"owner_intent_and_permit_required",execution_authority:false},{status:403});
    }
    if (url.pathname === "/api/noetfield/intake/v1" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const row = await handleIntakePost(env, body, { origin: "sourcea_loop_specialist" });
      return Response.json(row, { status: row.status || (row.ok ? 200 : 422) });
    }
    if (url.pathname === "/nerve/ssot" && request.method === "GET") {
      return Response.json({ ok: true, ssot: probeSsot() });
    }
    return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  },
};

async function runSignalFactoryTick(env, event) {
  const base = (env.FBE_CLOUD_WORKER_URL || "").replace(/\/$/, "");
  if (!base || !env.FBE_INTERNAL_SECRET) {
    return { ok: false, error: "signal_factory_transport_uncommissioned" };
  }
  const target = `${base}/api/fbe/signal-factory/tick/v1`;
  const headers = { "Content-Type": "application/json" };
  if (env.FBE_INTERNAL_SECRET) {
    headers.Authorization = `Bearer ${env.FBE_INTERNAL_SECRET}`;
  }
  const resp = await fetch(target, {
    method: "POST",
    redirect: "error",
    headers,
    body: JSON.stringify({
      job_id: event?.event_key,
      factory_id: "signal-factory-v1",
      tenant: "sourcea",
      execution_mode: "CLOUD_ONLY",
      max_batch: 5,
      trigger_source: "cloudflare_cron_loop_specialist",
    }),
  });
  let row = {};
  try {
    row = await resp.json();
  } catch {
    row = { ok: false, error: "invalid_json", status: resp.status };
  }
  return {
    ok: Boolean(row.ok),
    at: new Date().toISOString(),
    execution_plane: "cloudflare_cron_loop_specialist",
    decision: row.decision,
    signal_factory_line: row.signal_factory_line,
    proxied_status: resp.status,
    cloud_target: target,
  };
}

/** NF-SOURCEA-N8N-ORCHESTRATOR-V1 — cloud pulse for Railway n8n + founder gates */
async function runN8nPulse(env) {
  const n8nUrl = String(
    env.SOURCEA_N8N_HEALTH_URL || "https://n8n-main-production-bfdc.up.railway.app/healthz",
  );
  const gatesUrl = String(
    env.SOURCEA_GATES_URL || "https://sourcea-founder-gates-v1.sina-kazemnezhad-ca.workers.dev",
  ).replace(/\/$/, "");
  const started = Date.now();
  let n8nOk = false;
  let gatesOk = false;
  let n8nDetail = "";
  let gatesDetail = "";
  try {
    const res = await fetch(n8nUrl, { method: "GET" });
    n8nOk = res.status === 200;
    n8nDetail = `http_${res.status}`;
  } catch (exc) {
    n8nDetail = String(exc).slice(0, 120);
  }
  try {
    // Prefer service binding — same-account workers.dev fetch often 404s from Workers
    const gatesReq = new Request("https://gates.internal/health", { method: "GET" });
    const res = env.FOUNDER_GATES
      ? await env.FOUNDER_GATES.fetch(gatesReq)
      : await fetch(`${gatesUrl}/health`, { method: "GET" });
    gatesOk = res.status === 200;
    gatesDetail = env.FOUNDER_GATES ? `binding_http_${res.status}` : `http_${res.status}`;
  } catch (exc) {
    gatesDetail = String(exc).slice(0, 120);
  }
  return {
    ok: n8nOk && gatesOk,
    schema: "sourcea_n8n_pulse_v1",
    loop_id: "sourcea_n8n_pulse_v1",
    deadman: "sourcea-deadman-v1",
    trigger_host: "cloud",
    at: new Date().toISOString(),
    ms: Date.now() - started,
    n8n: { ok: n8nOk, detail: n8nDetail, url: n8nUrl },
    gates: { ok: gatesOk, detail: gatesDetail, url: gatesUrl },
  };
}
