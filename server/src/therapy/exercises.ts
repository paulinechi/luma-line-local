/**
 * Exercise Provider Service
 * 
 * Provides evidence-based mental health regulation exercises for:
 * - Anxiety: Grounding techniques, breathing exercises, 5-4-3-2-1 sensory
 * - Depression: Behavioral activation, gratitude exercises, gentle movement
 * - Stress: Progressive muscle relaxation, mindfulness, time management tips
 * 
 * These exercises are designed to be delivered via voice (ElevenLabs TTS).
 */

import type { MentalHealthCategory } from "../classification/classifier.js";

export interface Exercise {
  id: string;
  name: string;
  category: "Anxiety" | "Depression" | "Stress";
  duration: "short" | "medium" | "long";
  voiceScript: string;
  followUp: string;
}

/**
 * Anxiety exercises - focus on grounding and calming the nervous system
 */
const ANXIETY_EXERCISES: Exercise[] = [
  {
    id: "anxiety_breathing_4_7_8",
    name: "4-7-8 Breathing",
    category: "Anxiety",
    duration: "short",
    voiceScript: `Let's try a simple breathing exercise together. Place the tip of your tongue behind your upper front teeth. Breathe out completely through your mouth with a whoosh sound... Good. Now breathe in quietly through your nose for 4 counts... 1... 2... 3... 4. Hold your breath for 7 counts... 1... 2... 3... 4... 5... 6... 7. Now exhale completely through your mouth with a whoosh for 8 counts... 1... 2... 3... 4... 5... 6... 7... 8. That's one breath. Let's do one more cycle together.`,
    followUp: "How are you feeling now? Even a small shift is progress."
  },
  {
    id: "anxiety_grounding_5_4_3_2_1",
    name: "5-4-3-2-1 Grounding",
    category: "Anxiety",
    duration: "medium",
    voiceScript: `Let's do a grounding exercise to bring you back to the present moment. Look around and name 5 things you can see... Take your time. Now notice 4 things you can touch or feel... maybe the texture of your clothes, or the surface you're sitting on. Listen for 3 things you can hear... even subtle sounds. What are 2 things you can smell right now? And finally, what's 1 thing you can taste? Just notice, without judgment.`,
    followUp: "You're here, in this moment. That's all that matters right now."
  },
  {
    id: "anxiety_safe_place",
    name: "Safe Place Visualization",
    category: "Anxiety",
    duration: "medium",
    voiceScript: `Close your eyes if you feel comfortable. Picture a place where you feel completely safe and at peace. It could be real or imaginary... a beach, a forest, your favorite room. Notice the colors around you... the temperature of the air... any sounds you might hear there. Feel the safety of this place wrapping around you like a warm blanket. You can return here anytime you need to.`,
    followUp: "Remember, you can visit your safe place whenever anxiety feels overwhelming."
  }
];

/**
 * Depression exercises - focus on small actions and positive engagement
 */
const DEPRESSION_EXERCISES: Exercise[] = [
  {
    id: "depression_one_small_thing",
    name: "One Small Thing",
    category: "Depression",
    duration: "short",
    voiceScript: `When everything feels heavy, we start with just one small thing. Not to fix everything, just one tiny step forward. Can you think of one very small thing you could do in the next five minutes? It could be drinking a glass of water... opening a curtain... or just standing up and stretching. There's no wrong answer. Every small action counts.`,
    followUp: "That's it. That's all you needed to do. One small step at a time."
  },
  {
    id: "depression_gratitude_moment",
    name: "Gratitude Moment",
    category: "Depression",
    duration: "short",
    voiceScript: `Let's try something gentle. Without forcing positivity, can you notice one thing, however small, that isn't completely terrible right now? Maybe it's that you're breathing... that there's someone who cares about you somewhere... or simply that this moment will pass. It doesn't have to be big. Acknowledging small neutral or okay things is enough.`,
    followUp: "Thank you for trying that with me. It takes courage when things feel dark."
  },
  {
    id: "depression_body_scan",
    name: "Gentle Body Check-in",
    category: "Depression",
    duration: "medium",
    voiceScript: `Let's do a gentle check-in with your body. Start by noticing your feet... are they warm or cool? Now your legs... just notice any sensations without trying to change anything. Move your attention to your stomach and chest... notice your breath, however it is right now. Now your shoulders and neck... and finally your face. You don't have to feel better. Just noticing you have a body is enough right now.`,
    followUp: "You're doing the work of reconnecting with yourself. That matters."
  }
];

/**
 * Stress exercises - focus on release and perspective
 */
const STRESS_EXERCISES: Exercise[] = [
  {
    id: "stress_shoulder_release",
    name: "Shoulder Release",
    category: "Stress",
    duration: "short",
    voiceScript: `Let's release some tension from your body. Take a deep breath in... and as you do, scrunch your shoulders up toward your ears. Hold them there... really squeeze... now exhale and let them drop completely. Feel the difference. Let's do that once more... breathe in, shoulders up and tense... hold... and release with the exhale. Let your shoulders be heavy and relaxed.`,
    followUp: "Notice how your body can physically let go. Your mind can too."
  },
  {
    id: "stress_brain_dump",
    name: "Mental Brain Dump",
    category: "Stress",
    duration: "short",
    voiceScript: `When stress feels like too much, sometimes we need to empty our mental load. Imagine you have a box in front of you. One by one, place each worry, each task, each thought that's spinning in your mind into that box. You're not solving anything right now, just putting it down temporarily. The box will hold it all. Right now, you're just here, breathing.`,
    followUp: "You can pick things up from the box later, one at a time. For now, rest."
  },
  {
    id: "stress_priority_reset",
    name: "Priority Reset",
    category: "Stress",
    duration: "medium",
    voiceScript: `Stress often comes from feeling like everything needs to be done now. Let's reset. Think about what's on your plate. Now ask: what's truly urgent in the next 24 hours? What would actually have consequences if it waited? Often, most things can wait. What's one thing, just one, that is the most important? Focus there first. The rest can wait its turn.`,
    followUp: "Progress, not perfection. You're doing better than you think."
  }
];

/**
 * Get appropriate exercise based on category and turn count
 */
export function getExercise(
  category: MentalHealthCategory,
  turnCount: number
): Exercise | null {
  let exercises: Exercise[];
  
  switch (category) {
    case "Anxiety":
      exercises = ANXIETY_EXERCISES;
      break;
    case "Depression":
      exercises = DEPRESSION_EXERCISES;
      break;
    case "Stress":
      exercises = STRESS_EXERCISES;
      break;
    default:
      return null;
  }

  // Rotate through exercises based on turn count
  const index = Math.floor((turnCount - 1) / 3) % exercises.length;
  return exercises[index];
}

/**
 * Get exercise injection text for LLM prompt
 * This helps the LLM naturally incorporate the exercise into conversation
 */
export function getExerciseInjection(exercise: Exercise): string {
  return `
[THERAPEUTIC GUIDANCE: The user appears to be experiencing ${exercise.category}. 
After acknowledging their feelings, naturally guide them through this exercise:

"${exercise.voiceScript}"

After the exercise, say: "${exercise.followUp}"

Keep your response warm and don't rush. Allow pauses in the script where indicated by "..."]
`;
}

/**
 * Format exercise for direct voice delivery
 */
export function formatExerciseForVoice(exercise: Exercise): string {
  return `${exercise.voiceScript} ... ${exercise.followUp}`;
}
