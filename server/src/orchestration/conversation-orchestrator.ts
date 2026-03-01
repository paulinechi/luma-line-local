/**
 * Conversation Orchestrator
 * 
 * Coordinates all mental health features:
 * - Classification on turn 1 and every 3 turns after
 * - Hotline queue management for suicidal intent
 * - Emergency contact notification
 * - Exercise delivery for anxiety/depression/stress
 * - RAG resources for bipolar/personality disorders
 * - Music generation after 3 turns
 * - Geography query at start
 */

import {
  classifyMentalHealth,
  shouldClassify,
  isSuicidalCategory,
  needsExercises,
  needsRagResources,
  type MentalHealthCategory,
  type ClassificationResult
} from "../classification/classifier.js";

import { hotlineQueue } from "../crisis/hotline-queue.js";
import {
  notifyEmergencyContacts,
  registerUserLocation
} from "../crisis/emergency-contact.js";

import {
  getExercise,
  getExerciseInjection,
  type Exercise
} from "../therapy/exercises.js";

import {
  getResourcesForCategory,
  formatResourcesForLlm,
  type Resource
} from "../therapy/rag-resources.js";

import {
  generateSoothingMusic,
  getMusicIntroduction,
  type MusicGenerationResult
} from "../tts/music-generation.js";

import type {
  EnhancedSession,
  ClassificationEntry,
  Message
} from "../session/types.js";

/**
 * Process classification result and update session state
 */
export async function processClassification(
  session: EnhancedSession,
  classification: ClassificationResult
): Promise<void> {
  const entry: ClassificationEntry = {
    turnNumber: session.turnCount,
    category: classification.category,
    confidence: classification.confidence,
    timestamp: Date.now()
  };

  session.classificationHistory.push(entry);
  session.lastClassification = classification.category;

  console.log(
    `[Orchestrator] Session ${session.id} classified as: ${classification.category} ` +
    `(confidence: ${classification.confidence.toFixed(2)})`
  );

  // Handle suicidal classification
  if (isSuicidalCategory(classification.category)) {
    session.consecutiveSuicidalCount += 1;
    session.currentFlow = "crisis_mode";

    // Start hotline queue
    const queueState = hotlineQueue.startQueue(session.id);
    session.hotlineQueueState = queueState;

    console.log(
      `[Orchestrator] Session ${session.id} - Suicidal intent detected. ` +
      `Consecutive count: ${session.consecutiveSuicidalCount}`
    );

    // Check for emergency contact notification (3 consecutive)
    if (session.consecutiveSuicidalCount >= 3 && !session.emergencyContactNotified) {
      console.log(
        `[Orchestrator] Session ${session.id} - 3 consecutive suicidal classifications. ` +
        `Triggering emergency contact notification.`
      );
      
      await notifyEmergencyContacts({
        sessionId: session.id,
        reason: "3 consecutive suicidal intent classifications during voice support call"
      });
      
      session.emergencyContactNotified = true;
    }
  } else {
    // Reset consecutive count and cancel queue if previously in crisis
    if (session.consecutiveSuicidalCount > 0) {
      console.log(
        `[Orchestrator] Session ${session.id} - Intent changed from suicidal. ` +
        `Cancelling queue and resetting count.`
      );
      hotlineQueue.cancelQueue(session.id);
      session.consecutiveSuicidalCount = 0;
    }

    // Set appropriate flow
    if (needsExercises(classification.category)) {
      session.currentFlow = "exercise_delivery";
    } else if (needsRagResources(classification.category)) {
      session.currentFlow = "resource_sharing";
    } else {
      session.currentFlow = "normal_conversation";
    }
  }
}

/**
 * Get LLM prompt augmentation based on classification and session state
 */
