/** An error whose message is safe and useful to send back to the caller. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function badRequest(message: string): HttpError {
  return new HttpError(400, message);
}

export function notFound(what: string): HttpError {
  return new HttpError(404, `${what} not found`);
}
