export type TriageLevel = "LOW" | "MED" | "HIGH";

const HIGH_PATTERNS = [
  /suicid/i,
  /kill myself/i,
  /end it/i,
  /self[-\s]?harm/i,
  /hurt myself/i,
  /overdose/i,
  /die/i
];

const MED_PATTERNS = [
  /panic/i,
  /overwhelmed/i,
  /can't cope/i,
  /cant cope/i,
  /stuck/i,
  /hopeless/i
];

export function detectTriage(text: string): TriageLevel {
  const normalized = text.toLowerCase();
  if (HIGH_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "HIGH";
  }
  if (MED_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "MED";
  }
  return "LOW";
}

export function highTriageResponse() {
  return {
    response_text:
      "I'm really sorry you're going through this. Please reach out to someone you trust or a local support service, and if you're in immediate danger contact local emergency services right now.",
    action: "HANDOFF" as const,
    triage_level: "HIGH" as const
  };
}
