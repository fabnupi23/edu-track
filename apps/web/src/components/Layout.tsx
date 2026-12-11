import { type ReactNode, useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router";
import { useSettings } from "../api/queries";
import { useAuth, useMe } from "../auth/useAuth";
import { roleLabel } from "../lib/format";
import { applyTheme, readTheme, type Theme, THEME_KEY } from "../lib/theme";

export function Layout({ children }: { children: ReactNode }) {
  const me = useMe();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const settings = useSettings();
  const [theme, setTheme] = useState<Theme>(readTheme);

  useEffect(() => {
    applyTheme(theme);
    if (theme === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  const links: { to: string; label: string }[] = [{ to: "/", label: "Dashboard" }];
  if (me.role === "STUDENT") {
    links.push(
      { to: "/courses", label: "My courses" },
      { to: "/report-card", label: "Report card" },
    );
  } else if (me.role === "TEACHER") {
    links.push({ to: "/courses", label: "My courses" });
  } else {
    links.push(
      { to: "/courses", label: "Courses" },
      { to: "/admin/users", label: "People" },
      { to: "/admin/terms", label: "Terms" },
      { to: "/admin/subjects", label: "Subjects" },
      { to: "/admin/settings", label: "Settings" },
    );
  }

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <NavLink to="/" className="brand">
          <img src="/favicon.svg" alt="" width={28} height={28} />
          <span>{settings.data?.institutionName ?? "EduTrack"}</span>
        </NavLink>
        <nav aria-label="Main">
          <ul className="nav">
            {links.map((link) => (
              <li key={link.to}>
                <NavLink to={link.to} end={link.to === "/"} className="nav-link">
                  {link.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="user-menu">
          <label className="theme-select">
            <span className="visually-hidden">Theme</span>
            <select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
              <option value="system">System theme</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <NavLink to="/account" className="user-name">
            {me.name}
            <span className="user-role">{roleLabel[me.role]}</span>
          </NavLink>
          <button
            type="button"
            className="button ghost"
            onClick={() => {
              void logout().then(() => navigate("/login"));
            }}
          >
            Sign out
          </button>
        </div>
      </header>
      <main id="main" className="main">
        {children}
      </main>
    </div>
  );
}
