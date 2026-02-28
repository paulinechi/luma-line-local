import http from "http";
import { randomUUID } from "crypto";
import { WebSocketServer, WebSocket } from "ws";
import dotenv from "dotenv";
import { StubSttAdapter } from "./stt/stub.js";
import { DeepgramSttAdapter } from "./stt/deepgram.js";
import type { SttAdapter } from "./stt/adapter.js";
import { detectTriage, highTriageResponse, type TriageLevel } from "./triage.js";
import { callLlm, type LlmResponse } from "./llm/mistral.js";
import { streamElevenLabs } from "./tts/elevenlabs.js";

dotenv.config();

const PORT = Number(process.env.PORT ?? 3001);
const SAMPLE_RATE = 16000;
const VAD_THRESHOLD = 500;
const SILENCE_FINAL_MS = 900;
const PARTIAL_DEBOUNCE_MS = 350;

const TWILIO_GREETING =
  process.env.TWILIO_GREETING ??
  "Hi, I'm Maya ... take your time. What's going on for you right now?";
const TWILIO_STREAM_URL = process.env.TWILIO_STREAM_URL;
const TWILIO_RELAY_URL = process.env.TWILIO_RELAY_URL;
const TWILIO_MODE = (process.env.TWILIO_MODE ?? "relay").toLowerCase();

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, timestamp: new Date().toISOString() }));
    return;
  }
  if (req.url?.startsWith("/twilio/voice")) {
    const host = req.headers["x-forwarded-host"] ?? req.headers.host ?? "";
    const proto = req.headers["x-forwarded-proto"] ?? "https";
    const baseUrl = `${proto}://${host}`;
    if (TWILIO_MODE === "stream") {
      const streamUrl = TWILIO_STREAM_URL ?? `${baseUrl}/twilio/stream`;
      const twiml = `<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Response>\n  <Connect>\n    <Stream url=\"${streamUrl}\" />\n  </Connect>\n</Response>`;
      res.writeHead(200, { "content-type": "text/xml" });
      res.end(twiml);
      return;
    }
    const relayUrl = TWILIO_RELAY_URL ?? `${baseUrl}/twilio/relay`;
    const twiml = `<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Response>\n  <Connect>\n    <ConversationRelay url=\"${relayUrl}\" welcomeGreeting=\"${TWILIO_GREETING}\" welcomeGreetingInterruptible=\"none\" ttsProvider=\"ElevenLabs\" />\n  </Connect>\n</Response>`;
    res.writeHead(200, { "content-type": "text/xml" });
    res.end(twiml);
    return;
  }
  res.writeHead(404, { "content-type": "text/plain" });
  res.end("Not Found");
});

const wssBrowser = new WebSocketServer({ noServer: true });
const wssTwilio = new WebSocketServer({ noServer: true });
const wssRelay = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/twilio/stream") {
    wssTwilio.handleUpgrade(req, socket, head, (ws) => {
      wssTwilio.emit("connection", ws, req);
    });
    return;
  }
  if (url.pathname === "/twilio/relay") {
    wssRelay.handleUpgrade(req, socket, head, (ws) => {
      wssRelay.emit("connection", ws, req);
    });
    return;
  }
  wssBrowser.handleUpgrade(req, socket, head, (ws) => {
    wssBrowser.emit("connection", ws, req);
  });
});

type Role = "system" | "user" | "assistant";

type Message = {
  role: Role;
  content: string;
};

type Session = {
  id: string;
  history: Message[];
  stt: SttAdapter;
  started: boolean;
  speechActive: boolean;
  silenceMs: number;
  lastPartialAt: number;
  isSpeaking: boolean;
  ttsAbort?: AbortController;
  ttsStartedAt?: number;
  ttsHasAudio: boolean;
  interrupted: boolean;
  ttsInterruptedSent: boolean;
};

function createSession(): Session {
  return {
    id: randomUUID(),
    history: [],
    stt: createSttAdapter(),
    started: false,
    speechActive: false,
    silenceMs: 0,
    lastPartialAt: 0,
    isSpeaking: false,
    ttsHasAudio: false,
    interrupted: false,
    ttsInterruptedSent: false
  };
}

