import type { ReadPacket, WritePacket } from '../interfaces';

export abstract class ClientProxy {
  protected isConnected = false;
  private pendingRequests = new Map<string, { resolve: Function; reject: Function }>();

  abstract connect(): Promise<void>;
  abstract close(): Promise<void>;
  protected abstract publish(packet: ReadPacket, callback: (packet: WritePacket) => void): () => void;
  protected abstract dispatchEvent(packet: ReadPacket): Promise<void>;

  async send<TResult = any, TInput = any>(pattern: string | object, data: TInput): Promise<TResult> {
    if (!this.isConnected) {
      await this.connect();
    }

    return new Promise<TResult>((resolve, reject) => {
      const packet: ReadPacket = { pattern, data };
      
      this.publish(packet, (response: WritePacket) => {
        if (response.err) {
          reject(new Error(response.err));
        } else {
          resolve(response.response as TResult);
        }
      });
    });
  }

  emit<TInput = any>(pattern: string | object, data: TInput): void {
    if (!this.isConnected) {
      this.connect().then(() => {
        this.dispatchEvent({ pattern, data });
      });
    } else {
      this.dispatchEvent({ pattern, data });
    }
  }

  protected generateId(): string {
    return Math.random().toString(36).substring(2, 15);
  }

  protected handleResponse(id: string, response: WritePacket): void {
    const pending = this.pendingRequests.get(id);
    if (pending) {
      this.pendingRequests.delete(id);
      if (response.err) {
        pending.reject(new Error(response.err));
      } else {
        pending.resolve(response.response);
      }
    }
  }
}
