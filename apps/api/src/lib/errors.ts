import type { ZodError, ZodType } from "zod";

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (message: string, fields?: Record<string, string>) =>
  new AppError(400, "bad_request", message, fields);
export const unauthorized = (message = "Sign in to continue.") =>
  new AppError(401, "unauthorized", message);
export const forbidden = (message = "You don't have permission to do that.") =>
  new AppError(403, "forbidden", message);
/** Used for missing resources AND resources in another organization, so ids can't be probed. */
export const notFound = (what = "Resource") => new AppError(404, "not_found", `${what} not found.`);
export const conflict = (message: string) => new AppError(409, "conflict", message);

export function zodFields(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    fields[key] ??= issue.message;
  }
  return fields;
}

/** Parses untrusted input, turning validation failures into a 400 with per-field messages. */
export function parse<T>(
  schema: ZodType<T>,
  input: unknown,
  message = "Check the highlighted fields.",
): T {
  const result = schema.safeParse(input);
  if (!result.success) throw badRequest(message, zodFields(result.error));
  return result.data;
}
