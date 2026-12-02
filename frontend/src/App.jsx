import React, { useState, useEffect, useRef } from 'react';
import { api, Avatar, confirmAction, DialogHost, Empty, Icon, Logo, roleLabel, ThemeButton, toast, Toasts, trackNavigation, useTheme } from './components/ui.jsx';
import AuthPage, { ResetPasswordPage } from './pages/Accounts.jsx';
import AdminPage from './pages/Administration.jsx';
import { CalendarPanel } from './pages/Calendar.jsx';
import { ConnectionsPage } from './pages/Connections.jsx';
import { DiscoverPage } from './pages/Discovery.jsx';
import { FilesPage } from './pages/Files.jsx';
import LabNotebookPage from './pages/LabNotebook.jsx';
import { MessagesPage, useChatUnread } from './pages/Messages.jsx';
import { NotificationsPage } from './pages/Notifications.jsx';
import Overview, { clearWelcome, markWelcome } from './pages/Overview.jsx';
import { PapersPage } from './pages/Papers.jsx';
import { ProfilePage } from './pages/Profile.jsx';
import { PublicationsPage } from './pages/Publications.jsx';
import { ProgressPage } from './pages/ResearchProgress.jsx';
import { SettingsPage } from './pages/Settings.jsx';
import { FeedbackPage } from './pages/Support.jsx';
import { TasksPage } from './pages/Tasks.jsx';
import { TeamsPage, TeamWorkspace } from './pages/Teams.jsx';

// Sidebar groups
const NAV = [
  [['dashboard', 'Overview', 'home'], ['profile', 'My profile', 'user'], ['discover', 'Find collaborators', 'search'], ['connections', 'My connections', 'userCheck'], ['messages', 'Messages', 'message']],
  [['progress', 'Research progress', 'chart'], ['papers', 'Papers & literature', 'book'], ['tasks', 'Tasks', 'check'], ['files', 'Files', 'folder']],
  [['publications', 'Publications', 'award'], ['teams', 'Research teams', 'users'], ['notifications', 'Notifications', 'bell']],
  [['notebook', 'Lab Notebook', 'flask']],
  [['feedback', 'Report & feedback', 'flag'], ['settings', 'Settings', 'settings']],
];

// Page transition: quick fade-out, then fade and slide in. Instant when reduced motion is preferred.
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function PageTransition({ routeKey, children }) {
  const [shownKey, setShownKey] = useState(routeKey);
  const last = useRef(children);
  if (routeKey === shownKey) last.current = children;
  useEffect(() => {
    if (routeKey === shownKey) return undefined;
    const t = setTimeout(() => { setShownKey(routeKey); window.scrollTo({ top: 0 }); }, reducedMotion() ? 0 : 110);
    return () => clearTimeout(t);
  }, [routeKey, shownKey]);
  const leaving = routeKey !== shownKey;
  return <div key={shownKey} className={`page-transition ${leaving ? 'leaving' : 'entering'}`}>{leaving ? last.current : children}</div>;
}

// sub-pages of the same feature switch without the transition
const transitionKey = (route) => route.split('/')[0];

// Unread notification count, polled every 30 s and refreshed on notifications:changed
function useUnreadCount(user) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!user) return undefined;
    const load = () => api('/notifications/unread-count').then((r) => setUnread(r.unread)).catch(() => {});
    load();
    const timer = setInterval(load, 30000);
    window.addEventListener('notifications:changed', load);
    return () => { clearInterval(timer); window.removeEventListener('notifications:changed', load); };
  }, [user]);
  return unread;
}

