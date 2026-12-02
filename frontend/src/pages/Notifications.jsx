import React, { useState } from 'react';
import { api, confirmAction, Empty, fmtDate, Icon, Tabs, toast, toastError, useLoad } from '../components/ui.jsx';

const changedNotifications = () => window.dispatchEvent(new Event('notifications:changed'));

export const timeAgo = (d) => {
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(d);
};

const NOTE_ICON = { connection: 'userPlus', team: 'users', task: 'check', deadline: 'alert', post: 'message', admin: 'shield' };

export function NotificationsPage() {
  const [filter, setFilter] = useState('all');
  const [data, reload, , setData] = useLoad(() => api(`/notifications${filter === 'unread' ? '?unread=1' : ''}`), [filter]);
  const after = () => { reload(); changedNotifications(); };

  const open = async (n) => {
    if (!n.read) {
      setData({ ...data, unread: Math.max(0, data.unread - 1), notifications: data.notifications.map((x) => (x._id === n._id ? { ...x, read: true } : x)) });
      await api(`/notifications/${n._id}/read`, { method: 'POST' }).catch(() => {});
      changedNotifications();
    }
    if (n.link) window.location.hash = n.link.replace(/^#/, '');
  };
  const readAll = async () => { try { await api('/notifications/read-all', { method: 'POST' }); toast('All notifications marked as read'); after(); } catch (e) { toastError(e); } };
  const clearRead = async () => {
    if (!(await confirmAction('Notifications you have already read will be removed from this list.', { title: 'Clear read notifications', confirmLabel: 'Clear' }))) return;
    try { await api('/notifications', { method: 'DELETE' }); toast('Read notifications cleared'); after(); } catch (e) { toastError(e); }
  };
  const remove = async (n) => { try { await api(`/notifications/${n._id}`, { method: 'DELETE' }); after(); } catch (e) { toastError(e); } };

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Notifications</h1><p className="lead">Task assignments, deadlines, team activity and connection requests.</p></div>
        <div className="btn-row">
          <button className="btn" onClick={readAll} disabled={!data?.unread}>Mark all as read</button>
          <button className="btn ghost" onClick={clearRead} disabled={!data?.notifications.some((n) => n.read)}>Clear read</button>
        </div>
      </header>
      <Tabs tabs={[['all', 'All'], ['unread', `Unread${data?.unread ? ` (${data.unread})` : ''}`]]} value={filter} onChange={setFilter} />
      {!data ? <div className="page-loading">Loading…</div> : data.notifications.length ? (
        <ul className="notice-list">
          {data.notifications.map((n) => (
            <li key={n._id} className={`notice ${n.read ? '' : 'unread'} type-${n.type}`}>
              <button className="notice-main" onClick={() => open(n)}>
                <span className="notice-icon"><Icon name={NOTE_ICON[n.type] || 'bell'} size={17} /></span>
                <span className="notice-text"><strong>{n.title}</strong><span>{n.message}</span><small className="muted">{timeAgo(n.createdAt)}</small></span>
                {!n.read && <span className="unread-dot" aria-label="Unread" />}
              </button>
              <button className="icon-btn small" onClick={() => remove(n)} aria-label="Remove notification"><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ul>
      ) : <Empty title={filter === 'unread' ? 'You are all caught up' : 'No notifications yet'} text="You will be told here when someone assigns you a task, a deadline is close, your team posts something, or someone wants to get connected." />}
    </div>
  );
}
