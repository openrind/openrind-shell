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
 *   DELETE {base}/traces/{id}       -> 204 or 200
 */

import { readFileSync } from 'node:fs';
import type { TraceOutcome, TraceUploadResult } from './types.js';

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

export interface TraceUploadPayload {
  format: string;
  title: string;
  notes: string;
  outcome: TraceOutcome;
  publish: boolean;
  anonymous: boolean;
  trace: string;
}

export interface UploadOptions {
  file: string;
  title: string;
  notes?: string;
  outcome?: TraceOutcome;
  /** true = public (CC0); false = private draft. */
  publish: boolean;
  anonymous?: boolean;
  baseUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

export async function uploadTrace(options: UploadOptions): Promise<TraceUploadResult> {
  const baseUrl = (options.baseUrl ?? requireCollector(options.env)).replace(/\/+$/, '');
  const token = options.token?.trim() || options.env?.OPENRIND_TRACES_TOKEN?.trim() || '';
  const trace = readFileSync(options.file, 'utf8');

  const payload: TraceUploadPayload = {
    format: 'openrind-trace/v1',
    title: options.title.trim(),
    notes: options.notes?.trim() ?? '',
    outcome: options.outcome ?? 'unsure',
    publish: options.publish,
    anonymous: options.anonymous === true,
    trace,
  };
  if (!payload.title) {
    throw new Error('a title is required to upload a trace');
  }

  const fetcher = options.fetchImpl ?? fetch;
  const res = await fetcher(`${baseUrl}/traces`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`collector upload failed with HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  const body = (await res.json().catch(() => ({}))) as { id?: string; url?: string };
  const id = body.id ?? '';
  if (!id) {
    throw new Error('collector response did not include a trace id');
  }
  return { id, url: body.url ?? `${baseUrl}/traces/${id}`, published: payload.publish };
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
  const token = options.token?.trim() || options.env?.OPENRIND_TRACES_TOKEN?.trim() || '';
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
