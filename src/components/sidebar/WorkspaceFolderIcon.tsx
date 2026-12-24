import React from "react";

interface WorkspaceFolderIconProps {
  open: boolean;
  className?: string;
}

/**
 * Bespoke animated workspace folder icon:
 * - Closed: crisp minimalist closed folder with subtle hover flap-peek.
 * - Open: hinged front flap smoothly tilts forward around the bottom spine
 *   while an inner sheet edge subtly lifts into view — zero chevron clutter.
 */
export const WorkspaceFolderIcon: React.FC<WorkspaceFolderIconProps> = ({
  open,
  className = "",
}) => (
  <svg
    width={14}
    height={14}
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    data-open={open ? "true" : "false"}
    className={`pi-folder-icon shrink-0 overflow-visible ${className}`}
  >
    {/* Architectural backplate + top tab */}
    <path
      className="pi-folder-back"
      d="M1.8 4.5C1.8 3.73 2.43 3.1 3.2 3.1H5.85C6.24 3.1 6.61 3.28 6.86 3.58L7.6 4.45H12.1C12.87 4.45 13.5 5.08 13.5 5.85V11.6C13.5 12.37 12.87 13 12.1 13H3.2C2.43 13 1.8 12.37 1.8 11.6V4.5Z"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinejoin="round"
    />

    {/* Subtle interior sheet edge that softly lifts into view when opened */}
    <path
      className="pi-folder-sheet"
      d="M4.2 6.25H11.1"
      stroke="currentColor"
      strokeWidth="1.15"
      strokeLinecap="round"
    />

    {/* Hinged front cover flap anchored at bottom spine (non-scaling-stroke keeps crisp uniform weight) */}
    <path
      className="pi-folder-flap"
      d="M1.8 6.75C1.8 6.31 2.16 5.95 2.6 5.95H12.7C13.14 5.95 13.5 6.31 13.5 6.75V11.6C13.5 12.37 12.87 13 12.1 13H3.2C2.43 13 1.8 12.37 1.8 11.6V6.75Z"
      fill="var(--bg-sidebar)"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
    />
  </svg>
);
