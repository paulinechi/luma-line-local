export async function streamElevenLabs(params: {
  apiKey?: string;
  voiceId?: string;
  text: string;
  onChunk: (chunk: Uint8Array) => void;
  signal?: AbortSignal;
  outputFormat?: string;
}) {
  const { apiKey, voiceId, text, onChunk, signal, outputFormat } = params;
  if (!apiKey || !voiceId) {
    return { ok: false, reason: "missing_keys" as const };
  }

  const acceptHeader = outputFormat?.startsWith("ulaw")
    ? "audio/ulaw"
    : outputFormat?.startsWith("pcm")
    ? "audio/pcm"
    : "audio/mpeg";

  const url = new URL(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream`
  );
  if (outputFormat) {
    url.searchParams.set("output_format", outputFormat);
  }

  const response = await fetch(
    url.toString(),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "xi-api-key": apiKey,
        accept: acceptHeader
      },
      body: JSON.stringify({
        text,
        model_id: "eleven_turbo_v2_5",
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

  if (outputFormat?.startsWith("ulaw")) {
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("audio/ulaw")) {
      return {
        ok: false,
        reason: "format_mismatch" as const,
        status: response.status,
        details: `Unexpected content-type: ${contentType}`
      };
    }
  }
  if (outputFormat?.startsWith("pcm")) {
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("audio/pcm")) {
      return {
        ok: false,
        reason: "format_mismatch" as const,
        status: response.status,
        details: `Unexpected content-type: ${contentType}`
      };
    }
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
