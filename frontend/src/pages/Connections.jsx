import React, { useState } from 'react';
import { api, Avatar, confirmAction, Empty, fmtDate, Icon, roleLabel, Tabs, toast, toastError, useLoad } from '../components/ui.jsx';
import { DirectEmailButton, MessageButton } from './Messages.jsx';
import { PersonModal } from './Profile.jsx';

export function ConnectButton({ userId, name, connection, onChange, blocked }) {
  const [busy, setBusy] = useState(false);
  const state = connection?.state || 'none';
  const run = async (call, message) => {
    setBusy(true);
    try {
      const next = await call();
      onChange?.(next);
      if (message) toast(message);
      window.dispatchEvent(new Event('notifications:changed'));
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const send = () => run(() => api('/connections', { method: 'POST', body: { userId } }), `Connection request sent to ${name}`);
  const accept = () => run(() => api(`/connections/${connection.id}/accept`, { method: 'POST' }), `You are now connected with ${name}`);
  const remove = async (question, label, message) => {
    if (question && !(await confirmAction(question, { title: label, confirmLabel: label, danger: true }))) return;
    run(() => api(`/connections/${connection.id}`, { method: 'DELETE' }), message);
  };

  if (state === 'self') return null;
  if (state === 'none')
    return (
      <span className="connect-group">
        <span className="badge conn-none">Not Connected</span>
        {blocked
          ? <span className="muted small">{blocked}</span>
          : <button className="btn small primary" disabled={busy} onClick={send}><Icon name="userPlus" size={14} />Get Connected</button>}
      </span>
    );
  if (state === 'sent')
    return (
      <span className="connect-group">
        <span className="badge warn">Request Sent</span>
        <button className="btn small ghost" disabled={busy} onClick={() => remove(null, '', 'Request cancelled')}>Cancel request</button>
      </span>
    );
  if (state === 'received')
    return (
      <span className="connect-group">
        <span className="badge info">Request Received</span>
        <button className="btn small primary" disabled={busy} onClick={accept}><Icon name="userCheck" size={14} />Accept request</button>
        <button className="btn small ghost" disabled={busy} onClick={() => remove(null, '', 'Request declined')}>Decline</button>
      </span>
    );
  return (
    <span className="connect-group">
      <span className="badge ok"><Icon name="userCheck" size={13} /> Connected</span>
      <button className="btn small ghost" disabled={busy} onClick={() => remove(`Remove ${name} from your connections?`, 'Remove connection', 'Connection removed')}>Remove</button>
    </span>
  );
}

export function ConnectionsPage() {
  const [tab, setTab] = useState('connected');
  const [data, reload] = useLoad(() => api('/connections'));
  const [person, setPerson] = useState(null);

  const act = async (call, message) => {
    try { await call(); toast(message); reload(); window.dispatchEvent(new Event('notifications:changed')); } catch (e) { toastError(e); }
  };
  const remove = async (c, label) => {
    if (label === 'remove' && !(await confirmAction(`Remove ${c.user.name} from your connections?`, { title: 'Remove connection', confirmLabel: 'Remove', danger: true }))) return;
    act(() => api(`/connections/${c.id}`, { method: 'DELETE' }), label === 'remove' ? 'Connection removed' : label === 'decline' ? 'Request declined' : 'Request cancelled');
  };

  const list = data?.[tab] || [];
  const empty = {
    connected: ['No connections yet', 'Open a member\'s profile from Find collaborators and choose Get Connected.'],
    received: ['No requests waiting', 'When someone wants to get connected with you, their request appears here.'],
    sent: ['No pending requests', 'Requests you send stay here until the other person replies.'],
  }[tab];

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>My connections</h1><p className="lead">People you are connected with, and connection requests waiting for a reply.</p></div>
      </header>
      <Tabs
        tabs={[['connected', `Connections${data ? ` (${data.connected.length})` : ''}`], ['received', `Requests received${data?.received.length ? ` (${data.received.length})` : ''}`], ['sent', 'Requests sent']]}
        value={tab}
        onChange={setTab}
      />
      {!data ? <div className="page-loading">Loading…</div> : list.length ? (
        <div className="card-grid">
          {list.map((c) => (
            <article key={c.id} className="person-card static">
              <button className="person-top link-reset" onClick={() => setPerson(c.user._id)}>
                <Avatar user={c.user} size={48} />
                <div className="person-name"><strong>{c.user.name}</strong><small>{roleLabel[c.user.role]}{c.user.institution ? `, ${c.user.institution}` : ''}</small></div>
              </button>
              {c.user.headline && <p className="person-headline">{c.user.headline}</p>}
              <p className="muted small">{tab === 'connected' ? `Connected ${fmtDate(c.since)}` : `Requested ${fmtDate(c.since)}`}</p>
              <div className="btn-row tight start">
                {tab === 'connected' && <><MessageButton userId={c.user._id} className="btn small primary" /><DirectEmailButton userId={c.user._id} className="btn small" /><button className="btn small ghost" onClick={() => remove(c, 'remove')}>Remove</button></>}
                {tab === 'received' && (
                  <>
                    <button className="btn small primary" onClick={() => act(() => api(`/connections/${c.id}/accept`, { method: 'POST' }), `You are now connected with ${c.user.name}`)}><Icon name="userCheck" size={14} />Accept</button>
                    <button className="btn small ghost" onClick={() => remove(c, 'decline')}>Decline</button>
                  </>
                )}
                {tab === 'sent' && <button className="btn small ghost" onClick={() => remove(c, 'cancel')}>Cancel request</button>}
              </div>
            </article>
          ))}
        </div>
      ) : <Empty title={empty[0]} text={empty[1]} action={tab === 'connected' ? <a className="btn" href="#/discover">Find collaborators</a> : null} />}
      {person && <PersonModal id={person} onClose={() => { setPerson(null); reload(); }} />}
    </div>
  );
}
