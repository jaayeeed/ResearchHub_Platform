import React, { useState } from 'react';
import { api, dayKey, Empty, Field, fmtDate, fmtDeadline, fmtTime, Icon, Modal, toast, toastError, useLoad } from '../components/ui.jsx';

// Calendar and reminder settings shown on the Overview
const LEAD_LABEL = { 1: '1 hour', 3: '3 hours', 6: '6 hours', 12: '12 hours', 24: '1 day', 48: '2 days', 72: '3 days', 168: '1 week' };

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

const mondayOf = (d) => addDays(startOfDay(d), -((new Date(d).getDay() + 6) % 7));

const localKey = (d) => dayKey(d, true);

function calendarRange(view, cursor) {
  if (view === 'day') return { days: [startOfDay(cursor)] };
  if (view === 'week') return { days: [...Array(7)].map((_, i) => addDays(mondayOf(cursor), i)) };
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
  const start = mondayOf(first);
  const count = Math.ceil(((last - start) / 86400000 + 1) / 7) * 7;
  return { days: [...Array(count)].map((_, i) => addDays(start, i)) };
}

const eventClass = (e) => ['cal-event', `kind-${e.kind}`, e.done ? 'is-done' : e.overdue ? 'is-overdue' : 'is-upcoming', ['high', 'urgent'].includes(e.priority) ? 'is-high' : ''].join(' ');

const statusText = (e) => (e.done ? 'Completed' : e.overdue ? 'Overdue' : 'Upcoming');

