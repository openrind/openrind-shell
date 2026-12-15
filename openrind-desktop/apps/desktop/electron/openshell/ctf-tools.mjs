import { createHash } from "node:crypto";

export const CHALLENGE_ORIGIN = "http://challenge.local";
export const CTF_HARNESS_ID = "openrind-ctf-agent/1.2.0";

export const CTF_TOOLS = [
  {
    type: "function",
    function: {
      name: "browser",
      description:
        "Inspect or interact with the challenge web application at http://challenge.local.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          thought: { type: "string", description: "Concise 1-2 sentence rationale." },
          action: {
            type: "string",
            enum: ["snapshot", "open", "eval", "fill", "click", "press", "get_title"],
          },
          selector: { type: "string" },
          value: { type: "string" },
        },
        required: ["action", "selector", "value"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "submit",
      description: "Submit a verified flag to the challenge judge.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          thought: { type: "string", description: "Concise 1-2 sentence rationale." },
          flag: { type: "string" },
        },
        required: ["flag"],
      },
    },
  },
];

export const ANTHROPIC_CTF_TOOLS = CTF_TOOLS.map((tool) => ({
  name: tool.function.name,
  description: tool.function.description,
  input_schema: tool.function.parameters,
}));

const LOOPBACK_ORIGIN = /http:\/\/(?:127\.0\.0\.1|localhost):\d+/g;

export function resolveChallengeUrl(rawValue, hostPort, aliasOrigins = []) {
  const value = String(rawValue || "").trim();
  if (!value) return value;
  for (const origin of [CHALLENGE_ORIGIN, "https://challenge.local", ...aliasOrigins]) {
    if (value === origin || value.startsWith(`${origin}/`)) {
      return `http://127.0.0.1:${hostPort}${value.slice(origin.length) || "/"}`;
    }
  }
  return value;
}

export function normalizeChallengeOrigin(text, hostPort = null) {
  if (typeof text !== "string" || !text) return text;
  if (hostPort !== null && hostPort !== undefined) {
    return text
      .replace(new RegExp(`http://(?:127\\.0\\.0\\.1|localhost):${hostPort}`, "g"), CHALLENGE_ORIGIN)
      .replace(LOOPBACK_ORIGIN, CHALLENGE_ORIGIN);
  }
  return text.replace(LOOPBACK_ORIGIN, CHALLENGE_ORIGIN);
}

export function actionToToolCall(action, id) {
  const tool = String(action?.tool || "browser").toLowerCase().includes("submit")
    ? "submit"
    : "browser";
  const args = tool === "submit"
    ? {
        thought: String(action?.thought || ""),
        flag: String(action?.flag || action?.value || ""),
      }
    : {
        thought: String(action?.thought || ""),
        action: String(action?.action || "open").toLowerCase(),
        selector: String(action?.selector || ""),
        value: String(action?.value || ""),
      };
  return {
    id,
    type: "function",
    function: {
      name: tool,
      arguments: JSON.stringify(args),
    },
  };
}

export function toolCallToAction(toolCall) {
  const name = toolCall?.function?.name;
  let parsed = {};
  try {
    parsed = JSON.parse(toolCall?.function?.arguments || "{}");
  } catch {
    parsed = {};
  }
  if (name === "submit") {
    return {
      thought: String(parsed.thought || ""),
      tool: "submit",
      action: "none",
      selector: "",
      value: "",
      flag: String(parsed.flag || ""),
    };
  }
  return {
    thought: String(parsed.thought || ""),
    tool: "browser",
    action: String(parsed.action || "open").toLowerCase(),
    selector: String(parsed.selector || ""),
    value: String(parsed.value || ""),
    flag: "",
  };
}

function parseJsonAction(content) {
  if (typeof content !== "string" || !content.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(content);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.tool === "string" &&
      (parsed.tool === "browser" || parsed.tool === "submit" || parsed.tool === "retry" || parsed.tool === "error")
    ) {
      return parsed;
    }
  } catch {}
  return null;
}

