import type { SttAdapter } from "./adapter.js";

const SAMPLE_TRANSCRIPTS = [
  "I'm feeling stressed and just need to talk.",
  "I'm not sure who to reach out to right now.",
  "I want to connect with someone supportive.",
  "I need help finding a safe next step."
];

export class StubSttAdapter implements SttAdapter {
  private segmentIndex = 0;
  private partialTick = 0;

  reset() {
    this.partialTick = 0;
  }

  acceptAudio(_pcm: Int16Array, _sampleRate: number) {
    this.partialTick += 1;
  }

  getPartial() {
    const base = SAMPLE_TRANSCRIPTS[this.segmentIndex % SAMPLE_TRANSCRIPTS.length];
    const words = base.split(" ");
    const count = Math.min(words.length, Math.max(1, this.partialTick));
    return words.slice(0, count).join(" ");
  }

  async finalize() {
    const text = SAMPLE_TRANSCRIPTS[this.segmentIndex % SAMPLE_TRANSCRIPTS.length];
    this.segmentIndex += 1;
    this.reset();
    return text;
  }

  close() {
    // no-op for stub
  }
}
