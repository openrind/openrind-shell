import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  parseSessionText,
  redactExactText,
  redactText,
  scanTraceSessions,
  sessionIdForPath,
  parseSinceCutoff,
  prepTraceSession,
  uploadTrace,
  deleteTrace,
} from './index.js';

const tempPaths: string[] = [];

afterEach(() => {
  for (const path of tempPaths.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'openrind-traces-test-'));
  tempPaths.push(dir);
  return dir;
}

function writeFixture(root: string, rel: string, lines: unknown[]): string {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  return file;
}

const secretKey = 'sk-' + 'a1B2c3D4'.repeat(3);

describe('redactText', () => {
  it('replaces emails, keys, bearer tokens, and public IPs with numbered placeholders', () => {
    const result = redactText(
      `contact dines@example.com using ${secretKey} with Bearer aaaaaaaaaaaaaaaaaaaa from 8.8.8.8`,
    );
    expect(result.text).toContain('[EMAIL_1]');
    expect(result.text).toContain('[API_KEY_1]');
    expect(result.text).toContain('[BEARER_1]');
    expect(result.text).toContain('[PUBLIC_IP_1]');
    expect(result.text).not.toContain('dines@example.com');
    expect(result.text).not.toContain(secretKey);
    expect(result.counts.EMAIL).toBe(1);
    expect(result.counts.API_KEY).toBe(1);
  });

  it('leaves private IPs untouched', () => {
    const result = redactText('server at 192.168.1.1 and 10.0.0.5 and 172.16.0.1');
    expect(result.text).toContain('192.168.1.1');
    expect(result.text).toContain('10.0.0.5');
    expect(result.text).toContain('172.16.0.1');
    expect(result.counts.PUBLIC_IP).toBeUndefined();
  });

  it('replaces the local username on word boundaries only', () => {
    const result = redactText('/home/dinesh/project and dinesh2 stayed', { username: 'dinesh' });
    expect(result.text).toContain('[USERNAME_1]/project');
    expect(result.text).toContain('dinesh2 stayed');
  });

  it('replaces a generic secret assignment value', () => {
    const result = redactText('api_key = "abcdef1234567890"');
    expect(result.text).toContain('api_key = "[SECRET_1]"');
    expect(result.text).not.toContain('abcdef1234567890');
  });

  it('never replaces the same span twice', () => {
    const result = redactText('mail dines@example.com twice dines@example.com');
    expect(result.text).toBe('mail [EMAIL_1] twice [EMAIL_2]');
  });
});

describe('redactExactText', () => {
  it('continues placeholder numbering already present', () => {
    const text = 'hello [EMAIL_1] from Acme Corp';
    const result = redactExactText(text, 'Acme Corp', 'COMPANY');
    expect(result.text).toBe('hello [EMAIL_1] from [COMPANY_1]');
    expect(result.count).toBe(1);
  });

  it('replaces every occurrence with one shared placeholder', () => {
    // One placeholder per kind per redaction action — matches the commontraces
    // `redact` behavior of a single [KIND_n] standing in for the value everywhere.
    const result = redactExactText('Acme and Acme', 'Acme', 'COMPANY');
    expect(result.text).toBe('[COMPANY_1] and [COMPANY_1]');
    expect(result.count).toBe(2);
  });
});

describe('parseSessionText', () => {
  it('extracts roles and text from Claude-style records', () => {
    const lines = parseSessionText(
      [
        JSON.stringify({ type: 'user', message: { content: 'fix the mount' } }),
        JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'on it' }] } }),
        'not json',
      ].join('\n'),
    );
    expect(lines[0]).toEqual({ role: 'user', text: 'fix the mount' });
    expect(lines[1]).toEqual({ role: 'assistant', text: 'on it' });
    expect(lines[2].role).toBe('unknown');
  });
});

