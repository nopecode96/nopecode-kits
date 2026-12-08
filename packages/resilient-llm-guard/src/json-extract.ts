const FENCED_BLOCK_RE = /```(?:json)?\s*([\s\S]*?)```/gi;

function tryParseJson(candidate: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch {
    return { ok: false };
  }
}

function findBalancedSlice(text: string, startIndex: number): string | null {
  const opener = text[startIndex];
  const closer = opener === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === undefined) break;

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === opener) {
      depth++;
    } else if (ch === closer) {
      depth--;
      if (depth === 0) {
        return text.slice(startIndex, i + 1);
      }
    }
  }

  return null;
}

/**
 * Extracts and parses the first valid JSON object or array from a raw LLM response,
 * stripping markdown code fences and surrounding prose when present.
 */
export function extractJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new SyntaxError("Cannot extract JSON from an empty response");
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const direct = tryParseJson(trimmed);
    if (direct.ok) return direct.value;
  }

  FENCED_BLOCK_RE.lastIndex = 0;
  for (const match of trimmed.matchAll(FENCED_BLOCK_RE)) {
    const inner = match[1]?.trim();
    if (!inner) continue;
    const parsed = tryParseJson(inner);
    if (parsed.ok) return parsed.value;
  }

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch !== "{" && ch !== "[") continue;

    const slice = findBalancedSlice(trimmed, i);
    if (slice === null) continue;

    const parsed = tryParseJson(slice);
    if (parsed.ok) return parsed.value;
  }

  throw new SyntaxError("No valid JSON object or array found in response");
}
