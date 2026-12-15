export const meta = {
  name: "Liquid Aurora Glass Skin",
  version: "1.0.0",
  description:
    "Translucent frosted glassmorphism skin with ambient aurora depth and a centered loading-ring scroll button.",
};

export default function activate(api) {
  const { h, icons } = api;

  api.ui.registerSlot("header.right", () => {
    const isZh = api.state.get().locale === "zh-CN";
    return h(
      "span",
      { className: "pi-lg-badge" },
      h("span", { className: "pi-lg-badge-dot" }),
      h("span", null, isZh ? "液态玻璃" : "Liquid Glass")
    );
  });

  // Replace default bottom-right scroll button with centered glass pill + streaming rim glow
  api.ui.replaceSlot(
    "chat.scrollToBottom",
    ({ visible, isAgentBusy, onScrollToBottom }) => {
      if (!visible && !isAgentBusy) return null;
      const isZh = api.state.get().locale === "zh-CN";
      return h(
        "div",
        { className: "pi-lg-scroll-wrap" },
        h(
          "button",
          {
            type: "button",
            className: "pi-lg-scroll-pill",
            "data-busy": isAgentBusy ? "true" : "false",
            onClick: onScrollToBottom,
          },
          h(icons.ArrowDown, { size: 13.5 }),
          h(
            "span",
            null,
            isAgentBusy
              ? isZh
                ? "回复中 · 回到底部"
                : "Responding · Bottom"
              : isZh
              ? "回到底部"
              : "Scroll to bottom"
          )
        )
      );
    }
  );

  // Move turn loading indicator onto the centered pill border
  api.ui.replaceSlot("chat.turnLoading", () => null);
}
