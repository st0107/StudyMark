import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { PwaContext } from "./pwaContext";
import "./pwa.css";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function runningAsApp() {
  return Boolean(
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone,
  );
}

export function PwaProvider({ children }: { children: ReactNode }) {
  const [installed, setInstalled] = useState(runningAsApp);
  const [promptAvailable, setPromptAvailable] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installMessage, setInstallMessage] = useState("");
  const [installError, setInstallError] = useState("");
  const [online, setOnline] = useState(() => navigator.onLine);
  const [offlineReady, setOfflineReady] = useState(() =>
    Boolean(navigator.serviceWorker?.controller),
  );
  const [registrationError, setRegistrationError] = useState(() => {
    if (!window.isSecureContext || !("serviceWorker" in navigator))
      return "Offline use is unavailable in this browser or connection. Use HTTPS and a browser that supports offline apps.";
    return "";
  });
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateError, setUpdateError] = useState("");
  const [activatedUpdate, setActivatedUpdate] = useState(false);
  const deferredPrompt = useRef<InstallPromptEvent | null>(null);
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const reloadApproved = useRef(false);
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, next) {
      registration.current = next;
      setRegistrationError("");
    },
    onRegisterError() {
      setRegistrationError(
        "Offline setup could not finish. Reconnect and reload to try again.",
      );
    },
    onNeedRefresh() {
      setUpdateDismissed(false);
    },
    onNeedReload() {
      // Another tab may activate the waiting worker. Keep this tab's unsaved
      // notes intact until its own user explicitly chooses to reload.
      setActivatedUpdate(true);
      setUpdateDismissed(false);
      setUpdating(false);
      if (reloadApproved.current) {
        reloadApproved.current = false;
        window.location.reload();
      }
    },
  });

  useEffect(() => {
    const beforeInstall = (event: Event) => {
      if (!("prompt" in event) || !("userChoice" in event)) return;
      event.preventDefault();
      deferredPrompt.current = event as InstallPromptEvent;
      setPromptAvailable(true);
      setInstallMessage("");
      setInstallError("");
    };
    const appInstalled = () => {
      deferredPrompt.current = null;
      setPromptAvailable(false);
      setInstalled(true);
      setInstallMessage("");
      setInstallError("");
    };
    const displayMode = window.matchMedia?.("(display-mode: standalone)");
    const updateDisplayMode = () => setInstalled(runningAsApp());
    const updateConnection = () => setOnline(navigator.onLine);
    const serviceWorker = navigator.serviceWorker;
    const updateControl = () =>
      setOfflineReady(Boolean(serviceWorker?.controller));
    serviceWorker?.addEventListener("controllerchange", updateControl);
    updateControl();
    const checkForUpdate = () => {
      if (navigator.onLine && document.visibilityState === "visible") {
        void registration.current?.update().catch(() => {
          // Keep the current version usable when an update check is offline.
        });
      }
    };
    window.addEventListener("beforeinstallprompt", beforeInstall);
    window.addEventListener("appinstalled", appInstalled);
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    window.addEventListener("online", checkForUpdate);
    document.addEventListener("visibilitychange", checkForUpdate);
    displayMode?.addEventListener("change", updateDisplayMode);
    return () => {
      window.removeEventListener("beforeinstallprompt", beforeInstall);
      window.removeEventListener("appinstalled", appInstalled);
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
      window.removeEventListener("online", checkForUpdate);
      document.removeEventListener("visibilitychange", checkForUpdate);
      serviceWorker?.removeEventListener("controllerchange", updateControl);
      displayMode?.removeEventListener("change", updateDisplayMode);
    };
  }, []);

  async function install() {
    const prompt = deferredPrompt.current;
    if (!prompt || installing) return;
    // A native prompt event can be consumed only once, even if dismissed.
    deferredPrompt.current = null;
    setPromptAvailable(false);
    setInstalling(true);
    setInstallMessage("");
    setInstallError("");
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      setInstallMessage(
        choice.outcome === "accepted"
          ? "Installation requested. Look for StudyMark on your home screen or in your apps."
          : "Installation dismissed. You can keep using StudyMark in this browser.",
      );
    } catch {
      setInstallError(
        "Installation could not start. Try your browser’s install menu.",
      );
    } finally {
      setInstalling(false);
    }
  }

  async function applyUpdate() {
    if (updating || !(needRefresh || activatedUpdate)) return;
    setUpdateError("");
    if (activatedUpdate) {
      // If a dirty-draft warning keeps the tab open, the user can retry.
      window.location.reload();
      return;
    }
    setUpdating(true);
    reloadApproved.current = true;
    try {
      await updateServiceWorker(true);
    } catch {
      reloadApproved.current = false;
      setUpdating(false);
      setUpdateError("The update could not finish. Please try again.");
    }
  }

  return (
    <PwaContext.Provider
      value={{
        installed,
        canInstall: promptAvailable && !installed,
        installing,
        installMessage,
        installError,
        online,
        offlineReady,
        registrationError: offlineReady ? "" : registrationError,
        updateAvailable: needRefresh || activatedUpdate,
        updateDismissed,
        updating,
        updateError,
        install,
        applyUpdate,
        dismissUpdate: () => setUpdateDismissed(true),
      }}
    >
      {children}
    </PwaContext.Provider>
  );
}
