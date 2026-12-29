/** @jsxImportSource react */
import { useEffect } from "react";

import {
  engineInfo,
  engineStart,
  openrindDesktopServerInfo,
  resolveWorkspaceListSelectedId,
  runtimeBootstrap,
  workspaceBootstrap,
  workspaceSetRuntimeActive,
  workspaceSetSelected,
} from "../../app/lib/desktop";
import { ingestMigrationSnapshotOnElectronBoot } from "../../app/lib/migration";
import {
  hydrateOpenrindDesktopServerSettingsFromEnv,
  readOpenrindDesktopServerSettings,
  writeOpenrindDesktopServerSettings,
} from "../../app/lib/openrind-desktop-server";
import { isDesktopRuntime, isElectronRuntime, safeStringify } from "../../app/utils";
import { useServer } from "../kernel/server-provider";
import { useBootState } from "./boot-state";

// Module-scoped latch so React Strict-Mode's "mount-unmount-remount" cycle in
// dev only triggers the boot sequence once per app launch, and the async work
// keeps running across the transient unmount.
let BOOT_STARTED = false;

function isOpenrindDesktopServerReady(info?: {
  running?: boolean | null;
  baseUrl?: string | null;
  ownerToken?: string | null;
  clientToken?: string | null;
}) {
  return Boolean(
    info?.running === true &&
      info.baseUrl?.trim() &&
      (info.ownerToken?.trim() || info.clientToken?.trim()),
  );
}

type ElectronRuntimeBootstrapResult = {
  ok?: boolean;
  skipped?: boolean;
  error?: string;
  engine?: { baseUrl?: string | null };
  openrindDesktopServer?: {
    running?: boolean | null;
    baseUrl?: string | null;
    ownerToken?: string | null;
    clientToken?: string | null;
    port?: number | null;
    remoteAccessEnabled?: boolean;
  };
};

function isTransientRuntimeBootstrapError(message: string) {
  const value = message.toLowerCase();
  return ["fetch failed", "failed to fetch", "timed out", "timeout", "econnrefused", "connection"].some(
    (part) => value.includes(part),
  );
}

/**
 * On desktop (Tauri) startup:
 *   1) bootstrap the workspace list
 *   2) if a local workspace is selected, restart the embedded Openrind Desktop server
 *   3) start the OpenCode engine pointed at the workspace
 *   4) activate the workspace on the running Openrind Desktop server
 *   5) notify React routes that fresh desktop runtime info is available. Electron
 *      routes read live runtime info directly instead of persisting ephemeral
 *      localhost ports/tokens into Openrind Desktop settings.
 *
 * Safe to call multiple times — gated by a `didBoot` ref so it runs once per mount.
 */
