import React, { useState, useEffect, useRef } from 'react';
import { api, apiUpload, Avatar, BackButton, confirmAction, downloadAuthed, Empty, extOf, fmtBytes, fmtDate, fmtDateTime, fmtTime, Icon, Modal, roleLabel, toast, toastError, useBlobUrl, useLoad } from '../components/ui.jsx';

export function MessageButton({ userId, className = 'btn small' }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const c = await api('/chat/conversations', { method: 'POST', body: { userId } });
      window.location.hash = `/messages/${c._id}`;
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return <button className={className} onClick={open} disabled={busy}><Icon name="message" size={14} />Message</button>;
}

// Direct Email: opens the user's mail app with the member's address and subject.
// Nothing is sent by the platform.
export const DIRECT_EMAIL_SUBJECT = 'Research Hub - Direct Message';

const EMAIL_OK = /^[^\s@<>"(),;:\\]+@[^\s@<>"(),;:\\]+\.[^\s@<>"(),;:\\]+$/;

export function mailtoLink(email, subject = DIRECT_EMAIL_SUBJECT) {
  const at = email.lastIndexOf('@');
  // RFC 6068 encoding so characters like + or & cannot break the link
  return `mailto:${encodeURIComponent(email.slice(0, at))}@${encodeURIComponent(email.slice(at + 1))}?subject=${encodeURIComponent(subject)}`;
}

export function DirectEmailButton({ userId, className = 'btn small' }) {
  const [state, setState] = useState({ status: 'idle' });
  const pending = useRef(null); // shared by hover, focus and click
  const load = () => {
    if (!pending.current) pending.current = fetchEmail();
    return pending.current;
  };
  const fetchEmail = async () => {
    setState({ status: 'loading' });
    try {
      const { email, name } = await api(`/users/${userId}/email`);
      const next = EMAIL_OK.test(email || '') ? { status: 'ready', email, name, href: mailtoLink(email) } : { status: 'unavailable', message: `${name || 'This member'} has no valid email address.` };
      setState(next);
      return next;
    } catch (e) {
      const permanent = e.status === 404 || e.status === 422;
      if (!permanent) pending.current = null; // network error: retry on the next click
      const next = { status: permanent ? 'unavailable' : 'idle', message: permanent ? e.message : `Direct Email is not available right now: ${e.message}` };
      setState(next);
      return next;
    }
  };
  // The address is prefetched on hover or focus so the click itself follows a real mailto: link,
  // which is what browsers and phones require to open the mail app.
  const opened = (email) => toast(`Opening your email app to write to ${email}. Nothing is sent until you press Send there. If no app opens, set a default email app on this device.`);
  const click = async (e) => {
    if (state.status === 'ready') { opened(state.email); return; }
    e.preventDefault();
    const r = await load();
    if (r.status === 'ready') {
      const a = document.createElement('a');
      a.href = r.href;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      opened(r.email);
    } else toast(r.message || 'This member has no email address to contact.', 'warn');
  };
  const unavailable = state.status === 'unavailable';
  return (
    <a className={`${className} ${unavailable ? 'is-disabled' : ''}`} href={state.status === 'ready' ? state.href : '#'} onPointerEnter={load} onFocus={load} onClick={click}
      aria-disabled={unavailable || undefined} title={unavailable ? state.message : state.status === 'ready' ? `Email ${state.email}` : 'Write an email from your own email app'} data-email={state.email || undefined}>
      <Icon name="mail" size={14} />Direct Email
    </a>
  );
}

// Messages
const CHAT_EXTS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'jpg', 'jpeg', 'png', 'webp', 'zip'];

const MAX_FILE = 10 * 1024 * 1024;

const dayLabel = (d) => {
  const x = new Date(d), today = new Date(), y = new Date(Date.now() - 86400000);
  if (x.toDateString() === today.toDateString()) return 'Today';
  if (x.toDateString() === y.toDateString()) return 'Yesterday';
  return fmtDate(d);
};

const shortTime = (d) => (new Date(d).toDateString() === new Date().toDateString() ? fmtTime(d) : new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }));

