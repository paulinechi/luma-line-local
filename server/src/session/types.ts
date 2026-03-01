/**
 * Enhanced Session Types
 * 
 * Extended session types to support:
 * - Mental health classification tracking
 * - Turn counting for classification timing
 * - Hotline queue state
 * - User location
 * - Music generation state
 * - Exercise/resource tracking
 */

import type { MentalHealthCategory } from "../classification/classifier.js";
import type { HotlineQueueState } from "../crisis/hotline-queue.js";
import type { Resource } from "../therapy/rag-resources.js";
import type { Exercise } from "../therapy/exercises.js";
import type { SttAdapter } from "../stt/adapter.js";

export type Role = "system" | "user" | "assistant";

export type Message = {
  role: Role;
  content: string;
};

/**
 * Classification history entry
 */
export interface ClassificationEntry {
  turnNumber: number;
  category: MentalHealthCategory;
  confidence: number;
  timestamp: number;
}

/**
 * Flow state for conversation
 */
export type ConversationFlow = 
  | "geography_query"     // Initial location query
  | "normal_conversation" // Standard conversation
  | "exercise_delivery"   // Delivering a grounding exercise
  | "music_playing"       // Background music is playing
  | "resource_sharing"    // Sharing RAG resources
  | "crisis_mode";        // High-risk crisis handling

/**
 * Base session interface
 */
export interface BaseSession {
  id: string;
  history: Message[];
  started: boolean;
  speechActive: boolean;
  silenceMs: number;
  lastPartialAt: number;
  isSpeaking: boolean;
  ttsAbort?: AbortController;
  ttsStartedAt?: number;
  ttsHasAudio: boolean;
  interrupted: boolean;
  ttsInterruptedSent: boolean;
}

/**
 * Enhanced session with mental health features
 */
export interface EnhancedSession extends BaseSession {
  stt: SttAdapter;
  
  // Turn tracking
  turnCount: number;
  
  // Geography
  geographyAsked: boolean;
  userLocation?: string;
  
  // Classification
  classificationHistory: ClassificationEntry[];
  lastClassification?: MentalHealthCategory;
  consecutiveSuicidalCount: number;
  
  // Crisis management
  hotlineQueueState?: HotlineQueueState;
  emergencyContactNotified: boolean;
  
  // Therapeutic content
  lastExerciseDelivered?: Exercise;
  lastResourcesShared?: Resource[];
  
  // Music
  musicGenerated: boolean;
  musicGenerating: boolean;
  
  // Flow state
  currentFlow: ConversationFlow;
}

/**
 * Twilio-specific enhanced session
 */
export interface TwilioEnhancedSession extends EnhancedSession {
  streamSid?: string;
  allowBargeIn: boolean;
  greetingDone: boolean;
  pcmRemainder?: Uint8Array;
  lastSpeechAt?: number;
  lastMediaAt?: number;
  speechStartAt?: number;
}

/**
 * Relay-specific enhanced session
 */
export interface RelayEnhancedSession {
  id: string;
  history: Message[];
  allowBargeIn: boolean;
  interrupted: boolean;
  sessionId?: string;
  
  // Turn tracking
  turnCount: number;
  
  // Geography
  geographyAsked: boolean;
  userLocation?: string;
  
  // Classification
  classificationHistory: ClassificationEntry[];
  lastClassification?: MentalHealthCategory;
  consecutiveSuicidalCount: number;
  
  // Crisis management
  emergencyContactNotified: boolean;
  
  // Therapeutic content
  lastExerciseDelivered?: Exercise;
  lastResourcesShared?: Resource[];
  
  // Music
  musicGenerated: boolean;
  
  // Flow state
  currentFlow: ConversationFlow;
}

/**
 * Create default enhanced session values
 */
export function createEnhancedSessionDefaults() {
  return {
    turnCount: 0,
    geographyAsked: false,
    userLocation: undefined,
    classificationHistory: [],
    lastClassification: undefined,
    consecutiveSuicidalCount: 0,
    hotlineQueueState: undefined,
    emergencyContactNotified: false,
    lastExerciseDelivered: undefined,
    lastResourcesShared: undefined,
    musicGenerated: false,
    musicGenerating: false,
    currentFlow: "geography_query" as ConversationFlow
  };
}

/**
 * Geography query text
 */
export const GEOGRAPHY_QUERY = "Before we begin, can you tell me where you are right now? Just the city or country is fine.";

/**
 * Check if location was provided in response
 */
export function extractLocation(text: string): string | null {
  // Common location patterns
  const normalized = text.toLowerCase().trim();
  
  // List of known locations (expandable)
  const knownLocations = [
    "singapore", "malaysia", "indonesia", "thailand", "vietnam", "philippines",
    "hong kong", "taiwan", "japan", "korea", "china", "india",
    "australia", "new zealand",
    "united states", "usa", "uk", "united kingdom", "canada",
    "london", "new york", "los angeles", "san francisco", "seattle", "chicago",
    "tokyo", "osaka", "beijing", "shanghai", "mumbai", "delhi", "bangalore"
  ];
  
  for (const location of knownLocations) {
    if (normalized.includes(location)) {
      return location.charAt(0).toUpperCase() + location.slice(1);
    }
  }
  
  // Try to extract any proper noun-like words (capitalized in original)
  const words = text.split(/\s+/);
  for (const word of words) {
    if (word.length > 2 && /^[A-Z]/.test(word) && !/^(I|I'm|I've|The|A|An)$/.test(word)) {
      return word;
    }
  }
  
  return null;
}

/**
 * Get emotional context summary from recent conversation
 */
export function getEmotionalContextSummary(history: Message[]): string {
  const userMessages = history
    .filter((m) => m.role === "user")
    .slice(-3)
    .map((m) => m.content);
  
  return userMessages.join(" ").slice(0, 200);
}
