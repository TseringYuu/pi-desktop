export const meta = {
  name: "Atelier Paper Hardware Skin",
  version: "1.0.0",
  description:
    "Warm archival cotton-paper industrial theme with vermilion accents, dot-grid drafting canvas, and floating telemetry strip.",
};

function fmtK(n) {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

const THINKING_ZH = {
  off: "关",
  minimal: "极简",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最大",
};

export default function activate(api) {
  const { h, hooks } = api;

  api.ui.registerSlot("header.center", () => {
    const isZh = hooks.useSelector((s) => s.locale === "zh-CN");
    return h(
      "span",
      { className: "pi-paper-header-tag" },
      h("span", { className: "pi-paper-led" }),
      h("span", null, isZh ? "纸感工坊 · 01" : "ATELIER · PAPER 01")
    );
  });

  api.ui.registerSlot("header.right", () => {
    const snap = hooks.useSelector((s) => ({
      model: s.sessionState?.model?.name || s.sessionState?.model?.id || "Pi",
      thinking: s.sessionState?.thinkingLevel || "off",
      tokens: s.sessionStats?.tokens?.total || 0,
      cost: s.sessionStats?.cost || 0,
      isZh: s.locale === "zh-CN",
    }));

    const thinkingLabel = snap.isZh
      ? THINKING_ZH[snap.thinking] || String(snap.thinking)
      : String(snap.thinking).toUpperCase();

    return h(
      "div",
      { className: "pi-paper-hud", "data-pi-extension": "skin-atelier-paper" },
      h("span", { className: "pi-paper-led" }),
      h("span", { className: "pi-paper-hud-val" }, snap.model),
      h("span", { className: "pi-paper-hud-sep" }),
      h(
        "span",
        null,
        snap.isZh ? "思考 " : "THINK ",
        h("span", { className: "pi-paper-hud-accent" }, thinkingLabel)
      ),
      h("span", { className: "pi-paper-hud-sep" }),
      h("span", null, `${fmtK(snap.tokens)} tok`),
      snap.cost > 0
        ? [
            h("span", { key: "sep", className: "pi-paper-hud-sep" }),
            h("span", { key: "cost", className: "pi-paper-hud-val" }, `$${snap.cost.toFixed(2)}`),
          ]
        : null
    );
  });
}
