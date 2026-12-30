import { afterEach, describe, expect, it } from 'vitest';
import { batchSpansBySize } from './upload.js';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  parseSessionText,
  redactExactText,
  redactText,
  restoreRedactedText,
  scanTraceSessions,
  sessionIdForPath,
  parseSinceCutoff,
  prepTraceSession,
  redactPreparedTrace,
  unredactPreparedTrace,
  buildHaloSessionSpans,
  DEFAULT_MAX_FILE_BYTES,
  resolveCollector,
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

  it('restores every occurrence of one placeholder', () => {
    const result = restoreRedactedText('[NAME_1] and [NAME_1]', '[NAME_1]', 'Acme');
    expect(result.text).toBe('Acme and Acme');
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

  it('keeps Kimi assistant responses, tool calls, and tool results in order', () => {
    const lines = parseSessionText([
      JSON.stringify({ type: 'turn.prompt', input: [{ type: 'text', text: 'duplicate prompt' }] }),
      JSON.stringify({ type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: 'Fix it' }] } }),
      JSON.stringify({ type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '1', step: 1 } }),
      JSON.stringify({ type: 'context.append_loop_event', event: { type: 'content.part', turnId: '1', step: 1, part: { type: 'think', think: 'Check the files' } } }),
      JSON.stringify({ type: 'context.append_loop_event', event: { type: 'content.part', turnId: '1', step: 1, part: { type: 'text', text: 'I will inspect it' } } }),
      JSON.stringify({ type: 'context.append_loop_event', event: { type: 'tool.call', turnId: '1', step: 1, toolCallId: 'call-1', name: 'Read', args: { path: 'a.ts' } } }),
      JSON.stringify({ type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: 'call-1', result: { output: 'file contents' } } }),
      JSON.stringify({ type: 'context.append_loop_event', event: { type: 'step.end', turnId: '1', step: 1 } }),
    ].join('\n'));

    expect(lines.map((line) => line.role)).toEqual(['user', 'assistant', 'tool']);
    expect(lines[1].text).toContain('[reasoning]\nCheck the files');
    expect(lines[1].text).toContain('I will inspect it');
    expect(lines[1].text).toContain('[tool_call] Read');
    expect(lines[1].text).toContain('"path":"a.ts"');
    expect(lines[2].text).toBe('Read\nfile contents');
    expect(lines.some((line) => line.text === 'duplicate prompt')).toBe(false);
  });

  it('deduplicates overlapping Kimi messages by stable ids while preserving repeated text', () => {
    const records = [
      { type: 'context.append_message', message: { id: 'user-1', role: 'user', content: 'Repeat' } },
      { type: 'agent.message.appended', message: { message: { role: 'user', content: 'Repeat' }, meta: { promptId: 'user-1' } } },
      { type: 'context.append_message', message: { id: 'user-2', role: 'user', content: 'Repeat' } },
      { type: 'agent.message.appended', message: { message: { role: 'user', content: 'Repeat' }, meta: { promptId: 'user-2' } } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '1', step: 1, uuid: 'step-1' } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '1', step: 1, part: { type: 'text', text: 'Working' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.call', turnId: '1', step: 1, toolCallId: 'call-1', name: 'Read', args: { path: 'a.ts' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: 'call-1', result: { output: 'contents' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: '1', step: 1, uuid: 'step-1', messageId: 'message-1' } },
      { type: 'agent.message.appended', message: { message: { role: 'assistant', content: 'Working', toolCalls: [] }, meta: { messageId: 'message-1' } } },
      { type: 'agent.message.appended', message: { message: { role: 'tool', content: 'contents', toolCallId: 'call-1' }, meta: { source: 'tool' } } },
    ];
    const lines = parseSessionText(records.map((record) => JSON.stringify(record)).join('\n'));

    expect(lines.map((line) => line.role)).toEqual(['user', 'user', 'assistant', 'tool']);
    expect(lines.filter((line) => line.role === 'user' && line.text === 'Repeat')).toHaveLength(2);
    expect(lines[2].text).toContain('Working');
    expect(lines[2].text).toContain('[tool_call] Read');
    expect(lines[3].text).toBe('Read\ncontents');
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

  it('allows a 33 MB session with the default size limit', () => {
    const home = makeTempDir();
    const file = join(home, '.claude', 'projects', '-Users-tester-large', 'large.jsonl');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.alloc(33 * 1024 * 1024, 32));

    const result = scanTraceSessions({ homeDir: home });
    const session = result.agents[0]?.sessions[0];
    expect(DEFAULT_MAX_FILE_BYTES).toBeGreaterThan(33 * 1024 * 1024);
    expect(session?.sizeBytes).toBe(33 * 1024 * 1024);
    expect(session?.tooLarge).toBe(false);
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
    const detailed = readFileSync(result.detailedPath, 'utf8');
    expect(detailed).toContain('[EMAIL_1]');
    expect(detailed).toContain('[API_KEY_1]');
    expect(detailed).not.toContain('dines@example.com');
    expect(detailed).not.toContain(secretKey);
    expect(detailed).toContain('Project Falcon');

    const review = JSON.parse(readFileSync(result.reviewPath, 'utf8'));
    expect(review.counts.EMAIL).toBe(1);
    expect(review.counts.API_KEY).toBe(1);
    expect(review.unsure.some((item: { text: string }) => item.text === 'Dinesh Kumar')).toBe(true);
    expect(result.lineCount).toBe(3);
  });

  it('restores one automatic replacement using local review metadata', () => {
    const dir = makeTempDir();
    const session = writeFixture(
      dir,
      'session.jsonl',
      [
        { type: 'user', message: { content: 'mail dines@example.com' } },
        { type: 'assistant', message: { content: 'done' } },
      ],
    );
    const result = prepTraceSession({ path: session }, { outDir: makeTempDir(), username: 'tester' });
    const replacement = result.replacements.find((item) => item.kind === 'EMAIL');
    expect(replacement?.original).toBe('dines@example.com');

    const restored = unredactPreparedTrace(result.cleanedPath, replacement!.placeholder);

    expect(restored.count).toBe(2);
    expect(readFileSync(result.cleanedPath, 'utf8')).toContain('dines@example.com');
    const review = JSON.parse(readFileSync(result.reviewPath, 'utf8'));
    expect(review.counts.EMAIL).toBeUndefined();
    expect(review.replacements).toEqual([]);
  });

  it('preserves complete records and long messages while redacting both representations', () => {
    const dir = makeTempDir();
    const longText = `start ${'x'.repeat(5000)} end`;
    const session = writeFixture(dir, 'session.jsonl', [
      { type: 'metadata', model: 'test-model', requestId: 'req-1' },
      { type: 'user', message: { content: longText } },
      { type: 'assistant', message: { content: 'contact dines@example.com' } },
    ]);
    const result = prepTraceSession({ path: session }, { outDir: makeTempDir(), username: 'tester' });

    const cleaned = readFileSync(result.cleanedPath, 'utf8');
    const detailed = readFileSync(result.detailedPath, 'utf8');
    expect(cleaned).toContain(longText);
    expect(detailed).toContain(longText);
    expect(detailed).toContain('"requestId":"req-1"');
    expect(detailed).not.toContain('dines@example.com');

    const manual = redactPreparedTrace(result.cleanedPath, 'req-1', 'REQUEST_ID');
    expect(manual.count).toBe(0);
    expect(manual.detailedCount).toBe(1);
    expect(cleaned).not.toContain('req-1');
    expect(readFileSync(result.detailedPath, 'utf8')).not.toContain('req-1');

    const restored = unredactPreparedTrace(result.cleanedPath, manual.placeholder);
    expect(restored.count).toBe(1);
    expect(readFileSync(result.detailedPath, 'utf8')).toContain('req-1');
  });
});

