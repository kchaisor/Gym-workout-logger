import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { HttpError, notFound } from './errors.js';

/** Where the built frontend expects to live. Must match `base` in vite.config.ts. */
export const APP_BASE = '/Gym-workout-logger/';

const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

async function isFile(file: string): Promise<boolean> {
  return stat(file).then(
    (info) => info.isFile(),
    () => false,
  );
}

/** Serves the built app; unknown page addresses get index.html, unknown files a 404. */
export async function serveStatic(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  root: string,
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw new HttpError(405, `${request.method} is not supported here`);
  }
  if (!pathname.startsWith(APP_BASE)) {
    if (pathname !== '/' && `${pathname}/` !== APP_BASE) throw notFound('Page');
    response.writeHead(302, { Location: APP_BASE }).end();
    return;
  }

  let relative: string;
  try {
    relative = decodeURIComponent(pathname.slice(APP_BASE.length));
  } catch {
    throw notFound('Page');
  }
  const wanted = path.resolve(root, relative);
  const inside = wanted.startsWith(path.resolve(root) + path.sep) && !relative.includes('\0');
  let file = path.join(root, 'index.html');
  if (inside && (await isFile(wanted))) file = wanted;
  else if (path.extname(relative)) throw notFound('File');
  else if (!(await isFile(file))) throw notFound('Built app (run npm run build)');

  response.writeHead(200, {
    'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
    // Vite puts a content hash in asset names; everything else must be rechecked.
    'Cache-Control': relative.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  await pipeline(createReadStream(file), response);
}
