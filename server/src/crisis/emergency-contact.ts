/**
 * Emergency Contact Handler
 * 
 * Manages emergency contact notifications when high-risk situations are detected.
 * 
 * PLACEHOLDER IMPLEMENTATION:
 * In production, this would integrate with:
 * - Singpass (Singapore's national digital identity)
 * - Other government identity systems
 * - User-registered emergency contacts
 * 
 * For now, this logs the notification intent and simulates the workflow.
 */

export interface EmergencyContact {
  name: string;
  relationship: string;
  phone?: string;
  email?: string;
  source: "singpass" | "manual" | "government";
}

export interface UserProfile {
  userId: string;
  name?: string;
  location?: string;
  emergencyContacts: EmergencyContact[];
}

export interface EmergencyNotification {
  sessionId: string;
  timestamp: Date;
  reason: string;
  userProfile: UserProfile;
  notificationsSent: EmergencyContact[];
  status: "pending" | "sent" | "failed";
}

// In-memory store for user profiles (placeholder for actual database/Singpass integration)
const userProfiles: Map<string, UserProfile> = new Map();

// Notification log
const notificationLog: EmergencyNotification[] = [];

/**
 * Fetch user profile from Singpass or other government systems
 * PLACEHOLDER: Returns mock data with logged intent
 */
export async function fetchUserProfile(sessionId: string): Promise<UserProfile> {
  // Check cache first
  const cached = userProfiles.get(sessionId);
  if (cached) {
    return cached;
  }

  // PLACEHOLDER: In production, this would call Singpass API
  console.log(
    `[EmergencyContact] PLACEHOLDER: Fetching user profile from Singpass for session ${sessionId}`
  );
  console.log(
    `[EmergencyContact] NOTE: Singpass integration not yet implemented. Using mock data.`
  );

  const mockProfile: UserProfile = {
    userId: `user_${sessionId.slice(0, 8)}`,
    name: "[Singpass Name Placeholder]",
    location: "[Singpass Address Placeholder]",
    emergencyContacts: [
      {
        name: "[Emergency Contact 1 - Singpass]",
        relationship: "Family Member",
        phone: "[Singpass Phone]",
        email: "[Singpass Email]",
        source: "singpass"
      },
      {
        name: "[Emergency Contact 2 - Government Registry]",
        relationship: "Registered Next of Kin",
        phone: "[Government Registry Phone]",
        source: "government"
      }
    ]
  };

  userProfiles.set(sessionId, mockProfile);
  return mockProfile;
}

/**
 * Register user location (from initial geography query)
 */
export function registerUserLocation(sessionId: string, location: string): void {
  let profile = userProfiles.get(sessionId);
  if (!profile) {
    profile = {
      userId: `user_${sessionId.slice(0, 8)}`,
      emergencyContacts: []
    };
    userProfiles.set(sessionId, profile);
  }
  profile.location = location;
  
  console.log(`[EmergencyContact] Registered location for session ${sessionId}: ${location}`);
}

/**
 * Notify emergency contacts
 * PLACEHOLDER: Logs the notification intent with full details
 */
export async function notifyEmergencyContacts(params: {
  sessionId: string;
  reason: string;
}): Promise<EmergencyNotification> {
  const { sessionId, reason } = params;
  
  const userProfile = await fetchUserProfile(sessionId);
  
  console.log("\n" + "=".repeat(80));
  console.log("[EmergencyContact] EMERGENCY NOTIFICATION TRIGGERED");
  console.log("=".repeat(80));
  console.log(`Session ID: ${sessionId}`);
  console.log(`Reason: ${reason}`);
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log(`User Profile:`);
  console.log(`  - User ID: ${userProfile.userId}`);
  console.log(`  - Name: ${userProfile.name}`);
  console.log(`  - Location: ${userProfile.location}`);
  console.log(`Emergency Contacts to Notify:`);
  
  for (const contact of userProfile.emergencyContacts) {
    console.log(`  - ${contact.name} (${contact.relationship})`);
    console.log(`    Source: ${contact.source}`);
    console.log(`    Phone: ${contact.phone ?? "N/A"}`);
    console.log(`    Email: ${contact.email ?? "N/A"}`);
  }
  
  console.log("\n[PLACEHOLDER] In production, the following would occur:");
  console.log("  1. SMS notification sent to emergency contacts");
  console.log("  2. Email notification sent to emergency contacts");
  console.log("  3. Alert sent to local emergency services if location available");
  console.log("  4. Session flagged for immediate human counselor handoff");
  console.log("=".repeat(80) + "\n");

  const notification: EmergencyNotification = {
    sessionId,
    timestamp: new Date(),
    reason,
    userProfile,
    notificationsSent: userProfile.emergencyContacts,
    status: "sent" // Placeholder - in production would track actual delivery
  };

  notificationLog.push(notification);
  
  return notification;
}

/**
 * Get notification history for a session
 */
export function getNotificationHistory(sessionId: string): EmergencyNotification[] {
  return notificationLog.filter((n) => n.sessionId === sessionId);
}

/**
 * Clear session data on disconnect
 */
export function clearSessionData(sessionId: string): void {
  userProfiles.delete(sessionId);
}
