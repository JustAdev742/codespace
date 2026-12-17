// The web app's two ways past the catalog: a GGUF model from a Hugging Face link, downloaded
// and checked like the catalog's, and a service the user adds, which answers only in a
// conversation they set to use it.

import { CloudUpload, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import * as ep from '../../api/endpoints';
import type { CustomApi, HfListing } from '../../api/types';
import { ConfirmDialog, ErrorNote } from '../../components/ui';
import { formatBytes } from '../../lib/format';
import { useAction } from '../../lib/hooks';
import { refreshModels, toast, useApp } from '../../state/app';

export function HuggingFaceForm() {
  const [link, setLink] = useState('');
  const [listing, setListing] = useState<HfListing | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const id = useId();
  const find = useAction(async () => {
    setListing(null);
    setChosen(null);
    const found = await ep.findCustomModel(link.trim());
    setListing(found);
    setChosen(found.files.find((file) => file.problem === null)?.name ?? null);
  });
  const add = useAction(async () => {
    if (!listing || !chosen) return;
    await ep.addCustomModel(listing.repo, listing.revision, chosen);
    await refreshModels();
    toast(`Downloading ${chosen.split('/').pop()}. It is checked against Hugging Face's SHA-256 before it can be used.`, 'success');
    setListing(null);
    setChosen(null);
    setLink('');
  });
  return (
    <div className="stack">
      <form
        className="importform"
        onSubmit={(event) => {
          event.preventDefault();
          if (link.trim()) void find.run();
        }}
      >
        <div className="field grow">
          <label className="field__label" htmlFor={id}>
            Hugging Face link or name
          </label>
          <input
            id={id}
            className="input input--mono"
            value={link}
            onChange={(event) => setLink(event.target.value)}
            placeholder="https://huggingface.co/unsloth/Qwen3.5-2B-GGUF"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            inputMode="url"
          />
          <p className="field__hint">
            Any public repository of GGUF files works: paste its page, a file's page, or owner/name (owner/name:Q4_K_M picks one quantisation). Waystone reads the file list, sizes and SHA-256 from Hugging Face; nothing is downloaded until you
            choose a file.
          </p>
        </div>
        <button type="submit" className="btn importform__go" disabled={find.busy || link.trim() === ''}>
          {find.busy ? 'Looking…' : 'Find files'}
        </button>
        {find.error && (
          <div className="importform__error">
            <ErrorNote>{find.error}</ErrorNote>
          </div>
        )}
      </form>

      {listing && (
        <fieldset className="hffiles">
          <legend className="field__label">
            Files in {listing.repo}
            {listing.license ? <span className="muted"> · licence: {listing.license}</span> : null}
          </legend>
          <ul className="hffiles__list">
            {listing.files.map((file) => (
              <li key={file.name}>
                <label className={`hffiles__item${file.problem ? ' hffiles__item--off' : ''}`}>
                  <input type="radio" name={`${id}-file`} value={file.name} checked={chosen === file.name} disabled={file.problem !== null} onChange={() => setChosen(file.name)} />
                  <span className="hffiles__name break">{file.name}</span>
                  <span className="hffiles__size num nowrap">{formatBytes(file.bytes)}</span>
                  {file.problem && <span className="hffiles__why">{file.problem}</span>}
                </label>
              </li>
            ))}
          </ul>
          <p className="field__hint">
            Smaller files load faster and fit in less memory; on a phone, files under about 1.5 GB are the safe choice. The card that appears for the model says whether it fits this device. Waystone has not tested models added this way.
          </p>
          <div className="row row--wrap">
            <button type="button" className="btn btn--primary" onClick={() => void add.run()} disabled={add.busy || !chosen}>
              {add.busy ? 'Reading the file…' : 'Add and download'}
            </button>
            <button type="button" className="btn btn--quiet" onClick={() => setListing(null)} disabled={add.busy}>
              Cancel
            </button>
          </div>
          {add.error && <ErrorNote>{add.error}</ErrorNote>}
        </fieldset>
      )}
    </div>
  );
}

export function ApisSection() {
  const apis = useApp((state) => state.apis);
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [removing, setRemoving] = useState<CustomApi | null>(null);
  const id = useId();
  const add = useAction(async () => {
    const added = await ep.addApi({ name: name.trim(), base_url: baseUrl.trim(), model: model.trim(), api_key: key.trim() });
    await refreshModels();
    setName('');
    setBaseUrl('');
    setModel('');
    setKey('');
    toast(`${added.name} was added. Choose it in a conversation's model menu to use it there.`, 'success');
  });
  return (
    <div className="stack">
      <div className="notice notice--caution" role="note">
        <CloudUpload className="icon" aria-hidden />
        <div>
          A service you add here runs somewhere else. Nothing is sent to it until you choose it in a conversation's model menu; from then on, that conversation's messages, its project instructions and Waystone's instructions go to the
          service with every message. Saved memory is never sent. Each request is listed under Privacy. The key is kept in this browser's storage on this device and sent only to that service.
        </div>
      </div>

      {apis.length > 0 && (
        <div className="tablewrap">
          <table className="table">
            <caption className="sr-only">Services you added</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Address</th>
                <th scope="col">Model</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {apis.map((api) => (
                <tr key={api.id}>
                  <th scope="row">
                    {api.name}
                    <span className="table__sub">{api.has_key ? 'Key saved on this device' : 'No key'}</span>
                  </th>
                  <td className="break">{api.base_url}</td>
                  <td className="break">{api.model}</td>
                  <td className="table__actions">
                    <button type="button" className="btn btn--sm btn--ghost" onClick={() => setRemoving(api)} aria-label={`Remove ${api.name}`}>
                      <Trash2 className="icon icon--sm" aria-hidden />
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form
        className="apiform"
        onSubmit={(event) => {
          event.preventDefault();
          void add.run();
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor={`${id}-url`}>
            Address (OpenAI-compatible)
          </label>
          <input id={`${id}-url`} className="input input--mono" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.example.com/v1" autoComplete="off" spellCheck={false} autoCapitalize="off" inputMode="url" required />
          <p className="field__hint">The address before /chat/completions. It must start with https:// (http only for localhost), and the service must accept requests from web pages.</p>
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`${id}-model`}>
            Model name
          </label>
          <input id={`${id}-model`} className="input input--mono" value={model} onChange={(event) => setModel(event.target.value)} placeholder="the service's model id" autoComplete="off" spellCheck={false} autoCapitalize="off" required />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`${id}-key`}>
            Key <span className="field__optional">optional</span>
          </label>
          <input id={`${id}-key`} className="input input--mono" type="password" value={key} onChange={(event) => setKey(event.target.value)} autoComplete="off" spellCheck={false} autoCapitalize="off" />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`${id}-name`}>
            Name in the menu <span className="field__optional">optional</span>
          </label>
          <input id={`${id}-name`} className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="My server" autoComplete="off" maxLength={60} />
        </div>
        <div className="apiform__go">
          <button type="submit" className="btn" disabled={add.busy || baseUrl.trim() === '' || model.trim() === ''}>
            {add.busy ? 'Adding…' : 'Add service'}
          </button>
        </div>
        {add.error && (
          <div className="apiform__error">
            <ErrorNote>{add.error}</ErrorNote>
          </div>
        )}
      </form>

      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing ? `Remove ${removing.name}?` : 'Remove the service?'}
        confirmLabel="Remove"
        danger
        onConfirm={async () => {
          if (!removing) return;
          await ep.removeApi(removing.id);
          await refreshModels();
        }}
      >
        <p>Its address and key are deleted from this device. Conversations that were set to use it go back to the models on this device.</p>
      </ConfirmDialog>
    </div>
  );
}