// Heartbeat every 30 s while the tab is visible; also returns the unread chat count
export function useChatUnread(user) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!user) return undefined;
    const beat = () => document.visibilityState !== 'hidden' && api('/presence/heartbeat', { method: 'POST' }).then((r) => setN(r.count)).catch(() => {});
    const count = () => api('/chat/unread-count').then((r) => setN(r.count)).catch(() => {});
    beat();
    const t = setInterval(beat, 30000);
    const onVisible = () => document.visibilityState === 'visible' && beat();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('chat:changed', count);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('chat:changed', count); };
  }, [user]);
  return n;
}

// null when either person hides their activity status
export const ago = (d) => {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  if (m < 60) return `${Math.max(m, 1)} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  const days = Math.round(m / 1440);
  return days < 7 ? `${days} day${days > 1 ? 's' : ''} ago` : fmtDate(d);
};

export const presenceText = (p) => (!p ? '' : p.active ? 'Active now' : p.lastActiveAt ? `Active ${ago(p.lastActiveAt)}` : 'Offline');

const PresenceDot = ({ presence }) => (presence ? <span className={`presence-dot ${presence.active ? 'on' : ''}`} aria-hidden="true" /> : null);

const AvatarWithPresence = ({ user, presence, size }) => (
  <span className="avatar-presence"><Avatar user={user} size={size} /><PresenceDot presence={presence} /></span>
);

const TICK = 'M2 12.5l4 4 8-9';

export const Ticks = ({ status }) => (
  <span className={`ticks ${status}`} title={{ sent: 'Sent', delivered: 'Delivered', seen: 'Seen' }[status]} aria-label={{ sent: 'Sent', delivered: 'Delivered', seen: 'Seen' }[status]}>
    <svg viewBox="0 0 22 20" width="18" height="14" aria-hidden="true">
      <path d={status === 'sent' ? TICK : 'M1 11.5l4 4 8-9'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {status !== 'sent' && <path d="M9.5 15.5l9-10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  </span>
);

// selected files are kept per conversation until sent
const pendingByConversation = new Map();

async function conversationAction(id, mode, name) {
  const del = mode === 'delete';
  const ok = await confirmAction(
    del
      ? `The conversation with ${name} is removed from your inbox, with its messages and files. ${name} keeps the full conversation. If either of you sends a new message, it appears again with only the new messages.`
      : `All messages and files in this conversation are cleared for you. ${name} still sees them. The conversation stays in your inbox.`,
    { title: del ? 'Delete conversation?' : 'Clear chat?', confirmLabel: del ? 'Delete for me' : 'Clear for me', danger: true, icon: 'trash' },
  );
  if (!ok) return false;
  try {
    await api(`/chat/conversations/${id}?mode=${mode}`, { method: 'DELETE' });
    pendingByConversation.delete(id);
    toast(del ? 'Conversation deleted from your inbox' : 'Chat cleared for you');
    window.dispatchEvent(new Event('chat:changed'));
    return true;
  } catch (e) { toastError(e); return false; }
}

function ConversationMenu({ id, name, onDone, compact }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const run = async (mode) => { setOpen(false); if (await conversationAction(id, mode, name)) onDone?.(mode); };
  return (
    <span className={`menu-wrap ${compact ? 'compact' : ''}`} ref={ref}>
      <button type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Actions for the conversation with ${name}`} title="Conversation actions"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(!open); }}>
        <Icon name="more" size={18} />
      </button>
      {open && (
        <span className="menu" role="menu" onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
          <button role="menuitem" onClick={() => run('clear')}><Icon name="history" size={15} />Clear chat</button>
          <button role="menuitem" className="danger-text" onClick={() => run('delete')}><Icon name="trash" size={15} />Delete conversation</button>
        </span>
      )}
    </span>
  );
}

