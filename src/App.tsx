import { useState } from 'react';
import { api, type TemplateView } from './api';
import { ProgramTab } from './ProgramTab';
import { ProgressTab } from './ProgressTab';
import { RestBar } from './RestBar';
import {
  DEFAULT_REST_PREFS,
  isRestPrefs,
  isRestTimer,
  restAfterSet,
  type RestTimer,
} from './restTimer';
import { SettingsTab } from './SettingsTab';
import { UndoProvider } from './UndoProvider';
import { UndoToast } from './UndoToast';
import { usePhoneState } from './usePhoneState';
import { WorkoutTab } from './WorkoutTab';

const TABS = [
  ['workout', 'Workout', 'M3 9v6M6 7v10M18 7v10M21 9v6M6 12h12'],
  ['progress', 'Progress', 'M4 19V5M4 19h16M8 15l4-5 3 3 5-6'],
  ['program', 'Program', 'M5 4h14v16H5zM9 9h6M9 13h6'],
  ['settings', 'Settings', 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4'],
] as const;

type Tab = (typeof TABS)[number][0];

export function App() {
  const [tab, setTab] = useState<Tab>('workout');
  /** Undefined: whichever workout is still open. Null: the start screen. */
  const [workoutId, setWorkoutId] = useState<string | null | undefined>(undefined);
  const [restPrefs, setRestPrefs] = usePhoneState('gym.rest', DEFAULT_REST_PREFS, isRestPrefs);
  const [rest, setRest] = usePhoneState<RestTimer | null>('gym.restTimer', null, isRestTimer);

  function openWorkout(id: string) {
    setWorkoutId(id);
    setTab('workout');
  }

  async function startWorkout(template: TemplateView | null) {
    const { workouts } = await api.workouts(50);
    const open = workouts.find((workout) => !workout.completed_at);
    if (open && !window.confirm(`${open.name} is still open. Start another one anyway?`)) {
      openWorkout(open.id);
      return;
    }
    openWorkout((await api.startWorkout(template?.id ?? null)).id);
  }

  return (
    <UndoProvider>
      <div className="shell">
        <main key={tab} className="main">
          {tab === 'workout' && (
            <WorkoutTab
              workoutId={workoutId}
              onOpen={setWorkoutId}
              onStart={startWorkout}
              onLogged={(exercise) => setRest(restAfterSet(exercise, restPrefs))}
              onClosed={() => {
                setWorkoutId(null);
                setRest(null);
              }}
              onProgram={() => setTab('program')}
              onSettings={() => setTab('settings')}
            />
          )}
          {tab === 'progress' && (
            <ProgressTab
              onResume={openWorkout}
              onDeleted={(id) => {
                if (id === workoutId) setWorkoutId(undefined);
              }}
            />
          )}
          {tab === 'program' && <ProgramTab onStart={startWorkout} />}
          {tab === 'settings' && <SettingsTab rest={restPrefs} onRest={setRestPrefs} />}
        </main>

        <div className="dock">
          <UndoToast />
          {rest && (
            <RestBar
              timer={rest}
              preset={restPrefs.seconds}
              onChange={setRest}
              onPreset={(seconds) => setRestPrefs({ ...restPrefs, seconds })}
            />
          )}
          <nav className="tabs" aria-label="Main">
            {TABS.map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                className={id === tab ? 'tab on' : 'tab'}
                aria-current={id === tab ? 'page' : undefined}
                onClick={() => setTab(id)}
              >
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d={icon} />
                </svg>
                {label}
              </button>
            ))}
          </nav>
        </div>
      </div>
    </UndoProvider>
  );
}