function createSttAdapter(): SttAdapter {
  const provider = (process.env.STT_PROVIDER ?? "").toLowerCase();
  const deepgramKey = process.env.DEEPGRAM_API_KEY;

  if ((provider === "deepgram" || (!provider && deepgramKey)) && deepgramKey) {
    console.log("Using Deepgram STT");
    return new DeepgramSttAdapter({
      apiKey: deepgramKey,
      model: process.env.DEEPGRAM_MODEL,
      language: process.env.DEEPGRAM_LANGUAGE
    });
  }

  if (provider === "deepgram" && !deepgramKey) {
    console.warn(
      "STT_PROVIDER=deepgram but DEEPGRAM_API_KEY is missing. Using stub."
    );
  }

  console.log("Using stub STT");
  return new StubSttAdapter();
}

function safeSendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  ws.send(JSON.stringify(payload));
}

function safeSendBinary(ws: WebSocket, chunk: Uint8Array) {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  ws.send(chunk, { binary: true });
}

function rms(pcm: Int16Array) {
  let sum = 0;
  for (let i = 0; i < pcm.length; i += 1) {
    const value = pcm[i];
    sum += value * value;
  }
  return Math.sqrt(sum / pcm.length);
}

function isGreeting(text: string) {
  return /^(hi|hello|hey|good (morning|afternoon|evening)|yo|hiya|howdy)(\b|!|\.|\s)/i.test(
    text
  );
}

function shouldIgnoreTranscript(text: string) {
  const cleaned = text.trim();
  const wordCount = cleaned ? cleaned.split(/\s+/).length : 0;
  if (!cleaned) {
    return true;
  }
  if (wordCount < 4 && !isGreeting(cleaned)) {
    return true;
  }
  return false;
}

function muLawDecodeSample(mu: number) {
  const BIAS = 0x84;
  mu = ~mu;
  const sign = mu & 0x80;
  const exponent = (mu >> 4) & 0x07;
  const mantissa = mu & 0x0f;
  let sample = ((mantissa << 4) + BIAS) << (exponent + 3);
  if (sign !== 0) {
    sample = -sample;
  }
  return sample;
}

function muLawToPcm(muLaw: Uint8Array) {
  const pcm = new Int16Array(muLaw.length);
  for (let i = 0; i < muLaw.length; i += 1) {
    pcm[i] = muLawDecodeSample(muLaw[i]);
  }
  return pcm;
}

function upsampleTo16k(pcm8k: Int16Array) {
  if (pcm8k.length === 0) {
    return pcm8k;
  }
  const out = new Int16Array(pcm8k.length * 2);
  for (let i = 0; i < pcm8k.length; i += 1) {
    const curr = pcm8k[i];
    const next = i < pcm8k.length - 1 ? pcm8k[i + 1] : curr;
    out[i * 2] = curr;
    out[i * 2 + 1] = Math.round((curr + next) / 2);
  }
  return out;
}

async function speakResponse(
  ws: WebSocket,
  session: Session,
  response: LlmResponse
) {
  safeSendJson(ws, {
    type: "ASSISTANT_TEXT",
    text: response.response_text,
    action: response.action,
    triage_level: response.triage_level
  });

  if (response.action === "HANDOFF") {
    safeSendJson(ws, { type: "HANDOFF_TRIGGERED" });
  }

  session.history.push({ role: "assistant", content: response.response_text });

  const ttsStart = Date.now();
  const controller = new AbortController();
  session.ttsAbort = controller;
  session.isSpeaking = true;
  session.ttsInterruptedSent = false;
  session.ttsStartedAt = Date.now();
  session.ttsHasAudio = false;

  safeSendJson(ws, { type: "TTS_START" });

  try {
    const result = await streamElevenLabs({
      apiKey: process.env.ELEVENLABS_API_KEY,
      voiceId: process.env.VOICE_ID,
      text: response.response_text,
      signal: controller.signal,
      onChunk: (chunk) => {
        if (!session.ttsHasAudio) {
          session.ttsHasAudio = true;
          console.log(`[${session.id}] TTS first audio chunk`);
        }
        safeSendBinary(ws, chunk);
      }
    });

    if (controller.signal.aborted) {
      return;
    }

    if (!result.ok) {
      const extra =
        "status" in result && result.status
          ? ` status=${result.status}`
          : "";
      console.log(
        `[${session.id}] TTS unavailable (${result.reason}).${extra} Returning text only.`
      );
      safeSendJson(ws, {
        type: "ERROR",
        message:
          result.reason === "missing_keys"
            ? "TTS unavailable: missing ElevenLabs keys."
            : `TTS request failed${extra}. Check ELEVENLABS_API_KEY / VOICE_ID.`
      });
    } else {
      const latency = Date.now() - ttsStart;
      console.log(`[${session.id}] TTS latency ${latency}ms`);
    }

    safeSendJson(ws, { type: "TTS_END" });
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error(`[${session.id}] TTS error`, error);
      safeSendJson(ws, { type: "TTS_END" });
    }
  } finally {
    if (controller.signal.aborted && !session.ttsInterruptedSent) {
      safeSendJson(ws, { type: "TTS_INTERRUPTED" });
    }
    session.isSpeaking = false;
    session.ttsAbort = undefined;
    session.ttsStartedAt = undefined;
  }
}

