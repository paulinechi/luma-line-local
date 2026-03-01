# voice-bridge-demo

A minimal, production-lean voice demo for **pre-crisis support + fast routing**. This is **not** a therapy replacement and **not** a suicide hotline replacement. The goal is to reduce time-to-support before someone reaches a crisis level.

## What This Demo Does

- Single-page voice UI that feels like a phone call
- Real-time mic capture → WebSocket → server
- Server performs: STT (stub) → triage → Mistral reasoning → ElevenLabs TTS
- Audio streams back to the browser
- Barge-in supported (client VAD + server VAD)
- Fast routing hook when `HANDOFF` is triggered

## Requirements

- Node.js 18+ (for native `fetch`)
- Chrome (for Web Audio + MediaSource)

## Project Structure

```
/web     Next.js 14 App Router UI
/server  Node.js + ws backend
```

## Setup

1. **Server env**

```
cd server
cp .env.example .env
```

Fill in:

- `STT_PROVIDER` (use `deepgram` for real-time STT)
- `DEEPGRAM_API_KEY`
- `DEEPGRAM_MODEL` (default: `nova-3`)
- `DEEPGRAM_LANGUAGE` (default: `en-US`)
- `MISTRAL_API_KEY`
- `LLM_PROVIDER` (use `mistral` or `local`)
- `LOCAL_LLM_URL` (if using the local model)
- `OPENAI_COMPAT_BASE_URL` (if using an OpenAI-compatible local server)
- `OPENAI_COMPAT_MODEL` (model name, e.g. LoRA adapter name for vLLM)
- `OPENAI_COMPAT_API_KEY` (if your server expects auth)
- `ELEVENLABS_API_KEY`
- `VOICE_ID`
- `TWILIO_STREAM_URL` (optional, overrides auto-derived stream URL)
- `TWILIO_RELAY_URL` (optional, overrides auto-derived relay URL)
- `TWILIO_GREETING` (optional custom greeting)
- `TWILIO_SPEECH_THRESHOLD` (VAD speech threshold for Twilio stream, default 600)
- `TWILIO_SILENCE_THRESHOLD` (VAD silence threshold for Twilio stream, default 300)
- `TWILIO_MAX_UTTERANCE_MS` (force-finalize if caller keeps speaking, default 3500ms)
- `TWILIO_NO_MEDIA_FINALIZE_MS` (finalize if media stops, default 1200ms)
- `TWILIO_FORCE_FINALIZE_SPEECH_GAP_MS` (only force-finalize if speech is still recent, default 1500ms)
- `TWILIO_ELEVENLABS_VOICE` (optional, ConversationRelay voice string for ElevenLabs)
- `TWILIO_ELEVENLABS_TEXT_NORMALIZATION` (optional, ConversationRelay text normalization)

2. **Install dependencies**

```
cd server
npm install

cd ../web
npm install
```

## Run Locally

In two terminals:

```
cd server
npm run dev
```

```
cd web
npm run dev
```

Then open `http://localhost:3000`.

### WebSocket URL

The client defaults to `ws://localhost:3001`. To point the web app to a deployed server, set:

```
NEXT_PUBLIC_WS_URL=wss://your-server-host
```

## Deploy Web to Vercel

1. Deploy `/web` as a standalone Next.js app.
2. Set `NEXT_PUBLIC_WS_URL` in Vercel env to your server's public `wss://` URL.
3. The backend runs separately (Render/Fly/etc.) using the `/server` directory.

## Run Server Separately

```
cd server
npm run build
npm start
```

Health check:

```
GET http://localhost:3001/health
```

## Switching to Real STT

The STT adapter lives here:

- `server/src/stt/adapter.ts`
- `server/src/stt/stub.ts`
- `server/src/stt/deepgram.ts`

To integrate a real provider (Deepgram, Whisper, etc.):

1. Create a new adapter implementing `SttAdapter`.
2. Replace `StubSttAdapter` in `server/src/index.ts`.
3. Emit partial + final transcripts from the adapter.

### Deepgram (already wired)

Set in `server/.env`:

```
STT_PROVIDER=deepgram
DEEPGRAM_API_KEY=your_deepgram_api_key
DEEPGRAM_MODEL=nova-3
DEEPGRAM_LANGUAGE=en-US
```

The server uses Deepgram's realtime WebSocket with 16kHz linear PCM input. If you want to adjust responsiveness, tweak `endpointing` in `server/src/stt/deepgram.ts`.

## Using the Local Fine-Tuned Mental Health Model (Optional)

This repo includes a simple Python service that loads the fine-tuned adapter and exposes a `/generate` endpoint. The Node server can call it when `LLM_PROVIDER=local`.

### 1) Install Python dependencies

```
cd server/local_llm
python3.11 -m venv .venv
source .venv/bin/activate
pip install torch transformers peft accelerate fastapi uvicorn
```

