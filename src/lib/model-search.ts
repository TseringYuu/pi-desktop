/**
 * Pi 1.11.0-aligned model search, ranking, and label helpers.
 *
 * Mirrors `@earendil-works/pi-coding-agent` (`dist/modes/interactive/model-search.js` + `fuzzyMatch`):
 *   - Matches across provider, id, name, and `label` (e.g. "preset", "hf cache", "draft for <preset>").
 *   - Re-anchors fuzzy subsequence search at every occurrence of the leading word/version anchor
 *     (and tries swapped alpha/digit tokens like `opus56` <-> `56opus`) so `opus55` / `opus56`
 *     always ranks Claude Opus ahead of `anthropic/claude-sonnet-*`.
 *   - Applies `RANK_SEARCH_PENALTY = 5` per rank step so lower-rank models (loaded / presets)
 *     beat higher-rank entries among near-equal matches while a strictly better text match still wins.
 */
import type { PiModel } from "../protocol/pi-rpc";

export const RANK_SEARCH_PENALTY = 5;

export function getModelSearchPenalty(model: Pick<PiModel, "rank">): number {
  return (model.rank ?? 0) * RANK_SEARCH_PENALTY;
}

function searchSuffix(item: Pick<PiModel, "name" | "label">): string {
  const name = item.name ? ` ${item.name}` : "";
  const label = item.label ? ` ${item.label}` : "";
  return `${name}${label}`;
}

/**
 * Selector search text keeps provider-prefixed queries ahead of proxy-provider IDs
 * like `openrouter/openai/gpt-5`.
 */
export function getModelSelectorSearchText(
  item: Pick<PiModel, "id" | "provider" | "name" | "label">
): string {
  const { id, provider } = item;
  return `${provider} ${provider}/${id} ${provider} ${id}${searchSuffix(item)}`;
}

const splitModelLabel = (value: string): string[] =>
  value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * Returns `model.name` only when it carries words absent from `model.id`.
 */
export function getDistinctModelName(
  item: Pick<PiModel, "id" | "name">
): string | undefined {
  const name = item.name?.trim();
  if (!name) return undefined;
  const idWords = splitModelLabel(item.id);
  const idTokens = new Set(idWords);
  const compactId = idWords.join("");
  const isCovered = (word: string) =>
    idTokens.has(word) || (word.length > 1 && compactId.includes(word));
  return splitModelLabel(name).every(isCovered) ? undefined : name;
}

function isBoundaryChar(ch: string | undefined): boolean {
  if (!ch) return true;
  return /[\s/_\-.:]/.test(ch);
}

function scoreSubsequenceFrom(
  token: string,
  target: string,
  startFrom: number
): { score: number; firstPos: number } | null {
  let qi = 0;
  let prevIdx = -1;
  let firstPos = -1;
  let score = 20;
  for (let ti = startFrom; ti < target.length && qi < token.length; ti++) {
    if (target[ti] === token[qi]) {
      if (firstPos === -1) firstPos = ti;
      const atBoundary = isBoundaryChar(target[ti - 1]);
      if (prevIdx !== -1) {
        const gap = ti - prevIdx - 1;
        score += gap * 1.5;
      } else {
        score += ti * 0.02;
        if (!atBoundary) {
          score += 5;
        }
      }
      if (!atBoundary && prevIdx !== ti - 1) {
        score += 3;
      }
      prevIdx = ti;
      qi++;
    }
  }
  if (qi < token.length) {
    return null;
  }
  return { score, firstPos };
}

