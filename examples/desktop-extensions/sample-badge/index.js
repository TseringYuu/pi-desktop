export const meta = {
  name: "Sample Workspace Badge",
  version: "1.0.0",
  description:
    "Minimal example extension demonstrating a header slot badge and custom /wordcount command.",
};

export default function activate(api) {
  const { h } = api;

  api.ui.registerSlot("header.right", ({ cwd }) => {
    const label = cwd ? cwd.split(/[\\/]/).filter(Boolean).pop() : "no workspace";
    return h(
      "span",
      {
        className: "pi-ext-sample-badge",
        title: cwd || "No active workspace",
      },
      label
    );
  });

  api.commands.register({
    name: "wordcount",
    description: "Count messages currently loaded in this conversation",
    run: () => {
      const state = api.store.getState();
      const count = Array.isArray(state.messages) ? state.messages.length : 0;
      api.ui.toast(`Current transcript has ${count} messages.`, "info");
    },
  });

  return () => {
    // Cleanup hook runs automatically on hot reload or disable
  };
}
