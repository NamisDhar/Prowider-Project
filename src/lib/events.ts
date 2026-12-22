import { EventEmitter } from "node:events";

export type ProwiderEventType =
  | "lead_assigned"
  | "lead_pending"
  | "quota_reset"
  | "notification_updated"
  | "provider_updated";

export interface ProwiderEvent {
  type: ProwiderEventType;
  timestamp: string;
  data: Record<string, unknown>;
}

const globalForEvents = globalThis as unknown as {
  prowiderEmitter: EventEmitter | undefined;
};

function getEmitter(): EventEmitter {
  if (!globalForEvents.prowiderEmitter) {
    const emitter = new EventEmitter();
    // Allow many concurrent dashboard SSE connections without warnings.
    emitter.setMaxListeners(200);
    globalForEvents.prowiderEmitter = emitter;
  }
  return globalForEvents.prowiderEmitter;
}

const CHANNEL = "prowider:event";

export function emitProwiderEvent(
  type: ProwiderEventType,
  data: Record<string, unknown> = {}
): void {
  const event: ProwiderEvent = {
    type,
    timestamp: new Date().toISOString(),
    data,
  };
  getEmitter().emit(CHANNEL, event);
}

export function subscribeProwiderEvents(
  listener: (event: ProwiderEvent) => void
): () => void {
  const emitter = getEmitter();
  emitter.on(CHANNEL, listener);
  return () => {
    emitter.off(CHANNEL, listener);
  };
}
