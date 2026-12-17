import { describe, test, expect, beforeAll } from 'bun:test';
import 'reflect-metadata';
import {
  ClientsModule, MicroserviceFactory, registerTransport, getTransport,
  ClientProxy, Server, Transport, Client, GrpcMethod, GrpcStreamMethod, PATTERN_METADATA, CLIENT_METADATA,
  type ReadPacket, type WritePacket,
} from './index';
import { OrbitFactory, Module, Injectable } from '@galaxy-stack/orbit-core';

class StubClient extends ClientProxy {
  static lastOptions: any;
  constructor(options: any = {}) {
    super();
    StubClient.lastOptions = options;
  }
  async connect() { this.isConnected = true; }
  async close() { this.isConnected = false; }
  protected publish(_packet: ReadPacket, callback: (packet: WritePacket) => void): () => void {
    callback({ response: 'stub-response' });
    return () => {};
  }
  protected async dispatchEvent(_packet: ReadPacket): Promise<void> {}
}

class StubServer extends Server {
  static lastOptions: any;
  listening = false;
  constructor(options: any = {}) {
    super();
    StubServer.lastOptions = options;
  }
  async listen() { this.listening = true; }
  async close() { this.listening = false; }
}

describe('transport registry', () => {
  test('registerTransport and getTransport round-trip', () => {
    registerTransport(Transport.MQTT, StubServer as any, StubClient as any);
    const entry = getTransport(Transport.MQTT)!;
    expect(entry.server).toBe(StubServer);
    expect(entry.client).toBe(StubClient);
    expect(getTransport(Transport.GRPC)).toBeUndefined();
  });

  test('MicroserviceFactory creates a server for a registered transport', () => {
    const server = MicroserviceFactory.create({
      transport: Transport.MQTT,
      options: { host: '127.0.0.1', port: 1883 } as any,
    });
    expect(server).toBeInstanceOf(StubServer);
    expect(StubServer.lastOptions).toEqual({ host: '127.0.0.1', port: 1883 });
  });

  test('MicroserviceFactory defaults to TCP and errors for unregistered transports', () => {
    expect(() => MicroserviceFactory.create()).toThrow(
      'Transport TCP is not registered. Install @galaxy-stack/orbit-microservices-tcp and import it.'
    );
    expect(() => MicroserviceFactory.create({ transport: Transport.NATS })).toThrow(/Transport NATS is not registered/);
  });
});

describe('ClientsModule', () => {
  test('register creates client providers from the registry', () => {
    const dyn = ClientsModule.register([
      { name: 'ORDERS', transport: Transport.MQTT, options: { host: 'mqtt.local', port: 1883 } },
    ]);
    expect(dyn.module).toBe(ClientsModule);
    expect(dyn.exports).toEqual(['ORDERS']);
    const provider = dyn.providers![0] as any;
    expect(provider.provide).toBe('ORDERS');
    const client = provider.useFactory();
    expect(client).toBeInstanceOf(StubClient);
    expect(StubClient.lastOptions).toEqual({ host: 'mqtt.local', port: 1883 });
  });

  test('register defaults to TCP and rejects unregistered transports', () => {
    expect(() => ClientsModule.register([{ name: 'X' }]).providers!.map((p: any) => p.useFactory())[0])
      .toThrow(/Transport TCP is not registered/);
  });

  test('registerAsync resolves config via factory and inject', async () => {
    const dyn = ClientsModule.registerAsync([
      {
        name: 'ASYNC_CLIENT',
        inject: ['CONFIG'],
        useFactory: async (config: any) => ({ transport: Transport.MQTT, options: { host: config.host } }),
      },
    ]);
    const provider = dyn.providers![0] as any;
    expect(provider.provide).toBe('ASYNC_CLIENT');
    expect(provider.inject).toEqual(['CONFIG']);
    const client = await provider.useFactory({ host: 'async.local' });
    expect(client).toBeInstanceOf(StubClient);
    expect(StubClient.lastOptions).toEqual({ host: 'async.local' });
  });

  test('registerAsync defaults to TCP and rejects unregistered transports', async () => {
    const dyn = ClientsModule.registerAsync([
      { name: 'BARE', useFactory: () => ({}) },
      { name: 'BAD', useFactory: () => ({ transport: Transport.KAFKA }) },
    ]);
    expect((dyn.providers![0] as any).inject).toEqual([]);
    await expect((dyn.providers![0] as any).useFactory()).rejects.toThrow(/Transport TCP is not registered/);
    await expect((dyn.providers![1] as any).useFactory()).rejects.toThrow(/Transport KAFKA is not registered/);
  });
});

