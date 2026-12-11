/**
 * Lightweight zero-dependency bridge allowing `usePiStore` to execute
 * SDK-registered custom slash commands without introducing a circular
 * module import between `usePiStore` and `src/sdk/host`.
 */

type DesktopSlashCommandExecutor = (
  cmdName: string,
  arg: string
) => Promise<boolean>;

let executor: DesktopSlashCommandExecutor | null = null;

export function registerDesktopSlashCommandExecutor(
  fn: DesktopSlashCommandExecutor | null
): void {
  executor = fn;
}

export async function tryRunDesktopSlashCommand(
  cmdName: string,
  arg: string
): Promise<boolean> {
  if (!executor) return false;
  return executor(cmdName, arg);
}
