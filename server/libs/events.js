import { EventEmitter } from 'node:events';

/**
 * Global event bus. Routes/functions publish domain events (issue.created, message.created ...);
 * the websocket hub, webhooks, automations and notifications subscribe. See docs/GUIDELINES.md.
 */
export const bus = new EventEmitter();
bus.setMaxListeners(100);

/** publish({ type, workspaceId, projectId, userId, data }) */
export function publish(evt) {
  const e = { at: Date.now(), ...evt };
  bus.emit('event', e);
  bus.emit(e.type, e);
  return e;
}
