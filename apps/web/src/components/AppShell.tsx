import {
  Bug,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Plug,
  Settings,
  Shield,
  Sun,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { Wordmark } from "@reprodrop/ui";
import { useSession, useSignOut, useSwitchOrganization } from "../lib/session";
import { useTheme, type ThemePreference } from "../lib/theme";
import { useToast } from "./Toast";

const NAV: Array<{ to: string; label: string; icon: ReactNode; end?: boolean }> = [
  { to: "/dashboard", label: "Dashboard", icon: <LayoutDashboard aria-hidden="true" /> },
  { to: "/reports", label: "Reports", icon: <Bug aria-hidden="true" /> },
  { to: "/integrations", label: "Integrations", icon: <Plug aria-hidden="true" /> },
  { to: "/settings", label: "Settings", icon: <Settings aria-hidden="true" />, end: true },
  { to: "/settings/privacy", label: "Privacy", icon: <Shield aria-hidden="true" /> },
];

const THEMES: Array<{ value: ThemePreference; label: string; icon: ReactNode }> = [
  { value: "system", label: "Match system", icon: <Monitor aria-hidden="true" /> },
  { value: "light", label: "Light", icon: <Sun aria-hidden="true" /> },
  { value: "dark", label: "Dark", icon: <Moon aria-hidden="true" /> },
];

export function AppShell() {
  const me = useSession();
  const signOut = useSignOut();
  const switchOrg = useSwitchOrganization();
  const toast = useToast();
  const [theme, setTheme] = useTheme();
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();

  useEffect(() => setNavOpen(false), [location.pathname]);

  return (
    <div className="shell" data-nav-open={navOpen || undefined}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="shell__topbar">
        <Wordmark />
        <button
          type="button"
          className="rd-btn rd-btn--ghost rd-btn--icon"
          aria-expanded={navOpen}
          aria-controls="sidebar"
          onClick={() => setNavOpen((v) => !v)}
          aria-label={navOpen ? "Close navigation" : "Open navigation"}
        >
          {navOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        </button>
      </header>

      <aside className="shell__sidebar" id="sidebar">
        <div className="sidebar__brand">
          <Wordmark />
        </div>

        <div className="sidebar__org">
          <label className="sidebar__label" htmlFor="org-switcher">
            Organization
          </label>
          {me.memberships.length > 1 ? (
            <select
              id="org-switcher"
              className="rd-select sidebar__org-select"
              value={me.organization?.id}
              disabled={switchOrg.isPending}
              onChange={(e) =>
                switchOrg.mutate(e.target.value, {
                  onError: (err) => toast.error(err.message),
                })
              }
            >
              {me.memberships.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : (
            <p className="sidebar__org-name" id="org-switcher">
              {me.organization?.name}
            </p>
          )}
        </div>

        <nav aria-label="Main" className="sidebar__nav">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className="sidebar__link">
              {item.icon}
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar__footer">
          <div className="rd-segmented" role="group" aria-label="Theme">
            {THEMES.map((t) => (
              <button
                key={t.value}
                type="button"
                aria-pressed={theme === t.value}
                title={t.label}
                aria-label={t.label}
                onClick={() => setTheme(t.value)}
              >
                {t.icon}
              </button>
            ))}
          </div>
          <div className="sidebar__user">
            <div className="sidebar__user-text">
              <span className="sidebar__user-name">{me.user.name}</span>
              <span className="sidebar__user-email">{me.user.email}</span>
            </div>
            <button
              type="button"
              className="rd-btn rd-btn--ghost rd-btn--icon rd-btn--sm"
              onClick={() => signOut.mutate()}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>
      <div className="shell__scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />

      <main className="shell__main" id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  breadcrumb,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  breadcrumb?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header__text">
        {breadcrumb ? <div className="page-header__crumb">{breadcrumb}</div> : null}
        <h1 className="page-header__title">{title}</h1>
        {description ? <p className="page-header__desc">{description}</p> : null}
      </div>
      {actions ? <div className="page-header__actions">{actions}</div> : null}
    </header>
  );
}
