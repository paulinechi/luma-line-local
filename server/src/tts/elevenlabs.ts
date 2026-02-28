export async function streamElevenLabs(params: {
  apiKey?: string;
  voiceId?: string;
  text: string;
  onChunk: (chunk: Uint8Array) => void;
  signal?: AbortSignal;
}) {
  const { apiKey, voiceId, text, onChunk, signal } = params;
  if (!apiKey || !voiceId) {
    return { ok: false, reason: "missing_keys" as const };
  }

  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "xi-api-key": apiKey,
        accept: "audio/mpeg"
      },
      body: JSON.stringify({
        text,
      model_id: "eleven_turbo_v2",
        voice_settings: {
          stability: 0.4,
          similarity_boost: 0.75
        }
      }),
      signal
    }
  );

  if (!response.ok || !response.body) {
    let details = "";
    try {
      details = (await response.text()).slice(0, 300);
    } catch (error) {
      details = "";
    }
    return {
      ok: false,
      reason: "request_failed" as const,
      status: response.status,
      details
    };
  }

  const reader = response.body.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      onChunk(value);
    }
  }

  return { ok: true as const };
}
