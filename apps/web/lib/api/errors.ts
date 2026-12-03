import type { ProblemDetail } from "@grslearning/shared";

/** Thrown by the API client on non-2xx responses. Carries the parsed problem
 *  detail so UI can show field/server messages. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly problem: ProblemDetail | null,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** Flattened, human-readable message(s) from the problem detail. */
  get displayMessage(): string {
    if (this.status === 429) {
      return "Too many requests. Please wait a moment and try again.";
    }

    const m = this.problem?.message;
    const text = Array.isArray(m) ? m.join(", ") : m;
    return (
      (text && text.trim()) ||
      (this.message && this.message.trim()) ||
      `Request failed (HTTP ${this.status})`
    );
  }
}

/** Best human-readable message for any error thrown by the API client. */
export function getApiErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.displayMessage;
  if (err instanceof Error) return err.message;
  return "Something went wrong";
}