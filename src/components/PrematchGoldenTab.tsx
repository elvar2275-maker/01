import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  ExternalLink,
  Gem,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { analyzeMatch } from '../lib/analysis';
import type {
  AnalyzedMatch,
  GoldenSignal,
  PrematchGoldenItem,
  ScanRules,
} from '../types';

interface PrematchGoldenTabProps {
  results: PrematchGoldenItem[];
  isScanning: boolean;
  error: string | null;
  lastScanAt: string | null;
  scannedCandidatesCount: number;
  rules: ScanRules;
  selectedIds: Set<string>;
  onScanGolden: () => void;
  onOpenDetails: (match: AnalyzedMatch) => void;
  onToggleSelect: (match: AnalyzedMatch) => void;
}

type CategoryFilter = 'ALL' | GoldenSignal['category'];

const CATEGORY_OPTIONS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'ALL', label: 'Tümü' },
  { id: 'Value', label: 'Value' },
  { id: 'xG', label: 'xG Gol Borcu' },
  { id: 'PPDA', label: 'PPDA Baskı' },
  { id: 'Oran', label: 'Sert Oran Düşüşü' },
  { id: 'Dakika', label: 'Dakika Dağılımı' },
  { id: 'Kadro', label: 'Kadro / Yorgunluk' },
  { id: 'Arşiv', label: 'Oran Arşivi' },
  { id: 'Özel', label: 'İY/MS · Kart · Korner' },
];

