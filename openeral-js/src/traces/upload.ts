/**
 * Collector client for trace publishing.
 *
 * The collector endpoint is resolved from configuration, never hardcoded:
 *   OPENRIND_TRACES_COLLECTOR_URL  -> used verbatim
 *   HALOOP_COLLECTOR_URL           -> used verbatim
 *   HALOOP_GATEWAY_URL             -> same host with port 8788 (the private
 *                                     Haloop collector convention)
 * When none resolve, upload and delete fail with a configuration error that
 * names the variable to set. Scan and prep never touch this module.
 *
 * Contract with the collector:
 *   POST   {base}/traces            body: TraceUploadPayload -> { id, url? }
 *   POST   {base}/spans             public HALO spans -> Cockpit project
 *   DELETE {base}/traces/{id}       -> 204 or 200
 */

import { existsSync, readFileSync } from 'node:fs';
import { buildHaloSessionSpans } from './haloop.js';
import { detailedTracePath } from './prep.js';
import type { TraceOutcome, TraceUploadProgress, TraceUploadResult } from './types.js';

export interface CollectorResolution {
  baseUrl: string | null;
  source: 'OPENRIND_TRACES_COLLECTOR_URL' | 'HALOOP_COLLECTOR_URL' | 'HALOOP_GATEWAY_URL' | null;
}

export function resolveCollector(env: NodeJS.ProcessEnv = process.env): CollectorResolution {
  const explicit = env.OPENRIND_TRACES_COLLECTOR_URL?.trim() || env.HALOOP_COLLECTOR_URL?.trim();
  if (explicit) {
    const source = env.OPENRIND_TRACES_COLLECTOR_URL?.trim()
      ? ('OPENRIND_TRACES_COLLECTOR_URL' as const)
      : ('HALOOP_COLLECTOR_URL' as const);
    return { baseUrl: explicit.replace(/\/+$/, ''), source };
  }
  const gateway = env.HALOOP_GATEWAY_URL?.trim();
  if (gateway) {
    try {
      const url = new URL(gateway);
      url.port = '8788';
      url.pathname = '';
      return { baseUrl: url.origin, source: 'HALOOP_GATEWAY_URL' };
    } catch {
      // Fall through to unconfigured.
    }
  }
  return { baseUrl: null, source: null };
}

export function requireCollector(env: NodeJS.ProcessEnv = process.env): string {
  const resolution = resolveCollector(env);
  if (!resolution.baseUrl) {
    throw new Error(
      'Collector URL is not configured. Set OPENRIND_TRACES_COLLECTOR_URL (or HALOOP_COLLECTOR_URL) to publish traces.',
    );
  }
  return resolution.baseUrl;
}

export function normalizeTraceProjectName(value?: string): string {
  const slug = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[-_]+$/, '')
    .slice(0, 64)
    .replace(/[-_]+$/, '');
  return slug || 'shared-traces';
}

function resolveTraceToken(token?: string, env: NodeJS.ProcessEnv = process.env): string {
  return (
    token?.trim() ||
    env.OPENRIND_TRACES_TOKEN?.trim() ||
    env.W8_ADMIN_TOKEN?.trim() ||
    env.ADMIN_TOKEN?.trim() ||
    ''
  );
}

export interface TraceUploadPayload {
  format: string;
  title: string;
  notes: string;
  outcome: TraceOutcome;
  project: string;
  publish: boolean;
  anonymous: boolean;
  trace: string;
}

export interface UploadOptions {
  file: string;
  title: string;
  notes?: string;
  outcome?: TraceOutcome;
  project?: string;
  /** true = public (CC0); false = private draft. */
  publish: boolean;
  anonymous?: boolean;
  baseUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  onProgress?: (progress: TraceUploadProgress) => void;
}

export const SPAN_BATCH_MAX_BYTES = 4 * 1024 * 1024;
export const SPAN_BATCH_MAX_SPANS = 20;

