import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import type { RegisterSWOptions } from "vite-plugin-pwa/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PwaProvider } from "./PwaProvider";
import { PwaSettings, PwaUpdateNotice } from "./PwaControls";

const sw = vi.hoisted(() => ({
  options: null as RegisterSWOptions | null,
  refresh: false,
  update: vi.fn(),
}));
vi.mock("virtual:pwa-register/react", () => ({
  useRegisterSW(options: RegisterSWOptions) {
    sw.options = options;
    return {
      needRefresh: [sw.refresh, vi.fn()],
      updateServiceWorker: sw.update,
    };
  },
}));
vi.mock("../../shared/api", () => ({ isMockApi: true }));

const originalWindow = window;
const originalNavigator = navigator;
const reload = vi.fn();
let online = true;
let standalone = false;
let serviceWorker: EventTarget & { controller: object | null };

beforeEach(() => {
  sw.options = null;
  sw.refresh = false;
  sw.update.mockReset().mockResolvedValue(undefined);
  reload.mockReset();
  online = true;
  standalone = false;
  serviceWorker = Object.assign(new EventTarget(), { controller: null });
  // Location.reload is non-configurable in jsdom. A window facade lets the
  // tests observe real user-triggered reload decisions without navigating.
  vi.stubGlobal(
    "window",
    new Proxy(originalWindow, {
      get(target, key) {
        if (key === "location") return { reload };
        if (key === "isSecureContext") return true;
        if (key === "matchMedia")
          return () => ({
            matches: standalone,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          });
        const value = Reflect.get(target, key, target);
        if (
          ["addEventListener", "removeEventListener", "dispatchEvent"].includes(
            String(key),
          )
        )
          return value.bind(target);
        return value;
      },
    }),
  );
  vi.stubGlobal(
    "navigator",
    new Proxy(originalNavigator, {
      get(target, key) {
        if (key === "onLine") return online;
        if (key === "standalone") return standalone;
        if (key === "serviceWorker") return serviceWorker;
        return Reflect.get(target, key, target);
      },
      has(target, key) {
        return key === "serviceWorker" || Reflect.has(target, key);
      },
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function app(path = "/library") {
  return (
    <MemoryRouter initialEntries={[path]}>
      <PwaProvider>
        <label>
          Draft
          <textarea aria-label="Draft" />
        </label>
        <Link to="/settings">Open settings</Link>
        <Link to="/library">Open library</Link>
        <Routes>
          <Route path="/settings" element={<PwaSettings />} />
          <Route path="*" element={<PwaUpdateNotice />} />
        </Routes>
      </PwaProvider>
    </MemoryRouter>
  );
}

function offerInstallation(outcome: "accepted" | "dismissed" = "dismissed") {
  const prompt = vi.fn().mockResolvedValue(undefined);
  const event = Object.assign(
    new Event("beforeinstallprompt", { cancelable: true }),
    {
      prompt,
      userChoice: Promise.resolve({ outcome }),
    },
  );
  act(() => {
    window.dispatchEvent(event);
  });
  return { prompt, event };
}

describe("PWA installation and updates", () => {
  it("waits for a click and consumes a dismissed install prompt only once", async () => {
    render(app("/settings"));
    const { prompt, event } = offerInstallation();
    expect(event.defaultPrevented).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Install StudyMark" });
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByText(/Installation dismissed/);
    expect(prompt).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("button", { name: "Install StudyMark" }),
    ).toBeNull();
    expect(
      screen.getByText(/Safari, tap Share, then Add to Home Screen/),
    ).toBeVisible();
  });

  it("recognizes installation completion and an already standalone launch", async () => {
    const view = render(app("/settings"));
    const { prompt } = offerInstallation("accepted");
    fireEvent.click(screen.getByRole("button", { name: "Install StudyMark" }));
    await screen.findByText(/Installation requested/);
    act(() => {
      window.dispatchEvent(new Event("appinstalled"));
    });
    expect(
      screen.getByText("StudyMark is installed on this device."),
    ).toBeVisible();
    expect(prompt).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("button", { name: "Install StudyMark" }),
    ).toBeNull();
    view.unmount();
    standalone = true;
    render(app("/settings"));
    expect(
      screen.getByText("StudyMark is installed on this device."),
    ).toBeVisible();
  });

  it("keeps browser installation guidance when the native prompt fails", async () => {
    render(app("/settings"));
    const { prompt } = offerInstallation();
    prompt.mockRejectedValueOnce(new Error("Browser refused installation"));
    fireEvent.click(screen.getByRole("button", { name: "Install StudyMark" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Installation could not start",
    );
    expect(
      screen.getByText(/Safari, tap Share, then Add to Home Screen/),
    ).toBeVisible();
    expect(prompt).toHaveBeenCalledOnce();
  });

  it("reports offline readiness once the worker controls this tab and tracks connection changes", () => {
    render(app("/settings"));
    act(() => {
      sw.options?.onRegisteredSW?.("/sw.js", {
        active: { state: "activated" },
        update: vi.fn().mockResolvedValue(undefined),
      } as unknown as ServiceWorkerRegistration);
    });
    expect(screen.queryByText("Ready for offline use.")).toBeNull();
    act(() => {
      serviceWorker.controller = {};
      serviceWorker.dispatchEvent(new Event("controllerchange"));
    });
    expect(screen.getByText("Ready for offline use.")).toBeVisible();
    online = false;
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByText("You’re offline.")).toBeVisible();
    online = true;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.queryByText("You’re offline.")).toBeNull();
  });

  it("shows registration failure without claiming that offline setup is ready", () => {
    render(app("/settings"));
    act(() => {
      sw.options?.onRegisterError?.(new Error("Download failed"));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Offline setup could not finish",
    );
    expect(screen.queryByText("Ready for offline use.")).toBeNull();
  });

  it("preserves a draft when another tab activates an update, and keeps it available after Later", () => {
    render(app());
    fireEvent.change(screen.getByRole("textbox", { name: "Draft" }), {
      target: { value: "Unfinished study note" },
    });
    act(() => {
      sw.options?.onNeedReload?.();
    });
    expect(
      screen.getByRole("heading", { name: "A new StudyMark is ready" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Draft" })).toHaveValue(
      "Unfinished study note",
    );
    expect(reload).not.toHaveBeenCalled();
    expect(sw.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(
      screen.queryByRole("heading", { name: "A new StudyMark is ready" }),
    ).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("link", { name: "Open settings" }));
    expect(
      screen.getByRole("heading", { name: "An update is ready" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Update and reload" }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("applies a waiting update only on request and offers retry after failure", async () => {
    sw.refresh = true;
    sw.update.mockRejectedValueOnce(new Error("Could not activate"));
    render(app("/settings"));
    expect(sw.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Update and reload" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The update could not finish",
    );
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Update and reload" }));
    await waitFor(() => expect(sw.update).toHaveBeenCalledTimes(2));
    expect(sw.update).toHaveBeenLastCalledWith(true);
    act(() => {
      sw.options?.onNeedReload?.();
    });
    expect(reload).toHaveBeenCalledOnce();
    // A canceled beforeunload prompt leaves this document mounted.
    fireEvent.click(screen.getByRole("button", { name: "Update and reload" }));
    expect(reload).toHaveBeenCalledTimes(2);
    expect(sw.update).toHaveBeenCalledTimes(2);
  });

  it("waits until the reader is left before showing an update notice", () => {
    sw.refresh = true;
    render(app("/reader/java-collections"));
    expect(
      screen.queryByRole("heading", { name: "A new StudyMark is ready" }),
    ).toBeNull();
    expect(sw.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("link", { name: "Open library" }));
    expect(
      screen.getByRole("heading", { name: "A new StudyMark is ready" }),
    ).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });
});