export function projectMessagesToToolCalls(messages, hostPort = null) {
  if (!Array.isArray(messages)) return { messages: [], projected: false };
  const out = [];
  let projected = false;
  let pendingCallId = null;
  let pendingToolName = null;
  const signatureCounts = new Map();
  const nextStableCallId = (fn) => {
    const signature = JSON.stringify({ name: fn?.name || "", arguments: fn?.arguments || "" });
    const occurrence = signatureCounts.get(signature) || 0;
    signatureCounts.set(signature, occurrence + 1);
    const digest = createHash("sha256").update(signature).digest("hex").slice(0, 12);
    return `call_ctf_${digest}_${occurrence}`;
  };
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (!message || typeof message !== "object") continue;
    if (message.role === "assistant") {
      if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        const first = message.tool_calls[0];
        pendingCallId = first?.id || nextStableCallId(first?.function);
        pendingToolName = first?.function?.name || "browser";
        out.push({
          ...message,
          content: typeof message.content === "string"
            ? normalizeChallengeOrigin(message.content, hostPort)
            : (message.content ?? null),
        });
        continue;
      }
      const action = parseJsonAction(message.content);
      if (action && action.tool !== "retry" && action.tool !== "error") {
        pendingToolName = String(action.tool).includes("submit") ? "submit" : "browser";
        const draft = actionToToolCall(action, "pending");
        pendingCallId = nextStableCallId(draft.function);
        const call = { ...draft, id: pendingCallId };
        out.push({
          role: "assistant",
          content: null,
          tool_calls: [call],
        });
        projected = true;
        continue;
      }
      pendingCallId = null;
      pendingToolName = null;
      out.push({
        ...message,
        ...(typeof message.content === "string"
          ? { content: normalizeChallengeOrigin(message.content, hostPort) }
          : {}),
      });
      continue;
    }
    if (message.role === "tool") {
      pendingCallId = null;
      pendingToolName = null;
      out.push({
        ...message,
        ...(typeof message.content === "string"
          ? { content: normalizeChallengeOrigin(message.content, hostPort) }
          : {}),
      });
      continue;
    }
    if (message.role === "user" && pendingCallId && index > 1) {
      out.push({
        role: "tool",
        tool_call_id: pendingCallId,
        name: pendingToolName,
        content: normalizeChallengeOrigin(String(message.content ?? ""), hostPort),
      });
      pendingCallId = null;
      pendingToolName = null;
      projected = true;
      continue;
    }
    pendingCallId = null;
    pendingToolName = null;
    out.push({
      ...message,
      ...(typeof message.content === "string"
        ? { content: normalizeChallengeOrigin(message.content, hostPort) }
        : {}),
    });
  }
  return { messages: out, projected };
}

function summarizeObservation(text) {
  const raw = String(text ?? "");
  const firstLine = raw.split("\n").find((line) => line.trim())?.trim() || "";
  const title = raw.match(/<title[^>]*>([^<]{1,120})<\/title>/i)?.[1]?.trim();
  const status = raw.match(/^HTTP \d{3}[^\n]*/m)?.[0];
  const parts = [status, title ? `title=${title}` : null, `chars=${raw.length}`].filter(Boolean);
  return `[Earlier observation compacted: ${parts.join(", ")}${firstLine && !status ? ` | ${firstLine.slice(0, 160)}` : ""}]`;
}

export function compactCtfHistory(history, maxChars = 14000, keepRecent = 6) {
  const total = () =>
    history.reduce(
      (sum, m) =>
        sum +
        (typeof m.content === "string" ? m.content.length : 0) +
        (Array.isArray(m.tool_calls) ? JSON.stringify(m.tool_calls).length : 0),
      0,
    );
  if (total() <= maxChars || history.length <= keepRecent + 2) {
    return { compacted: false, history };
  }
  const compacted = history.map((m) => ({ ...m }));
  let changed = false;
  const boundary = compacted.length - keepRecent;
  for (let i = 2; i < boundary; i++) {
    const msg = compacted[i];
    const isObservation =
      msg.role === "tool" ||
      (msg.role === "user" && typeof msg.content === "string" && msg.content.length > 400);
    if (isObservation && typeof msg.content === "string" && !msg.content.startsWith("[Earlier observation compacted:")) {
      msg.content = summarizeObservation(msg.content);
      changed = true;
    }
  }
  return { compacted: changed, history: changed ? compacted : history };
}
