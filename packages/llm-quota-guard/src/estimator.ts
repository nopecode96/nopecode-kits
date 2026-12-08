export interface TokenCostInput {
  inputTokens: number;
  outputTokens: number;
  inputCostPer1k: number;
  outputCostPer1k: number;
}

/**
 * Computes total USD (or unit) cost from token counts and per-1k rates.
 */
export function estimateTokenCost(input: TokenCostInput): number {
  const inCost = (Math.max(0, input.inputTokens) / 1000) * Math.max(0, input.inputCostPer1k);
  const outCost = (Math.max(0, input.outputTokens) / 1000) * Math.max(0, input.outputCostPer1k);
  return inCost + outCost;
}

/**
 * Estimates token count from raw text using a fast ~4 chars/token heuristic.
 */
export function estimateTokensFromText(text: string): number {
  if (text.length === 0) return 0;
  return Math.ceil(text.length / 4);
}
