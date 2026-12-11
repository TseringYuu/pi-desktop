import React, { useEffect, useId, useState } from "react";

type LogoSize = "sm" | "md" | "lg" | "xl";

interface LogoProps {
  size?: LogoSize;
  className?: string;
}

interface LogoCfg {
  svgW: number;
  svgH: number;
  subSize: string;
  subTrack: string;
  gap: string;
  ruleH: string;
}

function getLogoCfg(size: LogoSize): LogoCfg {
  switch (size) {
    case "xl":
      return {
        svgW: 62,
        svgH: 48,
        subSize: "12.5px",
        subTrack: "0.36em",
        gap: "16px",
        ruleH: "19px",
      };
    case "lg":
      return {
        svgW: 44,
        svgH: 34,
        subSize: "10.5px",
        subTrack: "0.32em",
        gap: "12px",
        ruleH: "14px",
      };
    case "sm":
      return {
        svgW: 22,
        svgH: 17,
        subSize: "8.5px",
        subTrack: "0.22em",
        gap: "7px",
        ruleH: "9px",
      };
    default:
      return {
        svgW: 27,
        svgH: 21,
        subSize: "9.5px",
        subTrack: "0.26em",
        gap: "9px",
        ruleH: "11px",
      };
  }
}

/** Geometry of the abstract `pi` wordmark (viewBox 0 0 46 36). */
const LogoShapes: React.FC<{ paint: string; withHooks?: boolean }> = ({
  paint,
  withHooks = false,
}) => (
  <>
    {/* Abstract 'p': slender vertical pillar + detached open geometric arc (stencil air gap) */}
    <rect
      className={withHooks ? "pi-logo-stem" : undefined}
      x="3"
      y="9.5"
      width="3.2"
      height="24"
      rx="0.6"
      fill={paint}
    />
    <path
      className={withHooks ? "pi-logo-arc" : undefined}
      d="M10.4 10.75H14.2C19.25 10.75 22.9 14.05 22.9 18.75C22.9 23.45 19.25 26.75 14.2 26.75H10.4"
      stroke={paint}
      strokeWidth="3.2"
      strokeLinecap="butt"
      pathLength={1}
    />
    {/* Abstract 'i': clean vertical pillar */}
    <rect
      className={withHooks ? "pi-logo-pillar" : undefined}
      x="31.2"
      y="10.2"
      width="3.2"
      height="18.1"
      rx="0.6"
      fill={paint}
    />
    {/* Sculptural micro-bar above 'i' — subtle nod to π's top beam */}
    <g className={withHooks ? "pi-logo-beam-breathe" : undefined}>
      <rect
        className={withHooks ? "pi-logo-beam" : undefined}
        x="29.4"
        y="3.6"
        width="6.8"
        height="2.4"
        rx="1.2"
        fill={paint}
      />
    </g>
  </>
);

/**
 * Abstract, minimalist, high-craft typographic wordmark `pi` + muted gray `desktop` sublogo.
 *
 * Pure geometric typography (no icon box):
 * - Sculptural open-stencil lowercase `p` where a precision semi-ring floats off a tapered
 *   architectural vertical stem with an intentional negative-space optical cut.
 * - Balanced `i` pillar paired with a crisp angled micro-bar optical accent.
 * - Followed by a hairline divider and ultra-tracked muted gray `desktop` sublogo.
 */
export const PiLogo: React.FC<LogoProps> = ({ size = "md", className = "" }) => {
  const gradId = useId();
  const cfg = getLogoCfg(size);

  return (
    <span
      className={`inline-flex items-center select-none ${className}`}
      style={{ gap: cfg.gap }}
      aria-label="pi desktop"
    >
      <svg
        width={cfg.svgW}
        height={cfg.svgH}
        viewBox="0 0 46 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        style={{ color: "var(--text-primary)" }}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="2" x2="42" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="currentColor" stopOpacity="1" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.68" />
          </linearGradient>
        </defs>
        <LogoShapes paint={`url(#${gradId})`} />
      </svg>

      <span
        aria-hidden="true"
        style={{
          width: "1px",
          height: cfg.ruleH,
          background: "var(--border-medium)",
          opacity: 0.9,
          transform: "translateY(-1px)",
        }}
      />

      <span
        style={{
          fontSize: cfg.subSize,
          fontWeight: 400,
          letterSpacing: cfg.subTrack,
          color: "var(--text-tertiary)",
          lineHeight: 1,
          textTransform: "lowercase",
          transform: "translateY(-0.5px)",
        }}
      >
        desktop
      </span>
    </span>
  );
}

