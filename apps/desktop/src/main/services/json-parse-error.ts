/** V8 appends an exact offset to structural JSON errors. */
const POSITION_PATTERN = /at position (\d+)(?: \(line (\d+) column (\d+)\))?/;

/**
 * Describes a JSON parse failure without ever echoing source text. V8 embeds a
 * short excerpt around the offending character in most "Unexpected token"
 * messages, so only the parser position (when reported) or a content-free
 * classification leaves this helper.
 */
export function describeJsonSyntaxError(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  const position = POSITION_PATTERN.exec(message);
  if (position) {
    const [, offset, line, column] = position;
    return line !== undefined && column !== undefined
      ? `at byte ${offset} (line ${line}, column ${column})`
      : `at byte ${offset}`;
  }
  if (/unexpected end of json input/i.test(message)) {
    return "unexpected end of input";
  }
  if (/unexpected token/i.test(message)) return "unexpected token";
  return "syntax error";
}

/**
 * Reason string for a skipped file. Syntax errors are reduced to a redacted
 * description; other failures (permissions, encoding) keep their own message.
 */
export function describeJsonFailure(cause: unknown): string {
  if (cause instanceof SyntaxError) {
    return `invalid JSON: ${describeJsonSyntaxError(cause)}`;
  }
  return cause instanceof Error ? cause.message : String(cause);
}