function interruptTts(ws: WebSocket, session: Session, reason: string) {
  if (!session.isSpeaking || !session.ttsAbort) {
    return;
  }
  console.log(`[${session.id}] Barge-in (${reason})`);
  session.interrupted = true;
  session.isSpeaking = false;
  session.ttsInterruptedSent = true;
  safeSendJson(ws, { type: "TTS_INTERRUPTED" });
  session.ttsAbort.abort();
  session.ttsAbort = undefined;
}

type TwilioSession = Session & {
  streamSid?: string;
  allowBargeIn: boolean;
  greetingDone: boolean;
};

function sendTwilioEvent(ws: WebSocket, payload: unknown) {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  ws.send(JSON.stringify(payload));
}

async function speakResponseTwilio(
  ws: WebSocket,
  session: TwilioSession,
  response: LlmResponse
) {
  session.history.push({ role: "assistant", content: response.response_text });
  const controller = new AbortController();
  session.ttsAbort = controller;
  session.isSpeaking = true;
  session.ttsInterruptedSent = false;
  session.ttsStartedAt = Date.now();
  session.ttsHasAudio = false;

  try {
    const result = await streamElevenLabs({
      apiKey: process.env.ELEVENLABS_API_KEY,
      voiceId: process.env.VOICE_ID,
      text: response.response_text,
      outputFormat: "ulaw_8000",
      signal: controller.signal,
      onChunk: (chunk) => {
        if (!session.ttsHasAudio) {
          session.ttsHasAudio = true;
          console.log(`[${session.id}] TTS first audio chunk (twilio)`);
        }
        if (!session.streamSid) {
          return;
        }
        sendTwilioEvent(ws, {
          event: "media",
          streamSid: session.streamSid,
          media: { payload: Buffer.from(chunk).toString("base64") }
        });
      }
    });

    if (controller.signal.aborted) {
      return;
    }

    if (!result.ok) {
      const extra =
        "status" in result && result.status
          ? ` status=${result.status}`
          : "";
      console.log(
        `[${session.id}] TTS unavailable (${result.reason}).${extra} Returning text only.`
      );
    } else {
      const latency = Date.now() - (session.ttsStartedAt ?? Date.now());
      console.log(`[${session.id}] TTS latency ${latency}ms (twilio)`);
    }
  } finally {
    session.isSpeaking = false;
    session.ttsAbort = undefined;
    session.ttsStartedAt = undefined;
  }
}

function interruptTtsTwilio(
  ws: WebSocket,
  session: TwilioSession,
  reason: string
) {
  if (!session.isSpeaking || !session.ttsAbort) {
    return;
  }
  console.log(`[${session.id}] Barge-in (${reason})`);
  session.interrupted = true;
  session.isSpeaking = false;
  session.ttsInterruptedSent = true;
  if (session.streamSid) {
    sendTwilioEvent(ws, { event: "clear", streamSid: session.streamSid });
  }
  session.ttsAbort.abort();
  session.ttsAbort = undefined;
}

type RelaySession = {
  id: string;
  history: Message[];
  allowBargeIn: boolean;
  interrupted: boolean;
  sessionId?: string;
};

function sendRelayText(
  ws: WebSocket,
  text: string,
  options?: { interruptible?: boolean; preemptible?: boolean }
) {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  ws.send(
    JSON.stringify({
      type: "text",
      token: text,
      last: true,
      interruptible: options?.interruptible ?? true,
      preemptible: options?.preemptible ?? true
    })
  );
}

async function handleFinalTranscript(
  ws: WebSocket,
  session: Session,
  transcript: string
) {
  console.log(`[${session.id}] Final transcript: ${transcript}`);
  session.history.push({ role: "user", content: transcript });

  const triage: TriageLevel = detectTriage(transcript);
  let response: LlmResponse;

  if (triage === "HIGH") {
    response = highTriageResponse();
  } else {
    const start = Date.now();
    response = await callLlm({
      apiKey: process.env.MISTRAL_API_KEY,
      model: process.env.MISTRAL_MODEL ?? "mistral-small-latest",
      messages: session.history,
      interruptionNote: session.interrupted
        ? "User added new information mid-response. Acknowledge briefly and continue."
        : undefined
    });
    const latency = Date.now() - start;
    console.log(`[${session.id}] Mistral latency ${latency}ms`);
  }

  session.interrupted = false;
  await speakResponse(ws, session, response);
}

