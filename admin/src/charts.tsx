import { barLayout, integerTop, monthLabel, niceMax } from './lib/chart';
import { useState } from 'react';

// The SVG is drawn in these units and scaled to fit its card, which is often
// under half this width. Text is sized for that: 20 units renders at about 10px.
const W = 560;
const H = 150;

/**
 * Bars by month as inline SVG, with no chart library.
 *
 * The picture is for sighted users; the same numbers are also written out as a
 * visually hidden table, which is what a screen reader reads, so nothing is
 * conveyed by the graphic alone.
 */
export function MonthBars({
  title,
  months,
  values,
  unit = '',
  color = 'var(--green)',
  integer = true,
}: {
  title: string;
  months: string[];
  values: number[];
  unit?: string;
  color?: string;
  /** Whole-number axis, for counts. Off for measurements such as kilograms. */
  integer?: boolean;
}) {
  const peak = Math.max(0, ...values.filter(Number.isFinite));
  const top = integer ? integerTop(peak) : niceMax(peak);
  const bars = barLayout(values, W, H, top);
  const total = values.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);

  return (
    <figure className="chart">
      <figcaption>
        <strong>{title}</strong>
        <span className="muted small">
          {' '}
          · {total.toLocaleString('en-IN')} {unit}
        </span>
      </figcaption>

      <svg viewBox={`0 -22 ${W} ${H + 56}`} role="img" aria-label={`${title}, by month`} preserveAspectRatio="xMidYMid meet">
        <title>{title}</title>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1="0" x2={W} y1={H - f * H} y2={H - f * H} className="grid" />
            <text x="2" y={H - f * H - 5} className="tick">
              {Math.round(top * f * 10) / 10}
            </text>
          </g>
        ))}
        {bars.map((b, i) => (
          <g key={months[i]}>
            <rect x={b.x} y={b.y} width={b.width} height={Math.max(b.height, 0)} rx="3" fill={color}>
              <title>{`${months[i]}: ${b.value}${unit ? ` ${unit}` : ''}`}</title>
            </rect>
            <text x={b.x + b.width / 2} y={H + 24} textAnchor="middle" className="tick tick-month">
              {monthLabel(months[i])}
            </text>
          </g>
        ))}
      </svg>

      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">{unit || 'Count'}</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m, i) => (
            <tr key={m}>
              <th scope="row">{m}</th>
              <td>{values[i]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** A horizontal bar inside a table cell. */
export function InlineBar({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="inline-bar" role="img" aria-label={label}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * Line chart by month — like a stock chart: a continuous line connecting data
 * points, with a filled area underneath, hover dots and tooltips.
 *
 * Uses the same SVG viewBox convention as MonthBars so it fits the existing
 * `.chart` card CSS without any extra styles.
 */
export function MonthLine({
  title,
  months,
  values,
  unit = '',
  color = 'var(--green)',
  integer = true,
}: {
  title: string;
  months: string[];
  values: number[];
  unit?: string;
  color?: string;
  integer?: boolean;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const n = months.length;
  const total = values.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
  const peak = Math.max(0, ...values.filter(Number.isFinite));
  const top = integer ? integerTop(peak) : niceMax(peak);

  // Padding so dots at the edges aren't clipped
  const PAD_L = 36;
  const PAD_R = 12;
  const PAD_T = 20;
  const PAD_B = 36; // room for month labels
  const PW = W - PAD_L - PAD_R;
  const PH = H;

  // Map a data point to SVG coordinates inside the padded plot area
  const cx = (i: number) => PAD_L + (n <= 1 ? PW / 2 : (i / (n - 1)) * PW);
  const cy = (v: number) => PAD_T + PH - (top > 0 ? Math.max(0, Math.min(1, v / top)) * PH : 0);

  // Build the SVG path string using cubic Bézier curves for smooth lines
  const pointsXY = values.map((v, i) => ({ x: cx(i), y: cy(Number.isFinite(v) ? v : 0) }));

  function smoothPath(pts: { x: number; y: number }[]): string {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const cp1x = prev.x + (curr.x - prev.x) * 0.4;
      const cp2x = prev.x + (curr.x - prev.x) * 0.6;
      d += ` C ${cp1x} ${prev.y} ${cp2x} ${curr.y} ${curr.x} ${curr.y}`;
    }
    return d;
  }

  const linePath = smoothPath(pointsXY);
  // Area path: same smooth line, then drop to the bottom baseline
  const areaPath = linePath
    + ` L ${pointsXY[pointsXY.length - 1].x} ${PAD_T + PH}`
    + ` L ${pointsXY[0].x} ${PAD_T + PH} Z`;

  const gradId = `lg-${title.replace(/\s+/g, '')}`;
  const hovered = hoveredIndex !== null ? hoveredIndex : null;

  // Tooltip box dimensions
  const TW = 90;
  const TH = 32;

  return (
    <figure className="chart">
      <figcaption>
        <strong>{title}</strong>
        <span className="muted small">
          {' '}· {total.toLocaleString('en-IN')} {unit}
        </span>
      </figcaption>

      <svg
        viewBox={`0 0 ${W} ${PAD_T + PH + PAD_B}`}
        role="img"
        aria-label={`${title}, trend by month`}
        preserveAspectRatio="xMidYMid meet"
        style={{ overflow: 'visible' }}
      >
        <title>{title}</title>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal grid lines at 0, 50%, 100% */}
        {[0, 0.5, 1].map((f) => {
          const gy = PAD_T + PH - f * PH;
          return (
            <g key={f}>
              <line x1={PAD_L} x2={PAD_L + PW} y1={gy} y2={gy} className="grid" />
              <text x={PAD_L - 4} y={gy + 5} textAnchor="end" className="tick">
                {Number.isFinite(top * f) ? Math.round(top * f * 10) / 10 : ''}
              </text>
            </g>
          );
        })}

        {/* Filled area under the line */}
        {pointsXY.length > 0 && (
          <path d={areaPath} fill={`url(#${gradId})`} />
        )}

        {/* The line itself */}
        {pointsXY.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke={color}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Data points + hover hit areas */}
        {pointsXY.map((pt, i) => (
          <g key={months[i]}>
            {/* Invisible wide hit target */}
            <rect
              x={pt.x - 18}
              y={PAD_T}
              width={36}
              height={PH}
              fill="transparent"
              style={{ cursor: 'crosshair' }}
              onMouseEnter={() => setHoveredIndex(i)}
              onMouseLeave={() => setHoveredIndex(null)}
            />

            {/* Dot — always visible, grows on hover */}
            <circle
              cx={pt.x}
              cy={pt.y}
              r={hovered === i ? 6 : 3.5}
              fill={color}
              stroke="#fff"
              strokeWidth={hovered === i ? 2.5 : 1.5}
              style={{ transition: 'r 0.12s, stroke-width 0.12s' }}
              pointerEvents="none"
            />

            {/* Month label below the x-axis */}
            <text
              x={pt.x}
              textAnchor="middle"
              y={PAD_T + PH + 20}
              className="tick tick-month"
            >
              {monthLabel(months[i])}
            </text>

            {/* Tooltip on hover */}
            {hovered === i && (() => {
              const val = values[i];
              const label = `${Number.isFinite(val) ? val.toLocaleString('en-IN') : '—'}${unit ? ' ' + unit : ''}`;
              // Keep tooltip inside the SVG horizontally
              const tx = Math.min(Math.max(pt.x - TW / 2, PAD_L), PAD_L + PW - TW);
              const ty = pt.y - TH - 10 < PAD_T ? pt.y + 14 : pt.y - TH - 10;
              return (
                <g pointerEvents="none">
                  {/* Drop shadow */}
                  <rect x={tx + 2} y={ty + 2} width={TW} height={TH} rx={6} fill="rgba(0,0,0,0.12)" />
                  <rect x={tx} y={ty} width={TW} height={TH} rx={6} fill="var(--forest)" />
                  <text x={tx + TW / 2} y={ty + 13} textAnchor="middle" fontSize={13} fill="#d8f3a2" fontWeight={700}>
                    {monthLabel(months[i])}
                  </text>
                  <text x={tx + TW / 2} y={ty + 26} textAnchor="middle" fontSize={12} fill="#fff">
                    {label}
                  </text>
                  {/* Dashed vertical line from dot to baseline */}
                  <line
                    x1={pt.x} y1={pt.y + 7}
                    x2={pt.x} y2={PAD_T + PH}
                    stroke={color}
                    strokeWidth={1}
                    strokeDasharray="4 3"
                    opacity={0.5}
                  />
                </g>
              );
            })()}
          </g>
        ))}
      </svg>

      {/* Accessible fallback table */}
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">{unit || 'Count'}</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m, i) => (
            <tr key={m}>
              <th scope="row">{m}</th>
              <td>{values[i]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
