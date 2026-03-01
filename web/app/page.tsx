"use client";

import { useEffect, useRef, useState } from "react";

const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL?.replace(/^http/, "ws") ??
  "ws://localhost:3001";

const VAD_THRESHOLD = 0.02;

type Status = "idle" | "connecting" | "listening" | "agent speaking";

type TranscriptItem = {
  id: string;
  role: "user" | "assistant" | "partial" | "system";
  text: string;
};

type ControlMessage =
  | { type: "PARTIAL_TRANSCRIPT"; text: string }
  | { type: "FINAL_TRANSCRIPT"; text: string }
  | {
      type: "ASSISTANT_TEXT";
      text: string;
      action: "SPEAK" | "ASK" | "HANDOFF";
      triage_level: "LOW" | "MED" | "HIGH";
    }
  | { type: "TTS_START" }
  | { type: "TTS_END" }
  | { type: "TTS_INTERRUPTED" }
  | { type: "HANDOFF_TRIGGERED" }
  | { type: "STATUS"; status: Status }
  | { type: "ERROR"; message: string }
  | { type: "MUSIC_INTRO"; text: string }
  | { type: "MUSIC_AUDIO"; audio: string; format: string }
  | { type: "MUSIC_END" };

function generateId() {
  return Math.random().toString(36).slice(2);
}

