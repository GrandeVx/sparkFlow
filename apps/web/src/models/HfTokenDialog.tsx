import { useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useSaveHfToken } from '../api/packages';

const button = 'h-8 rounded-lg px-3 text-[13px] font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-40';
const link = 'text-fg underline underline-offset-2 hover:text-fg-muted';

// Sets or clears the Hugging Face token the server downloads gated models with. The field is a password field and
// starts empty: a saved token is never sent back. `page`: the gated model's page, where its licence is accepted.
// `available`: the server has the token route; without it the dialog explains and cannot save.
export function HfTokenDialog({ set, available, page, onClose }: { set: boolean; available: boolean; page: string; onClose(): void }) {
  const save = useSaveHfToken();
  const [token, setToken] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = token.trim();
    if (available && value !== '') save.mutate(value, { onSuccess: onClose });
  };
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onMouseDown={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="hf-token-title"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.key === 'Escape' && onClose()}
        onSubmit={submit}
        className="w-[26rem] rounded-xl border border-line bg-raised p-5 text-sm shadow-float"
      >
        <h2 id="hf-token-title" className="font-medium text-fg">
          Hugging Face token
        </h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-fg-muted">
          Gated models such as LTX-2.5 Official download only with a token. First accept the model’s licence on{' '}
          <a href={page} target="_blank" rel="noreferrer" className={link}>
            its Hugging Face page
          </a>{' '}
          with the same account, then paste a read token from{' '}
          <a href="https://huggingface.co/settings/tokens" target="_blank" rel="noreferrer" className={link}>
            your token settings
          </a>
          .
        </p>
        <label className="mt-4 block text-xs font-medium text-fg-subtle" htmlFor="hf-token">
          {set ? 'A token is saved. Paste another to replace it' : 'No token is saved'}
        </label>
        <input
          id="hf-token"
          type="password"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder="hf_…"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          className="mt-1.5 h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 font-mono text-[13px] text-fg outline-none placeholder:text-fg-subtle focus-visible:ring-2 focus-visible:ring-focus"
        />
        <p className="mt-1.5 text-xs text-fg-subtle">Kept on the Spark’s server only; this page never shows it again.</p>
        {!available && <p className="mt-2 text-xs text-warning">The server cannot keep a token yet: this comes with LTX installs.</p>}
        {save.error && <p className="mt-2 text-xs text-danger">{save.error.message}</p>}
        <div className="mt-5 flex items-center gap-2">
          {set && (
            <button type="button" disabled={save.isPending} onClick={() => save.mutate(null, { onSuccess: onClose })} className={`${button} -ml-2 text-danger hover:bg-hover`}>
              Clear token
            </button>
          )}
          <span className="flex-1" />
          <button type="button" onClick={onClose} className={`${button} text-fg hover:bg-hover`}>
            Cancel
          </button>
          <button type="submit" disabled={!available || save.isPending || token.trim() === ''} className={`${button} bg-light text-on-light hover:opacity-90`}>
            Save
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
