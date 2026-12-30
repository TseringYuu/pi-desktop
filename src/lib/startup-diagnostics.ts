// Startup diagnostics intentionally never log paths, command lines, response data, or errors.
export type StartupStage = "listeners" | "detect-pi" | "workspace" | "session-header" | "session-scan" | "settings" | "rpc-start" | "trust" | "sync";

// Only for read-only IPC. Expiration detaches the waiter, not the Rust operation.
export function readWithDeadline<T>(
  name: "session-header" | "workspace" | "trust", read: Promise<T>
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Startup timeout: ${name}`)), 30_000);
    read.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

export async function traceStartupStage<T>(stage: StartupStage, action: () => Promise<T>): Promise<T> {
  const started = performance.now();
  console.debug("[startup]", stage, "start");
  try {
    const result = await action();
    console.debug("[startup]", stage, "returned", Math.round(performance.now() - started));
    return result;
  } catch (error) {
    console.debug("[startup]", stage, "failed", Math.round(performance.now() - started));
    throw error;
  }
}