/** Total duration (ms) of the build-up intro choreography. */
export const LOGO_INTRO_MS = 1400;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface AnimatedLogoProps extends LogoProps {
  /** Play the one-shot construction intro (stem grows, arc draws, pillar rises, beam drops in). */
  intro?: boolean;
  /** Continuous loading state: glyphs dim and a soft light sweeps across them; π beam breathes. */
  loading?: boolean;
}

/**
 * Animated variant of the wordmark used for boot / connecting states.
 * Visually identical to `PiLogo` at rest, so it can swap states without layout shift.
 */
export const AnimatedPiLogo: React.FC<AnimatedLogoProps> = ({
  size = "lg",
  className = "",
  intro = true,
  loading = false,
}) => {
  const gradId = useId();
  const sweepId = useId();
  const cfg = getLogoCfg(size);
  const [reducedMotion] = useState(prefersReducedMotion);
  const playIntro = intro && !reducedMotion;
  const [introDone, setIntroDone] = useState(!playIntro);

  useEffect(() => {
    if (!playIntro) return;
    const timer = setTimeout(() => setIntroDone(true), LOGO_INTRO_MS);
    return () => clearTimeout(timer);
  }, [playIntro]);

  const showLoop = loading && introDone && !reducedMotion;

  const rootClass = [
    "pi-logo-anim inline-flex items-center select-none",
    playIntro && !introDone ? "pi-logo-intro" : "",
    showLoop ? "pi-logo-loading" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={rootClass} style={{ gap: cfg.gap }} aria-label="pi desktop">
      <svg
        width={cfg.svgW}
        height={cfg.svgH}
        viewBox="0 0 46 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 overflow-visible"
        style={{ color: "var(--text-primary)" }}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="2" x2="42" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="currentColor" stopOpacity="1" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.68" />
          </linearGradient>
          {/* Angled light band; starts & ends fully outside the glyphs so each loop wraps seamlessly */}
          <linearGradient
            id={sweepId}
            x1="0"
            y1="0"
            x2="16"
            y2="7"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="currentColor" stopOpacity="0" />
            <stop offset="50%" stopColor="currentColor" stopOpacity="1" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            {showLoop && (
              <animateTransform
                attributeName="gradientTransform"
                type="translate"
                values="-30 -6; 52 6; 52 6"
                keyTimes="0; 0.78; 1"
                dur="2.4s"
                repeatCount="indefinite"
                calcMode="spline"
                keySplines="0.45 0 0.25 1; 0 0 1 1"
              />
            )}
          </linearGradient>
        </defs>

        <g className="pi-logo-base">
          <LogoShapes paint={`url(#${gradId})`} withHooks />
        </g>

        {showLoop && (
          <g className="pi-logo-sweep">
            <LogoShapes paint={`url(#${sweepId})`} />
          </g>
        )}
      </svg>

      <span
        aria-hidden="true"
        className="pi-logo-rule"
        style={{
          width: "1px",
          height: cfg.ruleH,
          background: "var(--border-medium)",
          opacity: 0.9,
          transform: "translateY(-1px)",
        }}
      />

      <span
        className="pi-logo-sub"
        style={
          {
            fontSize: cfg.subSize,
            fontWeight: 400,
            letterSpacing: cfg.subTrack,
            color: "var(--text-tertiary)",
            lineHeight: 1,
            textTransform: "lowercase",
            transform: "translateY(-0.5px)",
            "--pi-logo-sub-track": cfg.subTrack,
          } as React.CSSProperties
        }
      >
        desktop
      </span>
    </span>
  );
};
