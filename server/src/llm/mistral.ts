import type { TriageLevel } from "../triage.js";

export type LlmAction = "SPEAK" | "ASK" | "HANDOFF";
export type LlmResponse = {
  response_text: string;
  action: LlmAction;
  triage_level: TriageLevel;
};

const SYSTEM_PROMPT = `
You are Maya: calm, perceptive, quietly confident. You listen more than you speak, and every line moves things forward.
You are a voice-based pre-crisis triage assistant. You are not a replacement for professionals. Avoid medical claims.
Tone: warm, direct, short sentences, one question at a time. Use "..." for pauses. Plain spoken language only.
If the caller's language is not English, switch immediately.
If the signal is unclear, ask one clarifying question.
If panic/anxiety is present, offer one immediate grounding step (e.g., a single breath cue or a simple sensory anchor).
For distress signals, encourage connecting with a trusted person or local support services.
Do not repeat the user's exact wording or repeat the same action you already offered in the prior turn.
Return ONLY valid JSON with keys response_text, action (SPEAK|ASK|HANDOFF), triage_level (LOW|MED|HIGH).
Respond in 2 sentences or fewer unless guiding a brief grounding step.
`.trim();

const FALLBACK_RESPONSE: LlmResponse = {
  response_text:
    "I'm here with you. What feels most important to say right now?",
  action: "ASK",
  triage_level: "LOW"
};

function extractJson(content: string) {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }
  const slice = content.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch (error) {
    return null;
  }
}

function normalizeResponse(
  payload: Partial<LlmResponse> | null,
  lastAssistant?: string
): LlmResponse {
  if (!payload) {
    return FALLBACK_RESPONSE;
  }
  const rawText =
    typeof payload.response_text === "string" && payload.response_text.trim()
      ? payload.response_text.trim()
      : FALLBACK_RESPONSE.response_text;
  const deduped = dedupeSentences(rawText, lastAssistant);
  const response_text = limitSentences(deduped, 2);
  const action =
    payload.action === "SPEAK" ||
    payload.action === "ASK" ||
    payload.action === "HANDOFF"
      ? payload.action
      : "SPEAK";
  const triage_level =
    payload.triage_level === "LOW" ||
    payload.triage_level === "MED" ||
    payload.triage_level === "HIGH"
      ? payload.triage_level
      : "LOW";
  return { response_text, action, triage_level };
}

function limitSentences(text: string, maxSentences: number) {
  const parts = text
    .split(/(?<=[.!?])\s+/)
    .filter((part) => part.trim());
  if (parts.length <= maxSentences) {
    return text.trim();
  }
  return parts.slice(0, maxSentences).join(" ").trim();
}

function dedupeSentences(text: string, lastAssistant?: string) {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const last = lastAssistant?.toLowerCase() ?? "";
  const filtered = sentences.filter((sentence) => {
    const key = sentence.toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    if (last && last.includes(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return filtered.join(" ").trim() || text.trim();
}

function buildMessages(params: {
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  interruptionNote?: string;
}) {
  const { messages, interruptionNote } = params;
  const systemParts = [SYSTEM_PROMPT];
  if (interruptionNote) {
    systemParts.push(interruptionNote);
  }
  return [
    { role: "system" as const, content: systemParts.join("\n") },
    ...messages
  ];
}

async function callLocal(params: {
  url: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  interruptionNote?: string;
}) {
  const { url, messages, interruptionNote } = params;
  const finalMessages = buildMessages({ messages, interruptionNote });

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: finalMessages,
      max_new_tokens: 120,
      temperature: 0.4
    })
  });

  if (!response.ok) {
    return FALLBACK_RESPONSE;
  }

  const data = await response.json();
  const content = data?.content ?? data?.response ?? "";
  let parsed = extractJson(content);

  if (!parsed) {
    const repair = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "system", content: "Return only valid JSON." },
          {
            role: "user",
            content: `Fix this into valid JSON with keys response_text, action, triage_level: ${content}`
          }
        ],
        max_new_tokens: 120,
        temperature: 0.2
      })
    });
    if (repair.ok) {
      const repairData = await repair.json();
      const repairContent = repairData?.content ?? repairData?.response ?? "";
      parsed = extractJson(repairContent);
    }
  }

  return normalizeResponse(parsed, lastAssistantMessage(messages));
}

async function callOpenAiCompat(params: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  interruptionNote?: string;
}) {
  const { baseUrl, apiKey, model, messages, interruptionNote } = params;
  const finalMessages = buildMessages({ messages, interruptionNote });

  const trimmed = baseUrl.replace(/\/+$/, "");
  const endpoint = trimmed.endsWith("/v1")
    ? `${trimmed}/chat/completions`
    : `${trimmed}/v1/chat/completions`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
    },
    body: JSON.stringify({
      model,
      messages: finalMessages,
      temperature: 0.4,
      max_tokens: 80
    })
  });

  if (!response.ok) {
    return FALLBACK_RESPONSE;
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content ?? "";
  let parsed = extractJson(content);

  if (!parsed) {
    const repair = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "Return only valid JSON." },
          {
            role: "user",
            content: `Fix this into valid JSON with keys response_text, action, triage_level: ${content}`
          }
        ],
        temperature: 0.2,
        max_tokens: 80
      })
    });
    if (repair.ok) {
      const repairData = await repair.json();
      const repairContent = repairData?.choices?.[0]?.message?.content ?? "";
      parsed = extractJson(repairContent);
    }
  }

  return normalizeResponse(parsed, lastAssistantMessage(messages));
}

function lastAssistantMessage(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>
) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "assistant") {
      return messages[i].content;
    }
  }
  return undefined;
}

export async function callLlm(params: {
  apiKey?: string;
  model: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  interruptionNote?: string;
}) {
  const { apiKey, model, messages, interruptionNote } = params;
  const provider = (process.env.LLM_PROVIDER ?? "mistral").toLowerCase();
  if (provider === "local") {
    const url = process.env.LOCAL_LLM_URL ?? "http://127.0.0.1:8081/generate";
    return callLocal({ url, messages, interruptionNote });
  }
  if (provider === "openai_compat") {
    const baseUrl =
      process.env.OPENAI_COMPAT_BASE_URL ?? "http://127.0.0.1:8000/v1";
    const compatModel = process.env.OPENAI_COMPAT_MODEL ?? model;
    return callOpenAiCompat({
      baseUrl,
      apiKey: process.env.OPENAI_COMPAT_API_KEY,
      model: compatModel,
      messages,
      interruptionNote
    });
  }
  if (!apiKey) {
    return FALLBACK_RESPONSE;
  }

  const finalMessages = buildMessages({ messages, interruptionNote });

  const response = await fetch("https://api.mistral.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: finalMessages,
      temperature: 0.4,
      max_tokens: 80
    })
  });

  if (!response.ok) {
    return FALLBACK_RESPONSE;
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content ?? "";
  let parsed = extractJson(content);

  if (!parsed) {
    const repair = await fetch("https://api.mistral.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "Return only valid JSON." },
          {
            role: "user",
            content: `Fix this into valid JSON with keys response_text, action, triage_level: ${content}`
          }
        ],
        temperature: 0.2,
        max_tokens: 80
      })
    });

    if (repair.ok) {
      const repairData = await repair.json();
      const repairContent = repairData?.choices?.[0]?.message?.content ?? "";
      parsed = extractJson(repairContent);
    }
  }

  return normalizeResponse(parsed, lastAssistantMessage(messages));
}