function MessageMenu({ m, onReply, onUnsend, onDelete }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const esc = (e) => { if (e.key === 'Escape') { setOpen(false); ref.current?.querySelector('button')?.focus(); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    requestAnimationFrame(() => ref.current?.querySelector('[role="menuitem"]')?.focus());
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const copy = async () => {
    setOpen(false);
    try { await navigator.clipboard.writeText(m.text); toast('Message copied'); }
    catch { toast('Copying is blocked by this browser. Select the text and copy it instead.', 'warn'); }
  };
  const run = (fn) => () => { setOpen(false); fn(m); };
  const keys = (e) => {
    const items = [...ref.current.querySelectorAll('[role="menuitem"]')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  };
  return (
    <span className={`msg-menu ${open ? 'open' : ''}`} ref={ref}>
      <button type="button" className="icon-btn tiny" aria-haspopup="menu" aria-expanded={open} aria-label="Message options" title="Message options" onClick={() => setOpen(!open)}><Icon name="more" size={16} /></button>
      {open && (
        <span className="menu" role="menu" onKeyDown={keys}>
          {!m.unsent && <button role="menuitem" onClick={run(onReply)}><Icon name="reply" size={15} />Reply</button>}
          {!m.unsent && m.text && <button role="menuitem" onClick={copy}><Icon name="copy" size={15} />Copy text</button>}
          {m.mine && !m.unsent && <button role="menuitem" className="danger-text" onClick={run(onUnsend)}><Icon name="undo" size={15} />Unsend message</button>}
          <button role="menuitem" onClick={run(onDelete)}><Icon name="trash" size={15} />Delete for me</button>
        </span>
      )}
    </span>
  );
}

const replySnippet = (r, otherName) => {
  if (!r?.available) return { who: '', text: 'Original message is no longer available' };
  const who = r.mine ? 'You' : otherName || 'Them';
  if (r.unsent) return { who, text: 'This message was unsent' };
  return { who, text: r.text || `${r.attachments} attachment${r.attachments === 1 ? '' : 's'}` };
};

export function MessagesPage({ conversationId }) {
  const [list, reload] = useLoad(() => api('/chat/conversations'));
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setInterval(() => document.visibilityState !== 'hidden' && reload(), 8000);
    window.addEventListener('chat:changed', reload);
    window.addEventListener('chat:draft', reload);
    return () => { clearInterval(t); window.removeEventListener('chat:changed', reload); window.removeEventListener('chat:draft', reload); };
  }, [reload]);
  const active = list?.find((c) => c._id === conversationId);
  const shown = (list || []).filter((c) => !q.trim() || c.other.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className={`page chat-page ${conversationId ? 'has-thread' : ''}`}>
      <header className="page-head chat-head-page"><div><h1>Messages</h1><p className="lead">Private conversations with your connections.</p></div></header>
      <div className="chat-layout">
        <aside className="chat-list" aria-label="Conversations">
          {list?.length > 3 && <div className="chat-search"><Icon name="search" size={15} /><input type="search" placeholder="Search conversations" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search conversations" /></div>}
          {!list ? <div className="page-loading">Loading…</div> : list.length ? shown.map((c) => (
            <div key={c._id} className={`chat-item ${c._id === conversationId ? 'active' : ''} ${c.unread ? 'unread' : ''}`}>
              <a href={`#/messages/${c._id}`} className="chat-item-link" aria-current={c._id === conversationId ? 'page' : undefined}>
              <AvatarWithPresence user={c.other} presence={c.presence} size={42} />
              <span className="chat-item-main">
                <span className="chat-item-top"><strong>{c.other.name}</strong><small>{c.lastMessage ? shortTime(c.lastMessageAt) : ''}</small></span>
                <span className="chat-item-last">
                  {c.draft && c._id !== conversationId ? <><em className="draft-label">Draft:</em> {c.draft}</>
                    : c.lastMessage?.unsent ? <em className="unsent-label">{c.lastMessage.mine ? 'You unsent a message' : 'A message was unsent'}</em>
                    : c.lastMessage ? `${c.lastMessage.mine ? 'You: ' : ''}${c.lastMessage.text || `${c.lastMessage.attachments} attachment${c.lastMessage.attachments > 1 ? 's' : ''}`}` : 'No messages yet'}
                </span>
              </span>
              {c.unread > 0 && <span className="nav-count" aria-label={`${c.unread} unread`}>{c.unread}</span>}
              </a>
              <ConversationMenu id={c._id} name={c.other.name} compact onDone={(mode) => { if (mode === 'delete' && c._id === conversationId) window.location.hash = '/messages'; reload(); }} />
            </div>
          )) : <div className="chat-list-empty"><Icon name="message" size={28} /><p>No conversations yet.</p><a className="btn small" href="#/connections">Message a connection</a></div>}
          {list?.length > 0 && !shown.length && <p className="muted small chat-list-note">No conversation matches “{q}”.</p>}
        </aside>
        <section className="chat-thread">
          {conversationId ? (active || list === null ? <Thread key={conversationId} id={conversationId} other={active?.other} presence={active?.presence} onChanged={reload} />
            : list && <Empty title="Conversation not found" text="It may have been deleted from your inbox, or it belongs to someone else." action={<a className="btn" href="#/messages">All messages</a>} />)
            : <div className="chat-empty"><Icon name="message" size={34} /><h3>Select a conversation</h3><p className="muted">Or open My connections and choose Message to start one.</p></div>}
        </section>
      </div>
    </div>
  );
}

function Thread({ id, other, presence: initialPresence, onChanged }) {
  const [msgs, setMsgs] = useState(null);
  const [meta, setMeta] = useState({ canSend: true, hasMore: false, presence: initialPresence || null });
  const [text, setText] = useState('');
  const [draftState, setDraftState] = useState('');
  const [files, setFilesState] = useState(() => pendingByConversation.get(id) || []);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState(null);
  const [replyTo, setReplyTo] = useState(null);
  const listRef = useRef(null);
  const composerRef = useRef(null);
  const serverTime = useRef(null);
  const fileRef = useRef(null);
  const latest = useRef(null);
  const draftTimer = useRef(null);
  const lastSavedDraft = useRef('');
  const draftLoaded = useRef(false);

  const setFiles = (next) => { setFilesState(next); if (next.length) pendingByConversation.set(id, next); else pendingByConversation.delete(id); };
  const nearBottom = () => { const el = listRef.current; return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120; };
  const toBottom = () => requestAnimationFrame(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; });
  const merge = (incoming) => setMsgs((cur) => {
    const seen = new Set((cur || []).map((m) => m._id));
    return [...(cur || []), ...incoming.filter((m) => !seen.has(m._id))];
  });
  const applyReceipts = (receipts = []) => {
    if (!receipts.length) return;
    const by = new Map(receipts.map((r) => [r._id, r]));
    setMsgs((cur) => cur && cur.map((m) => (m.mine && by.has(m._id) && by.get(m._id).status !== m.status ? { ...m, ...by.get(m._id) } : m)));
  };
  // replace unsent messages with the placeholder, including quoted replies
  const applyChanges = (changes = []) => {
    if (!changes.length) return;
    const by = new Map(changes.map((c) => [c._id, c]));
    setMsgs((cur) => cur && cur.map((m) => {
      let next = by.has(m._id) ? { ...m, ...by.get(m._id), replyTo: by.get(m._id).unsent ? undefined : m.replyTo } : m;
      if (next.replyTo && by.get(next.replyTo._id)?.unsent) next = { ...next, replyTo: { ...next.replyTo, unsent: true, text: '', attachments: 0 } };
      return next;
    }));
    setReplyTo((r) => (r && by.get(r._id)?.unsent ? null : r));
  };

  // Draft: restored on open, saved 0.6 s after typing stops and when leaving
  const saveDraft = (value) => {
    if (!draftLoaded.current || value === lastSavedDraft.current) return Promise.resolve();
    setDraftState('saving');
    lastSavedDraft.current = value;
    return api(`/chat/conversations/${id}/draft`, { method: 'PUT', body: { text: value } })
      .then(() => { setDraftState(value.trim() ? 'saved' : ''); window.dispatchEvent(new Event('chat:draft')); })
      .catch(() => setDraftState(''));
  };
  const textRef = useRef('');
  textRef.current = text;
  useEffect(() => {
    api(`/chat/conversations/${id}/draft`).then((d) => {
      lastSavedDraft.current = d.text;
      draftLoaded.current = true;
      if (d.text) { setText(d.text); setDraftState('saved'); }
    }).catch(() => { draftLoaded.current = true; });
    return () => { clearTimeout(draftTimer.current); saveDraft(textRef.current); };
  }, [id]);
  const onType = (value) => {
    setText(value);
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => saveDraft(value), 600);
  };
  const discardDraft = async () => {
    clearTimeout(draftTimer.current);
    setText('');
    setFiles([]);
    lastSavedDraft.current = '';
    setDraftState('');
    try { await api(`/chat/conversations/${id}/draft`, { method: 'DELETE' }); toast('Draft deleted'); onChanged?.(); } catch (e) { toastError(e); }
  };

  useEffect(() => {
    let alive = true;
    api(`/chat/conversations/${id}/messages`).then((r) => {
      if (!alive) return;
      setMsgs(r.messages);
      serverTime.current = r.serverTime;
      setMeta({ canSend: r.canSend, hasMore: r.hasMore, presence: r.presence });
      latest.current = r.messages.at(-1)?.createdAt || new Date(0).toISOString();
      toBottom();
      window.dispatchEvent(new Event('chat:changed'));
    }).catch((e) => { toastError(e); setMsgs([]); });
    // Poll every 3 s while the tab is visible: new messages, receipts and presence
    const t = setInterval(async () => {
      if (document.visibilityState === 'hidden' || !latest.current) return;
      try {
        const since = serverTime.current ? `&changesSince=${encodeURIComponent(serverTime.current)}` : '';
        const r = await api(`/chat/conversations/${id}/messages?after=${encodeURIComponent(latest.current)}${since}`);
        serverTime.current = r.serverTime;
        setMeta((m) => ({ ...m, canSend: r.canSend, presence: r.presence }));
        applyReceipts(r.receipts);
        applyChanges(r.changes);
        if (r.changes?.length) onChanged?.();
        if (r.messages.length) {
          const stick = nearBottom();
          merge(r.messages);
          latest.current = r.messages.at(-1).createdAt;
          if (stick) toBottom();
          onChanged?.();
          window.dispatchEvent(new Event('chat:changed'));
        }
      } catch { /* try again next time */ }
    }, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [id]);

  const loadEarlier = async () => {
    const el = listRef.current, before = el.scrollHeight;
    const r = await api(`/chat/conversations/${id}/messages?before=${encodeURIComponent(msgs[0].createdAt)}`);
    setMsgs((cur) => [...r.messages, ...cur]);
    setMeta((m) => ({ ...m, hasMore: r.hasMore }));
    requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - before; });
  };

  const pick = (list) => {
    const chosen = [...files];
    const problems = [];
    for (const f of list) {
      if (!CHAT_EXTS.includes(extOf(f.name))) problems.push(`${f.name}: this file type cannot be sent`);
      else if (f.size > MAX_FILE) problems.push(`${f.name}: larger than 10 MB`);
      else if (chosen.length >= 5) problems.push(`${f.name}: up to 5 files per message`);
      else chosen.push(f);
    }
    setFiles(chosen);
    setError(problems.join('. '));
    if (problems.length) toast(problems[0], 'warn');
  };

  const send = async (e) => {
    e?.preventDefault();
    if (progress !== null) return;
    if (!text.trim() && !files.length) return;
    const form = new FormData();
    form.append('text', text.trim());
    if (replyTo) form.append('replyTo', replyTo._id);
    files.forEach((f) => form.append('files', f));
    setProgress(files.length ? 0 : null);
    setError('');
    clearTimeout(draftTimer.current);
    try {
      const m = await apiUpload(`/chat/conversations/${id}/messages`, form, { onProgress: files.length ? setProgress : undefined });
      merge([m]);
      latest.current = m.createdAt;
      setText('');
      lastSavedDraft.current = ''; // the server deletes the draft once the message is stored
      setDraftState('');
      setFiles([]);
      setReplyTo(null);
      toBottom();
      onChanged?.();
    } catch (err) {
      setError(err.message); // keep the text and files so nothing is lost
      toastError(err);
    } finally { setProgress(null); }
  };

  const startReply = (m) => { setReplyTo(m); requestAnimationFrame(() => composerRef.current?.focus()); };
  const unsend = async (m) => {
    const ok = await confirmAction(`The message is removed for you and ${other?.name || 'the other person'}${m.attachments?.length ? `, together with its ${m.attachments.length} attachment${m.attachments.length > 1 ? 's' : ''}` : ''}. Both of you will see "This message was unsent". This cannot be undone.`,
      { title: 'Unsend this message?', confirmLabel: 'Unsend', danger: true, icon: 'undo' });
    if (!ok) return;
    try {
      const x = await api(`/chat/conversations/${id}/messages/${m._id}/unsend`, { method: 'POST' });
      applyChanges([x]);
      toast('Message unsent');
      onChanged?.();
    } catch (e) { toastError(e); }
  };
  const deleteForMe = async (m) => {
    const ok = await confirmAction(`The message is removed only from your view. ${other?.name || 'The other person'} still sees it${m.unsent ? ' as unsent' : ''}.`,
      { title: 'Delete for you?', confirmLabel: 'Delete for me', danger: true, icon: 'trash' });
    if (!ok) return;
    try {
      await api(`/chat/conversations/${id}/messages/${m._id}`, { method: 'DELETE' });
      setMsgs((cur) => cur.filter((x) => x._id !== m._id).map((x) => (x.replyTo?._id === m._id ? { ...x, replyTo: { _id: m._id, available: false } } : x)));
      if (replyTo?._id === m._id) setReplyTo(null);
      toast('Message deleted for you');
      onChanged?.();
    } catch (e) { toastError(e); }
  };
  const jumpTo = (mid) => {
    const el = document.getElementById(`msg-${mid}`);
    if (!el) return toast('That message is not loaded. Use "Load earlier messages" to find it.', 'warn');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1200);
  };

  const presence = meta.presence;
  const lastMine = [...(msgs || [])].reverse().find((m) => m.mine);
  let lastDay = '';
  return (
    <>
      <div className="thread-head">
        <BackButton fallback="messages" label="" onClick={() => { window.location.hash = '/messages'; }} />
        {other && <AvatarWithPresence user={other} presence={presence} size={38} />}
        <div className="thread-who">
          <strong>{other?.name || 'Conversation'}</strong>
          <small className={presence?.active ? 'online' : ''}>{presenceText(presence) || [roleLabel[other?.role], other?.headline].filter(Boolean).join(', ')}</small>
        </div>
        {other && <ConversationMenu id={id} name={other.name} onDone={(mode) => { if (mode === 'delete') window.location.hash = '/messages'; else { setMsgs([]); onChanged?.(); } }} />}
      </div>
      <div className="thread-body" ref={listRef} aria-live="polite">
        {msgs === null ? <div className="page-loading">Loading messages…</div> : !msgs.length ? (
          <div className="chat-empty small"><Icon name="message" size={28} /><p>No messages yet. Say hello{other ? ` to ${other.name.split(' ')[0]}` : ''}.</p></div>
        ) : (
          <>
            {meta.hasMore && <button className="btn ghost small load-earlier" onClick={loadEarlier}>Load earlier messages</button>}
            {msgs.map((m) => {
              const day = dayLabel(m.createdAt);
              const sep = day !== lastDay;
              lastDay = day;
              return (
                <React.Fragment key={m._id}>
                  {sep && <div className="day-sep"><span>{day}</span></div>}
                  <div className={`bubble-row ${m.mine ? 'mine' : 'theirs'}`} id={`msg-${m._id}`}>
                    <MessageMenu m={m} onReply={startReply} onUnsend={unsend} onDelete={deleteForMe} />
                    <div className={`bubble ${m.unsent ? 'unsent' : ''}`}>
                      {m.unsent && <p className="unsent-text"><Icon name="undo" size={14} />This message was unsent</p>}
                      {m.replyTo && (() => { const r = replySnippet(m.replyTo, other?.name); return (
                        <button type="button" className={`reply-quote ${m.replyTo.available ? '' : 'gone'}`} onClick={() => m.replyTo.available && jumpTo(m.replyTo._id)} aria-label={`Reply to: ${r.text}`}>
                          {r.who && <strong>{r.who}</strong>}<span>{r.text}</span>
                        </button>); })()}
                      {m.attachments?.length > 0 && (
                        <div className="bubble-files">
                          {m.attachments.map((a) => (a.image ? <ChatImage key={a.id} a={a} onOpen={() => setViewing(a)} /> : <FileChip key={a.id} a={a} />))}
                        </div>
                      )}
                      {m.text && <p>{m.text}</p>}
                      <span className="bubble-meta">
                        <time dateTime={m.createdAt} title={fmtDateTime(m.createdAt)}>{fmtTime(m.createdAt)}</time>
                        {m.mine && <Ticks status={m.status || 'sent'} />}
                      </span>
                    </div>
                  </div>
                  {lastMine && m._id === lastMine._id && m.status === 'seen' && <div className="seen">Seen{m.readAt ? ` ${fmtTime(m.readAt)}` : ''}</div>}
                </React.Fragment>
              );
            })}
          </>
        )}
      </div>
      {meta.canSend ? (
        <form className="composer" onSubmit={send} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick([...e.dataTransfer.files]); }}>
          {files.length > 0 && (
            <ul className="pending-files">
              {files.map((f, i) => (
                <li key={`${f.name}${i}`}><Icon name={/^image\//.test(f.type) ? 'image' : 'file'} size={15} /><span>{f.name}</span><small>{fmtBytes(f.size)}</small>
                  <button type="button" className="icon-btn tiny" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button></li>
              ))}
            </ul>
          )}
          {progress !== null && <div className="upload-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${progress}%` }} /><small>Uploading… {progress}%</small></div>}
          {error && <p className="composer-error" role="alert">{error}</p>}
          {replyTo && (() => { const r = replySnippet({ ...replyTo, available: true, attachments: replyTo.attachments?.length || 0 }, other?.name); return (
            <div className="replying-bar"><Icon name="reply" size={15} /><span>Replying to <strong>{r.who}</strong>: {r.text}</span>
              <button type="button" className="icon-btn tiny" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><Icon name="x" size={14} /></button></div>); })()}
          <div className="composer-row">
            <button type="button" className="icon-btn" onClick={() => fileRef.current.click()} aria-label="Attach files" title="Attach files (PDF, Office, TXT, CSV, images, ZIP; up to 10 MB each)"><Icon name="paperclip" /></button>
            <input ref={fileRef} type="file" multiple hidden accept={CHAT_EXTS.map((e) => `.${e}`).join(',')} onChange={(e) => { pick([...e.target.files]); e.target.value = ''; }} />
            <textarea ref={composerRef} rows={1} value={text} maxLength={4000} placeholder={replyTo ? 'Write your reply' : 'Write a message'} aria-label="Message"
              onChange={(e) => onType(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } if (e.key === 'Escape' && replyTo) setReplyTo(null); }} />
            <button className="btn primary" disabled={progress !== null || (!text.trim() && !files.length)}><Icon name="send" size={16} />Send</button>
          </div>
          {(draftState || files.length > 0) && (
            <p className="draft-status" aria-live="polite">
              {draftState === 'saving' ? 'Saving draft…' : draftState === 'saved' ? <><Icon name="check" size={13} />Draft saved. It is only sent when you press Send.</> : 'Files are kept here until you send them.'}
              {(text || files.length > 0) && <button type="button" className="link" onClick={discardDraft}>Delete draft</button>}
            </p>
          )}
        </form>
      ) : (
        <p className="composer-locked"><Icon name="lock" size={15} />You are no longer connected, so this conversation is read-only.</p>
      )}
      {viewing && <ImageViewer a={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

function ChatImage({ a, onOpen }) {
  const [url, failed] = useBlobUrl(`/chat/files/${a.id}?inline=1`);
  return (
    <button type="button" className="chat-image" onClick={onOpen} aria-label={`Open image ${a.name}`}>
      {url ? <img src={url} alt={a.name} /> : <span className="image-loading">{failed ? 'Image unavailable' : 'Loading image…'}</span>}
    </button>
  );
}

function ImageViewer({ a, onClose }) {
  const [url] = useBlobUrl(`/chat/files/${a.id}?inline=1`);
  return (
    <Modal title={a.name} onClose={onClose} wide>
      <div className="image-viewer">{url && <img src={url} alt={a.name} />}</div>
      <div className="btn-row end"><span className="muted small">{fmtBytes(a.size)}</span><button className="btn primary" onClick={() => downloadAuthed(`/chat/files/${a.id}`, a.name)}><Icon name="download" size={16} />Download</button></div>
    </Modal>
  );
}

function FileChip({ a }) {
  return (
    <div className="file-chip">
      <span className={`file-ext ext-${a.ext}`}>{(a.ext || 'file').toUpperCase()}</span>
      <span className="file-chip-main"><strong title={a.name}>{a.name}</strong><small>{a.ext?.toUpperCase()} file, {fmtBytes(a.size)}</small></span>
      <button type="button" className="icon-btn" onClick={() => downloadAuthed(`/chat/files/${a.id}`, a.name)} aria-label={`Download ${a.name}`} title="Download"><Icon name="download" size={16} /></button>
    </div>
  );
}
