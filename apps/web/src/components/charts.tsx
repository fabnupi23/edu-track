import { useId, useState } from "react";
import { formatNumber } from "../lib/format";
import { niceTicks } from "../lib/ticks";

/**
 * Charts are plain SVG/HTML (no chart library, nothing inline-styled, so they work under the
 * strict Content-Security-Policy). One series each, so no legend: the title says what is
 * plotted. Every chart has a table view, and values are never encoded by colour alone.
 */

export interface HistogramBin {
  from: number;
  to: number;
  count: number;
}

const WIDTH = 560;
const HEIGHT = 220;
const PAD = { top: 16, right: 12, bottom: 36, left: 36 };
const BAR_MAX = 24;

/** Grade distribution: one column per 10-point band, with the passing line marked. */
export function Histogram({
  bins,
  threshold,
  title,
}: {
  bins: HistogramBin[];
  threshold: number;
  title: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();
  const max = Math.max(1, ...bins.map((b) => b.count));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] ?? 1;
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const band = plotW / bins.length;
  const barW = Math.min(BAR_MAX, band - 6);
  const y = (count: number) => PAD.top + plotH - (count / top) * plotH;
  const x = (percent: number) => PAD.left + (percent / 100) * plotW;

  return (
    <figure className="chart">
      <figcaption className="chart-header">
        <span id={titleId} className="chart-title">
          {title}
        </span>
        <button type="button" className="link-button" onClick={() => setAsTable((v) => !v)}>
          {asTable ? "Show chart" : "Show as table"}
        </button>
      </figcaption>
      {asTable ? (
        <table className="table compact">
          <thead>
            <tr>
              <th scope="col">Grade band</th>
              <th scope="col" className="num">
                Students
              </th>
            </tr>
          </thead>
          <tbody>
            {bins.map((b) => (
              <tr key={b.from}>
                <td>{bandLabel(b)}</td>
                <td className="num">{b.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="chart-plot">
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            role="img"
            aria-labelledby={titleId}
            className="chart-svg"
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(t)} y2={y(t)} className="grid" />
                <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">
                  {t}
                </text>
              </g>
            ))}
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={PAD.top + plotH}
              y2={PAD.top + plotH}
              className="axis"
            />
            {bins.map((b, i) => {
              const cx = PAD.left + band * i + band / 2;
              const h = PAD.top + plotH - y(b.count);
              return (
                <g
                  key={b.from}
                  className="bar-group"
                  tabIndex={0}
                  role="img"
                  aria-label={`${bandLabel(b)}: ${b.count} ${b.count === 1 ? "student" : "students"}`}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                >
                  {/* Hit target bigger than the mark. */}
                  <rect x={cx - band / 2} y={PAD.top} width={band} height={plotH} className="hit" />
                  {b.count > 0 ? (
                    <path d={columnPath(cx - barW / 2, y(b.count), barW, h)} className="bar" />
                  ) : null}
                  {/* Band edges are labelled (0, 10, …), like the pass line drawn on the same scale. */}
                  <text
                    x={PAD.left + band * i}
                    y={HEIGHT - PAD.bottom + 16}
                    textAnchor="middle"
                    className="tick"
                  >
                    {b.from}
                  </text>
                </g>
              );
            })}
            <text
              x={WIDTH - PAD.right}
              y={HEIGHT - PAD.bottom + 16}
              textAnchor="middle"
              className="tick"
            >
              100
            </text>
            <g className="threshold">
              <line x1={x(threshold)} x2={x(threshold)} y1={PAD.top - 4} y2={PAD.top + plotH} />
              <text x={x(threshold) + 4} y={PAD.top + 6} className="threshold-label">
                Pass {formatNumber(threshold)} %
              </text>
            </g>
            <text
              x={PAD.left + plotW / 2}
              y={HEIGHT - 4}
              textAnchor="middle"
              className="axis-title"
            >
              Current grade (%)
            </text>
          </svg>
          {hover !== null && bins[hover] ? (
            <div className="chart-tooltip" role="status">
              <strong>{bandLabel(bins[hover])}</strong>
              <span>
                {bins[hover].count} {bins[hover].count === 1 ? "student" : "students"}
              </span>
            </div>
          ) : null}
        </div>
      )}
    </figure>
  );
}

export interface MeterRow {
  key: string;
  label: string;
  value: number;
  max: number;
  /** Text shown at the bar's end (one number). */
  display: string;
  hint?: string;
}

/** Meter list: a name, a bar against its own limit and one figure per row. */
export function MeterList({ rows, title }: { rows: MeterRow[]; title: string }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className="chart">
      <figcaption className="chart-header">
        <span className="chart-title">{title}</span>
        <button type="button" className="link-button" onClick={() => setAsTable((v) => !v)}>
          {asTable ? "Show chart" : "Show as table"}
        </button>
      </figcaption>
      {asTable ? (
        <table className="table compact">
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{r.label}</th>
                <td className="num">{r.display}</td>
                {r.hint ? <td>{r.hint}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ul className="meter-list">
          {rows.map((r) => (
            <li key={r.key} className="meter-row">
              <span className="meter-label" title={r.hint}>
                {r.label}
              </span>
              <Meter value={r.value} max={r.max} label={`${r.label}: ${r.display}`} />
              <span className="meter-value">{r.display}</span>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

/** A single ratio against its limit: same-ramp track with a filled bar. */
export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <svg
      className="meter"
      viewBox="0 0 100 8"
      preserveAspectRatio="none"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <rect x="0" y="0" width="100" height="8" rx="4" className="meter-track" />
      {ratio > 0 ? (
        <rect
          x="0"
          y="0"
          width={Math.max(2, ratio * 100)}
          height="8"
          rx="4"
          className="meter-fill"
        />
      ) : null}
    </svg>
  );
}

function bandLabel(b: HistogramBin): string {
  return b.to >= 100 ? `${b.from}–100 %` : `${b.from}–${b.to} %`;
}

/** Column with a 4px rounded data end and a square base. */
function columnPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
