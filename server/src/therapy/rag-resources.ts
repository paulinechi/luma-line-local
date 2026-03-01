/**
 * RAG (Retrieval-Augmented Generation) Workflow
 * 
 * Provides local resources and information for:
 * - Bipolar Disorder
 * - Personality Disorders
 * 
 * Uses simple in-memory document store with keyword matching.
 * In production, this would connect to a vector database.
 */

import type { MentalHealthCategory } from "../classification/classifier.js";

export interface Resource {
  id: string;
  title: string;
  category: "Bipolar" | "Personality disorder";
  type: "organization" | "support_group" | "clinic" | "hotline" | "education";
  location: string;
  description: string;
  contact?: string;
  website?: string;
  hours?: string;
  keywords: string[];
}

/**
 * Example documents - Local mental health resources
 * These would be populated from a real database in production
 */
const RESOURCE_DOCUMENTS: Resource[] = [
  // Bipolar Disorder Resources
  {
    id: "bp_001",
    title: "Singapore Association for Mental Health (SAMH)",
    category: "Bipolar",
    type: "organization",
    location: "Singapore",
    description: "SAMH provides comprehensive mental health services including support for individuals with bipolar disorder. They offer counseling, day rehabilitation, and community support programs. Their trained staff understand mood disorders and can provide ongoing support.",
    contact: "+65 1800-283-7019",
    website: "https://www.samhealth.org.sg",
    hours: "Mon-Fri 9am-6pm",
    keywords: ["bipolar", "mood disorder", "counseling", "rehabilitation", "singapore"]
  },
  {
    id: "bp_002",
    title: "Institute of Mental Health (IMH) - Mood Disorders Unit",
    category: "Bipolar",
    type: "clinic",
    location: "Singapore",
    description: "IMH's Mood Disorders Unit specializes in treating bipolar disorder and other mood-related conditions. They offer comprehensive assessment, medication management, and psychotherapy. Their multidisciplinary team includes psychiatrists, psychologists, and social workers experienced in bipolar care.",
    contact: "+65 6389-2000",
    website: "https://www.imh.com.sg",
    hours: "24/7 Emergency, Outpatient by appointment",
    keywords: ["bipolar", "mood disorders", "psychiatry", "medication", "therapy", "imh"]
  },
  {
    id: "bp_003",
    title: "Bipolar Support Singapore - Peer Support Group",
    category: "Bipolar",
    type: "support_group",
    location: "Singapore",
    description: "A peer-led support group for individuals living with bipolar disorder and their families. Meetings provide a safe space to share experiences, learn coping strategies, and connect with others who understand. No judgment, just support.",
    contact: "bipolar.support.sg@gmail.com",
    hours: "Monthly meetings - see website for schedule",
    keywords: ["bipolar", "peer support", "group", "community", "family"]
  },
  {
    id: "bp_004",
    title: "Depression and Bipolar Support Alliance (DBSA) - Online Resources",
    category: "Bipolar",
    type: "education",
    location: "Online",
    description: "DBSA provides extensive educational resources about bipolar disorder, including wellness toolkits, tracking apps, and online support communities. Their resources help individuals understand their condition and develop management strategies.",
    website: "https://www.dbsalliance.org",
    keywords: ["bipolar", "education", "toolkit", "online", "resources", "management"]
  },

  // Personality Disorder Resources
  {
    id: "pd_001",
    title: "IMH Personality Disorders Service",
    category: "Personality disorder",
    type: "clinic",
    location: "Singapore",
    description: "IMH offers specialized treatment for personality disorders including Dialectical Behavior Therapy (DBT), Schema Therapy, and mentalization-based treatment. Their evidence-based approach helps individuals develop emotional regulation skills and healthier relationship patterns.",
    contact: "+65 6389-2000",
    website: "https://www.imh.com.sg",
    hours: "Outpatient by appointment",
    keywords: ["personality disorder", "borderline", "dbt", "therapy", "emotional regulation"]
  },
  {
    id: "pd_002",
    title: "Private Psychology Practice - DBT Specialists",
    category: "Personality disorder",
    type: "clinic",
    location: "Singapore",
    description: "Several private practices in Singapore offer Dialectical Behavior Therapy (DBT), the gold standard treatment for borderline personality disorder and other PDs. DBT combines individual therapy, skills training groups, and phone coaching.",
    contact: "Contact through Singapore Psychological Society directory",
    website: "https://singaporepsychologicalsociety.org",
    keywords: ["personality disorder", "dbt", "private", "therapy", "skills training"]
  },
  {
    id: "pd_003",
    title: "Mind HK - BPD Resources",
    category: "Personality disorder",
    type: "organization",
    location: "Hong Kong / Online",
    description: "Mind HK provides resources and support for various mental health conditions including borderline personality disorder. Their website offers educational materials, coping strategies, and information about treatment options in Asia.",
    website: "https://www.mind.org.hk",
    keywords: ["personality disorder", "borderline", "bpd", "resources", "coping", "asia"]
  },
  {
    id: "pd_004",
    title: "SANE Australia - Personality Disorders Online Forum",
    category: "Personality disorder",
    type: "support_group",
    location: "Online",
    description: "Moderated online forums where individuals with personality disorders can connect with peers, share experiences, and find support. Accessible from anywhere with internet connection. Professional moderators ensure a safe environment.",
    website: "https://www.sane.org",
    keywords: ["personality disorder", "online", "forum", "peer support", "community"]
  },
  {
    id: "pd_005",
    title: "National Education Association - Understanding Personality Disorders",
    category: "Personality disorder",
    type: "education",
    location: "Online",
    description: "Educational resources explaining different types of personality disorders, treatment approaches, and recovery stories. Helps individuals and families understand that personality disorders are treatable and recovery is possible.",
    website: "https://www.neabpd.org",
    keywords: ["personality disorder", "education", "recovery", "understanding", "family"]
  }
];