describe('ClientProxy edge cases', () => {
  test('handleResponse resolves and rejects pending requests by id', async () => {
    class ManualClient extends ClientProxy {
      async connect() { this.isConnected = true; }
      async close() { this.isConnected = false; }
      protected publish(_packet: ReadPacket, callback: (packet: WritePacket) => void): () => void {
        this.callback = callback;
        return () => {};
      }
      protected async dispatchEvent(_packet: ReadPacket): Promise<void> {}
      callback: ((packet: WritePacket) => void) | null = null;
      emitResponse(id: string, response: WritePacket) { this.handleResponse(id, response); }
    }
    const client = new ManualClient();
    await client.connect();
    const sendPromise = client.send('pattern', { a: 1 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    // handleResponse for an unknown id is a no-op
    expect(() => client.emitResponse('unknown', { response: 1 })).not.toThrow();
    expect(client.callback).not.toBeNull();
    // The callback is invoked through the publish callback captured by send()
    client.callback!({ err: 'rpc failed' });
    await expect(sendPromise).rejects.toThrow('rpc failed');

    // handleResponse routes a known pending id to its resolver / rejector
    const pending: any = (client as any).pendingRequests;
    pending.set('ok-id', { resolve: (v: any) => { pending.resolved = v; }, reject: () => {} });
    client.emitResponse('ok-id', { response: 'resolved-value' });
    expect(pending.resolved).toBe('resolved-value');
    expect(pending.has('ok-id')).toBe(false);

    pending.set('err-id', { resolve: () => {}, reject: (e: Error) => { pending.rejected = e.message; } });
    client.emitResponse('err-id', { err: 'boom' });
    expect(pending.rejected).toBe('boom');
    expect(pending.has('err-id')).toBe(false);
    await client.close();
  });

  test('generateId produces unique non-empty ids', () => {
    const client = new StubClient();
    const ids = new Set(Array.from({ length: 20 }, () => (client as any).generateId()));
    expect(ids.size).toBe(20);
    for (const id of ids) expect(id.length).toBeGreaterThan(0);
  });

  test('emit before connect dispatches after connection resolves', async () => {
    const dispatched: ReadPacket[] = [];
    class RecordingClient extends ClientProxy {
      connected = false;
      async connect() { await new Promise((r) => setTimeout(r, 5)); this.isConnected = true; this.connected = true; }
      async close() { this.isConnected = false; }
      protected publish(_packet: ReadPacket, callback: (packet: WritePacket) => void): () => void { return () => {}; }
      protected async dispatchEvent(packet: ReadPacket): Promise<void> { dispatched.push(packet); }
    }
    const client = new RecordingClient();
    client.emit('evt', 42);
    expect(dispatched).toEqual([]);
    await new Promise((r) => setTimeout(r, 20));
    expect(dispatched).toEqual([{ pattern: 'evt', data: 42 }]);
  });
});

describe('decorators', () => {
  test('GrpcMethod builds a pattern with service/rpc and custom names', () => {
    class Greeter {
      @GrpcMethod()
      defaultMethod() {}
      @GrpcMethod('GreeterService', 'SayHello')
      sayHello() {}
    }
    const metadata = Reflect.getMetadata(PATTERN_METADATA, Greeter.prototype.constructor) || [];
    expect(metadata).toEqual([
      { pattern: { service: 'Greeter', rpc: 'defaultMethod' }, methodName: 'defaultMethod', isEventHandler: false },
      { pattern: { service: 'GreeterService', rpc: 'SayHello' }, methodName: 'sayHello', isEventHandler: false },
    ]);
  });

  test('GrpcMethod defaults service to class name and method to property key', () => {
    class Greeter {
      hello() {}
    }
    const descriptor = Object.getOwnPropertyDescriptor(Greeter.prototype, 'hello')!;
    GrpcMethod()(Greeter.prototype, 'hello', descriptor);
    const stored = Reflect.getMetadata(PATTERN_METADATA, Greeter);
    expect(stored).toEqual([
      { pattern: { service: 'Greeter', rpc: 'hello' }, methodName: 'hello', isEventHandler: false },
    ]);
  });

  test('GrpcStreamMethod is an alias for GrpcMethod and Client stores options metadata', () => {
    class Streamer {
      @GrpcStreamMethod('Svc', 'Stream')
      stream() {}
      @Client({ transport: Transport.TCP, options: { host: 'h', port: 1 } })
      client: any;
    }
    const metadata = Reflect.getMetadata(PATTERN_METADATA, Streamer) || [];
    expect(metadata[0].pattern).toEqual({ service: 'Svc', rpc: 'Stream' });
    expect(Reflect.getMetadata(CLIENT_METADATA, Streamer.prototype, 'client')).toEqual({
      transport: Transport.TCP,
      options: { host: 'h', port: 1 },
    });
  });
});