describe('scanTraceSessions', () => {
  it('finds sessions under known agent stores and decodes the Claude folder', () => {
    const home = makeTempDir();
    const claudeFile = writeFixture(
      home,
      join('.claude', 'projects', '-Users-tester-proj-one', 'session-a.jsonl'),
      [{ type: 'user', message: { content: 'fix the mount please' } }],
    );
    const kimiFile = writeFixture(
      home,
      join(
        '.kimi-code',
        'sessions',
        'wd_testproj_abcd1234',
        'session_s1',
        'agents',
        'main',
        'wire.jsonl',
      ),
      [
        { type: 'profile.bind', agentId: 'main', systemPrompt: 'bookkeeping record' },
        {
          type: 'agent.message.appended',
          message: { message: { role: 'user', content: [{ type: 'text', text: 'kimi hello' }] } },
        },
      ],
    );
    const extra = makeTempDir();
    writeFixture(extra, 'e1.jsonl', [{ role: 'user', text: 'extra root session' }]);

    const result = scanTraceSessions({ homeDir: home, extraRoots: [extra] });

    expect(result.totalSessions).toBe(3);
    const agents = new Map(result.agents.map((group) => [group.agent, group.sessions]));
    const claude = agents.get('claude-code');
    expect(claude).toBeDefined();
    expect(claude![0].path).toBe(claudeFile);
    expect(claude![0].folder).toBe('/Users/tester/proj/one');
    expect(claude![0].firstMessage).toBe('fix the mount please');
    expect(claude![0].id).toBe(sessionIdForPath(claudeFile));
    const kimi = agents.get('kimi-code');
    expect(kimi).toBeDefined();
    expect(kimi![0].path).toBe(kimiFile);
    expect(kimi![0].folder).toBe('testproj');
    expect(kimi![0].firstMessage).toBe('kimi hello');
    expect(kimi![0].messageCount).toBe(1); // profile.bind bookkeeping is skipped
    expect(agents.get('unknown')).toBeDefined();
    expect(result.scannedRoots.length).toBeGreaterThan(0);
  });

  it('never lists credential-shaped files or directories', () => {
    const home = makeTempDir();
    const good = writeFixture(
      home,
      join('.claude', 'projects', '-Users-tester-good', 'ok.jsonl'),
      [{ type: 'user', message: { content: 'fine' } }],
    );
    writeFixture(
      home,
      join('.claude', 'projects', '-Users-tester-good', 'oauth_creds.json'),
      [{ secret: 'shape' }],
    );
    writeFixture(
      home,
      join('.kimi-code', 'sessions', 'wd_bad_abcd1234', 'credentials', 'store.json'),
      [{ secret: 'shape' }],
    );

    const result = scanTraceSessions({ homeDir: home });
    const paths = result.agents.flatMap((group) => group.sessions.map((session) => session.path));

    expect(paths).toEqual([good]);
  });

  it('filters old sessions with --since', () => {
    const home = makeTempDir();
    const fresh = writeFixture(
      home,
      join('.claude', 'projects', '-Users-tester-fresh', 'f.jsonl'),
      [{ type: 'user', message: { content: 'new work' } }],
    );
    const old = writeFixture(
      home,
      join('.claude', 'projects', '-Users-tester-old', 'o.jsonl'),
      [{ type: 'user', message: { content: 'old work' } }],
    );
    const yearAgo = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
    utimesSync(old, yearAgo, yearAgo);

    const result = scanTraceSessions({ homeDir: home, since: '6mo' });
    const paths = result.agents.flatMap((group) => group.sessions.map((session) => session.path));
    expect(paths).toContain(fresh);
    expect(paths).not.toContain(old);
  });
});

describe('parseSinceCutoff', () => {
  it('parses common spans and rejects garbage', () => {
    const now = Date.now();
    expect(parseSinceCutoff('30d', now)).toBe(now - 30 * 24 * 60 * 60 * 1000);
    expect(parseSinceCutoff('6mo', now)).toBe(now - 180 * 24 * 60 * 60 * 1000);
    expect(parseSinceCutoff('nonsense', now)).toBe(0);
    expect(parseSinceCutoff(undefined, now)).toBe(0);
  });
});

describe('prepTraceSession', () => {
  it('writes a cleaned file and a review file with placeholders and unsure names', () => {
    const dir = makeTempDir();
    const session = writeFixture(
      dir,
      'session.jsonl',
      [
        { type: 'user', message: { content: `mail dines@example.com with key ${secretKey}` } },
        { type: 'user', message: { content: 'Meeting with Dinesh Kumar about Project Falcon' } },
        { type: 'assistant', message: { content: 'done' } },
      ],
    );
    const outDir = makeTempDir();

    const result = prepTraceSession({ path: session }, { outDir, username: 'tester' });

    const cleaned = readFileSync(result.cleanedPath, 'utf8');
    expect(cleaned).toContain('[EMAIL_1]');
    expect(cleaned).toContain('[API_KEY_1]');
    expect(cleaned).not.toContain('dines@example.com');
    expect(cleaned).not.toContain(secretKey);
    expect(result.blocked).toEqual([]);

    const review = JSON.parse(readFileSync(result.reviewPath, 'utf8'));
    expect(review.counts.EMAIL).toBe(1);
    expect(review.counts.API_KEY).toBe(1);
    expect(review.unsure.some((item: { text: string }) => item.text === 'Dinesh Kumar')).toBe(true);
    expect(result.lineCount).toBe(3);
  });
});

describe('uploadTrace', () => {
  it('fails with a configuration error when no collector is set', async () => {
    const dir = makeTempDir();
    const file = join(dir, 't.cleaned.jsonl');
    writeFileSync(file, '{}\n');
    await expect(
      uploadTrace({ file, title: 'x', publish: false, env: {} }),
    ).rejects.toThrow(/Collector URL is not configured/);
  });

  it('posts the cleaned trace and returns the collector url', async () => {
    const dir = makeTempDir();
    const file = join(dir, 't.cleaned.jsonl');
    writeFileSync(file, '{"seq":1}\n');
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = (async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 't1', url: 'http://collector.example/traces/t1' }),
      } as Response;
    }) as typeof fetch;

    const result = await uploadTrace({
      file,
      title: 'Fix the mount',
      notes: 'worked',
      outcome: 'worked',
      publish: true,
      baseUrl: 'http://collector.example',
      fetchImpl: fakeFetch,
      env: {},
    });

    expect(result).toEqual({ id: 't1', url: 'http://collector.example/traces/t1', published: true });
    expect(calls[0].url).toBe('http://collector.example/traces');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.publish).toBe(true);
    expect(body.title).toBe('Fix the mount');
    expect(body.trace).toBe('{"seq":1}\n');
  });
});

describe('deleteTrace', () => {
  it('sends a DELETE to the collector', async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    const fakeFetch = (async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method });
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    const result = await deleteTrace({
      id: 't1',
      baseUrl: 'http://collector.example',
      fetchImpl: fakeFetch,
      env: {},
    });

    expect(result.deleted).toBe(true);
    expect(calls[0].method).toBe('DELETE');
    expect(calls[0].url).toBe('http://collector.example/traces/t1');
  });
});
