declare module 'serverless-http' {
  import type { Application } from 'express';

  export interface ServerlessOptions {
    binary?: string[] | boolean | ((headers: Record<string, string | string[] | undefined>) => boolean);
    basePath?: string;
    provider?: 'aws' | 'azure';
  }

  export type ServerlessHandler = (
    event: Record<string, unknown>,
    context: Record<string, unknown>
  ) => Promise<unknown>;

  export default function serverless(
    app: Application,
    options?: ServerlessOptions
  ): ServerlessHandler;
}
