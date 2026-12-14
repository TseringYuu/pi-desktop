import React from "react";

export const SessionRunningIndicator: React.FC<{ size?: "sm" | "md" }> = ({
  size = "md",
}) => {
  const cell = size === "sm" ? 3 : 4;
  const gap = 2;
  const offset = cell + gap;
  const dim = cell * 2 + gap;

  return (
    <svg
      aria-hidden="true"
      width={dim}
      height={dim}
      viewBox={`0 0 ${dim} ${dim}`}
      shapeRendering="crispEdges"
      className={`pi-session-loader ${size === "sm" ? "pi-session-loader-sm" : ""}`}
    >
      <rect x={0} y={0} width={cell} height={cell} />
      <rect x={offset} y={0} width={cell} height={cell} />
      <rect x={0} y={offset} width={cell} height={cell} />
      <rect x={offset} y={offset} width={cell} height={cell} />
    </svg>
  );
};
