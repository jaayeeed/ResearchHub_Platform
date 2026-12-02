import React, { useState, useEffect } from 'react';
import { PinButton, togglePin } from '../components/PinButton.jsx';
import { api, chooseAction, confirmAction, Empty, Field, fmtBytes, fmtDate, fmtDateTime, Icon, Modal, promptAction, toast, toastError, useLoad, ViewNav } from '../components/ui.jsx';

export const fileKind = (mime = '', name = '') => {
  if (mime.startsWith('image/')) return 'IMG';
  if (mime === 'application/pdf') return 'PDF';
  const ext = name.split('.').pop().toUpperCase();
  return ext.length <= 4 ? ext : 'FILE';
};

const fetchBlob = async (f, inline) => {
  const res = await api(`/files/${f._id}/download${inline ? '?inline=1' : ''}`, { raw: true });
  return URL.createObjectURL(await res.blob());
};

export const downloadFile = async (f) => {
  try { const url = await fetchBlob(f); const a = document.createElement('a'); a.href = url; a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000); } catch (e) { toastError(e); }
};

export const previewFile = async (f) => {
  const tab = window.open('', '_blank'); // open the window first so it is not treated as a pop-up
  try { const url = await fetchBlob(f, true); tab.location.href = url; } catch (e) { tab?.close(); toastError(e); }
};

// When a file with the same name exists, asks whether to add a new version or keep both
export async function uploadFiles(files, fields = {}) {
  const send = (extra = {}) => {
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    Object.entries({ ...fields, ...extra }).forEach(([k, v]) => v !== undefined && v !== null && v !== '' && form.append(k, v));
    return api('/files', { method: 'POST', form });
  };
  try {
    return { results: await send() };
  } catch (e) {
    if (e.status !== 409 || !e.data?.duplicates) throw e;
    const names = e.data.duplicates.map((d) => `"${d.name}" (now version ${d.currentVersion})`).join(', ');
    const choice = await chooseAction(`${names} ${e.data.duplicates.length > 1 ? 'are' : 'is'} already here. A new version keeps every earlier version in its history.`, {
      title: 'File already exists', icon: 'history',
      choices: [{ value: 'copy', label: 'Keep both' }, { value: 'version', label: 'Upload as new version', primary: true }],
    });
    if (!choice) return { cancelled: true };
    let note;
    if (choice === 'version') {
      note = await promptAction('Describe what changed in this version. You can leave it empty.', { title: 'New version', placeholder: 'e.g. Updated the results table', confirmLabel: 'Upload version', optional: true, icon: 'history' });
      if (note === null) return { cancelled: true };
    }
    return { results: await send({ onDuplicate: choice, note }), mode: choice };
  }
}

const uploadMessage = (r, where) => {
  const versions = r.results.filter((x) => x.newVersion);
  if (versions.length === 1 && r.results.length === 1) return `New version uploaded: ${versions[0].name} is now version ${versions[0].version}`;
  return `${r.results.length} file${r.results.length > 1 ? 's' : ''} uploaded${where ? ` to ${where}` : ''}${versions.length ? ` (${versions.length} as new version${versions.length > 1 ? 's' : ''})` : ''}`;
};