async function handleFinalTranscriptTwilio(
  ws: WebSocket,
  session: TwilioSession,
  transcript: string
) {
  console.log(`[${session.id}] Final transcript (twilio): ${transcript}`);
  session.history.push({ role: "user", content: transcript });

  const triage: TriageLevel = detectTriage(transcript);
  let response: LlmResponse;

  if (triage === "HIGH") {
    response = highTriageResponse();
  } else {
    const start = Date.now();
    response = await callLlm({
      apiKey: process.env.MISTRAL_API_KEY,
      model: process.env.MISTRAL_MODEL ?? "mistral-small-latest",
      messages: session.history,
      interruptionNote: session.interrupted
        ? "User added new information mid-response. Acknowledge briefly and continue."
        : undefined
    });
    const latency = Date.now() - start;
    console.log(`[${session.id}] Mistral latency ${latency}ms`);
  }

  session.interrupted = false;
  await speakResponseTwilio(ws, session, response);
}

wssBrowser.on("connection", (ws) => {
  const session = createSession();
  console.log(`[${session.id}] Session connected`);

  ws.on("message", async (data, isBinary) => {
    if (!session.started && isBinary) {
      return;
    }

    if (!isBinary) {
      const raw = data.toString();
      let message: { type?: string } = {};
      try {
        message = JSON.parse(raw);
      } catch (error) {
        safeSendJson(ws, { type: "ERROR", message: "Invalid JSON" });
        return;
      }

      if (message.type === "START") {
        session.started = true;
        session.history = [];
        session.stt.reset();
        session.speechActive = false;
        session.silenceMs = 0;
        session.lastPartialAt = 0;
        session.interrupted = false;
        console.log(`[${session.id}] Session started`);
        safeSendJson(ws, { type: "STATUS", status: "listening" });
        return;
      }

      if (message.type === "STOP") {
        ws.close();
        return;
      }

      if (message.type === "BARGE_IN") {
        console.log(`[${session.id}] Barge-in (client)`);
        interruptTts(ws, session, "client");
        return;
      }

      return;
    }

    if (!session.started) {
      return;
    }

    const buffer = Buffer.from(data as Buffer);
    const pcm = new Int16Array(
      buffer.buffer,
      buffer.byteOffset,
      buffer.byteLength / 2
    );

    const frameMs = (pcm.length / SAMPLE_RATE) * 1000;
    const energy = rms(pcm);

    if (energy > VAD_THRESHOLD) {
      session.speechActive = true;
      session.silenceMs = 0;
      session.stt.acceptAudio(pcm, SAMPLE_RATE);
      const now = Date.now();
      if (now - session.lastPartialAt > PARTIAL_DEBOUNCE_MS) {
        const partial = session.stt.getPartial();
        if (partial) {
          console.log(`[${session.id}] Partial transcript: ${partial}`);
          safeSendJson(ws, { type: "PARTIAL_TRANSCRIPT", text: partial });
          session.lastPartialAt = now;
        }
      }
    } else if (session.speechActive) {
      session.silenceMs += frameMs;
      if (session.silenceMs >= SILENCE_FINAL_MS) {
        session.speechActive = false;
        session.silenceMs = 0;
        const finalText = await session.stt.finalize();
        if (shouldIgnoreTranscript(finalText)) {
          safeSendJson(ws, { type: "STATUS", status: "listening" });
          session.interrupted = false;
          return;
        }

      safeSendJson(ws, { type: "FINAL_TRANSCRIPT", text: finalText });
      await handleFinalTranscript(ws, session, finalText);
    }
  }
  });

  ws.on("close", () => {
    console.log(`[${session.id}] Session closed`);
    session.stt.close?.();
  });
});

