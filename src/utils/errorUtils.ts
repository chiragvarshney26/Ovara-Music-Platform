const HTML_SNIPPET_RE = /^\s*(?:<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>])/i;

function isPlainStringUsable(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed === "[object Object]") return false;
  if (HTML_SNIPPET_RE.test(trimmed)) return false;
  return true;
}

function extractFromUnknown(input: unknown, seen: WeakSet<object>, depth: number): string {
  if (input === null || input === undefined || depth > 5) return "";

  if (typeof input === "string") {
    return isPlainStringUsable(input) ? input.trim() : "";
  }

  if (typeof input === "number" || typeof input === "bigint") {
    return Number.isFinite(Number(input)) ? String(input) : "";
  }

  if (typeof input === "boolean") {
    return "";
  }

  if (Array.isArray(input)) {
    const parts = input
      .slice(0, 4)
      .map((item) => extractFromUnknown(item, seen, depth + 1))
      .filter(Boolean);
    return parts.join(", ");
  }

  if (typeof input === "object") {
    const obj = input as Record<string, unknown>;
    if (seen.has(obj)) return "";
    seen.add(obj);

    // Handle JSON strings wrapped in Error.message (e.g. FirestoreErrorInfo)
    if (input instanceof Error) {
      const msg = extractFromUnknown(input.message, seen, depth + 1);
      if (msg) return msg;
      if ("cause" in input && input.cause !== undefined) {
        const causeMsg = extractFromUnknown(input.cause, seen, depth + 1);
        if (causeMsg) return causeMsg;
      }
    }

    // Prioritize nested message/error/detail fields (handles { code, message } & { error: { code, message } })
    const candidateKeys = [
      "message",
      "error",
      "error_description",
      "detail",
      "details",
      "reason",
      "description",
      "errors",
      "title",
    ] as const;

    for (const key of candidateKeys) {
      if (key in obj && obj[key] !== undefined && obj[key] !== null) {
        const extracted = extractFromUnknown(obj[key], seen, depth + 1);
        if (extracted) return extracted;
      }
    }

    if ("code" in obj && (typeof obj.code === "string" || typeof obj.code === "number")) {
      const codeStr = String(obj.code).trim();
      if (codeStr && codeStr !== "[object Object]") {
        return `Error (${codeStr})`;
      }
    }
  }

  return "";
}

/**
 * Safely converts any thrown error, Axios payload, Firebase error, or `{ code, message }` object
 * into a guaranteed non-empty plain string suitable for React JSX rendering.
 */
export function normalizeErrorMessage(
  input: unknown,
  fallback = "Something went wrong. Please try again."
): string {
  const safeFallback =
    typeof fallback === "string" && fallback.trim()
      ? fallback.trim()
      : "Something went wrong. Please try again.";

  if (typeof input === "string" && HTML_SNIPPET_RE.test(input)) {
    return safeFallback;
  }

  const extracted = extractFromUnknown(input, new WeakSet<object>(), 0);
  if (extracted && extracted !== "[object Object]") {
    return extracted;
  }

  return safeFallback;
}

/**
 * Ensures any dynamic API or UI text value rendered inside JSX is strictly a primitive string.
 * Prevents React Minified Error #31 if an unexpected object (e.g. `{ code, message }`) appears.
 */
export function toRenderableText(value: unknown, fallback = ""): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || trimmed === "[object Object]") return fallback;
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") {
    return fallback;
  }
  const normalized = extractFromUnknown(value, new WeakSet<object>(), 0);
  return normalized || fallback;
}

export function isHtmlPayload(value: unknown): boolean {
  return typeof value === "string" && HTML_SNIPPET_RE.test(value);
}
