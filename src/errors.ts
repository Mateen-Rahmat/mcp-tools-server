/** Error codes a client (and the model behind it) can act on. */
export type ErrorCode =
  | "invalid_input"
  | "not_found"
  | "outside_allowed_folder"
  | "forbidden"
  | "too_large"
  | "query_rejected"
  | "query_failed";

/**
 * An expected, user-facing failure. Tool handlers turn it into an MCP error
 * result (`isError: true`) whose text says what went wrong and how to fix it.
 */
export class ToolError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ToolError";
  }
}