function downsampleBuffer(
  buffer: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number
) {
  if (outputSampleRate === inputSampleRate) {
    return buffer;
  }
  const sampleRateRatio = inputSampleRate / outputSampleRate;
  const newLength = Math.round(buffer.length / sampleRateRatio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * sampleRateRatio);
    let accumulator = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i += 1) {
      accumulator += buffer[i];
      count += 1;
    }
    result[offsetResult] = accumulator / count;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function floatTo16BitPCM(input: Float32Array) {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const s = Math.max(-1, Math.min(1, input[i]));
    output[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return output;
}

function rms(input: Float32Array) {
  let sum = 0;
  for (let i = 0; i < input.length; i += 1) {
    sum += input[i] * input[i];
  }
  return Math.sqrt(sum / input.length);
}

export default function Home() {
  const [status, setStatus] = useState<Status>("idle");
  const [transcripts, setTranscripts] = useState<TranscriptItem[]>([]);
  const [handoffActive, setHandoffActive] = useState(false);
  const [musicPlaying, setMusicPlaying] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const zeroGainRef = useRef<GainNode | null>(null);

  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const mediaSourceRef = useRef<MediaSource | null>(null);
  const sourceBufferRef = useRef<SourceBuffer | null>(null);
  const queueRef = useRef<Uint8Array[]>([]);
  const isAgentSpeakingRef = useRef(false);
  const vadHotFramesRef = useRef(0);
  const ttsStartedAtRef = useRef(0);
  const bargeInCooldownRef = useRef(0);

  // Separate audio element for background music
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);

  const partialIdRef = useRef<string | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [transcripts]);

  useEffect(() => {
    return () => {
      stopCall({ skipStatus: true });
    };
  }, []);

  const updatePartial = (text: string) => {
    setTranscripts((prev) => {
      const next = [...prev];
      if (partialIdRef.current) {
        const idx = next.findIndex((item) => item.id === partialIdRef.current);
        if (idx !== -1) {
          next[idx] = { ...next[idx], text };
          return next;
        }
      }
      const id = generateId();
      partialIdRef.current = id;
      next.push({ id, role: "partial", text });
      return next;
    });
  };

  const finalizePartial = (text: string) => {
    setTranscripts((prev) => {
      const filtered = partialIdRef.current
        ? prev.filter((item) => item.id !== partialIdRef.current)
        : prev;
      partialIdRef.current = null;
      return [...filtered, { id: generateId(), role: "user", text }];
    });
  };

  const addAssistant = (text: string) => {
    setTranscripts((prev) => [
      ...prev,
      { id: generateId(), role: "assistant", text }
    ]);
  };

  const addSystem = (text: string) => {
    setTranscripts((prev) => [
      ...prev,
      { id: generateId(), role: "system", text }
    ]);
  };

  // Play background music (separate from TTS, lower volume)
  const playBackgroundMusic = (base64Audio: string) => {
    if (!musicAudioRef.current) {
      const audio = new Audio();
      audio.volume = 0.3; // 30% volume for background
      audio.loop = true; // Loop the music
      musicAudioRef.current = audio;
    }
    const audioData = Uint8Array.from(atob(base64Audio), c => c.charCodeAt(0));
    const blob = new Blob([audioData], { type: "audio/mpeg" });
    const url = URL.createObjectURL(blob);
    musicAudioRef.current.src = url;
    musicAudioRef.current.play().catch(console.error);
    setMusicPlaying(true);
  };

  const stopBackgroundMusic = () => {
    if (musicAudioRef.current) {
      musicAudioRef.current.pause();
      musicAudioRef.current.src = "";
      setMusicPlaying(false);
    }
  };

  const resetPlayback = () => {
    if (audioElementRef.current) {
      audioElementRef.current.pause();
      audioElementRef.current.removeAttribute("src");
      audioElementRef.current.load();
    }
    if (mediaSourceRef.current) {
      try {
        if (mediaSourceRef.current.readyState === "open") {
          mediaSourceRef.current.endOfStream();
        }
      } catch (error) {
        // ignore
      }
    }
    mediaSourceRef.current = null;
    sourceBufferRef.current = null;
    queueRef.current = [];
  };

  const ensureMediaSource = () => {
    if (!audioElementRef.current) {
      return;
    }
    if (mediaSourceRef.current && mediaSourceRef.current.readyState !== "closed") {
      return;
    }
    const mediaSource = new MediaSource();
    mediaSourceRef.current = mediaSource;
    audioElementRef.current.src = URL.createObjectURL(mediaSource);

    mediaSource.addEventListener(
      "sourceopen",
      () => {
        if (!mediaSourceRef.current) {
          return;
        }
        const buffer = mediaSourceRef.current.addSourceBuffer("audio/mpeg");
        buffer.mode = "sequence";
        sourceBufferRef.current = buffer;
        buffer.addEventListener("updateend", () => {
          flushQueue();
        });
        buffer.addEventListener("error", () => {
          // Drop buffered audio on errors to keep playback alive
          queueRef.current = [];
        });
        flushQueue();
      },
      { once: true }
    );
  };

  const flushQueue = () => {
    const buffer = sourceBufferRef.current;
    const mediaSource = mediaSourceRef.current;
    if (!buffer || !mediaSource) {
      return;
    }
    if (mediaSource.readyState !== "open") {
      return;
    }
    if (buffer.updating) {
      return;
    }
    const next = queueRef.current.shift();
    if (!next) {
      return;
    }
    try {
      buffer.appendBuffer(next);
    } catch (error) {
      // Re-queue and retry on next update cycle
      queueRef.current.unshift(next);
    }
  };

  const appendAudioChunk = (chunk: Uint8Array) => {
    ensureMediaSource();
    const buffer = sourceBufferRef.current;
    if (!buffer) {
      queueRef.current.push(chunk);
      return;
    }
    queueRef.current.push(chunk);
    flushQueue();
    if (audioElementRef.current?.paused) {
      audioElementRef.current
        ?.play()
        .catch(() => {
          // ignore autoplay errors; user already interacted by starting call
        });
    }
  };

  const stopCall = (options?: { skipStatus?: boolean }) => {
    if (wsRef.current) {
      if (wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "STOP" }));
      }
      wsRef.current.close();
      wsRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (zeroGainRef.current) {
      zeroGainRef.current.disconnect();
      zeroGainRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    resetPlayback();
    stopBackgroundMusic(); // Stop background music on call end
    isAgentSpeakingRef.current = false;
    if (!options?.skipStatus) {
      setStatus("idle");
    }
  };

  const connectToSupport = () => {
    console.log("Connecting to support (placeholder)");
  };

  const startCall = async () => {
    if (status !== "idle") {
      return;
    }
    setStatus("connecting");
    setHandoffActive(false);

    const ws = new WebSocket(WS_URL);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = async () => {
      ws.send(JSON.stringify({ type: "START" }));
      setStatus("listening");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
        mediaStreamRef.current = stream;
        const audioContext = new AudioContext();
        audioContextRef.current = audioContext;

        const source = audioContext.createMediaStreamSource(stream);
        const processor = audioContext.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;
        const zeroGain = audioContext.createGain();
        zeroGain.gain.value = 0;
        zeroGainRef.current = zeroGain;

        processor.onaudioprocess = (event) => {
          const input = event.inputBuffer.getChannelData(0);
          const downsampled = downsampleBuffer(input, audioContext.sampleRate, 16000);
          const pcm = floatTo16BitPCM(downsampled);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(pcm.buffer);
          }

          const energy = rms(downsampled);
          if (energy > VAD_THRESHOLD * 1.4) {
            vadHotFramesRef.current += 1;
          } else {
            vadHotFramesRef.current = 0;
          }

          const now = Date.now();
          const ttsAge = ttsStartedAtRef.current
            ? now - ttsStartedAtRef.current
            : 0;
          const canBargeIn =
            isAgentSpeakingRef.current &&
            ttsAge > 700 &&
            vadHotFramesRef.current >= 6 &&
            now - bargeInCooldownRef.current > 1200;

          if (canBargeIn) {
            bargeInCooldownRef.current = now;
            vadHotFramesRef.current = 0;
            resetPlayback();
            isAgentSpeakingRef.current = false;
            setStatus("listening");
            ws.send(JSON.stringify({ type: "BARGE_IN" }));
          }
        };

        source.connect(processor);
        processor.connect(zeroGain);
        zeroGain.connect(audioContext.destination);
      } catch (error) {
        console.error("Microphone access failed", error);
        ws.close();
        setStatus("idle");
      }
    };

    ws.onmessage = (event) => {
      if (typeof event.data === "string") {
        const message: ControlMessage = JSON.parse(event.data);
        switch (message.type) {
          case "PARTIAL_TRANSCRIPT":
            updatePartial(message.text);
            break;
          case "FINAL_TRANSCRIPT":
            finalizePartial(message.text);
            break;
          case "ASSISTANT_TEXT":
            addAssistant(message.text);
            break;
          case "TTS_START":
            isAgentSpeakingRef.current = true;
            vadHotFramesRef.current = 0;
            ttsStartedAtRef.current = Date.now();
            setStatus("agent speaking");
            break;
          case "TTS_END":
          case "TTS_INTERRUPTED":
            isAgentSpeakingRef.current = false;
            vadHotFramesRef.current = 0;
            ttsStartedAtRef.current = 0;
            setStatus("listening");
            break;
          case "HANDOFF_TRIGGERED":
            setHandoffActive(true);
            connectToSupport();
            break;
          case "STATUS":
            setStatus(message.status);
            break;
          case "ERROR":
            console.error(message.message);
            addSystem(`Audio error: ${message.message}`);
            break;
          case "MUSIC_INTRO":
            addSystem(`🎵 ${message.text}`);
            break;
          case "MUSIC_AUDIO":
            playBackgroundMusic(message.audio);
            break;
          case "MUSIC_END":
            // Music continues playing in background, don't stop it
            break;
          default:
            break;
        }
      } else {
        const chunk = new Uint8Array(event.data as ArrayBuffer);
        appendAudioChunk(chunk);
      }
    };

    ws.onclose = () => {
      stopCall();
    };

    ws.onerror = (event) => {
      console.error("WebSocket error", event);
      stopCall();
    };
  };

  return (
    <main>
      <div className="card">
        <div className="header">
          <div className="title">Voice Bridge Demo</div>
          <div className="subtitle">
            Calm, short voice check-ins with fast routing to a trusted human
            when needed.
          </div>
        </div>

        <div className="controls">
          {status === "idle" ? (
            <button className="call-button" onClick={startCall}>
              Start Call
            </button>
          ) : (
            <button className="call-button end" onClick={stopCall}>
              End Call
            </button>
          )}
          <div className="status-pill">Status: {status}</div>
          {musicPlaying && (
            <button 
              className="music-button" 
              onClick={stopBackgroundMusic}
              title="Stop background music"
            >
              🎵 Music Playing (click to stop)
            </button>
          )}
        </div>

        {handoffActive && (
          <div className="handoff">Connecting you to support...</div>
        )}

        <div className="transcript">
          {transcripts.length === 0 ? (
            <div className="line">
              <div className="role">Transcript</div>
              <div className="text">
                No transcript yet. Start a call to begin.
              </div>
            </div>
          ) : (
            transcripts.map((item) => (
              <div
                key={item.id}
                className={`line ${item.role === "partial" ? "partial" : ""}`}
              >
                <div className="role">
                  {item.role === "assistant"
                    ? "Assistant"
                    : item.role === "system"
                    ? "System"
                    : item.role === "partial"
                    ? "Listening"
                    : "You"}
                </div>
                <div className="text">{item.text}</div>
              </div>
            ))
          )}
          <div ref={transcriptEndRef} />
        </div>

        <div className="footer-note">
          This demo is for pre-crisis support and routing. It is not a
          replacement for professional care or emergency services.
        </div>

        <audio ref={audioElementRef} hidden />
      </div>
    </main>
  );
}
