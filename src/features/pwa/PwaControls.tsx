import { Check, Download, RefreshCw, Smartphone, WifiOff } from "lucide-react";
import { useLocation } from "react-router-dom";
import { isMockApi } from "../../shared/api";
import { usePwa } from "./pwaContext";

export function PwaInstallButton() {
  const { canInstall, installing, install } = usePwa();
  if (!canInstall && !installing) return null;
  return (
    <button
      type="button"
      className="btn btn-secondary pwa-header-install"
      onClick={() => void install()}
      disabled={installing}
      aria-label="Install StudyMark"
    >
      <Download size={17} />
      <span>{installing ? "Installing…" : "Install"}</span>
    </button>
  );
}

export function PwaConnectionStatus() {
  const { online } = usePwa();
  if (online) return null;
  return (
    <span className="pwa-offline-badge" role="status">
      <WifiOff size={14} /> Offline
    </span>
  );
}

function UpdateAction() {
  const { updating, applyUpdate, updateError } = usePwa();
  return (
    <>
      <button
        type="button"
        className="btn btn-primary"
        disabled={updating}
        onClick={() => void applyUpdate()}
      >
        <RefreshCw size={16} /> {updating ? "Updating…" : "Update and reload"}
      </button>
      {updateError && (
        <p className="pwa-error" role="alert">
          {updateError}
        </p>
      )}
    </>
  );
}

export function PwaSettings() {
  const pwa = usePwa();
  return (
    <section
      className="settings-card pwa-settings"
      aria-labelledby="pwa-settings-title"
    >
      <h2 id="pwa-settings-title">
        <Smartphone size={19} /> StudyMark on your device
      </h2>
      <p>
        Keep StudyMark close with an app icon on your home screen or desktop.
      </p>
      {pwa.installed ? (
        <p className="pwa-status" role="status">
          <Check size={17} /> StudyMark is installed on this device.
        </p>
      ) : (
        <>
          {(pwa.canInstall || pwa.installing) && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={pwa.installing}
              onClick={() => void pwa.install()}
            >
              <Download size={17} />{" "}
              {pwa.installing ? "Installing…" : "Install StudyMark"}
            </button>
          )}
          {!pwa.canInstall && !pwa.installing && (
            <p className="pwa-install-help">
              On iPhone or iPad, open this site in Safari, tap Share, then Add
              to Home Screen. In other supported browsers, open the browser menu
              and choose Install app or Add to Home Screen.
            </p>
          )}
        </>
      )}
      {!pwa.installed && pwa.installMessage && (
        <p role="status">{pwa.installMessage}</p>
      )}
      {pwa.installError && (
        <p className="pwa-error" role="alert">
          {pwa.installError}
        </p>
      )}
      <div className="pwa-offline-info">
        <h3>Offline reading</h3>
        {pwa.offlineReady ? (
          <p className="pwa-status">
            <Check size={16} /> Ready for offline use.
          </p>
        ) : (
          <p>
            {pwa.registrationError
              ? "Offline setup is unavailable right now."
              : "Open StudyMark online and keep it open until offline setup finishes."}
          </p>
        )}
        {isMockApi ? (
          <p>
            Once setup finishes, read demo and uploaded PDFs, highlight
            passages, and save notes without a connection. Your work stays in
            this browser; it does not sync between devices.
          </p>
        ) : (
          <p>
            After signing in online, you can open previously read PDFs, add
            PDFs and save notes or highlights offline. This app syncs saved
            changes to your account when you reconnect or reopen it online.
          </p>
        )}
        <p>
          Search Google and Meaning are disabled while you’re offline.
        </p>
        {!pwa.online && (
          <p className="pwa-status" role="status">
            <WifiOff size={16} /> You’re offline.
          </p>
        )}
        {pwa.registrationError && (
          <p className="pwa-error" role="alert">
            {pwa.registrationError}
          </p>
        )}
      </div>
      {pwa.updateAvailable && (
        <div className="pwa-settings-update">
          <h3>An update is ready</h3>
          <p>
            Save your notes before updating. StudyMark will reload when you
            choose to update.
          </p>
          <UpdateAction />
        </div>
      )}
    </section>
  );
}

export function PwaUpdateNotice() {
  const { pathname } = useLocation();
  const { updateAvailable, updateDismissed, updating, dismissUpdate } =
    usePwa();
  if (
    !updateAvailable ||
    updateDismissed ||
    pathname.startsWith("/reader/") ||
    pathname === "/settings"
  )
    return null;
  return (
    <aside className="pwa-update-notice" aria-labelledby="pwa-update-title">
      <h2 id="pwa-update-title">A new StudyMark is ready</h2>
      <p>Save your notes before updating. Your app will reload.</p>
      <div className="pwa-update-actions">
        <UpdateAction />
        <button
          type="button"
          className="btn btn-secondary"
          disabled={updating}
          onClick={dismissUpdate}
        >
          Later
        </button>
      </div>
    </aside>
  );
}
