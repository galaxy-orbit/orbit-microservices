import { describe, test, expect } from 'bun:test';
import 'reflect-metadata';
import { ClientProxy } from './client/client-proxy';
import { Server } from './server/server';
import { MessagePattern, EventPattern, Client } from './decorators';
import { PATTERN_METADATA } from './interfaces';
import type { ReadPacket, WritePacket } from './interfaces';

// ---- Test double: in-memory ClientProxy driven by manual dispatch ----
class FakeClient extends ClientProxy {
  published: ReadPacket[] = [];
  dispatched: ReadPacket[] = [];
  handlerRef: ((packet: WritePacket) => void) | null = null;
  connectCount = 0;
  closeCount = 0;

  async connect() { (this as any).isConnected = true; this.connectCount++; }
  async close() { (this as any).isConnected = false; this.closeCount++; }

  protected publish(packet: ReadPacket, callback: (packet: WritePacket) => void): () => void {
    this.published.push(packet);
    this.handlerRef = callback;
    return () => {};
  }

  protected async dispatchEvent(packet: ReadPacket): Promise<void> {
    this.dispatched.push(packet);
  }

  // test helper: simulate transport response
  respond(response: any) {
    this.handlerRef?.({ response });
  }

  fail(err: string) {
    this.handlerRef?.({ err });
  }

  dispatchEventCalled(pattern: string) {
    return this.dispatched.some((p: any) => p.pattern === pattern);
  }

  // settle one microtask turn so publish() has run
  async flushed() {
    await Bun.sleep(5);
    return this;
  }
}

class FakeServer extends Server {
  listening = false;
  async listen() { this.listening = true; }
  async close() { this.listening = false; }
}

describe('ClientProxy', () => {
  test('connects lazily on first send', async () => {
    const client = new FakeClient();
    const promise = client.send('sum', [1, 2]);
    await client.flushed();
    expect(client.connectCount).toBe(1);
    client.respond(3);
    expect(await promise).toBe(3);
  });

  test('connect happens only once across sends', async () => {
    const client = new FakeClient();
    const p1 = client.send('a', 1);
    await client.flushed();
    client.respond('x');
    expect(await p1).toBe('x');
    const p2 = client.send('b', 2);
    await client.flushed();
    client.respond('y');
    expect(await p2).toBe('y');
    expect(client.connectCount).toBe(1);
  });

  test('rejects when transport responds with err', async () => {
    const client = new FakeClient();
    const promise = client.send('boom', {});
    await client.flushed();
    client.fail('transport exploded');
    await expect(promise).rejects.toThrow('transport exploded');
  });

  test('emit dispatches event without waiting', async () => {
    const client = new FakeClient();
    client.emit('user.created', { id: 7 });
    await Bun.sleep(10);
    expect(client.dispatchEventCalled('user.created')).toBe(true);
    expect(client.dispatched).toEqual([{ pattern: 'user.created', data: { id: 7 } }]);
  });

  test('published packets carry pattern and data', async () => {
    const client = new FakeClient();
    const promise = client.send('find.user', { id: 9 });
    await client.flushed();
    expect(client.published[0]).toEqual({ pattern: 'find.user', data: { id: 9 } });
    client.respond(null);
    await promise;
  });

  test('close disconnects', async () => {
    const client = new FakeClient();
    await client.connect();
    await client.close();
    expect(client.closeCount).toBe(1);
    expect((client as any).isConnected).toBe(false);
  });
});

describe('Server', () => {
  test('addHandler + getHandlerByPattern for string patterns', () => {
    const server = new FakeServer();
    const handler = async (data: any) => data;
    server.addHandler('find.user', handler);
    expect(server.getHandlerByPattern('find.user')).toBe(handler);
    expect(server.getHandlerByPattern('missing')).toBeUndefined();
  });

  test('object patterns normalize to JSON string', () => {
    const server = new FakeServer();
    const handler = async () => {};
    server.addHandler({ cmd: 'find', type: 'user' }, handler);
    expect(server.getHandlerByPattern({ cmd: 'find', type: 'user' })).toBe(handler);
  });

  test('handleMessage routes to registered handler', async () => {
    const server = new FakeServer();
    server.addHandler('sum', async (data: number[]) => data.reduce((a, b) => a + b, 0));
    let got: any = null;
    await (server as any).handleMessage('sum', [1, 2, 3], (r: any) => { got = r; });
    expect(got).toEqual({ response: 6 });
  });

  test('handleMessage responds with error for unregistered pattern', async () => {
    const server = new FakeServer();
    let got: any = null;
    await (server as any).handleMessage('nope', {}, (r: any) => { got = r; });
    expect(got.err).toContain('No handler for pattern');
  });

  test('handleMessage catches handler errors into err response', async () => {
    const server = new FakeServer();
    server.addHandler('explode', async () => { throw new Error('kaboom'); });
    let got: any = null;
    await (server as any).handleMessage('explode', {}, (r: any) => { got = r; });
    expect(got.err).toBe('kaboom');
  });

  test('handleMessage without respond swallows missing handler', async () => {
    const server = new FakeServer();
    await expect((server as any).handleMessage('nothing', {})).resolves.toBeUndefined();
  });
});

describe('MessagePattern / EventPattern decorators', () => {
  class UsersController {
    @MessagePattern('users.find')
    find(data: any) { return data; }

    @EventPattern('users.created')
    onCreated(data: any) {}
  }

  test('MessagePattern registers RPC handler metadata', () => {
    const patterns = Reflect.getMetadata(PATTERN_METADATA, UsersController) as any[];
    expect(patterns).toHaveLength(2);
    expect(patterns[0]).toMatchObject({ pattern: 'users.find', methodName: 'find', isEventHandler: false });
    expect(patterns[1]).toMatchObject({ pattern: 'users.created', methodName: 'onCreated', isEventHandler: true });
  });

  test('bindHandlers wires decorated methods into server', () => {
    const server = new FakeServer();
    const instance = new UsersController();
    (server as any).bindHandlers(instance);
    expect(server.getHandlers().size).toBe(2);
    expect(server.getHandlerByPattern('users.find')).toBeDefined();
    expect(server.getHandlerByPattern('users.created')).toBeDefined();
  });
});
