import { useState } from 'react';
import { AlertTriangle, Crosshair, Flame } from 'lucide-react';
import type { ShotMapAnalysis, ShotMapPoint } from '../types';

interface PitchShotMapProps {
  shotMap: ShotMapAnalysis;
  homeTeam: string;
  awayTeam: string;
}

const OUTCOME_LABEL: Record<ShotMapPoint['outcome'], string> = {
  goal: 'Gol',
  saved: 'İsabetli (Kurtarıldı)',
  post: 'Direkten Döndü',
  blocked: 'Bloke Edildi',
  missed: 'İsabetsiz',
};

export function PitchShotMap({ shotMap, homeTeam, awayTeam }: PitchShotMapProps) {
  const [selectedShot, setSelectedShot] = useState<ShotMapPoint | null>(null);
  const { home, away, shots, qualityWarning } = shotMap;

  return (
    <section className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/50 dark:bg-slate-950/60 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Crosshair className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-100">
            Canlı xG &amp; Şut Haritası (Tehlike Bölgeleri)
          </h4>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 border border-amber-200 inline-block" />
            <span>Gol</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
            <span>İsabetli / Direk</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-400 dark:bg-slate-500 inline-block" />
            <span>İsabetsiz / Blok</span>
          </span>
        </div>
      </div>

      {qualityWarning && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs flex items-start gap-2 ${
            qualityWarning.includes('Tuzağı') || qualityWarning.includes('Düşük')
              ? 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-200'
              : 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-700 text-emerald-950 dark:text-emerald-200'
          }`}
        >
          {qualityWarning.includes('Tuzağı') || qualityWarning.includes('Düşük') ? (
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          ) : (
            <Flame className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          )}
          <span className="font-medium leading-relaxed">{qualityWarning}</span>
        </div>
      )}

      {/* Home vs Away Zone Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        {[
          { side: 'home' as const, name: homeTeam, s: home, dir: 'Sağa Hücum →' },
          { side: 'away' as const, name: awayTeam, s: away, dir: '← Sola Hücum' },
        ].map((row) => (
          <div
            key={row.side}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-900 dark:text-white truncate">{row.name}</span>
              <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                {row.dir}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5 font-mono-tabular text-[11px]">
              <div className="bg-slate-50 dark:bg-slate-950 rounded p-1.5 border border-slate-100 dark:border-slate-800">
                <div className="text-[10px] text-slate-500">Canlı xG</div>
                <div className="font-bold text-emerald-700 dark:text-emerald-400">
                  {row.s.liveXg.toFixed(2)}
                </div>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950 rounded p-1.5 border border-slate-100 dark:border-slate-800">
                <div className="text-[10px] text-slate-500">İsabet/Top</div>
                <div className="font-bold text-slate-900 dark:text-white">
                  {row.s.shotsOnTarget}/{row.s.totalShots}
                </div>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950 rounded p-1.5 border border-slate-100 dark:border-slate-800">
                <div className="text-[10px] text-slate-500">C.S. İçi/Dış</div>
                <div className="font-bold text-slate-900 dark:text-white">
                  {row.s.insideBoxShots}/{row.s.outsideBoxShots}
                </div>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950 rounded p-1.5 border border-slate-100 dark:border-slate-800">
                <div className="text-[10px] text-slate-500">Net Fırsat</div>
                <div className="font-bold text-amber-700 dark:text-amber-400">
                  {row.s.bigChances}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* SVG Football Pitch */}
      {shots.length > 0 ? (
        <div className="space-y-2">
          <div className="relative w-full rounded-xl overflow-hidden border border-emerald-900/40 bg-emerald-950">
            <svg
              viewBox="0 0 100 64"
              className="w-full h-auto block select-none"
              role="img"
              aria-label="Canlı şut haritası sahası"
            >
              {/* Pitch stripes */}
              <rect x="0" y="0" width="100" height="64" fill="#064e3b" />
              <rect x="10" y="0" width="10" height="64" fill="#065f46" opacity="0.45" />
              <rect x="30" y="0" width="10" height="64" fill="#065f46" opacity="0.45" />
              <rect x="50" y="0" width="10" height="64" fill="#065f46" opacity="0.45" />
              <rect x="70" y="0" width="10" height="64" fill="#065f46" opacity="0.45" />
              <rect x="90" y="0" width="10" height="64" fill="#065f46" opacity="0.45" />

              {/* Outer boundary */}
              <rect
                x="2"
                y="2"
                width="96"
                height="60"
                fill="none"
                stroke="#6ee7b7"
                strokeOpacity="0.45"
                strokeWidth="0.4"
              />
              {/* Halfway line & center circle */}
              <line
                x1="50"
                y1="2"
                x2="50"
                y2="62"
                stroke="#6ee7b7"
                strokeOpacity="0.45"
                strokeWidth="0.4"
              />
              <circle
                cx="50"
                cy="32"
                r="8.5"
                fill="none"
                stroke="#6ee7b7"
                strokeOpacity="0.45"
                strokeWidth="0.4"
              />
              <circle cx="50" cy="32" r="0.6" fill="#6ee7b7" opacity="0.6" />

              {/* Left penalty box (Home Goal / Away attacks left) */}
              <rect
                x="2"
                y="13"
                width="15.5"
                height="38"
                fill="none"
                stroke="#6ee7b7"
                strokeOpacity="0.5"
                strokeWidth="0.4"
              />
              <rect
                x="2"
                y="23"
                width="5.5"
                height="18"
                fill="none"
                stroke="#6ee7b7"
                strokeOpacity="0.5"
                strokeWidth="0.4"
              />
              <circle cx="12.5" cy="32" r="0.55" fill="#6ee7b7" opacity="0.65" />
              <rect
                x="1"
                y="28"
                width="1"
                height="8"
                fill="none"
                stroke="#d1fae5"
                strokeWidth="0.5"
              />

              {/* Right penalty box (Away Goal / Home attacks right) */}
              <rect
                x="82.5"
                y="13"
                width="15.5"
                height="38"
                fill="none"
                stroke="#6ee7b7"
                strokeOpacity="0.5"
                strokeWidth="0.4"
              />
              <rect
                x="92.5"
                y="23"
                width="5.5"
                height="18"
                fill="none"
                stroke="#6ee7b7"
                strokeOpacity="0.5"
                strokeWidth="0.4"
              />
              <circle cx="87.5" cy="32" r="0.55" fill="#6ee7b7" opacity="0.65" />
              <rect
                x="98"
                y="28"
                width="1"
                height="8"
                fill="none"
                stroke="#d1fae5"
                strokeWidth="0.5"
              />

              {/* Team labels */}
              <text
                x="4"
                y="6"
                fontSize="2.5"
                fill="#a7f3d0"
                opacity="0.85"
                fontWeight="700"
              >
                {awayTeam.slice(0, 18)} Şutları ←
              </text>
              <text
                x="96"
                y="6"
                fontSize="2.5"
                fill="#a7f3d0"
                opacity="0.85"
                fontWeight="700"
                textAnchor="end"
              >
                → {homeTeam.slice(0, 18)} Şutları
              </text>

              {/* Shot Dots */}
              {shots.map((s) => {
                const cx = Math.max(3, Math.min(97, s.x));
                const cy = Math.max(4, Math.min(60, 2 + (s.y / 100) * 60));
                const r = Math.max(1.25, Math.min(3.3, 1.15 + s.xg * 3.8));
                const fill =
                  s.outcome === 'goal'
                    ? '#fbbf24'
                    : s.outcome === 'saved' || s.outcome === 'post'
                    ? '#34d399'
                    : '#cbd5e1';
                const stroke =
                  selectedShot?.id === s.id
                    ? '#ffffff'
                    : s.outcome === 'goal'
                    ? '#fef3c7'
                    : '#022c22';

                return (
                  <g
                    key={s.id}
                    className="cursor-pointer"
                    onMouseEnter={() => setSelectedShot(s)}
                    onClick={() => setSelectedShot(s)}
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={r}
                      fill={fill}
                      fillOpacity={s.outcome === 'missed' || s.outcome === 'blocked' ? 0.65 : 0.95}
                      stroke={stroke}
                      strokeWidth={selectedShot?.id === s.id ? 0.65 : 0.35}
                    />
                    {s.outcome === 'goal' && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={r + 1.1}
                        fill="none"
                        stroke="#fbbf24"
                        strokeOpacity="0.6"
                        strokeWidth="0.35"
                      />
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="text-[11px] px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            {selectedShot ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-tabular font-bold text-slate-500">
                    {selectedShot.clock}
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {selectedShot.player}
                  </span>
                  <span className="text-slate-500">({selectedShot.teamName})</span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200">
                    {selectedShot.zoneLabel}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-bold ${
                      selectedShot.outcome === 'goal'
                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                        : selectedShot.outcome === 'saved' || selectedShot.outcome === 'post'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {OUTCOME_LABEL[selectedShot.outcome]}
                  </span>
                </div>
                <span className="font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400">
                  xG: {selectedShot.xg.toFixed(2)}
                </span>
              </>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">
                Noktaların boyutları şutun gol olasılığını (xG) gösterir; detayı görmek için bir şut
                noktasının üzerine gelin veya tıklayın.
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="text-xs text-slate-500 dark:text-slate-400">
          Detaylı şut koordinatları henüz yayınlanmadı; yukarıdaki ceza sahası özeti canlı takım
          istatistiklerinden hesaplandı.
        </div>
      )}
    </section>
  );
}
