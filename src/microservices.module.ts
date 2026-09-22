import { Module } from '@galaxy-stack/orbit-core';
import type { DynamicModule } from '@galaxy-stack/orbit-core';
import type { MicroserviceOptions } from './interfaces';
import { Transport } from './interfaces';
import type { ClientProxy } from './client/client-proxy';
import type { Server } from './server/server';

const transportRegistry = new Map<Transport, { server: any; client: any }>();

export function registerTransport(
  transport: Transport,
  serverClass: new (options?: any) => Server,
  clientClass: new (options?: any) => ClientProxy
): void {
  transportRegistry.set(transport, { server: serverClass, client: clientClass });
}

export function getTransport(transport: Transport): { server: any; client: any } | undefined {
  return transportRegistry.get(transport);
}

@Module({})
export class ClientsModule {
  static register(options: ClientRegistration[]): DynamicModule {
    const providers = options.map((clientOptions) => ({
      provide: clientOptions.name,
      useFactory: () => {
        const transport = clientOptions.transport || Transport.TCP;
        const transportImpl = transportRegistry.get(transport);
        
        if (!transportImpl) {
          throw new Error(
            `Transport ${Transport[transport]} is not registered. ` +
            `Install @galaxy-stack/orbit-microservices-${Transport[transport].toLowerCase()} and import it.`
          );
        }
        
        return new transportImpl.client(clientOptions.options);
      },
    }));

    return {
      module: ClientsModule,
      providers,
      exports: options.map((o) => o.name),
    };
  }

  static registerAsync(options: ClientAsyncRegistration[]): DynamicModule {
    const providers = options.map((clientOptions) => ({
      provide: clientOptions.name,
      useFactory: async (...args: any[]) => {
        const config = await clientOptions.useFactory(...args);
        const transport = config.transport || Transport.TCP;
        const transportImpl = transportRegistry.get(transport);
        
        if (!transportImpl) {
          throw new Error(
            `Transport ${Transport[transport]} is not registered. ` +
            `Install @galaxy-stack/orbit-microservices-${Transport[transport].toLowerCase()} and import it.`
          );
        }
        
        return new transportImpl.client(config.options);
      },
      inject: clientOptions.inject || [],
    }));

    return {
      module: ClientsModule,
      providers,
      exports: options.map((o) => o.name),
    };
  }
}

export interface ClientRegistration {
  name: string | symbol;
  transport?: Transport;
  options?: {
    host?: string;
    port?: number;
    [key: string]: any;
  };
}

export interface ClientAsyncRegistration {
  name: string | symbol;
  useFactory: (...args: any[]) => Promise<{ transport?: Transport; options?: any }> | { transport?: Transport; options?: any };
  inject?: any[];
}

export class MicroserviceFactory {
  static create(options: MicroserviceOptions = {}) {
    const transport = options.transport || Transport.TCP;
    const transportImpl = transportRegistry.get(transport);
    
    if (!transportImpl) {
      throw new Error(
        `Transport ${Transport[transport]} is not registered. ` +
        `Install @galaxy-stack/orbit-microservices-${Transport[transport].toLowerCase()} and import it.`
      );
    }
    
    return new transportImpl.server(options.options);
  }
}
