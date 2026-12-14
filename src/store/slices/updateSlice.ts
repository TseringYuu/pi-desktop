import type { StoreApi } from "zustand";
import { backend, isTauriRuntime, type PiUpgradeResult, type PiUpgradeTarget } from "../../lib/tauri";
import { isSessionRuntimeBusy } from "../../lib/session-runtime";
import { translate, type MessageKey } from "../../i18n/core";
import type { PiDesktopStore, ToastAction, ToastNotice, UpdateSlice } from "../types";

interface UpdateSliceDeps {
  set: StoreApi<PiDesktopStore>["setState"];
  get: StoreApi<PiDesktopStore>["getState"];
  pushToast: (
    message: string,
    level?: ToastNotice["level"],
    action?: ToastAction
  ) => void;
  isForegroundBusy: () => boolean;
  cancelRetireTimer: (runtimeId: number) => void;
}

export function createUpdateSlice({
  set,
  get,
  pushToast,
  isForegroundBusy,
  cancelRetireTimer,
}: UpdateSliceDeps): UpdateSlice {
  const tr = (key: MessageKey, params?: Record<string, string | number>) =>
    translate(get().locale, key, params);

  return {
    piUpdateStatus: null,
    piUpdateChecking: false,
    piUpdateLastCheckedAt: 0,
    piUpgrading: false,
    piUpgradeTarget: null,
    piUpgradeLogs: [],
    piUpgradeResult: null,
    piUpgradeNeedsReload: false,
    piUpdatePillDismissed: false,
    desktopUpdateStatus: null,
    desktopUpdateChecking: false,

    checkPiUpdate: async (options?: { silent?: boolean }) => {
      if (!isTauriRuntime()) return null;
      set({ piUpdateChecking: true });
      try {
        const status = await backend.checkPiUpdate();
        set((s) => ({
          piUpdateStatus: status,
          piUpdateChecking: false,
          piUpdateLastCheckedAt: Date.now(),
          piUpdatePillDismissed:
            status.hasUpdate || status.isOlderThanCompat
              ? s.piUpdatePillDismissed
              : false,
          installation: s.installation
            ? {
                ...s.installation,
                version: status.currentVersion,
                isExactCompat: status.isExactCompat,
                binaryPath: status.binaryPath,
              }
            : s.installation,
        }));

        if (!options?.silent) {
          if (status.checkError) {
            pushToast(
              tr("piUpdate.checkFailed", { error: status.checkError }),
              "warning"
            );
          } else if (status.hasUpdate && status.latestVersion) {
            pushToast(
              tr("piUpdate.newVersionFound", {
                current: status.currentVersion ?? "?",
                latest: status.latestVersion,
              }),
              "info",
              {
                label: tr("piUpdate.syncNow"),
                onClick: () => {
                  set({ activeModal: { type: "settings" } });
                  void get().upgradePiCli("self");
                },
              }
            );
          } else {
            pushToast(
              tr("piUpdate.alreadyUpToDate", {
                version: status.currentVersion ?? "?",
              }),
              "success"
            );
          }
        }
        return status;
      } catch (err) {
        set({ piUpdateChecking: false });
        if (!options?.silent) {
          pushToast(
            tr("piUpdate.checkFailed", {
              error: err instanceof Error ? err.message : String(err),
            }),
            "error"
          );
        }
        return null;
      }
    },

    checkDesktopUpdate: async (options?: { silent?: boolean }) => {
      if (!isTauriRuntime()) return null;
      set({ desktopUpdateChecking: true });
      try {
        const status = await backend.checkDesktopUpdate();
        set({ desktopUpdateStatus: status, desktopUpdateChecking: false });

        if (!options?.silent) {
          if (status.checkError) {
            pushToast(status.checkError, "warning");
          } else if (status.hasUpdate && status.latestVersion) {
            pushToast(
              tr("desktopUpdate.updateToast", {
                version: status.latestVersion,
              }),
              "info",
              {
                label: tr("desktopUpdate.downloadBtn", {
                  version: status.latestVersion,
                }),
                onClick: () => {
                  void backend.openExternalUrl(status.releaseUrl);
                },
              }
            );
          } else {
            pushToast(
              tr("desktopUpdate.upToDateToast", {
                version: status.currentVersion,
              }),
              "success"
            );
          }
        }
        return status;
      } catch (err) {
        set({ desktopUpdateChecking: false });
        if (!options?.silent) {
          pushToast(
            err instanceof Error ? err.message : String(err),
            "error"
          );
        }
        return null;
      }
    },

    upgradePiCli: async (target: PiUpgradeTarget = "self") => {
      if (!isTauriRuntime() || get().piUpgrading) return null;
      set({
        piUpgrading: true,
        piUpgradeTarget: target,
        piUpgradeLogs: [],
        piUpgradeResult: null,
      });

      try {
        const res = await backend.upgradePiCli(target, get().cwd || null);
        set((s) => ({
          piUpgradeResult: res,
          installation: res.installation ?? s.installation,
        }));

        if (res.success) {
          // Retire idle background runtimes so they respawn with the upgraded Pi CLI
          const bgEntries = Object.values(get().backgroundSessions);
          for (const bg of bgEntries) {
            if (!isSessionRuntimeBusy(bg)) {
              cancelRetireTimer(bg.runtimeId);
              void backend.rpcStop(bg.runtimeId);
              set((s) => {
                const nextBg = { ...s.backgroundSessions };
                delete nextBg[bg.runtimeId];
                return { backgroundSessions: nextBg };
              });
            }
          }

          void get().checkPiUpdate({ silent: true });

          const shouldReload =
            target === "models" || target === "all" || res.changed;
          if (shouldReload) {
            if (target === "models" && get().processInfo?.bridgeLoaded) {
              // Live in-place refresh keeps the active session and streaming state intact
              await get().refreshAvailableModels({ force: false, silent: true });
              pushToast(tr("piUpdate.modelsRefreshed"), "success");
            } else if (!isForegroundBusy()) {
              await get().reloadRuntime({ silentToast: true });
              if (target === "models") {
                pushToast(tr("piUpdate.modelsRefreshed"), "success");
              } else if (res.changed) {
                pushToast(
                  tr("piUpdate.upgradedAndReloaded", {
                    before: res.beforeVersion ?? "?",
                    after: res.afterVersion ?? "?",
                  }),
                  "success"
                );
              } else {
                pushToast(tr("piUpdate.updatedAll"), "success");
              }
            } else {
              set({ piUpgradeNeedsReload: true });
              pushToast(
                tr("piUpdate.upgradedPendingReload", {
                  version: res.afterVersion ?? res.beforeVersion ?? "?",
                }),
                "warning",
                {
                  label: tr("settings.reloadNow"),
                  onClick: () => {
                    void get().reloadRuntime();
                  },
                }
              );
            }
          } else {
            pushToast(
              tr("piUpdate.alreadyUpToDate", {
                version: res.afterVersion ?? res.beforeVersion ?? "?",
              }),
              "info"
            );
          }
        } else {
          pushToast(tr("piUpdate.failed"), "error");
        }
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const fallback: PiUpgradeResult = {
          success: false,
          target,
          exitCode: null,
          beforeVersion: get().installation?.version ?? null,
          afterVersion: get().installation?.version ?? null,
          changed: false,
          output: msg,
          installation: get().installation,
        };
        set((s) => ({
          piUpgradeResult: fallback,
          piUpgradeLogs: [
            ...s.piUpgradeLogs,
            { stream: "stderr", line: msg },
          ],
        }));
        pushToast(tr("piUpdate.failed"), "error");
        return fallback;
      } finally {
        set({ piUpgrading: false, piUpgradeTarget: null });
      }
    },

    dismissPiUpdatePill: () => set({ piUpdatePillDismissed: true }),
    clearPiUpgradeLogs: () => set({ piUpgradeLogs: [], piUpgradeResult: null }),
  };
}
