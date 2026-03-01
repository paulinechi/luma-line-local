/**
 * Mental Health Classification Client
 * 
 * Calls the local classification server to categorize user mental state.
 * Categories: Anxiety, Bipolar, Depression, Normal, Personality disorder, Stress, Suicidal
 */

export type MentalHealthCategory =
  | "Anxiety"
  | "Bipolar"
  | "Depression"
  | "Normal"
  | "Personality disorder"
  | "Stress"
  | "Suicidal";

export type ClassificationResult = {
  raw_output: string;
  classification: string;
  confidence: number;
  category: MentalHealthCategory;
};

const DEFAULT_CLASSIFICATION_URL = "http://127.0.0.1:8082/classify";

export async function classifyMentalHealth(params: {
  text: string;
  conversationHistory?: Array<{ role: string; content: string }>;
  url?: string;
}): Promise<ClassificationResult | null> {
  const { text, conversationHistory, url } = params;
  const endpoint = url ?? DEFAULT_CLASSIFICATION_URL;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        conversation_history: conversationHistory
      })
    });

    if (!response.ok) {
      console.error(`Classification request failed: ${response.status}`);
      return null;
    }

    const result = await response.json() as ClassificationResult;
    return result;
  } catch (error) {
    console.error("Classification error:", error);
    return null;
  }
}

/**
 * Determines if classification should run based on turn count.
 * Runs on turn 1, then every 3 turns (4, 7, 10, etc.)
 */
export function shouldClassify(turnCount: number): boolean {
  if (turnCount === 1) return true;
  if (turnCount >= 4 && (turnCount - 1) % 3 === 0) return true;
  return false;
}

/**
 * Check if category indicates high risk (suicidal)
 */
export function isSuicidalCategory(category: MentalHealthCategory): boolean {
  return category === "Suicidal";
}

/**
 * Check if category needs grounding exercises
 */
export function needsExercises(category: MentalHealthCategory): boolean {
  return category === "Anxiety" || category === "Depression" || category === "Stress";
}

/**
 * Check if category needs RAG-based resources
 */
export function needsRagResources(category: MentalHealthCategory): boolean {
  return category === "Bipolar" || category === "Personality disorder";
}
