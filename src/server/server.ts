import type { MessageHandler, PatternMetadata, OutgoingMessage, MessageContext, CustomTransportStrategy } from '../interfaces';
import { PATTERN_METADATA } from '../interfaces';

export abstract class Server implements CustomTransportStrategy {
  protected readonly messageHandlers = new Map<string, MessageHandler>();
  
  abstract listen(callback: () => void): Promise<void> | void;
  abstract close(): Promise<void> | void;

  addHandler(pattern: string | object, handler: MessageHandler, isEventHandler = false): void {
    const key = this.normalizePattern(pattern);
    this.messageHandlers.set(key, handler);
  }

  getHandlers(): Map<string, MessageHandler> {
    return this.messageHandlers;
  }

  getHandlerByPattern(pattern: string | object): MessageHandler | undefined {
    const key = this.normalizePattern(pattern);
    return this.messageHandlers.get(key);
  }

  protected normalizePattern(pattern: string | object): string {
    if (typeof pattern === 'string') {
      return pattern;
    }
    return JSON.stringify(pattern);
  }

  protected async handleMessage(
    pattern: string | object,
    data: any,
    respond?: (response: OutgoingMessage) => void
  ): Promise<void> {
    const handler = this.getHandlerByPattern(pattern);
    
    if (!handler) {
      if (respond) {
        respond({ err: `No handler for pattern: ${this.normalizePattern(pattern)}`, response: null });
      }
      return;
    }

    try {
      const context: MessageContext = {
        getPattern: () => pattern,
        getData: () => data,
        getArgs: () => [data],
      };
      
      const result = await handler(data, context);
      
      if (respond) {
        respond({ response: result });
      }
    } catch (error: any) {
      if (respond) {
        respond({ err: error.message || 'Internal error', response: null });
      }
    }
  }

  protected bindHandlers(instance: any): void {
    const patterns: PatternMetadata[] = Reflect.getMetadata(PATTERN_METADATA, instance.constructor) || [];
    
    for (const { pattern, methodName, isEventHandler } of patterns as any[]) {
      const handler = instance[methodName].bind(instance);
      this.addHandler(pattern, handler, isEventHandler);
    }
  }
}
