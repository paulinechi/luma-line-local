/**
 * Hotline Queue System
 * 
 * Manages queue for human support when suicidal intent is detected.
 * The queue runs in parallel with the AI conversation.
 * 
 * Features:
 * - Start queue when suicidal intent detected
 * - Continue AI conversation while waiting
 * - Cancel queue if user intent changes (no longer suicidal)
 * - Track consecutive suicidal classifications for emergency contact notification
 */

export type HotlineQueueStatus = "idle" | "queued" | "connecting" | "connected" | "cancelled";

export interface HotlineQueueState {
  sessionId: string;
  status: HotlineQueueStatus;
  queuePosition?: number;
  estimatedWaitTime?: number;
  queueStartedAt?: number;
  consecutiveSuicidalCount: number;
}

type QueueEventCallback = (state: HotlineQueueState) => void;

export class HotlineQueue {
  private queues: Map<string, HotlineQueueState> = new Map();
  private queueCheckInterval: ReturnType<typeof setInterval> | null = null;
  private eventCallbacks: Map<string, QueueEventCallback[]> = new Map();

  constructor() {
    this.startQueueMonitor();
  }

  /**
   * Register event callback
   */
  on(event: string, callback: QueueEventCallback): void {
    const callbacks = this.eventCallbacks.get(event) ?? [];
    callbacks.push(callback);
    this.eventCallbacks.set(event, callbacks);
  }

  /**
   * Emit event
   */
  private emit(event: string, state: HotlineQueueState): void {
    const callbacks = this.eventCallbacks.get(event) ?? [];
    for (const cb of callbacks) {
      try {
        cb(state);
      } catch (error) {
        console.error(`[HotlineQueue] Event callback error:`, error);
      }
    }
  }

  /**
   * Start the queue for a session
   */
  startQueue(sessionId: string): HotlineQueueState {
    const existing = this.queues.get(sessionId);
    if (existing && existing.status !== "idle" && existing.status !== "cancelled") {
      console.log(`[HotlineQueue] Session ${sessionId} already in queue`);
      return existing;
    }

    const state: HotlineQueueState = {
      sessionId,
      status: "queued",
      queuePosition: this.getNextQueuePosition(),
      estimatedWaitTime: this.estimateWaitTime(),
      queueStartedAt: Date.now(),
      consecutiveSuicidalCount: existing?.consecutiveSuicidalCount ?? 1
    };

    this.queues.set(sessionId, state);
    
    console.log(
      `[HotlineQueue] Session ${sessionId} added to queue. ` +
      `Position: ${state.queuePosition}, Est. wait: ${state.estimatedWaitTime}s`
    );
    
    this.emit("queueStarted", state);
    return state;
  }

  /**
   * Cancel the queue for a session (when intent is no longer suicidal)
   */
  cancelQueue(sessionId: string): void {
    const state = this.queues.get(sessionId);
    if (!state || state.status === "idle" || state.status === "cancelled") {
      return;
    }

    state.status = "cancelled";
    state.queuePosition = undefined;
    state.estimatedWaitTime = undefined;
    
    console.log(`[HotlineQueue] Session ${sessionId} queue cancelled (intent changed)`);
    this.emit("queueCancelled", state);
  }

  /**
   * Update consecutive suicidal count
   */
  incrementSuicidalCount(sessionId: string): number {
    let state = this.queues.get(sessionId);
    if (!state) {
      state = {
        sessionId,
        status: "idle",
        consecutiveSuicidalCount: 0
      };
      this.queues.set(sessionId, state);
    }
    state.consecutiveSuicidalCount += 1;
    
    console.log(
      `[HotlineQueue] Session ${sessionId} consecutive suicidal count: ` +
      `${state.consecutiveSuicidalCount}`
    );
    
    return state.consecutiveSuicidalCount;
  }

  /**
   * Reset consecutive suicidal count (when intent changes)
   */
  resetSuicidalCount(sessionId: string): void {
    const state = this.queues.get(sessionId);
    if (state) {
      state.consecutiveSuicidalCount = 0;
    }
  }

  /**
   * Get current queue state for a session
   */
  getState(sessionId: string): HotlineQueueState | undefined {
    return this.queues.get(sessionId);
  }

  /**
   * Check if session should trigger emergency contact notification
   * (3 consecutive suicidal classifications)
   */
  shouldNotifyEmergencyContact(sessionId: string): boolean {
    const state = this.queues.get(sessionId);
    return (state?.consecutiveSuicidalCount ?? 0) >= 3;
  }

  /**
   * Clean up session
   */
  removeSession(sessionId: string): void {
    this.queues.delete(sessionId);
  }

  private getNextQueuePosition(): number {
    // Simulated queue position (in production, this would come from actual hotline system)
    const activeQueued = Array.from(this.queues.values()).filter(
      (s) => s.status === "queued"
    ).length;
    return activeQueued + 1;
  }

  private estimateWaitTime(): number {
    // Simulated wait time in seconds (in production, from actual hotline system)
    return 120 + Math.floor(Math.random() * 180); // 2-5 minutes
  }

  private startQueueMonitor(): void {
    // Simulate queue progress updates every 30 seconds
    this.queueCheckInterval = setInterval(() => {
      for (const [sessionId, state] of this.queues.entries()) {
        if (state.status === "queued") {
          // Simulate queue progress
          if (state.queuePosition && state.queuePosition > 1) {
            state.queuePosition -= 1;
            state.estimatedWaitTime = Math.max(
              0,
              (state.estimatedWaitTime ?? 60) - 30
            );
          } else if (state.queuePosition === 1) {
            // Simulate connection ready
            state.status = "connecting";
            this.emit("connectionReady", state);
            console.log(`[HotlineQueue] Session ${sessionId} ready to connect to human agent`);
          }
        }
      }
    }, 30000);
  }

  destroy(): void {
    if (this.queueCheckInterval) {
      clearInterval(this.queueCheckInterval);
    }
    this.queues.clear();
  }
}

// Singleton instance
export const hotlineQueue = new HotlineQueue();
