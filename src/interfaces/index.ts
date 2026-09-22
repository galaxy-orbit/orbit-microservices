export interface MicroserviceOptions {
  transport?: Transport;
  options?: TransportOptions;
}

export enum Transport {
  TCP = 0,
  REDIS = 1,
  NATS = 2,
  MQTT = 3,
  GRPC = 4,
  RMQ = 5,
  KAFKA = 6,
}

export interface TransportOptions {
  host?: string;
  port?: number;
  retryAttempts?: number;
  retryDelay?: number;
}

export interface TcpOptions extends TransportOptions {
  host?: string;
  port?: number;
}

export interface RedisOptions extends TransportOptions {
  host?: string;
  port?: number;
  password?: string;
  db?: number;
}

export interface PatternMetadata {
  pattern: string | object;
  isEventHandler?: boolean;
  transport?: Transport;
}

export interface MessageHandler<TData = any, TResult = any> {
  (data: TData, context?: MessageContext): TResult | Promise<TResult>;
}

export interface MessageContext {
  getPattern(): string | object;
  getData<T = any>(): T;
  getArgs(): any[];
}

export interface IncomingMessage<T = any> {
  pattern: string | object;
  data: T;
  id?: string;
}

export interface OutgoingMessage<T = any> {
  response: T;
  id?: string;
  err?: string;
  isDisposed?: boolean;
}

export interface PacketId {
  id: string;
}

export interface ReadPacket<T = any> {
  pattern: string | object;
  data: T;
}

export interface WritePacket<T = any> {
  err?: any;
  response?: T;
  isDisposed?: boolean;
}

export interface Closeable {
  close(): Promise<void> | void;
}

export interface CustomTransportStrategy extends Closeable {
  listen(callback: () => void): Promise<void> | void;
}

export const PATTERN_METADATA = Symbol('microservice:pattern');
export const PATTERN_HANDLER_METADATA = Symbol('microservice:pattern_handler');
export const TRANSPORT_METADATA = Symbol('microservice:transport');
export const CLIENT_METADATA = Symbol('microservice:client');