### 2) Start the local model server

```
cd server/local_llm
PYTORCH_ENABLE_MPS_FALLBACK=1 uvicorn mental_health_server:app --host 127.0.0.1 --port 8081
```

Notes for macOS:
- The script uses MPS if available. 4-bit quantization via bitsandbytes is not supported on macOS.
- Python 3.11 is recommended. Python 3.13 can break some transformer dependencies.
- If you run this on Linux + NVIDIA GPU and want 4-bit, set `USE_4BIT=true` and install `bitsandbytes`.

### 3) Point the Node server at it

In `server/.env`:

```
LLM_PROVIDER=local
LOCAL_LLM_URL=http://127.0.0.1:8081/generate
```

Then restart the Node server.

## Fastest Integration (No Python Script): OpenAI-Compatible Server

If you want the fastest integration without writing a custom Python service, run an OpenAI-compatible inference server (for example, vLLM) and point the Node backend at it.

### Example: vLLM with LoRA adapter

1) Start vLLM (GPU required):

```
vllm serve mistralai/Mistral-7B-Instruct-v0.2 \\
  --enable-lora \\
  --lora-modules mental-health=GRMenon/mental-health-mistral-7b-instructv0.2-finetuned-V2
```

2) Configure the Node server (`server/.env`):

```
LLM_PROVIDER=openai_compat
OPENAI_COMPAT_BASE_URL=http://127.0.0.1:8000/v1
OPENAI_COMPAT_MODEL=mental-health
```

Then restart the Node server.

## WebSocket Protocol

### Client → Server (JSON)

- `{ "type": "START" }` Begin session and reset history
- `{ "type": "STOP" }` End session
- `{ "type": "BARGE_IN" }` Interrupt TTS playback

### Client → Server (Binary)

- 16-bit PCM frames, **mono**, **16kHz**

### Server → Client (JSON)

- `PARTIAL_TRANSCRIPT` `{ type, text }`
- `FINAL_TRANSCRIPT` `{ type, text }`
- `ASSISTANT_TEXT` `{ type, text, action, triage_level }`
- `TTS_START` / `TTS_END` / `TTS_INTERRUPTED`
- `HANDOFF_TRIGGERED`
- `STATUS` `{ type, status }`
- `ERROR` `{ type, message }`

### Server → Client (Binary)

- Audio bytes (`audio/mpeg`) streamed from ElevenLabs

## Twilio Integration (Phone Calls)

This backend supports two Twilio modes:
1) **ConversationRelay** (recommended, fastest to wire)  
2) **Media Streams** (full control of audio pipeline)

### 1) Configure Twilio Voice Webhook

Point your Twilio Phone Number **Voice** webhook to:

```
https://your-domain/twilio/voice
```

Set method to **POST**.

### 2) TwiML Response

#### ConversationRelay (default)

The server responds with:

```
<Response>
  <Connect>
    <ConversationRelay
      url="wss://your-domain/twilio/relay"
      welcomeGreeting="Hi, I'm Maya ... take your time. What's going on for you right now?"
      welcomeGreetingInterruptible="none"
      ttsProvider="ElevenLabs"
      voice="elevenlabs:voice_id:YOUR_VOICE_ID;model_id:eleven_turbo_v2_5;stability:0.4;similarity_boost:0.75"
      elevenlabsTextNormalization="auto"
    />
  </Connect>
</Response>
```

#### Media Streams (set `TWILIO_MODE=stream`)

The server responds with:

```
<Response>
  <Connect>
    <Stream url="wss://your-domain/twilio/stream" />
  </Connect>
</Response>
```

### 3) WebSocket Stream

#### ConversationRelay (`/twilio/relay`)

Twilio sends JSON events (`setup`, `prompt`, `interrupt`). The server responds with `text` events. Twilio handles STT/TTS, including the greeting.

#### Media Streams (`/twilio/stream`)

Twilio connects to `wss://your-domain/twilio/stream` and sends JSON events:
`start`, `media` (base64 µ-law 8k), `stop`. The server decodes, upsamples to 16k PCM, runs STT → triage → LLM → TTS, then streams µ-law 8k audio back to Twilio.

### 4) Greeting + Barge-In

On call start, Twilio plays a short greeting (`TWILIO_GREETING`). Barge-in is enabled only after the greeting finishes.

If you are testing locally with ngrok, set:

```
TWILIO_STREAM_URL=wss://<your-ngrok>.ngrok-free.app/twilio/stream
```

## Safety + Ethics

- Short, warm responses (<= 2 sentences)
- No medical or clinical claims
- Never implies replacement for professional help
- Encourages human support when distress signals are detected
- Always allows fast routing

## Notes

- If API keys are missing, the server will still return text responses but will skip TTS audio.
- The STT stub emits placeholder transcripts for the demo.

---

If you'd like, I can add a real STT adapter or a simple UI toggle for debugging transcripts.
