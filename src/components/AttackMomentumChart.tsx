import { Flame } from 'lucide-react';
import type { AttackMomentumAnalysis } from '../types';

interface AttackMomentumChartProps {
  momentum: AttackMomentumAnalysis;
  homeTeam: string;
  awayTeam: string;
}

export function AttackMomentumChart({
  momentum,
  homeTeam,
  awayTeam,
}: AttackMomentumChartProps) {
  const { intervals, recentHomePct, recentAwayPct, summaryText, dominantSide } = momentum;

  return (
    <section className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/50 dark:bg-slate-950/60 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Flame className="w-4 h-4 text-rose-500" />
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-100">
            Baskı / Momentum Grafiği (Attack Momentum)
          </h4>
        </div>
        <span
          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
            dominantSide === 'home'
              ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
              : dominantSide === 'away'
              ? 'bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-300'
              : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
          }`}
        >
          {summaryText}
        </span>
      </div>

      {/* Live 15-min Pressure Direction Bar */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] font-semibold">
          <span className="text-emerald-700 dark:text-emerald-400">
            {homeTeam} (%{recentHomePct})
          </span>
          <span className="text-slate-500 dark:text-slate-400">Baskı Yönü</span>
          <span className="text-rose-600 dark:text-rose-400">
            (%{recentAwayPct}) {awayTeam}
          </span>
        </div>
        <div className="h-2.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 flex">
          <div
            className="bg-emerald-600 transition-all duration-300"
            style={{ width: `${recentHomePct}%` }}
          />
          <div
            className="bg-rose-500 transition-all duration-300"
            style={{ width: `${recentAwayPct}%` }}
          />
        </div>
      </div>

      {/* Minute-by-Minute Bars */}
      {intervals.length > 1 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-1.5">
          <div className="relative h-28 flex items-center gap-1">
            {/* Zero baseline */}
            <div className="absolute left-0 right-0 top-1/2 h-px bg-slate-300 dark:bg-slate-700" />
            {intervals.map((iv) => {
              const absPct = Math.max(6, Math.min(100, Math.abs(iv.netPressure)));
              const isHome = iv.netPressure >= 0;
              return (
                <div
                  key={iv.label}
                  title={`${iv.label}' · ${homeTeam}: ${iv.homeScore} | ${awayTeam}: ${iv.awayScore}`}
                  className="flex-1 h-full flex flex-col justify-center items-center relative group"
                >
                  {/* Top half (Home) */}
                  <div className="w-full h-1/2 flex items-end justify-center pb-px">
                    {isHome && iv.netPressure !== 0 && (
                      <div
                        className="w-full max-w-[16px] rounded-t bg-emerald-500/90 group-hover:bg-emerald-400 transition-all"
                        style={{ height: `${absPct}%` }}
                      />
                    )}
                  </div>
                  {/* Bottom half (Away) */}
                  <div className="w-full h-1/2 flex items-start justify-center pt-px">
                    {!isHome && (
                      <div
                        className="w-full max-w-[16px] rounded-b bg-rose-500/90 group-hover:bg-rose-400 transition-all"
                        style={{ height: `${absPct}%` }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono-tabular text-slate-400">
            <span>1&apos;</span>
            <span>45&apos; (İY)</span>
            <span>{intervals[intervals.length - 1]?.minuteEnd}&apos;</span>
          </div>
        </div>
      )}
    </section>
  );
}
