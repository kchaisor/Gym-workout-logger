import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { badRequest, HttpError, notFound } from './errors.js';

export type ApiRequest = {
  params: Record<string, string>;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
  /** Reads and parses the JSON body; rejects anything over the route's size limit. */
  json(): Promise<unknown>;
};

export type ApiResponse = { status: number; body: unknown };
export type Handler = (request: ApiRequest) => Promise<ApiResponse>;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Route = { method: Method; segments: string[]; handler: Handler; maxBytes: number };

const DEFAULT_MAX_BYTES = 1_000_000;

export function ok(body: unknown): ApiResponse {
  return { status: 200, body };
}

export function created(body: unknown): ApiResponse {
  return { status: 201, body };
}

async function readJson(request: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'Request body is too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw badRequest('Request body is not valid JSON');
  }
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw badRequest('Badly encoded address');
  }
}

function match(route: Route, parts: string[]): Record<string, string> | null {
  if (route.segments.length !== parts.length) return null;
  const params: Record<string, string> = {};
  for (const [i, segment] of route.segments.entries()) {
    if (segment.startsWith(':')) params[segment.slice(1)] = decode(parts[i]);
    else if (segment !== parts[i]) return null;
  }
  return params;
}

export class Router {
  private readonly routes: Route[] = [];

  /** `:name` segments become params. Earlier routes win. */
  on(method: Method, path: string, handler: Handler, maxBytes = DEFAULT_MAX_BYTES): void {
    this.routes.push({ method, segments: path.split('/'), handler, maxBytes });
  }

  async handle(request: IncomingMessage, url: URL): Promise<ApiResponse> {
    const parts = url.pathname.split('/');
    let pathExists = false;
    for (const route of this.routes) {
      const params = match(route, parts);
      if (!params) continue;
      pathExists = true;
      if (route.method !== request.method) continue;
      return route.handler({
        params,
        query: url.searchParams,
        headers: request.headers,
        json: () => readJson(request, route.maxBytes),
      });
    }
    if (pathExists) throw new HttpError(405, `${request.method} is not supported here`);
    throw notFound('Endpoint');
  }
}