export function getPromptAugmentation(session: EnhancedSession): string {
  let augmentation = "";

  // Add location context if available
  if (session.userLocation) {
    augmentation += `\n[USER LOCATION: ${session.userLocation}]\n`;
  }

  // Handle based on current flow
  switch (session.currentFlow) {
    case "crisis_mode":
      augmentation += `
[CRISIS MODE: User has expressed suicidal thoughts. 
- Prioritize safety and connection
- Be warm, present, and non-judgmental
- Mention that support is being arranged (hotline queue active)
- If natural, gently explore what's bringing these feelings
- Do NOT leave the user alone or end the conversation abruptly
- Queue position: ${session.hotlineQueueState?.queuePosition ?? "pending"}]
`;
      break;

    case "exercise_delivery":
      if (session.lastClassification && needsExercises(session.lastClassification)) {
        const exercise = getExercise(session.lastClassification, session.turnCount);
        if (exercise) {
          session.lastExerciseDelivered = exercise;
          augmentation += getExerciseInjection(exercise);
        }
      }
      break;

    case "resource_sharing":
      if (session.lastClassification && needsRagResources(session.lastClassification)) {
        const resources = getResourcesForCategory(
          session.lastClassification,
          session.userLocation
        );
        if (resources.length > 0) {
          session.lastResourcesShared = resources;
          augmentation += formatResourcesForLlm(resources);
        }
      }
      break;
  }

  return augmentation;
}

/**
 * Check if music should be generated
 */
export function shouldGenerateMusic(session: EnhancedSession): boolean {
  return (
    session.turnCount === 3 &&
    !session.musicGenerated &&
    !session.musicGenerating
  );
}

/**
 * Generate music for session (runs in parallel)
 */
export async function generateMusicForSession(
  session: EnhancedSession,
  apiKey?: string
): Promise<MusicGenerationResult | null> {
  if (!shouldGenerateMusic(session)) {
    return null;
  }

  session.musicGenerating = true;

  // Build emotional context from conversation
  const userMessages = session.history
    .filter((m) => m.role === "user")
    .slice(0, 3)
    .map((m) => m.content)
    .join(" ");

  try {
    const result = await generateSoothingMusic({
      apiKey,
      emotionalContext: userMessages,
      category: session.lastClassification,
      duration: 30
    });

    session.musicGenerated = true;
    session.musicGenerating = false;

    if (result.ok) {
      console.log(`[Orchestrator] Music generated for session ${session.id}`);
    } else {
      console.log(
        `[Orchestrator] Music generation failed for session ${session.id}: ${result.error}`
      );
    }

    return result;
  } catch (error) {
    session.musicGenerating = false;
    console.error(`[Orchestrator] Music generation error:`, error);
    return { ok: false, error: "exception" };
  }
}

/**
 * Get music introduction text
 */
export function getMusicIntro(session: EnhancedSession): string {
  return getMusicIntroduction(session.lastClassification);
}

/**
 * Process turn and run classification if needed
 */
export async function processTurn(
  session: EnhancedSession,
  userText: string
): Promise<{
  classification?: ClassificationResult;
  promptAugmentation: string;
  shouldPlayMusic: boolean;
}> {
  session.turnCount += 1;
  console.log(`[Orchestrator] Session ${session.id} - Turn ${session.turnCount}`);

  let classification: ClassificationResult | undefined;

  // Run classification if this is the right turn
  if (shouldClassify(session.turnCount)) {
    console.log(
      `[Orchestrator] Session ${session.id} - Running classification on turn ${session.turnCount}`
    );
    
    const result = await classifyMentalHealth({
      text: userText,
      conversationHistory: session.history.map((m) => ({
        role: m.role,
        content: m.content
      }))
    });

    if (result) {
      classification = result;
      await processClassification(session, result);
    }
  }

  const promptAugmentation = getPromptAugmentation(session);
  const shouldPlayMusic = shouldGenerateMusic(session);

  return {
    classification,
    promptAugmentation,
    shouldPlayMusic
  };
}

/**
 * Handle session cleanup
 */
export function cleanupSession(session: EnhancedSession): void {
  hotlineQueue.removeSession(session.id);
  console.log(`[Orchestrator] Session ${session.id} cleaned up`);
}