const useHashRoute = () => {
  const read = () => window.location.hash.replace('#/', '') || 'dashboard';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [route, (r) => (window.location.hash = `/${r}`)];
};

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(!!localStorage.getItem('token'));
  const [route, go] = useHashRoute();
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, toggleTheme, setThemePref, themePref] = useTheme();
  const unread = useUnreadCount(user);
  const chatUnread = useChatUnread(user);
  useEffect(() => trackNavigation(), []);
  // theme is stored on the account so it follows the user across browsers
  const applyUser = (u) => { setUser(u); if (u?.theme) setThemePref(u.theme); };
  useEffect(() => {
    if (!user || !themePref || themePref === user.theme) return;
    api('/auth/preferences', { method: 'PUT', body: { theme: themePref } }).then((u) => setUser((cur) => (cur ? { ...cur, theme: u.theme } : cur))).catch(() => {});
  }, [themePref, user?._id, user?.theme]);

  useEffect(() => {
    if (localStorage.getItem('token')) api('/auth/me').then(applyUser).catch(() => localStorage.removeItem('token')).finally(() => setChecking(false));
    const out = () => { clearWelcome(); setUser(null); };
    window.addEventListener('auth:logout', out);
    return () => window.removeEventListener('auth:logout', out);
  }, []);
  useEffect(() => setMenuOpen(false), [route]);

  // Only called after a successful sign-in or registration; sets the one-time welcome popup
  const signIn = (token, u, { fresh = false } = {}) => {
    localStorage.setItem('token', token);
    if (u.role !== 'admin') markWelcome(fresh);
    applyUser(u);
    go(u.role === 'admin' ? 'admin' : 'dashboard');
  };
  const signOut = () => {
    clearWelcome();
    localStorage.removeItem('token');
    setUser(null);
    window.location.hash = '/';
  };
  const askSignOut = async () => {
    if (await confirmAction('You will need your email and password to sign in again.', { title: 'Log out of Research Hub?', confirmLabel: 'Log out', icon: 'logout' })) {
      signOut();
      toast('You have been logged out');
    }
  };

  if (checking) return <div className="boot">Loading…</div>;
  // the reset link must work whether or not someone is signed in
  if (route.startsWith('reset-password')) return (<><ResetPasswordPage theme={theme} toggleTheme={toggleTheme} /><Toasts /><DialogHost /></>);
  if (!user) return (<><AuthPage onSignedIn={signIn} theme={theme} toggleTheme={toggleTheme} /><Toasts /><DialogHost /></>);

  const pages = {
    dashboard: <Overview user={user} unread={unread} calendar={<CalendarPanel go={go} />} />,
    profile: <ProfilePage user={user} setUser={setUser} onDeleted={signOut} />,
    discover: <DiscoverPage me={user} />,
    progress: <ProgressPage />,
    papers: <PapersPage />,
    tasks: <TasksPage />,
    files: <FilesPage />,
    connections: <ConnectionsPage />,
    publications: <PublicationsPage />,
    teams: <TeamsPage go={go} />,
    notifications: <NotificationsPage />,
    admin: user.role === 'admin' ? <AdminPage me={user} /> : null,
  };
  // routes with a sub-path: teams/<id>, settings/<section>, messages/<id>, feedback/<id|new>, admin/reports, notebook/<id>/<tab>, progress/<id>
  const [base, sub, sub2] = route.split('/');
  const teamId = base === 'teams' ? sub : null;
  let page = pages[route];
  if (teamId) page = <TeamWorkspace key={teamId} id={teamId} me={user} go={go} />;
  else if (base === 'settings') page = <SettingsPage user={user} setUser={setUser} section={sub} theme={theme} themePref={themePref} setThemePref={setThemePref} onSignOut={askSignOut} onDeleted={signOut} />;
  else if (base === 'messages') page = <MessagesPage conversationId={sub} me={user} />;
  else if (base === 'feedback') page = <FeedbackPage sub={sub} go={go} />;
  else if (base === 'notebook') page = <LabNotebookPage sub={sub} tab={sub2} me={user} />;
  else if (base === 'progress' && sub) page = <ProgressPage key={sub} openProject={sub} />;
  else if (base === 'admin') page = user.role === 'admin' ? <AdminPage me={user} initialTab={sub} key={sub || 'admin'} /> : null;
  const isActive = (key) => base === key;

  return (
    <div className={`shell ${menuOpen ? 'menu-open' : ''}`}>
      <aside className="sidebar">
        <div className="brand"><Logo onDark size={34} /></div>
        <nav>
          {user.role === 'admin' && (
            <a href="#/admin" className={`admin-link ${route === 'admin' ? 'active' : ''}`}><Icon name="shield" />Admin console</a>
          )}
          {NAV.map((items, i) => (
            <div key={i} className="nav-group">
              {items.map(([key, label, icon]) => (
                <a key={key} href={`#/${key}`} className={isActive(key) ? 'active' : ''}>
                  <Icon name={icon} />{label}
                  {key === 'notifications' && unread > 0 && <span className="nav-count" aria-label={`${unread} unread`}>{unread > 99 ? '99+' : unread}</span>}
                  {key === 'messages' && chatUnread > 0 && <span className="nav-count" aria-label={`${chatUnread} unread messages`}>{chatUnread > 99 ? '99+' : chatUnread}</span>}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-user">
          <a href="#/settings/account" className="sidebar-me" title="Settings">
            <Avatar user={user} size={36} />
            <div><strong>{user.name}</strong><small>{roleLabel[user.role]}</small></div>
          </a>
          <ThemeButton theme={theme} onToggle={toggleTheme} />
          <button className="icon-btn" onClick={askSignOut} title="Log out" aria-label="Log out"><Icon name="logout" /></button>
        </div>
      </aside>
      <div className="scrim" onClick={() => setMenuOpen(false)} />
      <main className="main">
        <div className="mobile-bar">
          <button className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Icon name="menu" /></button>
          <Logo size={28} />
          <a className="icon-btn bell" href="#/notifications" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
            <Icon name="bell" />{unread > 0 && <span className="dot" />}
          </a>
          <ThemeButton theme={theme} onToggle={toggleTheme} />
        </div>
        <PageTransition routeKey={transitionKey(route)}>
          {page || <Empty title="Page not found" text="This address does not exist, or you do not have access to it." action={<a className="btn" href="#/dashboard">Go to overview</a>} />}
        </PageTransition>
      </main>
      <Toasts />
      <DialogHost />
    </div>
  );
}
