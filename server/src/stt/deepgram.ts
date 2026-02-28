import WebSocket from "ws";
import type { SttAdapter } from "./adapter.js";

const DEFAULT_MODEL = "nova-3";
const DEFAULT_LANGUAGE = "en-US";
const DEFAULT_ENDPOINTING = 300;

function buildUrl(params: {
  model: string;
  language: string;
  endpointing: number;
}) {
  const url = new URL("wss://api.deepgram.com/v1/listen");
  url.searchParams.set("model", params.model);
  url.searchParams.set("language", params.language);
  url.searchParams.set("punctuate", "true");
  url.searchParams.set("smart_format", "true");
  url.searchParams.set("interim_results", "true");
  url.searchParams.set("endpointing", String(params.endpointing));
  url.searchParams.set("encoding", "linear16");
  url.searchParams.set("sample_rate", "16000");
  url.searchParams.set("channels", "1");
  url.searchParams.set("utterance_end_ms", "1000");
  return url.toString();
}

export class DeepgramSttAdapter implements SttAdapter {
  private apiKey: string;
  private model: string;
  private language: string;
  private endpointing: number;
  private socket: WebSocket | null = null;
  private openPromise: Promise<void> | null = null;
  private pending: Buffer[] = [];
  private partial: string | null = null;
  private finalSegments: string[] = [];
  private finalizeWaiter: {
    resolve: () => void;
    timer: NodeJS.Timeout;
  } | null = null;

  constructor(params: {
    apiKey: string;
    model?: string;
    language?: string;
    endpointing?: number;
  }) {
    this.apiKey = params.apiKey;
    this.model = params.model ?? DEFAULT_MODEL;
    this.language = params.language ?? DEFAULT_LANGUAGE;
    this.endpointing = params.endpointing ?? DEFAULT_ENDPOINTING;
  }

  reset() {
    this.partial = null;
    this.finalSegments = [];
  }

  close() {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: "CloseStream" }));
      this.socket.close();
    }
    this.socket = null;
    this.openPromise = null;
    this.pending = [];
  }

  acceptAudio(pcm: Int16Array, _sampleRate: number) {
    this.ensureConnection();
    const buffer = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.pending.push(buffer);
      return;
    }
    this.socket.send(buffer);
  }

  getPartial() {
    return this.partial;
  }

  async finalize() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return this.consumeFinal();
    }

    const wait = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1200);
      this.finalizeWaiter = { resolve, timer };
    });

    this.socket.send(JSON.stringify({ type: "Finalize" }));
    await wait;
    return this.consumeFinal();
  }

  private consumeFinal() {
    const text = this.finalSegments.join(" ").trim();
    const fallback = this.partial?.trim() ?? "";
    this.reset();
    return text || fallback;
  }

  private ensureConnection() {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      return;
    }
    if (this.openPromise) {
      return;
    }

    const url = buildUrl({
      model: this.model,
      language: this.language,
      endpointing: this.endpointing
    });

    this.socket = new WebSocket(url, {
      headers: {
        Authorization: `Token ${this.apiKey}`
      }
    });

    this.openPromise = new Promise((resolve) => {
      this.socket?.on("open", () => {
        this.flushPending();
        resolve();
      });
    });

    this.socket.on("message", (data) => {
      try {
        const message = JSON.parse(data.toString());
        if (message?.type === "Results") {
          const transcript =
            message.channel?.alternatives?.[0]?.transcript?.trim() ?? "";
          if (!transcript) {
            if (message.speech_final) {
              this.resolveFinalize();
            }
            return;
          }
          if (message.is_final) {
            this.finalSegments.push(transcript);
            this.partial = null;
            if (message.speech_final) {
              this.resolveFinalize();
            }
          } else {
            this.partial = transcript;
          }
        }
        if (message?.from_finalize) {
          this.resolveFinalize();
        }
      } catch (error) {
        // Ignore malformed messages
      }
    });

    this.socket.on("close", () => {
      this.socket = null;
      this.openPromise = null;
      this.resolveFinalize();
    });

    this.socket.on("error", () => {
      this.socket = null;
      this.openPromise = null;
      this.resolveFinalize();
    });
  }

  private flushPending() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    this.pending.forEach((chunk) => this.socket?.send(chunk));
    this.pending = [];
  }

  private resolveFinalize() {
    if (!this.finalizeWaiter) {
      return;
    }
    clearTimeout(this.finalizeWaiter.timer);
    this.finalizeWaiter.resolve();
    this.finalizeWaiter = null;
  }
}
