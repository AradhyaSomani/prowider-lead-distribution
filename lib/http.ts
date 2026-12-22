/** An error whose message is safe to show to the caller. */
export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: Record<string, string>) {
    super(message);
  }
}

/** Wraps a route handler so every failure comes back as JSON in the same shape. */
export function handler(run: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    try {
      return await run(request);
    } catch (error) {
      if (error instanceof HttpError) {
        return Response.json(
          { error: { code: error.code, message: error.message, fields: error.fields } },
          { status: error.status },
        );
      }
      console.error(error);
      return Response.json(
        { error: { code: 'server_error', message: 'Something went wrong on the server. Try again.' } },
        { status: 500 },
      );
    }
  };
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'invalid_json', 'The request body must be valid JSON.');
  }
}
