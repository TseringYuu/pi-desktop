/**
 * Lightweight SemVer 2.0.0 comparator matching Pi CLI & Rust backend semantics.
 */
interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  pre: string[] | null;
}

function parseSemver(raw: string): ParsedSemver | null {
  const trimmed = raw.trim().replace(/^v/, "");
  const withoutBuild = trimmed.split("+")[0] ?? "";
  const dashIdx = withoutBuild.indexOf("-");
  const core = dashIdx === -1 ? withoutBuild : withoutBuild.slice(0, dashIdx);
  const preRaw = dashIdx === -1 ? "" : withoutBuild.slice(dashIdx + 1);
  const parts = core.split(".");
  if (parts.length !== 3) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return {
    major: nums[0],
    minor: nums[1],
    patch: nums[2],
    pre: preRaw ? preRaw.split(".").filter(Boolean) : null,
  };
}

/**
 * Returns -1 if `left < right`, 0 if equal, 1 if `left > right`, or `null` if invalid.
 */
export function compareSemver(left: string, right: string): -1 | 0 | 1 | null {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return null;

  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;

  if (!a.pre && !b.pre) return 0;
  if (!a.pre && b.pre) return 1;
  if (a.pre && !b.pre) return -1;

  const ap = a.pre!;
  const bp = b.pre!;
  const len = Math.min(ap.length, bp.length);
  for (let i = 0; i < len; i++) {
    const ai = ap[i];
    const bi = bp[i];
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      const diff = Number(ai) - Number(bi);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if (ai !== bi) {
      return ai < bi ? -1 : 1;
    }
  }
  if (ap.length === bp.length) return 0;
  return ap.length < bp.length ? -1 : 1;
}