export function useDesktopRuntimeBoot() {
  const { setPhase, setError, markReady } = useBootState();
  const { setActive } = useServer();

  useEffect(() => {
    if (!isDesktopRuntime()) {
      // Web/headless: nothing to spawn, we're instantly "ready".
      markReady();
      return;
    }
    if (BOOT_STARTED) return;
    BOOT_STARTED = true;

    void (async () => {
      try {
        // On Electron specifically: if the previous Tauri install dropped
        // a migration snapshot, fold it into localStorage before any of
        // the boot code reads workspace preferences. Idempotent across
        // launches (the helper only writes keys that are still empty
        // and acks the file after ingestion).
        if (isElectronRuntime()) {
          const hydrated = await ingestMigrationSnapshotOnElectronBoot();
          if (hydrated > 0) {
            // eslint-disable-next-line no-console -- valuable one-time signal
            console.info(`[migration] hydrated ${hydrated} localStorage keys from Tauri snapshot`);
          }
        }
        hydrateOpenrindDesktopServerSettingsFromEnv();

        setPhase("bootstrapping-workspaces");
        const list = await workspaceBootstrap().catch(() => null);
        if (!list) {
          markReady();
          return;
        }

        const selectedId = resolveWorkspaceListSelectedId(list);
        const workspace = selectedId
          ? list.workspaces.find((w) => w.id === selectedId)
          : undefined;
        if (!workspace || workspace.workspaceType === "remote") {
          markReady();
          return;
        }

        const workspaceRoot = workspace.path?.trim();
        if (!workspaceRoot) {
          markReady();
          return;
        }

        if (isElectronRuntime()) {
          let boot: ElectronRuntimeBootstrapResult = {
            ok: false,
            error: "Failed to start Openrind Desktop runtime",
          };
          for (let attempt = 0; attempt < 3; attempt += 1) {
            setPhase(
              "starting-engine",
              attempt === 0 ? "Starting your workspace" : "Retrying workspace startup",
            );
            if (attempt > 0) {
              await new Promise((resolve) => window.setTimeout(resolve, 750 * attempt));
            }
            boot = (await runtimeBootstrap().catch((error) => ({
              ok: false,
              error: error instanceof Error ? error.message : safeStringify(error),
            }))) as ElectronRuntimeBootstrapResult;
            if (
              boot.ok !== false ||
              !isTransientRuntimeBootstrapError(boot.error ?? "") ||
              attempt === 2
            ) {
              break;
            }
          }

          if (boot.ok === false) {
            setError(boot.error || "Failed to start Openrind Desktop runtime");
            return;
          }

          if (!boot.skipped && !isOpenrindDesktopServerReady(boot.openrindDesktopServer)) {
            setError("Openrind Desktop server did not finish starting. Please restart Openrind Desktop.");
            return;
          }

          if (boot.engine?.baseUrl) {
            setActive(boot.engine.baseUrl);
          }
          const serverInfo = boot.openrindDesktopServer;
          if (serverInfo?.baseUrl) {
            try {
              window.dispatchEvent(new CustomEvent("openrind-desktop-server-settings-changed"));
            } catch {
              /* ignore */
            }
          }
          markReady();
          return;
        }

        // FAST PATH ─────────────────────────────────────────────────────
        // Cheap status probe: if engine is already running just publish the
        // current openrind-desktop-server base URL + token and finish in <1s.
        // This mirrors Solid's bootstrap at context/workspace.ts:3883-3907
        // ("localAttachExisting"), which never restarts a running stack.
        try {
          const engine = await engineInfo();
          if (engine?.running && engine.baseUrl) {
            setActive(engine.baseUrl);
            const fresh = await openrindDesktopServerInfo().catch(() => null);
            if (fresh?.baseUrl) {
              writeOpenrindDesktopServerSettings({
                urlOverride: fresh.baseUrl,
                token:
                  fresh.ownerToken?.trim() ||
                  fresh.clientToken?.trim() ||
                  undefined,
                hostToken: fresh.hostToken?.trim() || undefined,
                portOverride: fresh.port ?? undefined,
                remoteAccessEnabled: fresh.remoteAccessEnabled === true,
              });
              try {
                window.dispatchEvent(
                  new CustomEvent("openrind-desktop-server-settings-changed"),
                );
              } catch {
                /* ignore */
              }
            }
            markReady();
            return;
          }
        } catch {
          // engineInfo is best-effort; fall through to the slow path.
        }

        // SLOW PATH ─────────────────────────────────────────────────────
        // No running engine. Tauri now mirrors Electron: engine_start boots
        // openrind-desktop-server and lets that server manage OpenCode.
        const localPaths = list.workspaces
          .filter((entry) => entry.workspaceType !== "remote")
          .map((entry) => entry.path?.trim() ?? "")
          .filter((path): path is string => path.length > 0);
        const workspacePathsFor = (root: string) => {
          const paths = [root];
          for (const path of localPaths) {
            if (!paths.includes(path)) paths.push(path);
          }
          return paths;
        };

        setPhase("starting-engine", "Starting your workspace");
        let engineStartResult = await engineStart(workspaceRoot, {
          runtime: "direct",
          workspacePaths: workspacePathsFor(workspaceRoot),
          openrindDesktopRemoteAccess: readOpenrindDesktopServerSettings().remoteAccessEnabled === true,
        }).catch((error) => {
          console.warn("[desktop-boot] engineStart failed:", error);
          return null;
        });

        if (!engineStartResult) {
          const fallback = list.workspaces.find((entry) => {
            const path = entry.path?.trim() ?? "";
            return entry.workspaceType !== "remote" && path && path !== workspaceRoot;
          });
          const fallbackRoot = fallback?.path?.trim() ?? "";
          if (fallback && fallbackRoot) {
            console.warn("[desktop-boot] selected workspace failed; trying fallback workspace", {
              selectedWorkspaceId: workspace.id,
              fallbackWorkspaceId: fallback.id,
            });
            setPhase("starting-engine", "Starting another workspace");
            engineStartResult = await engineStart(fallbackRoot, {
              runtime: "direct",
              workspacePaths: workspacePathsFor(fallbackRoot).filter((path) => path !== workspaceRoot),
              openrindDesktopRemoteAccess: readOpenrindDesktopServerSettings().remoteAccessEnabled === true,
            }).catch((error) => {
              console.warn("[desktop-boot] fallback engineStart failed:", error);
              setError(error instanceof Error ? error.message : safeStringify(error));
              return null;
            });
            if (engineStartResult) {
              void workspaceSetSelected(fallback.id).catch(() => undefined);
              void workspaceSetRuntimeActive(fallback.id).catch(() => undefined);
            }
          } else {
            setError("Failed to start the selected workspace.");
          }
        }

        if (engineStartResult) {
          if (engineStartResult.baseUrl) {
            setActive(engineStartResult.baseUrl);
          }
          try {
            const freshInfo = await openrindDesktopServerInfo();
            if (freshInfo?.baseUrl) {
              writeOpenrindDesktopServerSettings({
                urlOverride: freshInfo.baseUrl,
                token:
                  freshInfo.ownerToken?.trim() ||
                  freshInfo.clientToken?.trim() ||
                  undefined,
                hostToken: freshInfo.hostToken?.trim() || undefined,
                portOverride: freshInfo.port ?? undefined,
                remoteAccessEnabled: freshInfo.remoteAccessEnabled === true,
              });
              try {
                window.dispatchEvent(new CustomEvent("openrind-desktop-server-settings-changed"));
              } catch {
                /* ignore */
              }
            }
          } catch (error) {
            console.warn("[desktop-boot] post-engineStart openrindDesktopServerInfo failed:", error);
          }
        }

        markReady();
      } catch (error) {
        console.warn("[desktop-boot] fatal:", error);
        setError(error instanceof Error ? error.message : safeStringify(error));
      }
    })();
  }, [markReady, setActive, setError, setPhase]);
}

/**
 * Component wrapper that must be rendered inside <BootStateProvider>. It runs
 * the boot hook exactly once per app mount so callers don't have to think
 * about React Strict-Mode double-invocation.
 */
export function DesktopRuntimeBoot(): null {
  useDesktopRuntimeBoot();
  return null;
}
