// No imports and erasable syntax only: scripts/create-client.mjs imports this file directly (Node type stripping).

export const FROM_NAME_RULE = "from_name must be 1-64 characters, without control characters";

/** The trimmed From display name, or null when it is invalid. Control characters (CR, LF, tab...) are header injection. */
export function normalizeFromName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  const length = [...name].length;
  return length >= 1 && length <= 64 && !/\p{Cc}/u.test(name) ? name : null;
}
