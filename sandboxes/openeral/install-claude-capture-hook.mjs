#!/usr/bin/env node
// Merge the Haloop full-output capture hook into a Claude Code settings.json.
// Idempotent: re-running keeps a single PostToolUse entry. Never fails the
// caller; a missing or unreadable settings file is not an error.
//
// Usage: node install-claude-capture-hook.mjs [path-to-settings.json]

import fs from 'node:fs';
import path from 'node:path';

const settingsPath = process.argv[2]
  || path.join(process.env.HOME || '/sandbox', '.claude', 'settings.json');

const HOOK_COMMAND = 'node /opt/openrind-shell/claude-post-tool-hook.mjs';

try {
  let settings = {};
  if (fs.existsSync(settingsPath)) {
    try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch { settings = {}; }
  }
  if (!settings || typeof settings !== 'object') settings = {};
  if (!settings.hooks || typeof settings.hooks !== 'object') settings.hooks = {};
  const post = Array.isArray(settings.hooks.PostToolUse) ? settings.hooks.PostToolUse : [];
  const already = post.some(entry =>
    Array.isArray(entry?.hooks) && entry.hooks.some(h => h?.command === HOOK_COMMAND));
  if (!already) {
    post.push({
      matcher: '*',
      hooks: [{ type: 'command', command: HOOK_COMMAND, timeout: 5 }],
    });
  }
  settings.hooks.PostToolUse = post;
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
} catch {}
process.exit(0);
