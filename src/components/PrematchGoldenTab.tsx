import React, { useMemo, useState } from 'react';
import type { PrematchGoldenItem } from '../types';

interface PrematchGoldenTabProps {
  results?: PrematchGoldenItem[];
  candidatesCount?: number;
  lastScannedAt?: string | null;
  isScanning?: boolean;
  error?: string | null;
  onScanGolden: () => void;
  onLogHistory?: (item: PrematchGoldenItem, market: string, odds: number) => void;
}

export const PrematchGoldenTab: React.FC<PrematchGoldenTabProps> = ({
  results = [],
  candidatesCount = 0,
  lastScannedAt = null,
  isScanning = false,
  error = null,
  onScanGolden,
  onLogHistory,
}) => {
  const [selectedFilter, setSelectedFilter] = useState<string>('Tümü');
  const [onlyGolden, setOnlyGolden] = useState<boolean>(false);

  const safeResults = Array.isArray(results) ? results.filter(Boolean) : [];

  const filteredResults = useMemo(() => {
    return safeResults.filter((item) => {
      if (onlyGolden && (item?.score ?? 0) < 75) return false;
      if (selectedFilter !== 'Tümü' && item?.signalType !== selectedFilter) return false;
      return true;
    });
  }, [safeResults, onlyGolden, selectedFilter]);

  const filters = [
    'Tümü',
    'Value',
    'xG Gol Borcu',
    'PPDA Baskı',
    'Sert Oran Düşüşü',
    'Dakika Dağılımı',
    'Kadro/Yorgunluk',
    'Oran Arşivi',
    'İY/MS-Kart-Korner',
  ];

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">Maç Öncesi Altın Fırsatlar</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Aday maç sayısı: {candidatesCount}
            {lastScannedAt ? ` · Son tarama: ${new Date(lastScannedAt).toLocaleTimeString('tr-TR')}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onScanGolden}
          disabled={isScanning}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950"
        >
          {isScanning ? 'Taranıyor...' : 'Maç Öncesi Fırsatları Tara'}
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-950/40 border border-red-500/40 text-xs text-red-200">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {filters.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setSelectedFilter(f)}
            className={`px-2.5 py-1 text-xs rounded-lg border ${
              selectedFilter === f
                ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold'
                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
            }`}
          >
            {f}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setOnlyGolden((v) => !v)}
          className={`px-2.5 py-1 text-xs rounded-lg border ${
            onlyGolden
              ? 'bg-emerald-600 text-white border-emerald-600'
              : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
          }`}
        >
          Sadece Altın Fırsatlar
        </button>
      </div>

      {filteredResults.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg">
          Gösterilecek fırsat bulunamadı. Butona basarak tarama başlatabilirsin.
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filteredResults.map((item) => {
            const odds = typeof item?.recommendedOdds === 'number' ? item.recommendedOdds : 1.3;
            const market = item?.recommendedMarket || '1.5 Üst';
            return (
              <div
                key={item.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
              >
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{item.league}</span>
                  <span>Skor: %{item?.score ?? 75}</span>
                </div>
                <div className="font-semibold text-sm">
                  {item.homeTeam} - {item.awayTeam}
                </div>
                <div className="text-xs text-emerald-400">
                  {market} · Oran: {odds.toFixed(2)}
                </div>
                {item.reason && (
                  <p className="text-xs text-slate-400">{item.reason}</p>
                )}
                {onLogHistory && (
                  <button
                    type="button"
                    onClick={() => onLogHistory(item, market, odds)}
                    className="px-2.5 py-1 text-xs rounded bg-slate-800 hover:bg-slate-700 text-white"
                  >
                    Geçmişe Kaydet
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default PrematchGoldenTab;