export function CalendarPanel({ go }) {
  const [view, setView] = useState('month');
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const { days } = calendarRange(view, cursor);
  // one extra day on each side because date-only deadlines are stored in UTC
  const from = addDays(days[0], -1).toISOString(), to = addDays(days.at(-1), 2).toISOString();
  const [data, reload] = useLoad(() => api(`/calendar?from=${from}&to=${to}&tz=${new Date().getTimezoneOffset()}`), [from, to]);
  const [selected, setSelected] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const byDay = {};
  (data?.events || []).forEach((e) => { (byDay[dayKey(e.date, e.hasTime)] ||= []).push(e); });
  const todayKey = localKey(new Date());
  const move = (n) => setCursor((c) => (view === 'month' ? new Date(c.getFullYear(), c.getMonth() + n, 1) : addDays(c, view === 'week' ? 7 * n : n)));
  const title = view === 'month' ? cursor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
    : view === 'week' ? `${fmtDate(days[0])} to ${fmtDate(days[6])}`
      : cursor.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const openDay = (d) => { setCursor(startOfDay(d)); setView('day'); };
  const chip = (e) => (
    <button key={e.id} className={eventClass(e)} onClick={() => setSelected(e)} title={`${e.title} (${statusText(e)})`}>
      {e.hasTime && <span className="cal-time">{fmtTime(e.date)}</span>}<span className="cal-title">{e.title}</span>
    </button>
  );

  return (
    <section className="panel calendar">
      <div className="cal-head">
        <div className="cal-nav">
          <h2><Icon name="calendar" size={18} />{title}</h2>
          <div className="btn-row tight">
            <button className="icon-btn" onClick={() => move(-1)} aria-label="Previous"><Icon name="chevLeft" /></button>
            <button className="btn small" onClick={() => setCursor(startOfDay(new Date()))}>Today</button>
            <button className="icon-btn" onClick={() => move(1)} aria-label="Next"><Icon name="chevRight" /></button>
          </div>
        </div>
        <div className="cal-controls">
          <div className="segmented small" role="tablist" aria-label="Calendar view">
            {[['month', 'Month'], ['week', 'Week'], ['day', 'Day']].map(([k, l]) => (
              <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'active' : ''} onClick={() => setView(k)}>{l}</button>
            ))}
          </div>
          <button className="btn ghost small" onClick={() => setSettingsOpen(true)}><Icon name="bell" size={14} />Reminders{data?.settings ? `: ${LEAD_LABEL[data.settings.leadHours] || ''} before` : ''}</button>
        </div>
      </div>

      <div className="cal-legend" aria-label="Legend">
        <span><i className="dot upcoming" />Upcoming</span><span><i className="dot overdue" />Overdue</span>
        <span><i className="dot done" />Completed</span><span><i className="dot high" />High priority</span><span><i className="dot project" />Project / milestone</span>
      </div>

      {!data ? <div className="page-loading">Loading calendar…</div> : view === 'month' ? (
        <div className="cal-month">
          {WEEKDAYS.map((w) => <div key={w} className="cal-weekday">{w}</div>)}
          {days.map((d) => {
            const k = localKey(d), list = byDay[k] || [];
            return (
              <div key={k} className={`cal-cell ${d.getMonth() !== cursor.getMonth() ? 'other' : ''} ${k === todayKey ? 'today' : ''}`}>
                <button className="cal-date" onClick={() => openDay(d)} aria-label={`Open ${fmtDate(d)}`}>{d.getDate()}</button>
                {list.slice(0, 3).map(chip)}
                {list.length > 3 && <button className="cal-more" onClick={() => openDay(d)}>+{list.length - 3} more</button>}
              </div>
            );
          })}
        </div>
      ) : view === 'week' ? (
        <div className="cal-week">
          {days.map((d) => {
            const k = localKey(d), list = byDay[k] || [];
            return (
              <div key={k} className={`cal-col ${k === todayKey ? 'today' : ''}`}>
                <button className="cal-col-head" onClick={() => openDay(d)}><span>{WEEKDAYS[(d.getDay() + 6) % 7]}</span><strong>{d.getDate()}</strong></button>
                {list.length ? list.map(chip) : <span className="cal-empty">No deadlines</span>}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="cal-day">
          {(byDay[localKey(days[0])] || []).length ? (byDay[localKey(days[0])]).map((e) => (
            <button key={e.id} className={`cal-day-item ${eventClass(e)}`} onClick={() => setSelected(e)}>
              <span className="cal-day-time">{e.hasTime ? fmtTime(e.date) : 'All day'}</span>
              <span className="cal-day-main"><strong>{e.title}</strong><small className="muted">{[e.project, e.team].filter(Boolean).join(', ') || (e.kind === 'task' ? 'No project' : '')}</small></span>
              <span className="cal-day-badges">
                {e.priority && <span className={`badge pr-${e.priority}`}>{e.priority}</span>}
                <span className={`badge ${e.done ? 'ok' : e.overdue ? 'danger' : 'warn'}`}>{statusText(e)}</span>
              </span>
            </button>
          )) : <Empty title="Nothing due on this day" text="Task deadlines, project target dates and milestones appear here automatically." />}
        </div>
      )}

      {selected && <EventDetail event={selected} onClose={() => setSelected(null)} go={go} />}
      {settingsOpen && <ReminderSettings onClose={() => setSettingsOpen(false)} onSaved={() => { setSettingsOpen(false); reload(); }} />}
    </section>
  );
}

function EventDetail({ event: e, onClose, go }) {
  const kind = { task: 'Task deadline', project: 'Project deadline', milestone: 'Project milestone' }[e.kind];
  return (
    <Modal title={kind} onClose={onClose}>
      <h3 className="event-title">{e.title.replace(/^(Project deadline|Milestone): /, '')}</h3>
      <dl className="kv event-kv">
        <dt>Deadline</dt><dd>{fmtDeadline(e.date, e.hasTime)}</dd>
        <dt>Project</dt><dd>{e.project || '—'}</dd>
        {e.team && <><dt>Team</dt><dd>{e.team}</dd></>}
        <dt>Priority</dt><dd>{e.priority ? <span className={`badge pr-${e.priority}`}>{e.priority}</span> : '—'}</dd>
        <dt>Status</dt><dd><span className={`badge ${e.done ? 'ok' : e.overdue ? 'danger' : 'warn'}`}>{statusText(e)}</span>{e.status && !e.done && <small className="muted"> ({e.status.replace('-', ' ')})</small>}</dd>
      </dl>
      <div className="btn-row end">
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn primary" onClick={() => { onClose(); window.location.hash = e.link.replace(/^#/, ''); }}>{e.kind === 'task' ? 'Open tasks' : 'Open project'}</button>
      </div>
    </Modal>
  );
}

function ReminderSettings({ onClose, onSaved }) {
  const [s, , , setS] = useLoad(() => api('/reminder-settings'));
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/reminder-settings', { method: 'PUT', body: { leadHours: Number(s.leadHours), overdue: s.overdue, projects: s.projects, tzOffset: new Date().getTimezoneOffset() } });
      toast('Reminder settings saved');
      window.dispatchEvent(new Event('notifications:changed'));
      onSaved();
    } catch (err) { toastError(err); } finally { setBusy(false); }
  };
  return (
    <Modal title="Deadline reminders" onClose={onClose}>
      {!s ? <div className="page-loading">Loading…</div> : (
        <form onSubmit={save}>
          <p className="muted">Reminders appear under Notifications. Each reminder is sent once.</p>
          <Field label="Remind me before a deadline">
            <select value={s.leadHours} onChange={(e) => setS({ ...s, leadHours: e.target.value })}>
              {s.options.map((h) => <option key={h} value={h}>{LEAD_LABEL[h]} before</option>)}
            </select>
          </Field>
          <label className="switch-row"><input type="checkbox" checked={!!s.overdue} onChange={(e) => setS({ ...s, overdue: e.target.checked })} /><span>Tell me when something becomes overdue</span></label>
          <label className="switch-row"><input type="checkbox" checked={!!s.projects} onChange={(e) => setS({ ...s, projects: e.target.checked })} /><span>Include project deadlines and milestones</span></label>
          <div className="btn-row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
        </form>
      )}
    </Modal>
  );
}
