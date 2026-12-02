import React from 'react';
import { api, confirmAction, Icon, promptAction, toast, toastError } from './ui.jsx';

// Folder list used by Papers and Files
// active: '' (all), 'none' (no folder) or a folder id
export function FolderSidebar({ path, folders, active, onSelect, onChanged, allLabel, allCount, noneLabel, itemWord, title = 'Folders' }) {
  const create = async () => {
    const name = await promptAction('Folders help you keep things organised. You can rename or delete a folder later.', {
      title: 'Create folder', placeholder: 'e.g. Thesis chapter 2', confirmLabel: 'Create folder', icon: 'folderPlus',
    });
    if (!name) return;
    try { const f = await api(`/${path}`, { method: 'POST', body: { name } }); toast(`Folder "${f.name}" created`); onChanged(); onSelect(f._id); } catch (e) { toastError(e); }
  };
  const rename = async (f) => {
    const name = await promptAction(`Rename "${f.name}"`, { title: 'Rename folder', defaultValue: f.name, confirmLabel: 'Rename', icon: 'edit' });
    if (!name || name === f.name) return;
    try { await api(`/${path}/${f._id}`, { method: 'PUT', body: { name } }); toast('Folder renamed'); onChanged(); } catch (e) { toastError(e); }
  };
  const remove = async (f) => {
    const ok = await confirmAction(`The ${f.count} ${itemWord} inside "${f.name}" will not be deleted. They stay in ${allLabel}.`, { title: 'Delete folder', confirmLabel: 'Delete folder', danger: true });
    if (!ok) return;
    try { await api(`/${path}/${f._id}`, { method: 'DELETE' }); toast('Folder deleted'); if (active === f._id) onSelect(''); onChanged(); } catch (e) { toastError(e); }
  };
  return (
    <aside className="side-filter">
      <button className={!active ? 'active' : ''} onClick={() => onSelect('')}>
        <Icon name={path === 'paper-folders' ? 'book' : 'folder'} size={16} /><span className="grow">{allLabel}</span>{allCount !== undefined && <small>{allCount}</small>}
      </button>
      <div className="side-head"><h4>{title}</h4><button className="icon-btn small" onClick={create} aria-label="Create folder" title="Create folder"><Icon name="folderPlus" size={16} /></button></div>
      {folders === null ? <p className="muted small">Loading…</p> : folders.length === 0 ? (
        <button className="side-empty" onClick={create}><Icon name="plus" size={14} />Create your first folder</button>
      ) : folders.map((f) => (
        <div key={f._id} className={`folder-row ${active === f._id ? 'active' : ''}`}>
          <button className="folder-name" onClick={() => onSelect(f._id)}><Icon name="folder" size={16} /><span className="grow">{f.name}</span><small>{f.count}</small></button>
          <span className="folder-actions">
            <button className="icon-btn small" onClick={() => rename(f)} aria-label={`Rename ${f.name}`}><Icon name="edit" size={14} /></button>
            <button className="icon-btn small" onClick={() => remove(f)} aria-label={`Delete ${f.name}`}><Icon name="trash" size={14} /></button>
          </span>
        </div>
      ))}
      {noneLabel && <button className={`subtle ${active === 'none' ? 'active' : ''}`} onClick={() => onSelect('none')}><span className="grow">{noneLabel}</span></button>}
    </aside>
  );
}
