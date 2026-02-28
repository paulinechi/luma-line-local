export interface SttAdapter {
  reset(): void;
  acceptAudio(pcm: Int16Array, sampleRate: number): void;
  getPartial(): string | null;
  finalize(): Promise<string>;
  close?(): void;
}