export function batchSpansBySize(
  spans: Array<Record<string, any>>,
  maxBytes = SPAN_BATCH_MAX_BYTES,
  maxSpans = SPAN_BATCH_MAX_SPANS,
): Array<Array<Record<string, any>>> {
  const batches: Array<Array<Record<string, any>>> = [];
  let current: Array<Record<string, any>> = [];
  let currentBytes = 2;
  for (const span of spans) {
    const bytes = Buffer.byteLength(JSON.stringify(span)) + (current.length > 0 ? 1 : 0);
    if (current.length > 0 && (current.length >= maxSpans || currentBytes + bytes > maxBytes)) {
      batches.push(current);
      current = [];
      currentBytes = 2;
    }
    current.push(span);
    currentBytes += Buffer.byteLength(JSON.stringify(span)) + (current.length > 1 ? 1 : 0);
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
}

async function capturePublicSession(
  payload: TraceUploadPayload,
  shared: { id: string; url: string },
  file: string,
  baseUrl: string,
  token: string,
  fetcher: typeof fetch,
  onProgress?: (progress: TraceUploadProgress) => void,
): Promise<{
  project: string;
  spanCount: number;
  sessionCapture: 'complete';
  replayEvidence: 'verified-reconstruction' | 'insufficient-evidence' | 'not-available';
  replayEligible: boolean;
  replayReasons: string[];
}> {
  onProgress?.({ phase: 'preparing', uploadedSpans: 0, totalSpans: 0, uploadedBytes: 0, totalBytes: 0 });
  const detailPath = file.endsWith('.cleaned.jsonl') ? detailedTracePath(file) : null;
  const spans = buildHaloSessionSpans({
    ...payload,
    sharedId: shared.id,
    sharedUrl: shared.url,
    detailedTrace: detailPath && existsSync(detailPath) ? readFileSync(detailPath, 'utf8') : undefined,
  });
  const batches = batchSpansBySize(spans);
  const bodies = batches.map((batch) => JSON.stringify(batch));
  const totalBytes = bodies.reduce((total, body) => total + Buffer.byteLength(body), 0);
  let confirmed = 0;
  let uploadedBytes = 0;
  onProgress?.({
    phase: 'spans', uploadedSpans: 0, totalSpans: spans.length, uploadedBytes: 0, totalBytes,
  });

  for (const [index, batch] of batches.entries()) {
    const body = bodies[index];
    let attempt = 1;
    while (true) {
      onProgress?.({
        phase: 'spans', uploadedSpans: confirmed, totalSpans: spans.length,
        uploadedBytes, totalBytes, ...(attempt > 1 ? { attempt } : {}),
      });
      let res: Response;
      let detail = '';
      try {
        res = await fetcher(`${baseUrl}/spans`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          body,
        });
        detail = (await res.text().catch(() => '')).slice(0, 500);
      } catch (error) {
        if (attempt < 4) {
          attempt++;
          await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 2)));
          continue;
        }
        throw new Error(`Cockpit project capture failed after ${confirmed} span(s): ${error instanceof Error ? error.message : String(error)}`);
      }
      if (retryableStatus(res.status) && attempt < 4) {
        attempt++;
        await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 2)));
        continue;
      }
      let result: { written?: number; duplicates?: number; errors?: string[] } = {};
      try {
        result = JSON.parse(detail) as typeof result;
      } catch {
        // The status check below reports non-JSON responses.
      }
      if (!res.ok || (result.errors?.length ?? 0) > 0) {
        throw new Error(`Cockpit project capture failed with HTTP ${res.status} after ${confirmed} span(s): ${detail}`);
      }
      const accepted = (result.written ?? 0) + (result.duplicates ?? 0);
      if (accepted !== batch.length) {
        throw new Error(`Cockpit project capture confirmed ${accepted} of ${batch.length} spans after ${confirmed} earlier span(s)`);
      }
      confirmed += accepted;
      uploadedBytes += Buffer.byteLength(body);
      onProgress?.({ phase: 'spans', uploadedSpans: confirmed, totalSpans: spans.length, uploadedBytes, totalBytes });
      break;
    }
  }
  onProgress?.({ phase: 'complete', uploadedSpans: confirmed, totalSpans: spans.length, uploadedBytes, totalBytes });
  return {
    project: payload.project,
    spanCount: confirmed,
    sessionCapture: 'complete',
    replayEvidence: spans[0]?.output?.replay_evidence ?? 'not-available',
    replayEligible: spans[0]?.output?.replay_eligible === true,
    replayReasons: spans[0]?.output?.replay_reasons ?? ['unsupported_session_format'],
  };
}

export async function uploadTrace(options: UploadOptions): Promise<TraceUploadResult> {
  const baseUrl = (options.baseUrl ?? requireCollector(options.env)).replace(/\/+$/, '');
  const token = resolveTraceToken(options.token, options.env);
  const trace = readFileSync(options.file, 'utf8');

  const payload: TraceUploadPayload = {
    format: 'openrind-trace/v1',
    title: options.title.trim(),
    notes: options.notes?.trim() ?? '',
    outcome: options.outcome ?? 'unknown',
    project: normalizeTraceProjectName(options.project),
    publish: options.publish,
    anonymous: options.anonymous === true,
    trace,
  };
  if (!payload.title) {
    throw new Error('a title is required to upload a trace');
  }

  const fetcher = options.fetchImpl ?? fetch;
  options.onProgress?.({ phase: 'shared', uploadedSpans: 0, totalSpans: 0, uploadedBytes: 0, totalBytes: 0 });
  const res = await fetcher(`${baseUrl}/traces`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    if (res.status === 405) {
      throw new Error(
        'the collector does not accept trace uploads yet (HTTP 405 at POST /traces). Add the trace-ingestion route to w8-haloop and restart its collector',
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`collector authorization failed with HTTP ${res.status}; check the w8 admin token`);
    }
    throw new Error(`collector upload failed with HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  const body = (await res.json().catch(() => ({}))) as { id?: string; url?: string };
  const id = body.id ?? '';
  if (!id) {
    throw new Error('collector response did not include a trace id');
  }
  const shared = { id, url: body.url ?? `${baseUrl}/traces/${id}` };
  if (!payload.publish) {
    options.onProgress?.({ phase: 'complete', uploadedSpans: 0, totalSpans: 0, uploadedBytes: 0, totalBytes: 0 });
    return { ...shared, published: false };
  }
  try {
    const capture = await capturePublicSession(
      payload, shared, options.file, baseUrl, token, fetcher, options.onProgress,
    );
    return { ...shared, published: true, ...capture };
  } catch (error) {
    return {
      ...shared,
      published: true,
      projectError: error instanceof Error ? error.message : String(error),
    };
  }
}

export interface DeleteOptions {
  id: string;
  baseUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

export async function deleteTrace(options: DeleteOptions): Promise<{ id: string; deleted: boolean }> {
  const baseUrl = (options.baseUrl ?? requireCollector(options.env)).replace(/\/+$/, '');
  const token = resolveTraceToken(options.token, options.env);
  const fetcher = options.fetchImpl ?? fetch;
  const res = await fetcher(`${baseUrl}/traces/${encodeURIComponent(options.id)}`, {
    method: 'DELETE',
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok && res.status !== 404) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`collector delete failed with HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  return { id: options.id, deleted: res.status !== 404 };
}
