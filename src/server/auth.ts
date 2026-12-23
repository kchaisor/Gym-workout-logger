import type { IncomingMessage } from 'node:http';
import { HttpError } from './errors.js';

type VerifiedViewer = { verified: true; sub: string };
type Viewer = VerifiedViewer | { verified: false; reason: string };
type IdentityModule = { getIdentity(request: IncomingMessage): Promise<Viewer> };

let identityModule: Promise<IdentityModule> | undefined;

/** Loads the generated helper from the compiled server or from source under Vitest. */
async function loadIdentity(): Promise<IdentityModule> {
  const compiled = new URL('../cursor/identity.js', import.meta.url);
  try {
    return (await import(compiled.href)) as IdentityModule;
  } catch {
    const source = new URL('../../cursor/identity.ts', import.meta.url);
    return (await import(source.href)) as IdentityModule;
  }
}

/** Requires the signed-in viewer the private app gate attaches to each request. */
export async function requireViewer(request: IncomingMessage): Promise<VerifiedViewer> {
  identityModule ??= loadIdentity();
  const identity = await (await identityModule).getIdentity(request);
  if (!identity.verified) throw new HttpError(401, 'Sign in to use this app');
  return identity;
}