wssTwilio.on("connection", (ws) => {
  const session: TwilioSession = {
    ...createSession(),
    allowBargeIn: false,
    greetingDone: false
  };
  console.log(`[${session.id}] Twilio stream connected`);

  ws.on("message", async (data) => {
    let message: any;
    try {
      message = JSON.parse(data.toString());
    } catch (error) {
      return;
    }

    if (message.event === "start") {
      session.streamSid = message?.start?.streamSid;
      session.started = true;
      console.log(`[${session.id}] Twilio stream started`);
      if (!session.greetingDone) {
        session.greetingDone = true;
        await speakResponseTwilio(ws, session, {
          response_text: TWILIO_GREETING,
          action: "SPEAK",
          triage_level: "LOW"
        });
        session.allowBargeIn = true;
      }
      return;
    }

    if (message.event === "media") {
      const payload = message?.media?.payload;
      if (!payload) {
        return;
      }
      const muLaw = Buffer.from(payload, "base64");
      const pcm8k = muLawToPcm(muLaw);
      const pcm = upsampleTo16k(pcm8k);
      const frameMs = (pcm.length / SAMPLE_RATE) * 1000;
      const energy = rms(pcm);

      if (energy > VAD_THRESHOLD) {
        if (session.isSpeaking && session.allowBargeIn) {
          interruptTtsTwilio(ws, session, "twilio_vad");
        }
        session.speechActive = true;
        session.silenceMs = 0;
        session.stt.acceptAudio(pcm, SAMPLE_RATE);

        const now = Date.now();
        if (now - session.lastPartialAt > PARTIAL_DEBOUNCE_MS) {
          const partial = session.stt.getPartial();
          if (partial) {
            console.log(
              `[${session.id}] Partial transcript (twilio): ${partial}`
            );
            session.lastPartialAt = now;
          }
        }
      } else if (session.speechActive) {
        session.silenceMs += frameMs;
        if (session.silenceMs >= SILENCE_FINAL_MS) {
          session.speechActive = false;
          session.silenceMs = 0;
          const finalText = await session.stt.finalize();
          if (shouldIgnoreTranscript(finalText)) {
            session.interrupted = false;
            return;
          }
          await handleFinalTranscriptTwilio(ws, session, finalText);
        }
      }
      return;
    }

    if (message.event === "stop") {
      console.log(`[${session.id}] Twilio stream stopped`);
      ws.close();
      return;
    }
  });

  ws.on("close", () => {
    console.log(`[${session.id}] Twilio stream closed`);
    session.stt.close?.();
  });
});

wssRelay.on("connection", (ws) => {
  const session: RelaySession = {
    id: randomUUID(),
    history: [],
    allowBargeIn: false,
    interrupted: false
  };
  console.log(`[${session.id}] Twilio relay connected`);

  ws.on("message", async (data) => {
    let message: any;
    try {
      message = JSON.parse(data.toString());
    } catch (error) {
      return;
    }

    if (message.type === "setup") {
      session.sessionId = message?.sessionId;
      console.log(`[${session.id}] Twilio relay setup`);
      // Greeting is handled by TwiML welcomeGreeting; enable barge-in afterwards.
      session.allowBargeIn = true;
      return;
    }

    if (message.type === "interrupt") {
      session.interrupted = true;
      return;
    }

    if (message.type === "prompt") {
      const text = (message?.voicePrompt ?? "").trim();
      const isLast = message?.last === true;
      if (!text || !isLast || shouldIgnoreTranscript(text)) {
        return;
      }

      console.log(`[${session.id}] Relay prompt: ${text}`);
      session.history.push({ role: "user", content: text });

      const triage: TriageLevel = detectTriage(text);
      let response: LlmResponse;

      if (triage === "HIGH") {
        response = highTriageResponse();
      } else {
        const start = Date.now();
        response = await callLlm({
          apiKey: process.env.MISTRAL_API_KEY,
          model: process.env.MISTRAL_MODEL ?? "mistral-small-latest",
          messages: session.history,
          interruptionNote: session.interrupted
            ? "User added new information mid-response. Acknowledge briefly and continue."
            : undefined
        });
        const latency = Date.now() - start;
        console.log(`[${session.id}] Mistral latency ${latency}ms`);
      }

      session.interrupted = false;
      session.history.push({ role: "assistant", content: response.response_text });

      sendRelayText(ws, response.response_text, {
        interruptible: session.allowBargeIn,
        preemptible: session.allowBargeIn
      });

      if (response.action === "HANDOFF") {
        ws.send(
          JSON.stringify({
            type: "end",
            handoffData: { reason: "HIGH_TRIAGE" }
          })
        );
      }
      return;
    }
  });

  ws.on("close", () => {
    console.log(`[${session.id}] Twilio relay closed`);
  });
});

server.listen(PORT, () => {
  console.log(`Voice Bridge server listening on http://localhost:${PORT}`);
});
