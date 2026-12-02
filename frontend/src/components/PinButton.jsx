import React from 'react';
import { api, Icon, toast, toastError } from './ui.jsx';

export async function togglePin(kind, item, reload) {
  try {
    const r = await api(`/${kind}/${item._id}/pin`, { method: 'POST' });
    toast(r.pinned ? 'Pinned' : 'Unpinned');
    reload();
  } catch (e) { toastError(e); }
}

export const PinButton = ({ pinned, onClick, label }) => (
  <button className={`icon-btn small pin-btn ${pinned ? 'on' : ''}`} onClick={onClick} aria-pressed={pinned} aria-label={`${pinned ? 'Unpin' : 'Pin'} ${label}`} title={pinned ? 'Unpin' : 'Pin'}>
    <Icon name="pin" size={15} />
  </button>
);
