import React from "react";

export const SessionRunningIndicator: React.FC<{ size?: "sm" | "md" }> = ({
  size = "md",
}) => (
  <span
    aria-hidden="true"
    className={`pi-session-loader ${size === "sm" ? "pi-session-loader-sm" : ""}`}
  >
    <span />
    <span />
    <span />
    <span />
  </span>
);
