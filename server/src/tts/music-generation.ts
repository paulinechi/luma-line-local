/**
 * Music Generation Service
 * 
 * Uses ElevenLabs Music API to generate soothing music based on conversation context.
 * Generated after first 3 turns to help soothe the caller's mood.
 * 
 * ElevenLabs Music API: https://elevenlabs.io/docs/eleven-api/guides/cookbooks/music/quickstart
 */

import type { MentalHealthCategory } from "../classification/classifier.js";

export interface MusicGenerationParams {
  emotionalContext: string;
  category?: MentalHealthCategory;
  duration?: number; // in seconds, default 30
}

export interface MusicGenerationResult {
  ok: boolean;
  audioUrl?: string;
  audioData?: Uint8Array;
  error?: string;
  promptUsed?: string;
}

/**
 * Generate a music prompt based on emotional context and category
 */
function generateMusicPrompt(params: MusicGenerationParams): string {
  const { emotionalContext, category } = params;

  // Base soothing qualities
  let prompt = "Gentle, calming instrumental music. ";

  // Category-specific musical elements
  switch (category) {
    case "Anxiety":
      prompt += "Slow tempo around 60 BPM. Soft piano with ambient pads. " +
                "Steady, predictable rhythm to promote calm. " +
                "No sudden changes or crescendos. Think spa music or meditation soundtrack.";
      break;
    
    case "Depression":
      prompt += "Warm, embracing tones. Acoustic guitar or soft strings. " +
                "Slowly building from gentle to slightly hopeful. " +
                "Not too dark, but acknowledging. Like a musical hug.";
      break;
    
    case "Stress":
      prompt += "Nature sounds mixed with soft instrumentation. " +
                "Rain, ocean waves, or forest ambience with light piano. " +
                "Gradual slowing tempo to encourage relaxation.";
      break;
    
    case "Bipolar":
      prompt += "Stable, grounding ambient music. " +
                "Consistent mood throughout without major shifts. " +
                "Soft synthesizer pads with gentle rhythm.";
      break;
    
    case "Personality disorder":
      prompt += "Validating, steady instrumental. " +
                "Strings with soft electronic elements. " +
                "Predictable progression to provide sense of safety.";
      break;
    
    case "Suicidal":
      prompt += "Deeply comforting and hopeful. " +
                "Soft, warm instrumentation gradually becoming more hopeful. " +
                "Life-affirming without being forcefully upbeat. " +
                "Like dawn breaking after a long night.";
      break;
    
    default:
      prompt += "Peaceful ambient music. Soft piano with gentle pads. " +
                "Calming and neutral, suitable for relaxation.";
  }

  // Add emotional context if meaningful
  if (emotionalContext && emotionalContext.length > 10) {
    prompt += ` The listener is experiencing: ${emotionalContext.slice(0, 100)}.`;
  }

  return prompt;
}

/**
 * Generate soothing music using ElevenLabs Music API
 */
export async function generateSoothingMusic(params: {
  apiKey?: string;
  emotionalContext: string;
  category?: MentalHealthCategory;
  duration?: number;
}): Promise<MusicGenerationResult> {
  const { apiKey, emotionalContext, category, duration = 30 } = params;

  if (!apiKey) {
    console.log("[MusicGen] No API key provided, skipping music generation");
    return { ok: false, error: "missing_api_key" };
  }

  const prompt = generateMusicPrompt({ emotionalContext, category, duration });
  console.log(`[MusicGen] Generating music with prompt: ${prompt.slice(0, 100)}...`);

  try {
    // ElevenLabs Music generation endpoint
    const response = await fetch("https://api.elevenlabs.io/v1/music/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "xi-api-key": apiKey
      },
      body: JSON.stringify({
        prompt,
        duration_seconds: duration,
        // Using default parameters for background music
        mode: "instrumental"
      })
    });

    if (!response.ok) {
      let errorDetails = "";
      try {
        errorDetails = await response.text();
      } catch {
        errorDetails = "Unknown error";
      }
      console.error(`[MusicGen] API error: ${response.status} - ${errorDetails}`);
      return { 
        ok: false, 
        error: `api_error_${response.status}`,
        promptUsed: prompt
      };
    }

    // The API returns audio data directly
    const audioData = new Uint8Array(await response.arrayBuffer());
    console.log(`[MusicGen] Music generated successfully, ${audioData.length} bytes`);

    return {
      ok: true,
      audioData,
      promptUsed: prompt
    };
  } catch (error) {
    console.error("[MusicGen] Generation error:", error);
    return { 
      ok: false, 
      error: error instanceof Error ? error.message : "unknown_error",
      promptUsed: prompt
    };
  }
}

/**
 * Stream music generation with chunked response
 */
export async function streamSoothingMusic(params: {
  apiKey?: string;
  emotionalContext: string;
  category?: MentalHealthCategory;
  duration?: number;
  onChunk: (chunk: Uint8Array) => void;
  signal?: AbortSignal;
}): Promise<MusicGenerationResult> {
  const { apiKey, emotionalContext, category, duration = 30, onChunk, signal } = params;

  if (!apiKey) {
    return { ok: false, error: "missing_api_key" };
  }

  const prompt = generateMusicPrompt({ emotionalContext, category, duration });
  console.log(`[MusicGen] Streaming music generation...`);

  try {
    const response = await fetch("https://api.elevenlabs.io/v1/music/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "xi-api-key": apiKey
      },
      body: JSON.stringify({
        prompt,
        duration_seconds: duration,
        mode: "instrumental"
      }),
      signal
    });

    if (!response.ok || !response.body) {
      return { 
        ok: false, 
        error: `api_error_${response.status}`,
        promptUsed: prompt
      };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        onChunk(value);
      }
    }

    // Combine all chunks
    const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const audioData = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      audioData.set(chunk, offset);
      offset += chunk.length;
    }

    return {
      ok: true,
      audioData,
      promptUsed: prompt
    };
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, error: "aborted", promptUsed: prompt };
    }
    return { 
      ok: false, 
      error: error instanceof Error ? error.message : "unknown_error",
      promptUsed: prompt
    };
  }
}

/**
 * Get introduction text for music playback
 */
export function getMusicIntroduction(category?: MentalHealthCategory): string {
  const intros: Record<string, string> = {
    Anxiety: "I've created some calming music just for you. Take a moment to breathe and let the sounds wash over you.",
    Depression: "Here's some gentle music to keep you company. You don't have to do anything, just listen if you'd like.",
    Stress: "I've put together some peaceful sounds to help you unwind. Close your eyes if you want.",
    Bipolar: "Here's some steady, grounding music. Let it be an anchor while we talk.",
    "Personality disorder": "I've made some soothing music for you. It's here whenever you need a moment of peace.",
    Suicidal: "I want to share something with you... some gentle music. You're not alone in this moment.",
    default: "I've created some calming music for you. Take a moment to just be."
  };

  return intros[category ?? "default"] ?? intros.default;
}
