// Fuse's Patches view: external IPS patches (before / after randomizing) or relink objects (.o / .tar).
// The format is fixed once a file is listed, as on Fuse's page (docs/re/fuse-settings.md §3.4).

import { useId, useState, type Dispatch, type DragEvent, type ReactNode } from 'react';
import type { NamedFile } from '../../engines/types';
import { formatSize, sortFilesByName } from '../helpers';
import { effectiveRemovals, relinkFileInfo, type RelinkFile } from '../relinkMembers';
import { patchFileCount, type Action, type AppState, type PatchSlot } from '../state';
import { Notice } from './Help';

async function readFiles(list: readonly File[]): Promise<NamedFile[]> {
  return Promise.all(list.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
}

export function PatchesPanel({ state, dispatch }: { state: AppState; dispatch: Dispatch<Action> }) {
  const hasFiles = patchFileCount(state) > 0;
  const add = async (slot: PatchSlot, list: File[]) => {
    const files = await readFiles(list);
    dispatch({ type: 'addPatchFiles', slot, files });
  };
  const remove = (slot: PatchSlot, index: number) => dispatch({ type: 'removePatchFile', slot, index });
  // Fuse applies "before" patches to the ROM it is given: the QoL-patched ROM when the QoL patch runs first.
  const qolFirst = state.qolEnabled && state.order === 'qol-then-fuse';
  const qolAfter = state.qolEnabled && state.order === 'fuse-then-qol';

  return (
    <div className="patches">
      <Notice tone="warning">
        External patches are applied at your own risk. They can clash with the randomizer or with the QoL patch and leave the game broken, and they
        are not part of share links: everyone has to add the same files to get the same ROM.
      </Notice>
      <fieldset className="radio-row">
        <legend>Patch format</legend>
        {(
          [
            ['ips', 'IPS patches'],
            ['relink', 'Relink objects (.o / .tar)'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="check">
            <input
              type="radio"
              name="patch-format"
              value={value}
              checked={state.patchFormat === value}
              disabled={hasFiles}
              onChange={() => dispatch({ type: 'setPatchFormat', format: value })}
            />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>
      {hasFiles && <p className="field-note">Remove every listed file to switch the format.</p>}
      {state.patchNotice && (
        <Notice tone={state.patchNotice.tone} onDismiss={() => dispatch({ type: 'dismissPatchNotice' })}>
          {state.patchNotice.text}
        </Notice>
      )}

      {state.patchFormat === 'ips' ? (
        <div className="patch-cols">
          <FileDrop
            title="Before randomizing"
            note={
              qolFirst
                ? 'Applied in this order to the QoL-patched ROM (the QoL patch runs first), before Fuse randomizes it.'
                : 'Applied in this order to the input ROM, before Fuse randomizes it.'
            }
            accept=".ips"
            files={state.ipsBefore.map((file, index) => ({ file, index }))}
            onAdd={(l) => void add('before', l)}
            onRemove={(i) => remove('before', i)}
          />
          <FileDrop
            title="After randomizing"
            note={qolAfter ? "Applied in this order to Fuse's output, before the QoL patch." : "Applied in this order to Fuse's output."}
            accept=".ips"
            files={state.ipsAfter.map((file, index) => ({ file, index }))}
            onAdd={(l) => void add('after', l)}
            onRemove={(i) => remove('after', i)}
          />
        </div>
      ) : (
        <>
          {state.qolEnabled && (
            <Notice tone="error">The QoL patch cannot be combined with relink objects. Switch the QoL patch off to use them.</Notice>
          )}
          <FileDrop
            title="Relink objects"
            note="ARM ELF objects or tar archives of them, linked in file-name order (shown here in that order). For shared objects only the highest version is used. Open an archive to see its members; members marked removable can be taken out, as on Fuse's page."
            accept=".o,.tar"
            files={sortFilesByName(state.relinkObjects)}
            onAdd={(l) => void add('relink', l)}
            onRemove={(i) => remove('relink', i)}
            renderDetails={(file, index) => <RelinkDetails file={file} index={index} dispatch={dispatch} />}
          />
        </>
      )}
    </div>
  );
}

/** What Fuse's page lists for one relink file: archive members (+/-, removable ones with an X), or why it is skipped. */
function RelinkDetails({ file, index, dispatch }: { file: RelinkFile; index: number; dispatch: Dispatch<Action> }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const info = relinkFileInfo(file);
  if (info.kind === 'object') return info.removable ? <p className="muted small member-meta">Object, marked removable.</p> : null;
  if (info.kind === 'rejected') return <p className="field-note field-note-warn member-meta">Fuse skips this file: {info.message}</p>;
  if (info.kind === 'lost') {
    return (
      <p className="field-note field-note-warn member-meta">
        Fuse’s page fails while reading this file and then drops every relink file, so nothing is relinked ({info.message}).
      </p>
    );
  }
  const removed = new Set(effectiveRemovals(file));
  const removable = info.members.filter((m) => m.removable).length;
  const summary = [
    info.members.length === 1 ? '1 member' : `${info.members.length} members`,
    ...(removable ? [`${removable} removable`] : []),
    ...(removed.size ? [`${removed.size} removed`] : []),
  ].join(', ');
  return (
    <div className="members">
      <button type="button" className="btn-link member-toggle" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true" className="mono">
          {open ? '−' : '+'}
        </span>{' '}
        Archive: {summary}
      </button>
      <ul id={listId} className="member-list" hidden={!open}>
        {info.members.length === 0 && <li className="muted small">No object members; nothing from this archive is linked.</li>}
        {info.members.map((m) => {
          const isRemoved = removed.has(m.index);
          const set = (value: boolean) => dispatch({ type: 'setRelinkMemberRemoved', index, member: m.index, removed: value });
          return (
            <li key={m.index} className={isRemoved ? 'is-removed' : undefined} data-member={m.name}>
              <span className="mono file-name">{m.name}</span>
              {m.removable && !isRemoved && <span className="tag">removable</span>}
              {isRemoved && <span className="tag tag-warn">removed</span>}
              {m.removable &&
                m.header >= 0 &&
                (isRemoved ? (
                  <button type="button" className="btn btn-small btn-quiet" aria-label={`Put ${m.name} back into ${file.name}`} onClick={() => set(false)}>
                    Put back
                  </button>
                ) : (
                  <button type="button" className="btn-icon" aria-label={`Remove member ${m.name} from ${file.name}`} onClick={() => set(true)}>
                    ×
                  </button>
                ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function FileDrop({
  title,
  note,
  accept,
  files,
  onAdd,
  onRemove,
  renderDetails,
}: {
  title: string;
  note: string;
  accept: string;
  files: { file: NamedFile; index: number }[];
  onAdd: (l: File[]) => void;
  onRemove: (index: number) => void;
  renderDetails?: (file: NamedFile, index: number) => ReactNode;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <div
      className={'filedrop' + (dragging ? ' is-dragging' : '')}
      onDragOver={(e: DragEvent) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e: DragEvent) => {
        e.preventDefault();
        setDragging(false);
        onAdd([...e.dataTransfer.files]);
      }}
    >
      <h4>{title}</h4>
      <p className="muted small">{note}</p>
      {files.length > 0 ? (
        <ol className="file-list">
          {files.map(({ file, index }) => (
            <li key={`${index}-${file.name}`}>
              <span className="mono file-name">{file.name}</span>
              <span className="muted small">{formatSize(file.bytes.length)}</span>
              <button type="button" className="btn-icon" aria-label={`Remove ${file.name}`} onClick={() => onRemove(index)}>
                ×
              </button>
              {renderDetails?.(file, index)}
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted small">No files. Drop files here or add them.</p>
      )}
      <label className="file-pick">
        <input
          type="file"
          className="sr-only"
          multiple
          accept={accept}
          onChange={(e) => {
            onAdd(e.target.files ? [...e.target.files] : []);
            e.target.value = '';
          }}
        />
        <span className="btn btn-small" aria-hidden="true">
          Add files…
        </span>
        <span className="sr-only">Add files to {title}</span>
      </label>
    </div>
  );
}