/**
 * Simple keyword-based search for relevant resources
 */
function searchResources(query: string, category: MentalHealthCategory): Resource[] {
  const queryLower = query.toLowerCase();
  const queryWords = queryLower.split(/\s+/);

  return RESOURCE_DOCUMENTS
    .filter((doc) => doc.category === category)
    .map((doc) => {
      // Calculate relevance score based on keyword matches
      let score = 0;
      for (const word of queryWords) {
        if (doc.keywords.some((kw) => kw.includes(word) || word.includes(kw))) {
          score += 2;
        }
        if (doc.description.toLowerCase().includes(word)) {
          score += 1;
        }
        if (doc.title.toLowerCase().includes(word)) {
          score += 3;
        }
      }
      return { doc, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ doc }) => doc);
}

/**
 * Get resources based on category
 */
export function getResourcesForCategory(
  category: MentalHealthCategory,
  userLocation?: string
): Resource[] {
  if (category !== "Bipolar" && category !== "Personality disorder") {
    return [];
  }

  let resources = RESOURCE_DOCUMENTS.filter((doc) => doc.category === category);
  
  // Prioritize local resources if location is known
  if (userLocation) {
    const locationLower = userLocation.toLowerCase();
    resources.sort((a, b) => {
      const aLocal = a.location.toLowerCase().includes(locationLower) ? 1 : 0;
      const bLocal = b.location.toLowerCase().includes(locationLower) ? 1 : 0;
      return bLocal - aLocal;
    });
  }

  return resources.slice(0, 3); // Return top 3 resources
}

/**
 * Search resources with a specific query
 */
export function searchResourcesByQuery(
  query: string,
  category: MentalHealthCategory,
  userLocation?: string
): Resource[] {
  let results = searchResources(query, category);
  
  // If no results from search, return general category resources
  if (results.length === 0) {
    results = getResourcesForCategory(category, userLocation);
  }
  
  return results.slice(0, 3);
}

/**
 * Format resources for voice delivery (ElevenLabs)
 */
export function formatResourcesForVoice(resources: Resource[]): string {
  if (resources.length === 0) {
    return "I'd like to share some resources with you, but I don't have specific ones for your location right now. Please reach out to your local mental health services for support.";
  }

  const parts = ["I'd like to share some resources that might help you:"];
  
  for (let i = 0; i < Math.min(resources.length, 3); i++) {
    const r = resources[i];
    parts.push(
      `${r.title}. ${r.description.slice(0, 150)}...` +
      (r.contact ? ` You can reach them at ${r.contact}.` : "") +
      (r.website ? ` Their website is ${r.website}.` : "")
    );
  }

  parts.push("Would you like me to tell you more about any of these?");
  
  return parts.join(" ... ");
}

/**
 * Format resources for LLM context injection
 */
export function formatResourcesForLlm(resources: Resource[]): string {
  if (resources.length === 0) {
    return "";
  }

  let context = "\n[AVAILABLE RESOURCES FOR THIS USER - Share these naturally in conversation:\n";
  
  for (const r of resources) {
    context += `
- ${r.title} (${r.type})
  Location: ${r.location}
  Description: ${r.description}
  ${r.contact ? `Contact: ${r.contact}` : ""}
  ${r.website ? `Website: ${r.website}` : ""}
  ${r.hours ? `Hours: ${r.hours}` : ""}
`;
  }

  context += "\nNaturally incorporate relevant resources when appropriate. Don't overwhelm - share one at a time.]\n";
  
  return context;
}
