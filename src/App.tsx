import { useCallback, useState } from 'react';
import { HistoryScreen } from './HistoryScreen';
import { HistoryIcon, LogIcon, ProgramIcon, SettingsIcon } from './icons';
import { LogScreen } from './LogScreen';
import { ProgramScreen } from './ProgramScreen';
import { useRestAlert } from './restAlert';
import { RestTimerDock } from './RestTimerDock';
import { SettingsScreen } from './SettingsScreen';
import { normalizeRestSeconds } from './restTimer';
import { useGym } from './store';

type Tab = 'log' | 'history' | 'program' | 'settings';

const TABS = [
  { id: 'log', label: 'Log', Icon: LogIcon },
  { id: 'history', label: 'History', Icon: HistoryIcon },
  { id: 'program', label: 'Program', Icon: ProgramIcon },
  { id: 'settings', label: 'Settings', Icon: SettingsIcon },
] as const;

export function App() {
  const { ready, error, state } = useGym();

  if (!ready) {
    return (
      <div className="shell">
        <p className="muted center">Loading…</p>
      </div>
    );
  }

  if (error || !state) {
    return (
      <div className="shell">
        <p className="form-error center">{error ?? 'Could not open gym data.'}</p>
      </div>
    );
  }

  return <LoadedApp />;
}

function LoadedApp() {
  const {
    state,
    saveError,
    openSession,
    backupDue,
    dismissBackupNudge,
    bumpRestTimer,
    setRestTimerDraft,
  } = useGym();
  const [tab, setTab] = useState<Tab>(state?.program.locked ? 'log' : 'program');
  const [logCategoryId, setLogCategoryId] = useState<string | null>(null);

  const restTimer = state?.logDraft?.restTimer ?? null;
  const clearRest = useCallback(() => {
    void setRestTimerDraft(null).catch(() => undefined);
  }, [setRestTimerDraft]);
  useRestAlert(restTimer, state?.prefs.restAlert ?? true, clearRest);

  if (!state) return null;

  return (
    <div className="shell">
      {saveError && (
        <div className="banner error" role="alert">
          <p>
            Your last change isn’t saved on this phone ({saveError}). Export a backup from Settings
            before closing the app.
          </p>
        </div>
      )}

      {/* Mid-workout is the wrong moment to ask for a backup. */}
      {backupDue && !openSession && tab !== 'settings' && (
        <div className="banner">
          <p>It’s been a while since your last backup.</p>
          <div className="btn-pair">
            <button className="btn primary" type="button" onClick={() => setTab('settings')}>
              Back up
            </button>
            <button
              className="btn ghost"
              type="button"
              onClick={() => void dismissBackupNudge().catch(() => undefined)}
            >
              Not now
            </button>
          </div>
        </div>
      )}

      <main className="main" key={tab}>
        {tab === 'log' && (
          <LogScreen
            categoryId={logCategoryId}
            onSelectCategory={setLogCategoryId}
            onNeedProgram={() => setTab('program')}
          />
        )}
        {tab === 'history' && <HistoryScreen />}
        {tab === 'program' && <ProgramScreen onLocked={() => setTab('log')} />}
        {tab === 'settings' && <SettingsScreen />}
      </main>

      {restTimer && (
        <RestTimerDock
          timer={restTimer}
          activePreset={normalizeRestSeconds(state.prefs.restSeconds)}
          onPreset={(seconds) => void bumpRestTimer(seconds).catch(() => undefined)}
          onExtend30={() => void bumpRestTimer('extend30').catch(() => undefined)}
          onDismiss={clearRest}
        />
      )}

      <nav className="tab-bar" aria-label="Primary">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => setTab(id)}
          >
            <Icon />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