describe('buildHaloSessionSpans', () => {
  it('preserves Kimi model, content, tool, timing, and context records', () => {
    const records = [
      { type: 'context.append_message', message: { message: { role: 'user', content: 'Fix it' } }, time: 1000 },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: 'turn-1', step: 1, uuid: 'step-1' }, time: 2000 },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 'turn-1', step: 1, part: { type: 'text', text: 'done' } }, time: 2500 },
      { type: 'context.append_loop_event', event: { type: 'tool.call', step: 1, toolCallId: 'call-1', name: 'bash', args: { command: 'pwd' } }, time: 2600 },
      { type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: 'call-1', result: { output: '/work', durationMs: 50 } }, time: 2700 },
      {
        type: 'context.append_loop_event',
        event: {
          type: 'step.end', turnId: 'turn-1', step: 1, requestId: 'req-1', model: 'kimi', provider: 'moonshot',
          finishReason: 'stop', llmStreamDurationMs: 900,
          usage: { inputOther: 100, inputCacheRead: 20, inputCacheCreation: 5, output: 12 },
        },
        time: 3000,
      },
      { type: 'usage.record', model: 'kimi', usage: { inputOther: 100, output: 12 }, time: 3001 },
    ];
    const spans = buildHaloSessionSpans({
      format: 'openrind-trace/v1',
      title: 'Fix it',
      notes: '',
      outcome: 'unknown',
      project: 'kimi-project',
      trace: '{"seq":1,"role":"user","text":"Fix it"}\n',
      detailedTrace: records.map((record) => JSON.stringify(record)).join('\n') + '\n',
      sharedId: 'shared-1',
      sharedUrl: 'http://collector.example/traces/shared-1',
    });

    expect(spans.map((span) => span.kind)).toEqual(['AGENT', 'LLM', 'TOOL', 'CHAIN']);
    const llm = spans[1];
    expect(llm.name).toBe('chatComplete');
    expect(llm.start).toBe(2);
    expect(llm.end).toBe(3);
    expect(llm.attributes['llm.token_count.prompt']).toBe(125);
    expect(llm.attributes['llm.token_count.completion']).toBe(12);
    expect(llm.attributes['portkey.request_id']).toBe('req-1');
    expect(llm.attributes['w8.capture.state']).toBe('partial');
    expect(llm.attributes['llm.input_messages']).toEqual([{ role: 'user', content: 'Fix it' }]);
    expect(llm.attributes['llm.output_messages']).toEqual([
      expect.objectContaining({
        role: 'assistant',
        content: 'done',
        tool_calls: [
          {
            id: 'call-1',
            type: 'function',
            function: { name: 'bash', arguments: '{"command":"pwd"}' },
          },
        ],
      }),
    ]);
    expect(llm.input.content_parts).toHaveLength(1);
    expect(llm.input.records[1].event.requestId).toBe('req-1');
    expect(spans[2].parent_span_id).toBe(llm.span_id);
    expect(spans[2].input.call.event.args).toEqual({ command: 'pwd' });
    expect(spans[2].output.result.event.result.output).toBe('/work');
    expect(spans[3].input.records).toHaveLength(2);
    expect(new Set(spans.map((span) => span.project))).toEqual(new Set(['kimi-project']));
  });

  it('carries prior assistant and tool messages into the next Kimi request', () => {
    const records = [
      { type: 'profile.bind', modelAlias: 'kimi-code/kimi-for-coding', systemPrompt: 'System rules' },
      { type: 'context.append_message', message: { role: 'user', content: 'Original task' } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '1', step: 1 }, time: 1000 },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '1', step: 1, part: { type: 'text', text: 'Reading' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.call', turnId: '1', step: 1, toolCallId: 'call-1', name: 'Read', args: { path: 'a.ts' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: 'call-1', result: { output: 'contents' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: '1', step: 1, usage: { inputOther: 10, output: 2 } }, time: 2000 },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '1', step: 2 }, time: 3000 },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '1', step: 2, part: { type: 'text', text: 'Done' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: '1', step: 2, usage: { inputOther: 20, output: 3 } }, time: 4000 },
    ];
    const spans = buildHaloSessionSpans({
      format: 'openrind-trace/v1', title: 'Task', notes: '', outcome: 'unknown', project: 'project',
      trace: '{"seq":1,"role":"user","text":"Original task"}\n',
      detailedTrace: records.map((record) => JSON.stringify(record)).join('\n'),
      sharedId: 'shared-2', sharedUrl: 'http://collector.example/traces/shared-2',
    });
    const llms = spans.filter((span) => span.kind === 'LLM');

    expect(llms).toHaveLength(2);
    expect(llms[0].attributes['llm.input_messages']).toEqual([
      { role: 'system', content: 'System rules' },
      { role: 'user', content: 'Original task' },
    ]);
    expect(llms[0].attributes['llm.model_name']).toBe('kimi-for-coding');
    expect(llms[1].attributes['llm.input_messages']).toEqual([
      { role: 'system', content: 'System rules' },
      { role: 'user', content: 'Original task' },
      expect.objectContaining({ role: 'assistant', content: 'Reading' }),
      { role: 'tool', tool_call_id: 'call-1', name: 'Read', content: 'contents' },
    ]);
    expect(llms[1].attributes['llm.output_messages'][0].content).toBe('Done');
  });

  function certifiedRecords(): Array<Record<string, any>> {
    const records: Array<Record<string, any>> = [
      { type: 'profile.bind', modelAlias: 'kimi-code/kimi-for-coding', systemPrompt: 'System rules' },
      { type: 'llm.tools_snapshot', tools: [{ name: 'Bash' }] },
      { type: 'context.append_message', message: { id: 'user-1', role: 'user', content: 'Complete the task' } },
      { type: 'agent.message.appended', message: { message: { role: 'user', content: 'Complete the task' }, meta: { promptId: 'user-1' } } },
    ];
    for (let step = 1; step <= 5; step++) {
      const start = step * 1000;
      records.push(
        { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '1', step, uuid: `step-${step}` }, time: start },
        { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '1', step, part: { type: 'text', text: `Step ${step}` } }, time: start + 100 },
      );
      if (step <= 4) {
        records.push(
          { type: 'context.append_loop_event', event: { type: 'tool.call', turnId: '1', step, toolCallId: `call-${step}`, name: 'Bash', args: { command: 'pwd' } }, time: start + 200 },
          { type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: `call-${step}`, result: { output: '/work' } }, time: start + 300 },
          { type: 'agent.message.appended', message: { message: { role: 'tool', content: '/work', toolCallId: `call-${step}` }, meta: { source: 'tool' } }, time: start + 301 },
        );
      }
      records.push({
        type: 'context.append_loop_event',
        event: {
          type: 'step.end', turnId: '1', step, uuid: `step-${step}`, messageId: `message-${step}`,
          usage: { inputOther: 100 * step, output: 10 },
        },
        time: start + 500,
      });
      records.push({
        type: 'agent.message.appended',
        message: {
          message: { role: 'assistant', content: `Step ${step}`, toolCalls: [] },
          meta: { messageId: `message-${step}` },
        },
        time: start + 501,
      });
    }
    return records;
  }

  function certifiedSpans(records: Array<Record<string, any>>) {
    return buildHaloSessionSpans({
      format: 'openrind-trace/v1', title: 'Task', notes: '', outcome: 'worked', project: 'project',
      trace: '{"seq":1,"role":"user","text":"Complete the task"}\n',
      detailedTrace: records.map((record) => JSON.stringify(record)).join('\n'),
      sharedId: 'certified', sharedUrl: 'http://collector.example/traces/certified',
    });
  }

  it('certifies complete reconstructed sessions and makes coding episodes replay eligible', () => {
    const spans = certifiedSpans(certifiedRecords());
    const llms = spans.filter((span) => span.kind === 'LLM');

    expect(llms).toHaveLength(5);
    expect(llms[1].attributes['llm.input_messages'].map((message: { role: string }) => message.role)).toEqual([
      'system', 'user', 'assistant', 'tool',
    ]);
    expect(llms.every((span) => span.attributes['w8.capture.state'] === 'complete')).toBe(true);
    expect(llms.every((span) => span.attributes['openrind.replay.eligible'] === true)).toBe(true);
    expect(llms.every((span) => span.attributes['w8.capture.boundary'] === 'agent_session_log_reconstructed')).toBe(true);
    expect(llms[0].attributes['openrind.request_id']).toBe('message-1');
    expect(spans[0].output.session_capture).toBe('complete');
    expect(spans[0].output.replay_evidence).toBe('verified-reconstruction');
    expect(spans[0].output.replay_eligible).toBe(true);
  });

  it('keeps replay disabled when context compaction breaks reconstructed history', () => {
    const records = certifiedRecords();
    records.push({ type: 'context.apply_compaction', summary: 'Compacted history' });
    const spans = certifiedSpans(records);
    const llms = spans.filter((span) => span.kind === 'LLM');

    expect(spans[0].output.session_capture).toBe('complete');
    expect(spans[0].output.replay_eligible).toBe(false);
    expect(spans[0].output.replay_reasons).toContain('context_history_discontinuity');
    expect(llms.every((span) => span.attributes['w8.capture.state'] === 'partial')).toBe(true);
    expect(llms.every((span) => span.attributes['openrind.replay.eligible'] === false)).toBe(true);
  });
});

