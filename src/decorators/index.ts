import 'reflect-metadata';
import { PATTERN_METADATA, PATTERN_HANDLER_METADATA, CLIENT_METADATA, Transport } from '../interfaces';

export function MessagePattern<T = string>(pattern: T): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const patterns = Reflect.getMetadata(PATTERN_METADATA, target.constructor) || [];
    patterns.push({
      pattern,
      methodName: propertyKey,
      isEventHandler: false,
    });
    Reflect.defineMetadata(PATTERN_METADATA, patterns, target.constructor);
    Reflect.defineMetadata(PATTERN_HANDLER_METADATA, { pattern, isEventHandler: false }, descriptor.value);
    return descriptor;
  };
}

export function EventPattern<T = string>(pattern: T): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const patterns = Reflect.getMetadata(PATTERN_METADATA, target.constructor) || [];
    patterns.push({
      pattern,
      methodName: propertyKey,
      isEventHandler: true,
    });
    Reflect.defineMetadata(PATTERN_METADATA, patterns, target.constructor);
    Reflect.defineMetadata(PATTERN_HANDLER_METADATA, { pattern, isEventHandler: true }, descriptor.value);
    return descriptor;
  };
}

export interface ClientOptions {
  transport?: Transport;
  options?: {
    host?: string;
    port?: number;
    [key: string]: any;
  };
}

export function Client(options?: ClientOptions): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    Reflect.defineMetadata(CLIENT_METADATA, options || {}, target, propertyKey);
  };
}

export function GrpcMethod(service?: string, method?: string): MethodDecorator {
  return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
    const serviceName = service || target.constructor.name;
    const methodName = method || String(propertyKey);
    const pattern = { service: serviceName, rpc: methodName };
    
    return MessagePattern(pattern)(target, propertyKey, descriptor);
  };
}

export function GrpcStreamMethod(service?: string, method?: string): MethodDecorator {
  return GrpcMethod(service, method);
}

export interface PayloadOptions {
  type?: 'data' | 'context' | 'pattern';
}

export function Payload(property?: string): ParameterDecorator {
  return (target: object, propertyKey: string | symbol | undefined, parameterIndex: number) => {
    const existingParams = Reflect.getMetadata('microservice:payload', target, propertyKey!) || [];
    existingParams.push({ index: parameterIndex, property });
    Reflect.defineMetadata('microservice:payload', existingParams, target, propertyKey!);
  };
}

export function Ctx(): ParameterDecorator {
  return (target: object, propertyKey: string | symbol | undefined, parameterIndex: number) => {
    Reflect.defineMetadata('microservice:ctx', parameterIndex, target, propertyKey!);
  };
}
