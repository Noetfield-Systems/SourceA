/**
 * CF cron dispatch table → Railway FBE + inline handlers.
 * SSOT: data/loop-specialist-cron-dispatch-v1.json (copied to dispatch-table.json before deploy).
 */
import DISPATCH from "./dispatch-table.json" with { type: "json" };
import { scheduleEvidence } from "./intent-review.mjs";

export function dispatchMeta() {
  return {
    schema: DISPATCH.schema,
    version: DISPATCH.version,
    crons: (DISPATCH.crons || []).map((row) => row.cron),
    job_count: (DISPATCH.crons || []).reduce((n, row) => n + (row.jobs || []).length, 0),
  };
}

export function jobsForCron(cron) {
  const row = (DISPATCH.crons || []).find((entry) => entry.cron === cron);
  return row ? { ...row, jobs: row.jobs || [] } : { cron, jobs: [] };
}

export function allCronRows() {
  return DISPATCH.crons || [];
}

/** Match standard 5-field UTC cron against a Date (covers SSOT expressions). */
export function isCronDue(expr, date = new Date()) {
  const parts = String(expr || "").trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [minF, hourF, domF, monthF, dowF] = parts;
  const minute = date.getUTCMinutes();
  const hour = date.getUTCHours();
  const dom = date.getUTCDate();
  const month = date.getUTCMonth() + 1;
  const dow = date.getUTCDay();
  return (
    fieldMatches(minF, minute) &&
    fieldMatches(hourF, hour) &&
    fieldMatches(domF, dom) &&
    fieldMatches(monthF, month) &&
    fieldMatches(dowF, dow)
  );
}

function fieldMatches(field, value) {
  if (field === "*") return true;
  if (field.includes(",")) {
    return field.split(",").some((part) => fieldMatches(part.trim(), value));
  }
  if (field.startsWith("*/")) {
    const step = Number(field.slice(2));
    return Number.isFinite(step) && step > 0 && value % step === 0;
  }
  return Number(field) === value;
}

export async function runDueDispatch(env, handlers, { trigger = "cloudflare_cron_loop_specialist", now = new Date() } = {}) {
  const runs = [];
  for (const row of allCronRows()) {
    if (!isCronDue(row.cron, now)) continue;
    runs.push(await runDispatchJobs(env, row.cron, handlers, { trigger, now }));
  }
  return {
    ok: runs.every((r) => r.ok),
    state: runs.length ? "DUE_REVIEWED" : "NO_DUE_EVENT",
    schema: "loop-specialist-cron-dispatch-due-v1",
    at: now.toISOString(),
    due_count: runs.length,
    runs,
  };
}

export async function runDispatchJobs(env, cron, handlers, { trigger = "cloudflare_cron", now = new Date() } = {}) {
  const row = jobsForCron(cron);
  if (!row.jobs.length || !row.trigger_id) return {ok:false,error:"unknown_schedule",results:[]};

  async function runOneJob(job) {
    const started = Date.now();
    try {
      const event = scheduleEvidence({now,triggerId:row.trigger_id,jobId:job.id});
      let result;
      if (job.kind === "handler") {
        const fn = handlers[job.handler];
        if (!fn) {
          result = { ok: false, error: "unknown_handler", handler: job.handler };
        } else {
          result = await fn(env,event);
        }
      } else if (job.kind === "railway") {
        result = await postFbe(env, job.path, job.body || {}, { trigger, event });
      } else {
        result = { ok: false, error: "unknown_job_kind", kind: job.kind };
      }
      return {
        id: job.id,
        kind: job.kind,
        handler: job.handler || null,
        path: job.path || null,
        event_key: event.event_key,
        ok: Boolean(result?.ok),
        ms: Date.now() - started,
        result,
      };
    } catch (exc) {
      return {
        id: job.id,
        kind: job.kind,
        ok: false,
        ms: Date.now() - started,
        error: String(exc).slice(0, 200),
      };
    }
  }

  const jobs = row.jobs || [];
  const results = row.parallel_jobs
    ? await Promise.all(jobs.map((job) => runOneJob(job)))
    : await jobs.reduce(async (accP, job) => {
        const acc = await accP;
        acc.push(await runOneJob(job));
        return acc;
      }, Promise.resolve([]));

  return {
    ok: results.every((r) => r.ok),
    schema: "loop-specialist-cron-dispatch-run-v1",
    at: new Date().toISOString(),
    cron,
    trigger_id: row.trigger_id || null,
    label: row.label || null,
    parallel_jobs: Boolean(row.parallel_jobs),
    results,
  };
}

export async function smokeAllJobs(env, handlers) {
  const seen = new Set();
  const jobs = [];
  for (const row of allCronRows()) {
    for (const job of row.jobs || []) {
      const key = job.kind === "railway" ? `r:${job.path}` : `h:${job.handler}`;
      if (seen.has(key)) continue;
      seen.add(key);
      jobs.push({ ...job, cron: row.cron, trigger_id: row.trigger_id });
    }
  }
  const results=jobs.map(job=>({id:job.id,cron:job.cron,trigger_id:job.trigger_id,kind:job.kind,path:job.path||null,handler:job.handler||null,ok:job.kind==="handler"?typeof handlers[job.handler]==="function":job.kind==="railway"&&typeof job.path==="string"&&job.path.startsWith("/api/fbe/"),state:"STATIC_ONLY",execution_attempted:false}));
  return {ok:results.every(r=>r.ok),schema:"loop-specialist-cron-dispatch-smoke-v1",verification:"STATIC_CONFIGURATION_ONLY",runtime_verified:false,execution_attempted:false,unique_jobs:results.length,results};
}

async function postFbe(env, path, body, { trigger, event }) {
  const base = (env.FBE_CLOUD_WORKER_URL || "").replace(/\/$/, "");
  if (!base || !env.FBE_INTERNAL_SECRET) {
    return { ok: false, error: "fbe_service_transport_uncommissioned", path };
  }
  const headers = { "Content-Type": "application/json" };
  if (env.FBE_INTERNAL_SECRET) {
    headers.Authorization = `Bearer ${env.FBE_INTERNAL_SECRET}`;
  }
  const resp = await fetch(`${base}${path}`, {
    method: "POST",
    redirect: "error",
    headers,
    body: JSON.stringify({
      ...body,
      job_id: event.event_key,
      idempotency_key: event.event_key,
      trigger_source: trigger || "cloudflare_cron_loop_specialist",
      execution_mode: "CLOUD_ONLY",
    }),
  });
  let row = {};
  try {
    row = await resp.json();
  } catch {
    row = { ok: false, error: "invalid_json", status: resp.status };
  }
  return { ok: Boolean(row.ok), path, proxied_status: resp.status, row };
}
