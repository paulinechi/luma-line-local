/**
 * Quick test for ElevenLabs Music Generation
 * 
 * Run with: npx tsx test-music.ts
 */

import { generateSoothingMusic } from "./src/tts/music-generation.js";
import { writeFileSync } from "fs";

const API_KEY = process.env.ELEVENLABS_API_KEY || "YOUR_API_KEY_HERE";

async function testMusicGeneration() {
  console.log("🎵 Testing ElevenLabs Music Generation...\n");

  const result = await generateSoothingMusic({
    apiKey: API_KEY,
    emotionalContext: "User feeling anxious and overwhelmed",
    category: "Anxiety",
    duration: 15  // Short 15-second test
  });

  if (result.ok && result.audioData) {
    const outputPath = "./test-music-output.mp3";
    writeFileSync(outputPath, result.audioData);
    console.log(`✅ Success! Music saved to: ${outputPath}`);
    console.log(`📝 Prompt used: ${result.promptUsed}`);
    console.log(`📦 File size: ${result.audioData.length} bytes`);
  } else {
    console.error(`❌ Failed: ${result.error}`);
    if (result.promptUsed) {
      console.log(`📝 Prompt was: ${result.promptUsed}`);
    }
  }
}

testMusicGeneration();
