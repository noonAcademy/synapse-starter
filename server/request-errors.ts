import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { ParamsDictionary } from 'express-serve-static-core';

// Express 4 forwards synchronous errors, but only observes a rejected promise if we call next.
export function asyncRoute<Params = ParamsDictionary>(
  handler: RequestHandler<Params>,
): RequestHandler<Params> {
  return (req, res, next) => {
    void Promise.resolve()
      .then(() => handler(req, res, next))
      .catch((error: unknown) => {
        next(error instanceof Error ? error : new Error('Request handler failed'));
      });
  };
}

export const handleRequestError: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const exposedStatus =
    error?.expose === true &&
    Number.isInteger(error.status) &&
    error.status >= 400 &&
    error.status < 500
      ? error.status
      : null;
  const invalidPath = error instanceof URIError && (error as { status?: number }).status === 400;
  const status = exposedStatus ?? (invalidPath ? 400 : 500);
  if (status === 500) {
    console.error('[synapse] request failed', {
      method: req.method,
      route: req.route?.path,
      type: error instanceof Error ? error.name : 'Error',
    });
  }
  res.status(status).json({ error: status === 500 ? 'Request failed' : 'Invalid request' });
};
