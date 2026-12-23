import { ImportPanel } from './ImportPanel';
import { OutboxPanel } from './OutboxPanel';
import { REST_PRESETS, type RestPrefs } from './restTimer';
import { TargetsPanel } from './TargetsPanel';

export function SettingsTab({
  rest,
  onRest,
}: {
  rest: RestPrefs;
  onRest: (prefs: RestPrefs) => void;
}) {
  return (
    <section className="screen">
      <header className="screen-head">
        <h1>Settings</h1>
      </header>
      <section className="card panel">
        <h2>Rest timer</h2>
        <label className="toggle">
          <span>Start when I log a set</span>
          <input
            type="checkbox"
            checked={rest.auto}
            onChange={(event) => onRest({ ...rest, auto: event.target.checked })}
          />
        </label>
        <div className="segments" role="group" aria-label="Usual rest">
          {REST_PRESETS.map((seconds) => (
            <button
              key={seconds}
              type="button"
              className={seconds === rest.seconds ? 'segment on' : 'segment'}
              aria-pressed={seconds === rest.seconds}
              onClick={() => onRest({ ...rest, seconds })}
            >
              {seconds}s
            </button>
          ))}
        </div>
      </section>
      <TargetsPanel />
      <OutboxPanel />
      <ImportPanel />
    </section>
  );
}