// Version history
export function VersionHistory({ file, onClose, onChanged }) {
  const [data, reload] = useLoad(() => api(`/files/${file._id}/versions`), [file._id]);
  const [busy, setBusy] = useState('');
  const download = async (v) => {
    try {
      const res = await api(`/files/${file._id}/versions/${v.version}/download`, { raw: true });
      const url = URL.createObjectURL(await res.blob());
      const dot = v.name.lastIndexOf('.');
      const a = document.createElement('a');
      a.href = url;
      a.download = v.current ? v.name : dot > 0 ? `${v.name.slice(0, dot)} (v${v.version})${v.name.slice(dot)}` : `${v.name} (v${v.version})`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toastError(e); }
  };
  const restore = async (v) => {
    const ok = await confirmAction(`Version ${v.version} will become the current version. It is saved as a new version ${data.file.version + 1}, so nothing in the history is lost.`, {
      title: `Restore version ${v.version}?`, confirmLabel: 'Restore', icon: 'history',
    });
    if (!ok) return;
    setBusy(`restore-${v.version}`);
    try { const f = await api(`/files/${file._id}/versions/${v.version}/restore`, { method: 'POST' }); toast(`Version ${v.version} restored as version ${f.version}`); reload(); onChanged?.(); } catch (e) { toastError(e); } finally { setBusy(''); }
  };
  const uploadVersion = async (picked) => {
    if (!picked) return;
    const note = await promptAction('Describe what changed in this version. You can leave it empty.', { title: 'New version', placeholder: 'e.g. Added the conclusion', confirmLabel: 'Upload version', optional: true, icon: 'history' });
    if (note === null) return;
    const form = new FormData();
    form.append('file', picked);
    if (note) form.append('note', note);
    setBusy('upload');
    try { const f = await api(`/files/${file._id}/versions`, { method: 'POST', form }); toast(`Uploaded as version ${f.version}`); reload(); onChanged?.(); } catch (e) { toastError(e); } finally { setBusy(''); }
  };

  return (
    <Modal title={`Version history: ${file.name}`} onClose={onClose} wide>
      {!data ? <div className="page-loading">Loading…</div> : (
        <>
          <div className="row-between version-head">
            <p className="muted small">Every upload is kept. Restoring an old version adds it as a new version, so nothing is overwritten.</p>
            <label className={`btn small ${busy === 'upload' ? 'disabled' : ''}`}>
              <Icon name="upload" size={14} />{busy === 'upload' ? 'Uploading…' : 'Upload new version'}
              <input type="file" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; uploadVersion(f); }} />
            </label>
          </div>
          <ol className="version-list">
            {data.versions.map((v) => (
              <li key={v.version} className={v.current ? 'current' : ''}>
                <span className="version-no">v{v.version}</span>
                <div className="version-info">
                  <p className="version-title">
                    <strong>{v.name}</strong>
                    {v.current && <span className="badge ok">Current version</span>}
                    {v.restoredFrom && <span className="badge">Restored from v{v.restoredFrom}</span>}
                  </p>
                  <p className="muted small">{fmtDateTime(v.createdAt)}, by {v.uploadedBy}, {fmtBytes(v.size)}</p>
                  {v.note && <p className="version-note">{v.note}</p>}
                </div>
                <div className="version-actions">
                  <button className="btn ghost small" onClick={() => download(v)}><Icon name="download" size={14} />Download</button>
                  {!v.current && data.canChange && <button className="btn ghost small" disabled={!!busy} onClick={() => restore(v)}><Icon name="history" size={14} />{busy === `restore-${v.version}` ? 'Restoring…' : 'Restore'}</button>}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </Modal>
  );
}

const TYPE_NAME = { PDF: 'PDF document', DOC: 'Word document', DOCX: 'Word document', XLS: 'Excel sheet', XLSX: 'Excel sheet', CSV: 'CSV data', PPT: 'PowerPoint', PPTX: 'PowerPoint', TXT: 'Text file', ZIP: 'ZIP archive', IMG: 'Image', PNG: 'Image', JPG: 'Image', JPEG: 'Image' };

const kindClass = (k) => `fk-${k.toLowerCase()}`;

function FolderCards({ folders, counts, onOpen, onCreate, onRename, onDelete }) {
  return (
    <div className="folder-grid">
      {folders.map((f) => (
        <div key={f._id} className="folder-card">
          <button className="folder-card-main" onClick={() => onOpen(f._id)} aria-label={`Open folder ${f.name}, ${f.count} files`}>
            <span className="folder-icon"><Icon name="folder" size={22} /></span>
            <strong>{f.name}</strong>
            <small>{f.count} file{f.count === 1 ? '' : 's'}</small>
          </button>
          <span className="folder-card-actions">
            <button className="icon-btn small" onClick={() => onRename(f)} aria-label={`Rename ${f.name}`} title="Rename"><Icon name="edit" size={14} /></button>
            <button className="icon-btn small" onClick={() => onDelete(f)} aria-label={`Delete ${f.name}`} title="Delete folder"><Icon name="trash" size={14} /></button>
          </span>
        </div>
      ))}
      {counts && (
        <button className="folder-card loose" onClick={() => onOpen('none')}>
          <span className="folder-icon muted-icon"><Icon name="file" size={22} /></span><strong>Not in a folder</strong><small>{counts.loose} file{counts.loose === 1 ? '' : 's'}</small>
        </button>
      )}
      <button className="folder-card new" onClick={onCreate}><span className="folder-icon"><Icon name="folderPlus" size={22} /></span><strong>New folder</strong><small>Group related files</small></button>
    </div>
  );
}

function FileTable({ files, onPin, onHistory, onEdit, onRemove, showLocation = true }) {
  return (
    <div className="table-wrap">
      <table className="table file-table">
        <thead><tr><th aria-label="Pin" /><th>Name</th><th>Type</th>{showLocation && <th>Location</th>}<th>Size</th><th>Uploaded</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {files.map((f) => {
            const k = fileKind(f.mimeType, f.name);
            return (
              <tr key={f._id}>
                <td className="pin-cell"><PinButton pinned={f.pinned} onClick={() => onPin(f)} label={f.name} /></td>
                <td>
                  <span className={`file-kind ${kindClass(k)}`}>{k}</span><button className="link strong" onClick={() => previewFile(f)}>{f.name}</button>
                  {f.version > 1 && <button className="badge ver" onClick={() => onHistory(f)} title="Version history">v{f.version}</button>}
                  {f.description && <small className="muted block">{f.description}</small>}
                </td>
                <td className="muted">{TYPE_NAME[k] || `${k} file`}</td>
                {showLocation && <td>{f.team ? <span className="badge team-badge"><Icon name="users" size={12} /> {f.team.name}</span> : f.folder?.name ? <span className="loc"><Icon name="folder" size={13} />{f.folder.name}</span> : <span className="muted">No folder</span>}</td>}
                <td>{fmtBytes(f.size)}</td>
                <td>{fmtDate(f.updatedAt || f.createdAt)}</td>
                <td className="actions">
                  <button className="icon-btn" title="Download" onClick={() => downloadFile(f)} aria-label={`Download ${f.name}`}><Icon name="download" size={16} /></button>
                  <button className="icon-btn" title="Version history" onClick={() => onHistory(f)} aria-label={`Version history of ${f.name}`}><Icon name="history" size={16} /></button>
                  {!f.team && onEdit && <button className="icon-btn" title="Rename or move" onClick={() => onEdit(f)} aria-label={`Rename or move ${f.name}`}><Icon name="edit" size={16} /></button>}
                  {!f.team && onRemove && <button className="icon-btn" title="Delete" onClick={() => onRemove(f)} aria-label={`Delete ${f.name}`}><Icon name="trash" size={16} /></button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function FilesPage() {
  const [view, setView] = useState('all');
  const [folder, setFolder] = useState('');
  const [q, setQ] = useState('');
  const searching = !!q.trim();
  const scope = searching ? {} : view === 'recent' ? { scope: 'recent' } : view === 'shared' ? { scope: 'shared' } : { folder };
  const [data, reload] = useLoad(() => api(`/files?${new URLSearchParams({ ...scope, q })}`), [view, folder, q]);
  const [allMine, reloadAll] = useLoad(() => api('/files'));
  const [folders, reloadFolders] = useLoad(() => api('/file-folders'));
  const [uploading, setUploading] = useState(false);
  const [uploadFolder, setUploadFolder] = useState('');
  const [editing, setEditing] = useState(null);
  const [history, setHistory] = useState(null);
  const refresh = () => { reload(); reloadFolders(); reloadAll(); };
  const currentName = folders?.find((f) => f._id === folder)?.name;
  const loose = allMine ? allMine.files.filter((f) => !f.folder).length : 0;

  useEffect(() => setUploadFolder(folder && folder !== 'none' ? folder : ''), [folder]);
  const openFolder = (id) => { setFolder(id); setView('all'); setQ(''); };

  const createFolder = async () => {
    const name = await promptAction('Create a folder first, then upload files into it.', { title: 'Create folder', placeholder: 'e.g. Survey data', confirmLabel: 'Create folder', icon: 'folderPlus' });
    if (!name) return;
    try { const f = await api('/file-folders', { method: 'POST', body: { name } }); toast(`Folder "${f.name}" created`); reloadFolders(); openFolder(f._id); } catch (e) { toastError(e); }
  };
  const renameFolder = async (f) => {
    const name = await promptAction(`Rename "${f.name}"`, { title: 'Rename folder', defaultValue: f.name, confirmLabel: 'Rename', icon: 'edit' });
    if (!name || name === f.name) return;
    try { await api(`/file-folders/${f._id}`, { method: 'PUT', body: { name } }); toast('Folder renamed'); reloadFolders(); } catch (e) { toastError(e); }
  };
  const deleteFolder = async (f) => {
    if (!(await confirmAction(`The ${f.count} files inside "${f.name}" will not be deleted. They move to "Not in a folder".`, { title: 'Delete folder', confirmLabel: 'Delete folder', danger: true }))) return;
    try { await api(`/file-folders/${f._id}`, { method: 'DELETE' }); toast('Folder deleted'); if (folder === f._id) setFolder(''); refresh(); } catch (e) { toastError(e); }
  };
  const upload = async (list) => {
    const files = [...(list || [])]; // copy before the input is cleared
    if (!files.length) return;
    setUploading(true);
    try {
      const r = await uploadFiles(files, { folderId: uploadFolder });
      if (r.cancelled) return toast('Upload cancelled', 'warn');
      toast(uploadMessage(r, folders?.find((f) => f._id === uploadFolder)?.name));
      refresh();
    } catch (e) { toastError(e); } finally { setUploading(false); }
  };
  const remove = async (f) => {
    if (!(await confirmAction(`"${f.name}" will be deleted permanently, with all its versions.`, { title: 'Delete file', confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/files/${f._id}`, { method: 'DELETE' }); toast('File deleted'); refresh(); } catch (e) { toastError(e); }
  };
  const pin = (f) => togglePin('files', f, refresh);
  const tableProps = { onPin: pin, onHistory: setHistory, onEdit: setEditing, onRemove: remove };
  const uploadPanel = (
    <div className="upload-panel">
      <label className={`dropzone compact ${uploading ? 'busy' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}>
        <Icon name="upload" size={22} />
        <span><strong>{uploading ? 'Uploading…' : 'Choose files'}</strong> or drop them here (up to 5 at once, 10 MB each)</span>
        <input type="file" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      </label>
      <div className="upload-target">
        <span>Upload into</span>
        <select value={uploadFolder} onChange={(e) => setUploadFolder(e.target.value)} aria-label="Folder to upload into">
          <option value="">No folder</option>
          {folders?.map((f) => <option key={f._id} value={f._id}>{f.name}</option>)}
        </select>
        <button className="btn ghost small" onClick={createFolder}><Icon name="plus" size={14} />New folder</button>
      </div>
    </div>
  );
  const pinnedList = allMine?.pinned || [];

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Files</h1><p className="lead">Datasets, drafts, figures and references in your own folders, plus files your teams share.</p></div>
        <div className="btn-row">
          <button className="btn" onClick={createFolder}><Icon name="folderPlus" />New folder</button>
          <label className="btn primary"><Icon name="upload" />Upload files<input type="file" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} /></label>
        </div>
      </header>
      <div className="files-top">
        <ViewNav label="File sections" value={searching ? '' : view} onChange={(v) => { setView(v); setFolder(''); setQ(''); }} items={[
          ['all', 'All files', 'folder', allMine?.files.length], ['folders', 'My folders', 'grid', folders?.length], ['pinned', 'Pinned', 'pin', pinnedList.length],
          ['recent', 'Recent', 'clock'], ['shared', 'Team files', 'users'],
        ]} />
        <div className="search-bar compact"><Icon name="search" size={16} /><input type="search" placeholder="Search files by name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search files by name" /></div>
      </div>

      {searching ? (
        <>
          <p className="list-caption">Results for <strong>“{q.trim()}”</strong> in your files and your teams’ shared files</p>
          {!data ? <div className="page-loading">Searching…</div> : data.files.length ? <FileTable files={data.files} {...tableProps} /> : <Empty title="No files match" text="Try a shorter part of the file name." />}
        </>
      ) : view === 'folders' ? (
        !folders ? <div className="page-loading">Loading…</div> : <FolderCards folders={folders} counts={{ loose }} onOpen={openFolder} onCreate={createFolder} onRename={renameFolder} onDelete={deleteFolder} />
      ) : view === 'pinned' ? (
        pinnedList.length ? <FileTable files={pinnedList} {...tableProps} /> : <Empty title="No pinned files" text="Use the pin next to any file to keep it here for quick access." />
      ) : view === 'recent' || view === 'shared' ? (
        !data ? <div className="page-loading">Loading…</div> : data.files.length ? (
          <>
            <p className="list-caption">{view === 'recent' ? 'Your 30 most recently uploaded or changed files, including team files.' : 'Files shared in the research teams you belong to. Open a team to upload there.'}</p>
            <FileTable files={data.files} {...tableProps} />
          </>
        ) : <Empty title={view === 'recent' ? 'No files yet' : 'Nothing shared yet'} text={view === 'recent' ? 'Upload your first file.' : 'Files shared on your team pages appear here.'} action={view === 'shared' ? <a className="btn" href="#/teams">Open research teams</a> : null} />
      ) : (
        <>
          {folder ? (
            <nav className="crumbs" aria-label="Folder path">
              <button className="link" onClick={() => setFolder('')}>All files</button><Icon name="chevRight" size={14} /><strong>{folder === 'none' ? 'Not in a folder' : currentName}</strong>
            </nav>
          ) : folders?.length > 0 && (
            <section>
              <div className="row-between"><h2 className="section-title">My folders</h2><button className="link" onClick={() => setView('folders')}>Manage folders</button></div>
              <FolderCards folders={folders.slice(0, 7)} onOpen={openFolder} onCreate={createFolder} onRename={renameFolder} onDelete={deleteFolder} />
            </section>
          )}
          {uploadPanel}
          {!folder && pinnedList.length > 0 && (
            <section className="pinned-strip" aria-label="Pinned files">
              <h3><Icon name="pin" size={15} />Pinned files</h3>
              <div className="pinned-items">
                {pinnedList.map((f) => (
                  <div key={f._id} className="pinned-item file">
                    <span className={`file-kind ${kindClass(fileKind(f.mimeType, f.name))}`}>{fileKind(f.mimeType, f.name)}</span>
                    <button className="link strong" onClick={() => previewFile(f)}>{f.name}</button>
                    <small className="muted">{f.team?.name || f.folder?.name || 'No folder'}</small>
                    <span className="pinned-actions">
                      <button className="icon-btn small" title="Download" onClick={() => downloadFile(f)} aria-label={`Download ${f.name}`}><Icon name="download" size={14} /></button>
                      <PinButton pinned onClick={() => pin(f)} label={f.name} />
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
          <p className="list-caption">
            {folder === 'none' ? 'Files that are not in any folder' : currentName ? <>Folder: <strong>{currentName}</strong></> : 'All your files'}
            {data && <span className="muted">, {fmtBytes(data.usedBytes)} used in total</span>}
          </p>
          {!data ? <div className="page-loading">Loading…</div> : data.files.length ? <FileTable files={data.files} {...tableProps} showLocation={!folder} />
            : <Empty title="No files here" text={currentName ? 'Upload files into this folder with the box above.' : 'Create a folder, then upload your first dataset, draft or figure.'} />}
        </>
      )}
      {editing && <FileForm file={editing} folders={folders || []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
      {history && <VersionHistory file={history} onClose={() => setHistory(null)} onChanged={refresh} />}
    </div>
  );
}

function FileForm({ file, folders, onClose, onSaved }) {
  const [f, setF] = useState({ name: file.name, folder: file.folder?._id || file.folder || '', description: file.description || '' });
  const save = async (e) => {
    e.preventDefault();
    try { await api(`/files/${file._id}`, { method: 'PUT', body: { ...f, folder: f.folder || null } }); toast('File updated'); onSaved(); } catch (err) { toastError(err); }
  };
  return (
    <Modal title="Edit file" onClose={onClose}>
      <form onSubmit={save}>
        <Field label="File name"><input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Folder" hint="Create new folders from the Folders list">
          <select value={f.folder} onChange={(e) => setF({ ...f, folder: e.target.value })}>
            <option value="">No folder</option>
            {folders.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
          </select>
        </Field>
        <Field label="Description"><textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="btn-row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Save</button></div>
      </form>
    </Modal>
  );
}
