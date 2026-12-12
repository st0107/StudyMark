import { useLayoutEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  BookOpen,
  ChevronRight,
  Highlighter,
  Library,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Sprout,
  X,
} from "lucide-react";
import { Logo } from "../../shared/ui/Logo";
import { useAuth } from "../../features/auth/AuthProvider";
import { isMockApi } from "../../shared/api";
import { OfflineSyncStatus } from "../../features/pwa/OfflineSyncStatus";
import {
  PwaConnectionStatus,
  PwaInstallButton,
} from "../../features/pwa/PwaControls";

export function AppShell() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [menuLocation, setMenuLocation] = useState<typeof location | null>(null);
  const mobileOpen = menuLocation === location;
  const [error, setError] = useState("");
  const sidebarRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const openedOnPath = useRef<string | null>(null);
  useLayoutEffect(() => {
    const viewport = window.matchMedia("(min-width: 801px)");
    if (!mobileOpen) {
      if (openedOnPath.current === location.pathname) {
        // Dismissal stays on this page. Navigation instead focuses the new heading.
        const target = viewport.matches
          ? sidebarRef.current?.querySelector<HTMLElement>("a[aria-current='page']")
          : menuRef.current;
        target?.focus();
      }
      openedOnPath.current = null;
      if (menuLocation) setMenuLocation(null);
      return;
    }
    openedOnPath.current = location.pathname;
    sidebarRef.current
      ?.querySelector<HTMLButtonElement>(".mobile-close")
      ?.focus();
    const closeOnDesktop = () => {
      if (viewport.matches) setMenuLocation(null);
    };
    viewport.addEventListener("change", closeOnDesktop);
    return () => viewport.removeEventListener("change", closeOnDesktop);
  }, [location.pathname, menuLocation, mobileOpen]);
  const name = location.pathname.startsWith("/my-pdfs")
    ? "My PDFs"
    : location.pathname.startsWith("/highlights")
      ? "My highlights"
      : location.pathname.startsWith("/admin")
        ? "Manage materials"
        : location.pathname.startsWith("/settings")
          ? "Settings"
          : "Shared library";
  const initials = user?.displayName
    .split(" ")
    .map((v) => v[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      {mobileOpen && (
        <button
          className="sidebar-backdrop"
          onClick={() => setMenuLocation(null)}
          aria-label="Close navigation"
          tabIndex={-1}
        />
      )}
      <aside
        id="workspace-navigation"
        ref={sidebarRef}
        className={`app-sidebar ${mobileOpen ? "is-open" : ""}`}
        onKeyDown={(event) => {
          if (!mobileOpen) return;
          if (event.key === "Escape") {
            setMenuLocation(null);
            return;
          }
          if (event.key !== "Tab") return;
          const controls = sidebarRef.current?.querySelectorAll<HTMLElement>(
            "a[href], button:not(:disabled)",
          );
          if (!controls?.length) return;
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <div className="sidebar-brand">
          <Logo />
          <button
            className="btn-icon mobile-close"
            aria-label="Close navigation"
            onClick={() => setMenuLocation(null)}
          >
            <X size={20} />
          </button>
        </div>
        <div className="sidebar-section-label">YOUR STUDY SPACE</div>
        <nav aria-label="Main navigation">
          <NavLink to="/library">
            <Library size={19} />
            <span>Shared library</span>
          </NavLink>
          <NavLink to="/my-pdfs">
            <BookOpen size={19} />
            <span>My PDFs</span>
          </NavLink>
          <NavLink to="/highlights">
            <Highlighter size={19} />
            <span>My highlights</span>
          </NavLink>
          {user?.role === "ADMIN" && (
            <NavLink to="/admin">
              <ShieldCheck size={19} />
              <span>Manage materials</span>
            </NavLink>
          )}
        </nav>
        <div className="sidebar-spacer" />
        <div className="study-tip">
          <span className="tip-icon">
            <Sprout size={22} />
          </span>
          <h3>Small steps. Big ideas.</h3>
          <p>A few focused pages today can make all the difference.</p>
          <span className="tip-caption">KEEP YOUR CURIOSITY CLOSE</span>
        </div>
        <nav
          className="secondary-nav"
          aria-label="Account navigation"
        >
          <NavLink to="/settings">
            <Settings size={18} />
            <span>Settings</span>
          </NavLink>
        </nav>
        <div className="sidebar-profile">
          <span className="avatar">{initials}</span>
          <div>
            <strong>{user?.displayName}</strong>
            <span>
              {user?.role === "ADMIN" ? "Administrator" : "Student account"}
            </span>
          </div>
          <button
            className="btn-icon"
            aria-label="Sign out"
            title="Sign out"
            onClick={async () => {
              try {
                await logout();
              } catch {
                setError("Could not sign out. Please retry.");
              }
            }}
          >
            <LogOut size={17} />
          </button>
        </div>
        {error && (
          <p role="alert" className="alert alert-error">
            {error}
          </p>
        )}
      </aside>
      <div className="app-main" inert={mobileOpen}>
        <header className="app-header">
          <div className="breadcrumb">
            <button
              ref={menuRef}
              className="btn-icon menu-toggle"
              onClick={() => setMenuLocation(location)}
              aria-label="Open navigation"
              aria-controls="workspace-navigation"
              aria-expanded={mobileOpen}
            >
              <Menu size={21} />
            </button>
            <span className="breadcrumb-root">Workspace</span>
            <ChevronRight size={13} />
            <strong>{name}</strong>
          </div>
          <div className="header-right">
            <PwaConnectionStatus />
            <PwaInstallButton />
            {isMockApi && (
              <span className="demo-badge">
                <span />
                LOCAL DEMO
              </span>
            )}
            <span className="header-divider" />
            <span className="avatar avatar-small">{initials}</span>
          </div>
        </header>
        <main id="main-content" className="main-content" tabIndex={-1}>
          {!isMockApi && <OfflineSyncStatus />}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
