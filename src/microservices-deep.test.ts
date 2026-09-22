import { describe, test, expect } from 'bun:test';
import 'reflect-metadata';
import {
  Client, GrpcMethod, GrpcStreamMethod, Payload, Ctx,
} from './decorators';
import { Transport, CLIENT_METADATA, PATTERN_METADATA } from './interfaces';
import { ClientProxy } from './client/client-proxy';
import { Server } from './server/server';

describe('Transport enum', () => {
  test('exposes the documented transport ids', () => {
    expect(Transport.TCP).toBeDefined();
    expect(Transport.REDIS).toBeDefined();
    expect(Transport.NATS).toBeDefined();
    expect(Transport.KAFKA).toBeDefined();
    expect(Transport.GRPC).toBeDefined();
  });
});

describe('Client decorator', () => {
  test('stores transport options on the property', () => {
    class OrderService {
      @Client({ transport: Transport.TCP, options: { host: '127.0.0.1', port: 3001 } })
      client!: ClientProxy;
    }

    const meta = Reflect.getMetadata(CLIENT_METADATA, OrderService.prototype, 'client');
    expect(meta.transport).toBe(Transport.TCP);
    expect(meta.options.host).toBe('127.0.0.1');
    expect(meta.options.port).toBe(3001);
  });

  test('defaults to an empty options object', () => {
    class SimpleService {
      @Client()
      client!: ClientProxy;
    }
    expect(Reflect.getMetadata(CLIENT_METADATA, SimpleService.prototype, 'client'))
      .toEqual({});
  });
});

describe('GrpcMethod / GrpcStreamMethod pattern generation', () => {
  class HeroService {
    @GrpcMethod('HeroService', 'FindOne')
    findOne(data: any) { return data; }

    @GrpcMethod()
    implicitNames(data: any) { return data; }

    @GrpcStreamMethod('ChatService', 'Stream')
    stream(data: any) { return data; }
  }

  test('explicit service + method produce { service, rpc } pattern', () => {
    const patterns = Reflect.getMetadata(PATTERN_METADATA, HeroService) as any[];
    const explicit = patterns.find((p) => p.methodName === 'findOne');
    expect(explicit.pattern).toEqual({ service: 'HeroService', rpc: 'FindOne' });
  });

  test('implicit names fall back to class name and method name', () => {
    const patterns = Reflect.getMetadata(PATTERN_METADATA, HeroService) as any[];
    const implicit = patterns.find((p) => p.methodName === 'implicitNames');
    expect(implicit.pattern).toEqual({ service: 'HeroService', rpc: 'implicitNames' });
  });

  test('GrpcStreamMethod behaves like GrpcMethod (unary metadata)', () => {
    const patterns = Reflect.getMetadata(PATTERN_METADATA, HeroService) as any[];
    const streamed = patterns.find((p) => p.methodName === 'stream');
    expect(streamed.pattern).toEqual({ service: 'ChatService', rpc: 'Stream' });
  });
});

describe('Payload and Ctx parameter decorators', () => {
  class SumHandler {
    onSum(
      @Payload() payload: number[],
      @Payload('nested') nested: any,
      @Ctx() ctx: any,
    ) {}
  }

  test('Payload records parameter indices and optional property path', () => {
    const params = Reflect.getMetadata('microservice:payload', SumHandler.prototype, 'onSum');
    // parameter decorators apply bottom-up
    expect(params).toEqual([
      { index: 1, property: 'nested' },
      { index: 0, property: undefined },
    ]);
  });

  test('Ctx records the context parameter index', () => {
    const ctxIndex = Reflect.getMetadata('microservice:ctx', SumHandler.prototype, 'onSum');
    expect(ctxIndex).toBe(2);
  });
});

describe('Server — handler context', () => {
  test('handlers receive a MessageContext exposing pattern and data', async () => {
    class CtxServer extends Server {
      async listen() {}
      async close() {}

      async run(pattern: string, data: any, respond: (r: any) => void) {
        await this.handleMessage(pattern, data, respond);
      }
    }

    const server = new CtxServer();
    let seen: any = null;
    server.addHandler('ctx.check', async (data: any, ctx: any) => {
      seen = { pattern: ctx.getPattern(), data: ctx.getData(), args: ctx.getArgs() };
      return 'done';
    });

    let response: any = null;
    await server.run('ctx.check', { id: 5 }, (r) => { response = r; });

    expect(seen.pattern).toBe('ctx.check');
    expect(seen.data).toEqual({ id: 5 });
    expect(seen.args).toEqual([{ id: 5 }]);
    expect(response).toEqual({ response: 'done' });
  });

  test('addHandler with isEventHandler flag still registers under the pattern', () => {
    class EventServer extends Server {
      async listen() {}
      async close() {}
    }
    const server = new EventServer();
    const handler = async () => {};
    server.addHandler('user.deleted', handler, true);
    expect(server.getHandlerByPattern('user.created'.replace('created', 'created'))).toBeUndefined();
    expect(server.getHandlerByPattern('user.created'.replace('created', 'deleted'))).toBe(handler);
  });
});