function scoreSingleToken(token: string, target: string): number | null {
  if (!token) return 0;

  // 1. Contiguous substring match — prefer exact word/segment boundaries & earlier positions
  let bestSubstrScore: number | null = null;
  let searchFrom = 0;
  while (searchFrom <= target.length - token.length) {
    const idx = target.indexOf(token, searchFrom);
    if (idx === -1) break;
    const startBound = isBoundaryChar(target[idx - 1]);
    const endBound = isBoundaryChar(target[idx + token.length]);
    let base: number;
    if (startBound && endBound) {
      base = 1;
    } else if (startBound) {
      base = 4;
    } else {
      base = 10;
    }
    const candidate = base + idx * 0.02;
    if (bestSubstrScore === null || candidate < bestSubstrScore) {
      bestSubstrScore = candidate;
    }
    if (base === 1 && idx === 0) break;
    searchFrom = idx + 1;
  }
  if (bestSubstrScore !== null) {
    return bestSubstrScore;
  }

  // 2. Anchor-aware ordered subsequence fuzzy match (Pi 1.11.0 fix for `opus55` / `opus56`):
  // Try aligning from index 0 AND from every occurrence of the leading word/number anchor
  // so `o` in `anthropic` never shadows the real `opus` boundary later in the string.
  const firstHit = scoreSubsequenceFrom(token, target, 0);
  if (!firstHit) {
    return null;
  }
  let bestScore = firstHit.score;
  const anchor =
    token.match(/^(?:[a-z]{2,}|[0-9]{2,})/)?.[0] ?? token;
  if (anchor.length > 0) {
    let nextStart = target.indexOf(anchor, firstHit.firstPos + 1);
    while (nextStart !== -1) {
      const candidate = scoreSubsequenceFrom(token, target, nextStart);
      if (!candidate) break;
      if (candidate.score < bestScore) {
        bestScore = candidate.score;
      }
      nextStart = target.indexOf(anchor, nextStart + 1);
    }
  }
  return bestScore;
}

/**
 * Scores how closely a single lowercase query token matches a lowercase target string,
 * including Pi 1.11.0 swapped alpha+digit matching (`opus56` <-> `56opus`).
 * Lower score = better match; `null` = no match.
 */
function scoreToken(token: string, target: string): number | null {
  const primary = scoreSingleToken(token, target);
  const parts =
    token.match(/^([a-z]+)([0-9]+)$/) ?? token.match(/^([0-9]+)([a-z]+)$/);
  if (!parts) {
    return primary;
  }
  const swapped = scoreSingleToken(`${parts[2]}${parts[1]}`, target);
  if (swapped === null) {
    return primary;
  }
  const swappedScore = swapped + 5;
  if (primary !== null && primary <= swappedScore) {
    return primary;
  }
  return swappedScore;
}

/**
 * Filters and ranks models for `/model` selector and `/scoped-models`.
 *
 * - Empty query: stably sorts models by `(rank ?? 0)` ascending so presets/loaded models
 *   surface above higher-rank entries (e.g. `hf cache`, `draft for <preset>`).
 * - Non-empty query: matches whitespace-separated tokens against provider, id, name, and label,
 *   ranking by text match score + `(rank ?? 0) * RANK_SEARCH_PENALTY`.
 */
export function rankAndFilterModels<T extends Pick<PiModel, "id" | "provider" | "name" | "label" | "rank">>(
  models: T[],
  query: string
): T[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return models
      .map((model, index) => ({ model, index, rank: model.rank ?? 0 }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((entry) => entry.model);
  }

  const tokens = trimmed.split(/[\s/]+/).filter(Boolean);
  const scored: { model: T; score: number; index: number }[] = [];

  for (let index = 0; index < models.length; index++) {
    const model = models[index];
    const target = getModelSelectorSearchText(model).toLowerCase();
    let total = 0;
    let matched = true;
    for (const token of tokens) {
      const s = scoreToken(token, target);
      if (s === null) {
        matched = false;
        break;
      }
      total += s;
    }
    if (!matched) continue;

    // Slight bonus for exact provider/id or id match so direct providers beat proxy IDs
    const fullId = `${model.provider}/${model.id}`.toLowerCase();
    const bareId = model.id.toLowerCase();
    if (fullId === trimmed) {
      total -= 8;
    } else if (bareId === trimmed) {
      total -= 4;
    }

    scored.push({
      model,
      score: total + getModelSearchPenalty(model),
      index,
    });
  }

  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.map((entry) => entry.model);
}

/**
 * Resolves `/model <query>` with exact `provider/id` or `id` priority, falling back
 * to ranked fuzzy search (respecting Pi 1.9.0 `rank` & `label`).
 */
export function resolveModelFromQuery<T extends Pick<PiModel, "id" | "provider" | "name" | "label" | "rank">>(
  models: T[],
  query: string
): T | undefined {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return undefined;

  const exactFull = models
    .filter((m) => `${m.provider}/${m.id}`.toLowerCase() === trimmed)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  if (exactFull.length > 0) return exactFull[0];

  const exactId = models
    .filter((m) => m.id.toLowerCase() === trimmed)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  if (exactId.length > 0) return exactId[0];

  return rankAndFilterModels(models, query)[0];
}
