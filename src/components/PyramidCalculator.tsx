import { useMemo } from 'react';
import { Trash2 } from 'lucide-react';
import { calculatePyramid } from '../lib/analysis';
import type { AnalyzedMatch } from '../types';

interface PyramidCalculatorProps {
  selectedMatches: AnalyzedMatch[];
  onRemoveMatch: (id: string) => void;
  onClearSlip: () => void;
  startBankroll: number;
  onStartBankrollChange: (val: number) => void;
  customOdds: number;
  onCustomOddsChange: (val: number) => void;
  stepsCount: number;
  onStepsCountChange: (val: number) => void;
  takeProfitPct: number;
  onTakeProfitPctChange: (val: number) => void;
}

export function PyramidCalculator({
  selectedMatches,
  onRemoveMatch,
  onClearSlip,
  startBankroll,
  onStartBankrollChange,
  customOdds,
  onCustomOddsChange,
  stepsCount,
  onStepsCountChange,
  takeProfitPct,
  onTakeProfitPctChange,
}: PyramidCalculatorProps) {
  const slipOdds = useMemo(() => {
    const valid = selectedMatches.filter((m) => m.recommendedOdds && m.recommendedOdds > 1);
    if (valid.length === 0) return null;
    const product = valid.reduce((acc, m) => acc * (m.recommendedOdds ?? 1), 1);
    return Math.round(product * 100) / 100;
  }, [selectedMatches]);

  const effectiveOdds = slipOdds ?? customOdds;

  const steps = useMemo(
    () => calculatePyramid(startBankroll, effectiveOdds, stepsCount, takeProfitPct),
    [startBankroll, effectiveOdds, stepsCount, takeProfitPct]
  );

  const lastStep = steps[steps.length - 1];
  const formatTry = (val: number) =>
    `${new Intl.NumberFormat('tr-TR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(val)} ₺`;

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Aktif Piramit Basamağı Kuponu
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Tarayıcıdan seçtiğiniz maçlar burada otomatik birleşir ve bileşik basamak oranını
              belirler.
            </p>
          </div>
          {selectedMatches.length > 0 && (
            <button
              type="button"
              onClick={onClearSlip}
              className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
            >
              Kuponu Temizle
            </button>
          )}
        </div>

        {selectedMatches.length === 0 ? (
          <div className="py-5 px-4 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-600 dark:text-slate-300">
            Henüz piramit kuponuna maç eklemediniz. Aşağıdaki basamak tablosu şu an manuel hedef oran
            (<span className="font-mono-tabular font-semibold">{customOdds.toFixed(2)}</span>)
            üzerinden hesaplanıyor.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {selectedMatches.map((m) => (
              <div
                key={m.id}
                className="px-4 py-3 flex items-center justify-between gap-4 text-sm"
              >
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {m.homeTeam} – {m.awayTeam}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {m.league} · {m.recommendedMarket}
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <span className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                    {m.recommendedOdds?.toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveMatch(m.id)}
                    aria-label="Maçı kupondan çıkar"
                    className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
            <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/70 flex items-center justify-between text-xs font-semibold">
              <span className="text-slate-700 dark:text-slate-300">
                Toplam Kupon Oranı ({selectedMatches.length} maç)
              </span>
              <span className="font-mono-tabular text-base text-slate-900 dark:text-white">
                {effectiveOdds.toFixed(2)}
              </span>
            </div>
          </div>
        )}
      </section>

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Başlangıç Kasası (₺)
            </label>
            <input
              type="number"
              min="10"
              step="50"
              value={startBankroll}
              onChange={(e) => onStartBankrollChange(parseFloat(e.target.value) || 1000)}
              className="w-full h-10 px-3 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Basamak Oranı {slipOdds ? '(Kupon Aktif)' : '(Hedef)'}
            </label>
            <input
              type="number"
              min="1.05"
              max="5.00"
              step="0.01"
              disabled={Boolean(slipOdds)}
              value={effectiveOdds}
              onChange={(e) => onCustomOddsChange(parseFloat(e.target.value) || 1.3)}
              className="w-full h-10 px-3 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white disabled:opacity-60"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Piramit Basamak Sayısı
            </label>
            <input
              type="number"
              min="1"
              max="20"
              value={stepsCount}
              onChange={(e) => onStepsCountChange(parseInt(e.target.value, 10) || 10)}
              className="w-full h-10 px-3 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Adım Başı Kâr Kilidi (%)
            </label>
            <input
              type="number"
              min="0"
              max="50"
              step="5"
              value={takeProfitPct}
              onChange={(e) => onTakeProfitPctChange(parseFloat(e.target.value) || 0)}
              className="w-full h-10 px-3 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {lastStep && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-200 dark:border-slate-800 pt-4 text-sm">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {stepsCount}. Basamak Sonu Toplam
              </div>
              <div className="font-mono-tabular text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                {formatTry(startBankroll + lastStep.netProfitCumulative)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Net Kâr</div>
              <div className="font-mono-tabular text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                +{formatTry(lastStep.netProfitCumulative)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Toplam Getiri (ROI)</div>
              <div className="font-mono-tabular text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                %{lastStep.roiPct.toFixed(1)}
              </div>
            </div>
          </div>
        )}

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <th className="py-2.5 px-4">Basamak</th>
                <th className="py-2.5 px-4 text-right">Giriş Kasası</th>
                <th className="py-2.5 px-4 text-right">Oran</th>
                <th className="py-2.5 px-4 text-right">Brüt Dönüş</th>
                <th className="py-2.5 px-4 text-right">Ayrılan Kâr</th>
                <th className="py-2.5 px-4 text-right">Sonraki Kasa</th>
                <th className="py-2.5 px-4 text-right">Kümülatif ROI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono-tabular text-xs">
              {steps.map((s) => (
                <tr key={s.step} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                    Adım {s.step}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300">
                    {formatTry(s.startStake)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300">
                    {s.odds.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-semibold text-slate-900 dark:text-white">
                    {formatTry(s.grossReturn)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-500 dark:text-slate-400">
                    {formatTry(s.withdrawnProfit)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatTry(s.nextStake)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300">
                    +{s.roiPct.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
