import type { Resource } from './useResource';

/** What stands in for a screen while its data loads, or when loading failed. */
export function LoadState({ resource }: { resource: Pick<Resource<unknown>, 'data' | 'error' | 'reload'> }) {
  if (!resource.error) {
    return resource.data === null ? <p className="empty">Loading…</p> : null;
  }
  return (
    <div className="notice bad" role="alert">
      <p>{resource.error}</p>
      <div className="row">
        <button type="button" className="btn" onClick={() => void resource.reload()}>
          Try again
        </button>
        {/* Outside the installed app's own pages, so the sign-in gate can step in. */}
        <a className="btn" href="/">
          Reopen app
        </a>
      </div>
    </div>
  );
}
