import { Flame, TrendingUp } from 'lucide-react';
import type { ShotMapAnalysis } from '../types';

interface LiveXgFlowChartProps {
  shotMap: ShotMapAnalysis;
  homeTeam: string;
  awayTeam: string;
}

export function LiveXgFlowChart({ shotMap, homeTeam, awayTeam }: LiveXgFlowChartProps) {
  const timeline = shotMap.xgTimeline ?? [];
  if (timeline.length === 0) return null;

  const maxMin = Math.max(90, ...timeline.map((p) => p.minute));
  const maxXg = Math.max(
    1.2,
    ...timeline.map((p) => Math.max(p.homeCumXg, p.awayCumXg))
  );
  const yCeiling = Math.ceil(maxXg * 2) / 2;

  const width = 640;
  const height = 180;
  const padL = 36;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const toX = (m: number) => padL + (Math.min(maxMin, Math.max(0, m)) / maxMin) * plotW;
  const toY = (xg: number) => padT + plotH - (Math.min(yCeiling, Math.max(0, xg)) / yCeiling) * plotH;

  const buildPath = (pick: (p: (typeof timeline)[number]) => number) =>
    timeline
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.minute).toFixed(1)} ${toY(pick(p)).toFixed(1)}`)
      .join(' ');

  const buildArea = (pick: (p: (typeof timeline)[number]) => number) => {
    const line = buildPath(pick);
    const last = timeline[timeline.length - 1];
    const first = timeline[0];
    return `${line} L ${toX(last.minute).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${toX(first.minute).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
  };

  const homePath = buildPath((p) => p.homeCumXg);
  const awayPath = buildPath((p) => p.awayCumXg);
  const homeArea = buildArea((p) => p.homeCumXg);
  const awayArea = buildArea((p) => p.awayCumXg);

  const recent15H = shotMap.recent15HomeXg ?? 0;
  const recent15A = shotMap.recent15AwayXg ?? 0;

  return (
    <section className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/50 dark:bg-slate-950/60 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-100">
            Canlı xG Akışı (Kümülatif Gol Beklentisi)
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-tabular">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
            <span>
              {homeTeam}: {shotMap.home.liveXg.toFixed(2)} xG
              {recent15H > 0 ? ` (Son 15dk: +${recent15H.toFixed(2)})` : ''}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-sky-700 dark:text-sky-400">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-500 inline-block" />
            <span>
              {awayTeam}: {shotMap.away.liveXg.toFixed(2)} xG
              {recent15A > 0 ? ` (Son 15dk: +${recent15A.toFixed(2)})` : ''}
            </span>
          </span>
        </div>
      </div>

      {shotMap.xgDivergenceAlert && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50/90 dark:bg-amber-950/40 px-3 py-2 text-xs font-medium text-amber-950 dark:text-amber-200 flex items-start gap-2">
          <Flame className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>{shotMap.xgDivergenceAlert}</span>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label="Kümülatif xG akış grafiği"
        >
          {/* Horizontal grid lines */}
          {[0, 0.5, 1].map((frac) => {
            const val = yCeiling * frac;
            const y = toY(val);
            return (
              <g key={frac}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="#94a3b8"
                  strokeOpacity="0.2"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 6}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9.5"
                  fill="#64748b"
                  fontFamily="monospace"
                >
                  {val.toFixed(1)}
                </text>
              </g>
            );
          })}

          {/* Vertical minute markers */}
          {[0, 45, 75, 90].map((minTick) => {
            if (minTick > maxMin) return null;
            const x = toX(minTick);
            return (
              <g key={minTick}>
                <line
                  x1={x}
                  y1={padT}
                  x2={x}
                  y2={padT + plotH}
                  stroke="#94a3b8"
                  strokeOpacity="0.2"
                />
                <text
                  x={x}
                  y={height - 6}
                  textAnchor="middle"
                  fontSize="9.5"
                  fill="#64748b"
                  fontFamily="monospace"
                >
                  {minTick}&apos;
                </text>
              </g>
            );
          })}

          {/* Areas & Curves */}
          <path d={homeArea} fill="#10b981" fillOpacity="0.1" />
          <path d={awayArea} fill="#0ea5e9" fillOpacity="0.1" />
          <path
            d={homePath}
            fill="none"
            stroke="#10b981"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={awayPath}
            fill="none"
            stroke="#0ea5e9"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Goal event markers */}
          {timeline
            .filter((p) => p.eventLabel)
            .map((p, idx) => {
              const isHomeGoal = p.eventLabel?.includes(homeTeam);
              const cx = toX(p.minute);
              const cy = toY(isHomeGoal ? p.homeCumXg : p.awayCumXg);
              return (
                <g key={`${p.minute}-${idx}`}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r="4.2"
                    fill="#f59e0b"
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  >
                    <title>{p.eventLabel}</title>
                  </circle>
                </g>
              );
            })}
        </svg>
      </div>
    </section>
  );
}
