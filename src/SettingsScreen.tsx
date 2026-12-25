import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AUTO_BACKUP_UPDATED_EVENT,
  readAutoBackupConfig,
  readAutoBackupStatus,
  writeAutoBackupConfig,
  type AutoBackupStatus,
} from './autoBackup';
import { backupFilename } from './backup';
import { DEFAULT_AFTER_SESSIONS, DEFAULT_EVERY_DAYS, loggedSessionCount } from './backupPrefs';
import { normalizeRestSeconds, REST_PRESETS } from './restTimer';
import { useGym } from './store';

function parseCount(raw: string, fallback: number, max: number): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) return fallback;
  return Math.min(max, value);
}

function formatLastBackup(iso: string | null): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function SettingsScreen() {
  const { exportBackup, markBackedUp, importBackup, state, setBackupPrefs } = useGym();
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [daysDraft, setDaysDraft] = useState(String(state?.prefs.everyDays ?? DEFAULT_EVERY_DAYS));
  const [sessionsDraft, setSessionsDraft] = useState(
    String(state?.prefs.afterSessions ?? DEFAULT_AFTER_SESSIONS),
  );
  const [endpointDraft, setEndpointDraft] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
  const [autoStatus, setAutoStatus] = useState<AutoBackupStatus>(() => readAutoBackupStatus());

  const refreshAutoStatus = useCallback(() => {
    setAutoStatus(readAutoBackupStatus());
  }, []);

  useEffect(() => {
    const config = readAutoBackupConfig();
    setEndpointDraft(config.endpointUrl);
    setTokenDraft(config.token);
    refreshAutoStatus();
  }, [refreshAutoStatus]);

  useEffect(() => {
    window.addEventListener(AUTO_BACKUP_UPDATED_EVENT, refreshAutoStatus);
    return () => window.removeEventListener(AUTO_BACKUP_UPDATED_EVENT, refreshAutoStatus);
  }, [refreshAutoStatus]);

  useEffect(() => {
    if (!state) return;
    setDaysDraft(String(state.prefs.everyDays));
    setSessionsDraft(String(state.prefs.afterSessions));
  }, [state?.prefs.afterSessions, state?.prefs.everyDays]);

  function downloadBackupJson(json: string) {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = backupFilename();
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function onExport() {
    setStatus(null);
    try {
      const json = await exportBackup();
      downloadBackupJson(json);
      await markBackedUp();
      setStatus('Backup downloaded.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Export failed');
    }
  }

  async function onShareBackup() {
    setStatus(null);
    try {
      const json = await exportBackup();
      const name = backupFilename();
      const file = new File([json], name, { type: 'application/json' });
      const nav = navigator as Navigator & {
        canShare?: (data: { files?: File[] }) => boolean;
        share?: (data: { files?: File[] }) => Promise<void>;
      };
      if (nav.canShare?.({ files: [file] }) && nav.share) {
        await nav.share({ files: [file] });
        await markBackedUp();
        setStatus('Backup shared.');
        return;
      }
      downloadBackupJson(json);
      await markBackedUp();
      setStatus('Backup downloaded.');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setStatus(err instanceof Error ? err.message : 'Share failed');
    }
  }

  async function onPickFile(file: File | undefined) {
    if (!file) return;
    setStatus(null);
    try {
      const text = await file.text();
      const raw: unknown = JSON.parse(text);
      if (
        !window.confirm(
          'Replace everything on this phone with the backup? This cannot be undone.',
        )
      ) {
        return;
      }
      await importBackup(raw);
      setStatus('Restored from backup.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Import failed');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function saveDays() {
    if (!state) return;
    const next = parseCount(daysDraft, state.prefs.everyDays, 365);
    setDaysDraft(String(next));
    if (next !== state.prefs.everyDays) await setBackupPrefs({ everyDays: next });
  }

  async function saveSessions() {
    if (!state) return;
    const next = parseCount(sessionsDraft, state.prefs.afterSessions, 99);
    setSessionsDraft(String(next));
    if (next !== state.prefs.afterSessions) await setBackupPrefs({ afterSessions: next });
  }

  function saveAutoBackupConfig() {
    writeAutoBackupConfig({ endpointUrl: endpointDraft, token: tokenDraft });
    refreshAutoStatus();
  }

  if (!state) return null;
  const { prefs } = state;
  const restSeconds = normalizeRestSeconds(prefs.restSeconds);
  const workoutCount = loggedSessionCount(state.setEntries);

  return (
    <section className="screen">
      <header className="screen-head">
        <h1>Settings</h1>
      </header>

      <div className="stack">
        <article className="card">
          <h2 className="card-title">Rest timer</h2>
          <div className="segmented" role="group" aria-label="Rest length">
            {REST_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-pressed={preset === restSeconds}
                onClick={() => void setBackupPrefs({ restSeconds: preset })}
              >
                {preset / 60} min
              </button>
            ))}
          </div>
          <label className="toggle-row">
            <span>
              Alert when rest ends
              <small>
                Keeps the screen on while you rest, then beeps. iPhone stays quiet if you switch
                apps, lock the phone or have silent mode on.
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.restAlert}
              onChange={(event) => void setBackupPrefs({ restAlert: event.target.checked })}
            />
          </label>
        </article>

        <article className="card" id="backup-export">
          <h2 className="card-title">Backup</h2>
          <p className="muted">
            Your log lives only on this phone. Save a copy somewhere else now and then.
          </p>
          <p className="muted">Last saved copy: {formatLastBackup(prefs.lastExportedAt)}</p>
          <div className="btn-col">
            <button className="btn primary" type="button" onClick={() => void onShareBackup()}>
              Share backup
            </button>
            <div className="btn-pair">
              <button className="btn ghost" type="button" onClick={() => void onExport()}>
                Download
              </button>
              <button className="btn ghost" type="button" onClick={() => fileRef.current?.click()}>
                Restore
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => void onPickFile(event.target.files?.[0])}
            />
          </div>
          {status && (
            <p className="status-line" role="status">
              {status}
            </p>
          )}

          <label className="toggle-row">
            <span>Remind me to back up</span>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.remindEnabled}
              onChange={(event) => void setBackupPrefs({ remindEnabled: event.target.checked })}
            />
          </label>
          {prefs.remindEnabled && (
            <>
              <div className="btn-pair">
                <label className="field">
                  <span>After days</span>
                  <input
                    inputMode="numeric"
                    value={daysDraft}
                    onChange={(event) => setDaysDraft(event.target.value)}
                    onBlur={() => void saveDays()}
                  />
                </label>
                <label className="field">
                  <span>After workouts</span>
                  <input
                    inputMode="numeric"
                    value={sessionsDraft}
                    onChange={(event) => setSessionsDraft(event.target.value)}
                    onBlur={() => void saveSessions()}
                  />
                </label>
              </div>
              <p className="muted">Whichever comes first. Use 0 to turn one off.</p>
            </>
          )}
        </article>

        <details className="card">
          <summary className="card-title">Automatic backup</summary>
          <p className="muted">
            Uploads changes to your own Google Apps Script when you finish a workout, open the app
            or come back online.
          </p>
          <label className="field">
            <span>Endpoint URL</span>
            <input
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder="https://script.google.com/macros/s/…/exec"
              value={endpointDraft}
              onChange={(event) => setEndpointDraft(event.target.value)}
              onBlur={saveAutoBackupConfig}
            />
          </label>
          <label className="field">
            <span>Token</span>
            <input
              type="password"
              autoComplete="off"
              placeholder="Shared secret"
              value={tokenDraft}
              onChange={(event) => setTokenDraft(event.target.value)}
              onBlur={saveAutoBackupConfig}
            />
          </label>
          <p className="muted">Last upload: {formatLastBackup(autoStatus.lastAt)}</p>
          {autoStatus.lastError && (
            <p className="form-error" role="status">
              Last attempt failed: {autoStatus.lastError}
            </p>
          )}
        </details>

        <p className="muted about">
          {workoutCount} workout{workoutCount === 1 ? '' : 's'} and {state.setEntries.length} sets
          on this phone. Works offline.
        </p>
      </div>
    </section>
  );
}
