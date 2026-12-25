import { useEffect, useId, useRef, useState } from 'react';
import { formatDateKeyCompact, parseDateKey } from './dates';
import { trimNum } from './ids';

export type ChartPoint = { id: string; date: string; value: number; label: string };

const HEIGHT = 190;
const PAD = { top: 14, right: 14, bottom: 24, left: 38 };

/** Up to five round tick values covering the data. */
export function niceTicks(min: number, max: number): number[] {
  const span = max - min || Math.max(1, Math.abs(max) * 0.1);
  const rough = span / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? 10 * power;
  let start = Math.floor(min / step) * step;
  // Keep an unchanged lift off the bottom edge of the chart.
  if (min === max && start === min) start = Math.max(0, start - step);
  const ticks = [start];
  while (ticks[ticks.length - 1] < max || ticks.length < 2) {
    ticks.push(Math.round((ticks[ticks.length - 1] + step) * 1000) / 1000);
  }
  return ticks;
}

export function LineChart({ title, points }: { title: string; points: ChartPoint[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [active, setActive] = useState<number | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const values = points.map((point) => point.value);
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  const times = points.map((point) => parseDateKey(point.date).getTime());
  const first = times[0];
  const span = times[times.length - 1] - first;

  const x = (index: number) =>
    span === 0
      ? PAD.left + (width - PAD.left - PAD.right) / 2
      : PAD.left + ((times[index] - first) / span) * (width - PAD.left - PAD.right);
  const y = (value: number) =>
    PAD.top + (1 - (value - low) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom);

  const path = points.map((point, i) => `${i ? 'L' : 'M'}${x(i)},${y(point.value)}`).join('');
  const latest = points.length - 1;
  const shown = active ?? latest;

  function pickNearest(clientX: number, target: Element) {
    const at = clientX - target.getBoundingClientRect().left;
    let nearest = 0;
    for (let i = 1; i < points.length; i += 1) {
      if (Math.abs(x(i) - at) <= Math.abs(x(nearest) - at)) nearest = i;
    }
    setActive(nearest);
  }

  return (
    <figure className="chart">
      <figcaption>
        <span id={titleId}>{title}</span>
        <span className="chart-readout">
          <strong>{points[shown].label}</strong> {formatDateKeyCompact(points[shown].date)}
        </span>
      </figcaption>
      <div ref={box}>
        <svg
          width={width}
          height={HEIGHT}
          role="group"
          tabIndex={0}
          aria-labelledby={titleId}
          onPointerDown={(event) => pickNearest(event.clientX, event.currentTarget)}
          onPointerMove={(event) => pickNearest(event.clientX, event.currentTarget)}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') setActive(Math.max(0, shown - 1));
            if (event.key === 'ArrowRight') setActive(Math.min(latest, shown + 1));
          }}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                className="grid"
                x1={PAD.left}
                x2={width - PAD.right}
                y1={y(tick)}
                y2={y(tick)}
              />
              <text x={PAD.left - 8} y={y(tick)} dy="0.35em" textAnchor="end">
                {trimNum(tick)}
              </text>
            </g>
          ))}
          <text
            x={span === 0 ? x(0) : PAD.left}
            y={HEIGHT - 6}
            textAnchor={span === 0 ? 'middle' : 'start'}
          >
            {formatDateKeyCompact(points[0].date)}
          </text>
          {span > 0 && (
            <text x={width - PAD.right} y={HEIGHT - 6} textAnchor="end">
              {formatDateKeyCompact(points[latest].date)}
            </text>
          )}
          {active !== null && (
            <line
              className="crosshair"
              x1={x(active)}
              x2={x(active)}
              y1={PAD.top}
              y2={HEIGHT - PAD.bottom}
            />
          )}
          <path className="series" d={path} />
          <circle className="marker" cx={x(shown)} cy={y(points[shown].value)} r="5" />
        </svg>
      </div>
    </figure>
  );
}