function formatTime(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('tr-TR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function PrematchGoldenTab({
  results,
  isScanning,
  error,
  lastScanAt,
  scannedCandidatesCount,
  rules,
  selectedIds,
  onScanGolden,
  onOpenDetails,
  onToggleSelect,
}: PrematchGoldenTabProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [onlyTopGolden, setOnlyTopGolden] = useState(false);

  const enrichedResults = useMemo(() => {
    return results.map((item) => ({
      ...item,
      analyzed: analyzeMatch(item.match, rules),
    }));
  }, [results, rules]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      ALL: results.length,
      Value: 0,
      xG: 0,
      PPDA: 0,
      Oran: 0,
      Dakika: 0,
      Kadro: 0,
      Arşiv: 0,
      Özel: 0,
    };
    for (const item of results) {
      const seen = new Set<GoldenSignal['category']>();
      for (const sig of item.signals) {
        if (!seen.has(sig.category)) {
          counts[sig.category] += 1;
          seen.add(sig.category);
        }
      }
    }
    return counts;
  }, [results]);

  const filteredItems = useMemo(() => {
    return enrichedResults
      .map((item) => {
        const visibleSignals = item.signals.filter((sig) => {
          if (categoryFilter !== 'ALL' && sig.category !== categoryFilter) return false;
          if (onlyTopGolden && sig.badge !== 'ALTIN FIRSAT') return false;
          return true;
        });
        return { ...item, visibleSignals };
      })
      .filter((item) => item.visibleSignals.length > 0);
  }, [enrichedResults, categoryFilter, onlyTopGolden]);

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/70 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="inline-flex items-center gap-2 text-amber-700 dark:text-amber-400 text-xs font-bold uppercase tracking-wide">
              <Gem className="w-4 h-4" />
              <span>Maç Öncesi Altın Değerinde Avantajlar</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
              Başlamamış Maçlarda Otomatik Fırsat Radarı
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Başlamamış karşılaşmaları tek tek tıklamadan tarar;{' '}
              <strong className="text-slate-800 dark:text-slate-200">xG gol borcu</strong>,{' '}
              <strong className="text-slate-800 dark:text-slate-200">PPDA ön alan baskısı</strong>,{' '}
              <strong className="text-slate-800 dark:text-slate-200">sert oran düşüşü</strong>,{' '}
              <strong className="text-slate-800 dark:text-slate-200">dakika bazlı gol dağılımı</strong>,{' '}
              <strong className="text-slate-800 dark:text-slate-200">kadro eksiği/yorgunluk</strong>,{' '}
              <strong className="text-slate-800 dark:text-slate-200">tarihsel oran arşivi</strong> ve{' '}
              <strong className="text-slate-800 dark:text-slate-200">Value Bet</strong> sinyallerini
              tek ekranda toplar.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onScanGolden}
              disabled={isScanning}
              className="px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:bg-amber-600/60 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {isScanning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Fırsatlar Taranıyor...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  <span>Maç Öncesi Fırsatları Tara</span>
                </>
              )}
            </button>
          </div>
        </div>

        {(lastScanAt || scannedCandidatesCount > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                Taranan maç öncesi aday:{' '}
                <strong className="font-mono-tabular text-slate-800 dark:text-slate-200">
                  {scannedCandidatesCount}
                </strong>
              </span>
              <span>
                Altın/Avantajlı sinyal veren maç:{' '}
                <strong className="font-mono-tabular text-amber-700 dark:text-amber-400">
                  {results.length}
                </strong>
              </span>
            </div>
            {lastScanAt && (
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                Son tarama: {formatTime(lastScanAt)}
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORY_OPTIONS.map((opt) => {
              const active = categoryFilter === opt.id;
              const count = categoryCounts[opt.id];
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCategoryFilter(opt.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950 font-semibold'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                  {results.length > 0 && (
                    <span className="ml-1 font-mono-tabular opacity-75">({count})</span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setOnlyTopGolden((prev) => !prev)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              onlyTopGolden
                ? 'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-600'
                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Sadece Altın Fırsatlar</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-4 flex items-start gap-2.5 text-xs sm:text-sm text-red-800 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {isScanning && results.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Loader2 className="w-7 h-7 animate-spin text-amber-600 dark:text-amber-400 mx-auto" />
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Yaklaşan maçların xG, PPDA, Oran Arşivi, Dakika ve Kadro verileri taranıyor...
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Bu işlem yaklaşan bültenden en fazla 14 maçı paralel olarak analiz eder (yaklaşık 3–6 saniye).
          </p>
        </div>
      ) : results.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Gem className="w-8 h-8 text-amber-500 mx-auto" />
          <div className="text-base font-bold text-slate-900 dark:text-white">
            Maç Öncesi Fırsatlar Henüz Taranmadı
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
            Yukarıdaki <strong className="text-slate-900 dark:text-white">Maç Öncesi Fırsatları Tara</strong>{' '}
            butonuna bastığınızda başlamamış maçlar arasından xG gol borcu, PPDA baskısı, oran
            düşüşü ve Value fırsatı yakalanan karşılaşmalar burada listelenir.
          </p>
          <button
            type="button"
            onClick={onScanGolden}
            className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Gem className="w-3.5 h-3.5" />
            <span>Şimdi Tara</span>
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Seçilen filtreye uygun sinyal bulunamadı.
          </div>
          <button
            type="button"
            onClick={() => {
              setCategoryFilter('ALL');
              setOnlyTopGolden(false);
            }}
            className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
          >
            Filtreleri Temizle
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredItems.map((item) => {
            const { analyzed, visibleSignals } = item;
            const isSelected = selectedIds.has(analyzed.id);

            return (
              <div
                key={analyzed.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4 hover:border-amber-300 dark:hover:border-amber-700 transition-colors"
              >
                <div className="space-y-3.5">
                  {/* Match Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                          {analyzed.league}
                        </span>
                        <span>•</span>
                        <span className="font-mono-tabular">
                          {analyzed.date} {analyzed.kickoff}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                        {analyzed.homeTeam}{' '}
                        <span className="text-slate-400 font-normal">vs</span>{' '}
                        {analyzed.awayTeam}
                      </h3>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        1.30 Tercihi
                      </div>
                      <div className="font-mono-tabular text-sm font-bold text-emerald-700 dark:text-emerald-400">
                        {analyzed.recommendedMarket}
                        {analyzed.recommendedOdds ? ` @ ${analyzed.recommendedOdds.toFixed(2)}` : ''}
                      </div>
                    </div>
                  </div>

                  {/* xG, PPDA, Best Value Strip */}
                  <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 p-2.5 text-[11px]">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Ort. xG (Ev / Dep)</div>
                      <div className="font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        {item.xgHome !== null ? item.xgHome.toFixed(2) : '—'} /{' '}
                        {item.xgAway !== null ? item.xgAway.toFixed(2) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">PPDA (Ev / Dep)</div>
                      <div className="font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        {item.ppdaHome !== null ? item.ppdaHome.toFixed(1) : '—'} /{' '}
                        {item.ppdaAway !== null ? item.ppdaAway.toFixed(1) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">En İyi Value</div>
                      <div className="font-mono-tabular font-bold text-amber-700 dark:text-amber-400 mt-0.5 truncate">
                        {item.bestValuePick?.isValue && item.bestValuePick.riskTier !== 'high_risk'
                          ? `${item.bestValuePick.market} (%${item.bestValuePick.modelProbPct.toFixed(0)} · ${item.bestValuePick.valueMultiplier?.toFixed(2)}x)`
                          : 'Nötr'}
                      </div>
                    </div>
                  </div>

                  {item.specificPredictions && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg bg-slate-50/70 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 p-2.5 text-[11px]">
                      <div>
                        <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          İY / MS Tahmini
                        </div>
                        <div className="font-mono-tabular font-bold text-slate-900 dark:text-white mt-0.5">
                          {item.specificPredictions.htFt.topPicks[0]?.code ?? '—'}{' '}
                          <span className="font-normal text-slate-500 dark:text-slate-400">
                            %{item.specificPredictions.htFt.topPicks[0]?.probPct ?? '—'}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                          İY 0.5Ü %{item.specificPredictions.htFt.htOver05Pct}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          Korner ({item.specificPredictions.corners.expectedTotal.toFixed(1)})
                        </div>
                        <div className="font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5 truncate">
                          {item.specificPredictions.corners.recommendedPick}
                        </div>
                        <div className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                          %{item.specificPredictions.corners.recommendedProbPct} · Adil{' '}
                          {item.specificPredictions.corners.fairOdds.toFixed(2)}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          Sarı Kart ({item.specificPredictions.yellowCards.expectedTotal.toFixed(1)})
                        </div>
                        <div className="font-semibold text-amber-700 dark:text-amber-400 mt-0.5 truncate">
                          {item.specificPredictions.yellowCards.recommendedPick}
                        </div>
                        <div className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                          %{item.specificPredictions.yellowCards.recommendedProbPct} · Adil{' '}
                          {item.specificPredictions.yellowCards.fairOdds.toFixed(2)}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          Kırmızı Kart Riski
                        </div>
                        <div
                          className={`font-semibold mt-0.5 truncate ${
                            item.specificPredictions.redCard.probPct >= 26
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {item.specificPredictions.redCard.recommendedPick}
                        </div>
                        <div className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                          Risk %{item.specificPredictions.redCard.probPct} ·{' '}
                          {item.specificPredictions.redCard.riskLevel}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Golden Signals List */}
                  <div className="space-y-2">
                    {visibleSignals.map((sig) => {
                      const isTop = sig.badge === 'ALTIN FIRSAT';
                      const isAdv = sig.badge === 'AVANTAJLI';

                      return (
                        <div
                          key={sig.id}
                          className={`rounded-lg border p-3 space-y-1.5 ${
                            isTop
                              ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-300 dark:border-amber-700/80'
                              : isAdv
                              ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/70'
                              : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                title="Maç Öncesi Altın Değerinde Avantaj — Mutlaka İncelenmeli"
                                className="inline-flex items-center"
                              >
                                <Gem
                                  className={`w-3.5 h-3.5 ${
                                    isTop
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : isAdv
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-sky-600 dark:text-sky-400'
                                  }`}
                                />
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${
                                  isTop
                                    ? 'bg-amber-200 text-amber-950 dark:bg-amber-900/80 dark:text-amber-200'
                                    : isAdv
                                    ? 'bg-emerald-200 text-emerald-950 dark:bg-emerald-900/80 dark:text-emerald-200'
                                    : 'bg-sky-200 text-sky-950 dark:bg-sky-900/80 dark:text-sky-200'
                                }`}
                              >
                                {sig.badge}
                              </span>
                              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                {sig.category}
                              </span>
                            </div>
                          </div>

                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {sig.title}
                          </div>

                          <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                            {sig.plainSummary}
                          </p>

                          <div className="rounded bg-emerald-900/10 dark:bg-emerald-950/60 border border-emerald-700/20 dark:border-emerald-800/60 px-2.5 py-1.5 text-[11px] font-medium text-emerald-950 dark:text-emerald-300">
                            <strong>Ne Yapmalı?</strong> {sig.bettingTip}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => onOpenDetails(analyzed)}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Detayı Gör (5 Sekme)</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleSelect(analyzed)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                        : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800'
                    }`}
                  >
                    {isSelected ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Piramitte</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>Piramite Ekle</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