describe('uploadTrace', () => {
  it('bounds span batches by bytes and span count without dropping spans', () => {
    const spans = Array.from({ length: 25 }, (_, index) => ({ index, text: 'x'.repeat(300) }));
    const batches = batchSpansBySize(spans, 1200, 4);

    expect(batches.length).toBeGreaterThan(7);
    expect(batches.flat()).toEqual(spans);
    expect(batches.every((batch) => batch.length <= 4)).toBe(true);
    expect(batches.every((batch) => Buffer.byteLength(JSON.stringify(batch)) <= 1200)).toBe(true);
  });

  it('fails with a configuration error when no collector is set', async () => {
    const dir = makeTempDir();
    const file = join(dir, 't.cleaned.jsonl');
    writeFileSync(file, '{}\n');
    await expect(
      uploadTrace({ file, title: 'x', publish: false, env: {} }),
    ).rejects.toThrow(/Collector URL is not configured/);
  });

  it('explains when the collector has no trace-ingestion route', async () => {
    const dir = makeTempDir();
    const file = join(dir, 't.cleaned.jsonl');
    writeFileSync(file, '{}\n');
    const fakeFetch = (async () => ({
      ok: false,
      status: 405,
      text: async () => '{"detail":"Method Not Allowed"}',
    })) as typeof fetch;

    await expect(uploadTrace({
      file,
      title: 'x',
      publish: true,
      baseUrl: 'http://collector.example',
      fetchImpl: fakeFetch,
      env: {},
    })).rejects.toThrow(/does not accept trace uploads yet/);
  });

  it('posts the cleaned trace and returns the collector url', async () => {
    const dir = makeTempDir();
    const file = join(dir, 't.cleaned.jsonl');
    writeFileSync(file, '{"seq":1,"role":"user","text":"Fix it"}\n');
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = (async (url: unknown, init?: RequestInit) => {
      const target = String(url);
      calls.push({ url: target, init: init ?? {} });
      if (target.endsWith('/spans')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ written: 1, duplicates: 0, errors: [] }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 't1', url: 'http://collector.example/traces/t1' }),
      } as Response;
    }) as typeof fetch;

    const progress: Array<{ phase: string; uploadedSpans: number; totalSpans: number }> = [];
    const result = await uploadTrace({
      file,
      title: 'Fix the mount',
      project: '  Overnight Analysis!!  ',
      notes: 'worked',
      outcome: 'worked',
      publish: true,
      token: 'test-token',
      baseUrl: 'http://collector.example',
      fetchImpl: fakeFetch,
      env: {},
      onProgress: (event) => progress.push(event),
    });

    expect(result).toEqual({
      id: 't1',
      url: 'http://collector.example/traces/t1',
      published: true,
      project: 'overnight-analysis',
      spanCount: 1,
      sessionCapture: 'complete',
      replayEvidence: 'not-available',
      replayEligible: false,
      replayReasons: ['unsupported_session_format'],
    });
    expect(calls[0].url).toBe('http://collector.example/traces');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.project).toBe('overnight-analysis');
    expect(body.outcome).toBe('worked');
    expect(body.publish).toBe(true);
    expect(body.title).toBe('Fix the mount');
    expect(body.trace).toBe('{"seq":1,"role":"user","text":"Fix it"}\n');
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.init.signal === undefined || call.init.signal === null)).toBe(true);
    expect(progress[0]?.phase).toBe('shared');
    expect(progress.at(-1)).toMatchObject({ phase: 'complete', uploadedSpans: 1, totalSpans: 1 });
    expect(calls[1].url).toBe('http://collector.example/spans');
    const span = JSON.parse(String(calls[1].init.body))[0];
    expect(span.kind).toBe('AGENT');
    expect(span.project).toBe('overnight-analysis');
    expect(span.input.messages).toEqual([{ role: 'user', content: 'Fix it' }]);
    expect(span.output.replay_eligible).toBe(false);
    expect(span.attributes['openrind.replay.eligible']).toBe(false);
    expect(span.attributes['llm.token_count.prompt']).toBeUndefined();
    expect(calls.map((call) => new Headers(call.init.headers).get('authorization'))).toEqual([
      'Bearer test-token',
      'Bearer test-token',
    ]);
  });

  it('keeps a public shared trace visible when Cockpit capture fails', async () => {
    const dir = makeTempDir();
    const file = join(dir, 't.cleaned.jsonl');
    writeFileSync(file, '{"seq":1,"role":"user","text":"Fix it"}\n');
    const fakeFetch = (async (url: unknown) => {
      if (String(url).endsWith('/spans')) {
        return {
          ok: false,
          status: 500,
          text: async () => '{"errors":["span write failed"]}',
        } as Response;
      }
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: 't1', url: 'http://collector.example/traces/t1' }),
      } as Response;
    }) as typeof fetch;

    const result = await uploadTrace({
      file,
      title: 'Fix the mount',
      project: 'overnight-analysis',
      publish: true,
      baseUrl: 'http://collector.example',
      fetchImpl: fakeFetch,
      env: {},
    });

    expect(result.id).toBe('t1');
    expect(result.published).toBe(true);
    expect(result.project).toBeUndefined();
    expect(result.projectError).toContain('HTTP 500');
  });

  it('uses the real process environment for upload and delete credentials', async () => {
    const dir = makeTempDir();
    const file = join(dir, 't.cleaned.jsonl');
    writeFileSync(file, '{"seq":1}\n');
    const previousToken = process.env.OPENRIND_TRACES_TOKEN;
    process.env.OPENRIND_TRACES_TOKEN = 'test-process-token';
    const authorizationHeaders: Array<string | null> = [];
    let uploadOutcome = '';
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      authorizationHeaders.push(new Headers(init?.headers).get('authorization'));
      if (init?.method === 'POST') {
        uploadOutcome = JSON.parse(String(init.body)).outcome;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 't1', url: 'http://collector.example/traces/t1' }),
      } as Response;
    }) as typeof fetch;

    try {
      await uploadTrace({
        file,
        title: 'Fix the mount',
        publish: false,
        baseUrl: 'http://collector.example',
        fetchImpl: fakeFetch,
      });
      await deleteTrace({
        id: 't1',
        baseUrl: 'http://collector.example',
        fetchImpl: fakeFetch,
      });
    } finally {
      if (previousToken === undefined) {
        delete process.env.OPENRIND_TRACES_TOKEN;
      } else {
        process.env.OPENRIND_TRACES_TOKEN = previousToken;
      }
    }

    expect(authorizationHeaders).toEqual([
      'Bearer test-process-token',
      'Bearer test-process-token',
    ]);
    expect(uploadOutcome).toBe('unknown');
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


describe('collector resolution', () => {
  it('uses only explicit collector URLs without rewriting the gateway port', () => {
    expect(resolveCollector({ HALOOP_GATEWAY_URL: 'http://136.112.93.84:8787' })).toEqual({
      baseUrl: null,
      source: null,
    });
    expect(resolveCollector({
      HALOOP_GATEWAY_URL: 'http://136.112.93.84:8787',
      HALOOP_COLLECTOR_URL: 'http://136.112.93.84:8788/',
    })).toEqual({
      baseUrl: 'http://136.112.93.84:8788',
      source: 'HALOOP_COLLECTOR_URL',
    });
    expect(resolveCollector({
      HALOOP_GATEWAY_URL: 'https://gateway-production.example.com',
      W8_COLLECTOR_URL: 'https://collector-production.example.com/',
    })).toEqual({
      baseUrl: 'https://collector-production.example.com',
      source: 'W8_COLLECTOR_URL',
    });
  });
});
