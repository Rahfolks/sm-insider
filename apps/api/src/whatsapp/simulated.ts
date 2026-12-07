import { randomUUID } from 'node:crypto';
import type { WhatsAppDriver, WaStatus } from './types.js';

/** Driver que nunca envia nada. Padrão em desenvolvimento e enquanto o número não for conectado. */
export class SimulatedDriver implements WhatsAppDriver {
  readonly kind = 'simulated' as const;
  private st: WaStatus = { driver: 'simulated', state: 'disabled', since: new Date().toISOString() };
  status() {
    return this.st;
  }
  async start() {
    this.st = { ...this.st, state: 'disabled', since: new Date().toISOString() };
  }
  async stop() {}
  async listGroups() {
    return [];
  }
  async groupParticipants() {
    return [];
  }
  private id() {
    return `sim-${randomUUID()}`;
  }
  async sendText() {
    return { messageId: this.id() };
  }
  async sendImage() {
    return { messageId: this.id() };
  }
  async sendPoll() {
    return { messageId: this.id() };
  }
  onMessage() {}
}
