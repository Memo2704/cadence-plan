import { useEffect, useState } from 'react';
import { api, type Histogram as Data } from '../api';
import type { Scale } from '../scale';
import { formatDate, hours } from '../time';

interface Props {
  projectId: string;
  resourceUid: number;
  scale: Scale;
  /** bumps whenever the project changes so the load is re-read from the engine */
  version: number;
  height: number;
  /** draw the time labels under the bars (when the histogram is not under the Gantt header) */
  axis?: boolean;
}

/** Load histogram in the Gantt's own time scale (work vs. calendar capacity per bucket). */
export function Histogram({ projectId, resourceUid, scale, version, height, axis }: Props) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .histogram(projectId, resourceUid, scale.t0, scale.t1, scale.bucket)
      .then((d) => live && (setData(d), setError(null)))
      .catch((e) => live && setError(String(e.message ?? e)));
    return () => {
      live = false;
    };
  }, [projectId, resourceUid, scale.t0, scale.t1, scale.bucket, version]);

  if (error) return <div className="hist-msg">{error}</div>;
  if (!data) return <div className="hist-msg">Cargando…</div>;
  const pad = axis ? 24 : 18;
  const max = Math.max(1, ...data.buckets.map((b) => Math.max(b.workHours, b.capacityHours)));
  const y = (h: number) => height - pad - (h / max) * (height - pad - 8);
  return (
    <svg width={scale.width} height={height} className="histogram" role="img" aria-label={`Carga de ${data.name}`}>
      {data.buckets.map((b, i) => {
        const x1 = scale.x(b.start) + 1;
        const w = Math.max(1, scale.x(b.end) - scale.x(b.start) - 2);
        const over = b.workHours > b.capacityHours + 1e-6;
        const okH = Math.min(b.workHours, b.capacityHours);
        return (
          <g key={i} data-tip={`${formatDate(b.start)}: ${hours(b.workHours)} de trabajo, ${hours(b.capacityHours)} disponibles${over ? '\nSobreasignado: más trabajo que horas disponibles' : ''}`}>
            {b.capacityHours > 0 && <line x1={x1} x2={x1 + w} y1={y(b.capacityHours)} y2={y(b.capacityHours)} className="capacity" />}
            {okH > 0 && <rect x={x1} y={y(okH)} width={w} height={y(0) - y(okH)} className="load" />}
            {over && <rect x={x1} y={y(b.workHours)} width={w} height={y(okH) - y(b.workHours)} className="overload" />}
          </g>
        );
      })}
      <line x1={0} x2={scale.width} y1={y(0)} y2={y(0)} className="axis" />
      {axis &&
        scale.bottom.map((t, i) =>
          t.w >= 24 ? (
            <text key={i} x={t.x + t.w / 2} y={height - 6} textAnchor="middle" className="tier-label">{t.label}</text>
          ) : null,
        )}
    </svg>
  );
}
