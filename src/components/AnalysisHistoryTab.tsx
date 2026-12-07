import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  HelpCircle,
  History,
  RefreshCw,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { AnalysisHistoryEntry, AnalysisHistoryStatus } from '../types';

type HistoryFilter = 'ALL' | 'LIVE' | 'PREMATCH' | 'WON' | 'LOST' | 'PENDING';

interface AnalysisHistoryTabProps {
  entries: AnalysisHistoryEntry[];
  isSettling: boolean;
  lastSettledAt: string | null;
  settleError: string | null;
  onSettleNow: () => void;
  onManualStatus: (id: string, status: AnalysisHistoryStatus) => void;
  onDeleteEntry: (id: string) => void;
  onClearHistory: () => void;
}

const FILTER_OPTIONS: Array<{ id: HistoryFilter; label: string }> = [
  { id: 'ALL', label: 'Tümü' },
  { id: 'LIVE', label: 'Canlı' },
  { id: 'PREMATCH', label: 'Maç Öncesi' },
  { id: 'WON', label: 'Tuttu' },
  { id: 'LOST', label: 'Yattı' },
  { id: 'PENDING', label: 'Bekleyen' },
];

function formatLoggedTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('tr-TR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function sourceLabel(tag?: AnalysisHistoryEntry['sourceTag'], mode?: 'live' | 'prematch'): string {
  if (mode === 'live' || tag === 'live') return 'Canlı';
  if (tag === 'golden') return 'Fırsat Radarı';
  if (tag === 'paste') return 'Bülten';
  return 'Maç Öncesi';
}

export function AnalysisHistoryTab({
  entries,
  isSettling,
  lastSettledAt,
  settleError,
  onSettleNow,
  onManualStatus,
  onDeleteEntry,
  onClearHistory,
}: AnalysisHistoryTabProps) {
  const [filter, setFilter] = useState<HistoryFilter>('ALL');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const stats = useMemo(() => {
    const won = entries.filter((e) => e.status === 'won').length;
    const lost = entries.filter((e) => e.status === 'lost').length;
    const pending = entries.filter((e) => e.status === 'pending').length;
    const unknown = entries.filter((e) => e.status === 'unknown').length;
    const settledTotal = won + lost;
    const winRatePct = settledTotal > 0 ? Math.round((won / settledTotal) * 100) : null;

    const liveWon = entries.filter((e) => e.mode === 'live' && e.status === 'won').length;
    const liveLost = entries.filter((e) => e.mode === 'live' && e.status === 'lost').length;
    const preWon = entries.filter((e) => e.mode === 'prematch' && e.status === 'won').length;
    const preLost = entries.filter((e) => e.mode === 'prematch' && e.status === 'lost').length;

    return {
      total: entries.length,
      won,
      lost,
      pending,
      unknown,
      winRatePct,
      liveRate:
        liveWon + liveLost > 0 ? Math.round((liveWon / (liveWon + liveLost)) * 100) : null,
      preRate: preWon + preLost > 0 ? Math.round((preWon / (preWon + preLost)) * 100) : null,
    };
  }, [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (filter === 'LIVE' && e.mode !== 'live') return false;
      if (filter === 'PREMATCH' && e.mode !== 'prematch') return false;
      if (filter === 'WON' && e.status !== 'won') return false;
      if (filter === 'LOST' && e.status !== 'lost') return false;
      if (filter === 'PENDING' && e.status !== 'pending') return false;
      if (q) {
        const hay = `${e.homeTeam} ${e.awayTeam} ${e.league} ${e.recommendedMarket} ${e.rationale}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, filter, query]);

  const renderStatusLabel = (entry: AnalysisHistoryEntry) => {
    if (entry.status === 'won') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Tuttu</span>
        </span>
      );
    }
    if (entry.status === 'lost') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-400">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Yattı</span>
        </span>
      );
    }
    if (entry.status === 'unknown') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
          <HelpCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Belirsiz</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Bekleniyor</span>
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* KPI Özet Kartları */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Kayıtlı Analiz (7 Gün)</div>
          <div className="font-mono-tabular text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {stats.total}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            7 gün dolunca otomatik silinir
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Tuttu / Yattı</div>
          <div className="font-mono-tabular text-2xl font-bold mt-1 flex items-baseline gap-2">
            <span className="text-emerald-700 dark:text-emerald-400">{stats.won}</span>
            <span className="text-slate-400 text-base font-normal">/</span>
            <span className="text-red-700 dark:text-red-400">{stats.lost}</span>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {stats.unknown > 0 ? `${stats.unknown} belirsiz kayıt` : 'Sonuçlanan tahminler'}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Başarı Oranı</div>
          <div className="font-mono-tabular text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {stats.winRatePct !== null ? `%${stats.winRatePct}` : '-'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono-tabular">
            Canlı: {stats.liveRate !== null ? `%${stats.liveRate}` : '-'} · Maç Öncesi:{' '}
            {stats.preRate !== null ? `%${stats.preRate}` : '-'}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Sonuç Bekleyen</div>
          <div className="font-mono-tabular text-2xl font-bold text-amber-700 dark:text-amber-400 mt-1">
            {stats.pending}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {lastSettledAt
              ? `Son kontrol: ${formatLoggedTime(lastSettledAt)}`
              : 'Maç bitiminde otomatik çekilir'}
          </div>
        </div>
      </div>

      {/* Üst Filtre ve Kontrol Çubuğu */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 dark:bg-emerald-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Takım, lig veya tahmin ara..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-600"
              />
            </div>

            <button
              type="button"
              onClick={onSettleNow}
              disabled={isSettling || stats.pending === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-500 text-white transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSettling ? 'animate-spin' : ''}`} />
              <span>{isSettling ? 'Skorlar Çekiliyor...' : 'Sonuçları Güncelle'}</span>
            </button>

            {entries.length > 0 &&
              (confirmClear ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClearHistory();
                      setConfirmClear(false);
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-red-700 hover:bg-red-800 text-white cursor-pointer"
                  >
                    Evet, Sil
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Vazgeç
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Temizle</span>
                </button>
              ))}
          </div>
        </div>

        {settleError && (
          <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
            {settleError}
          </div>
        )}
      </div>

      {/* Kayıt Listesi */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <History className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            {entries.length === 0
              ? 'Henüz kaydedilmiş analiz yok'
              : 'Seçili filtreye uygun kayıt bulunamadı'}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Tarayıcı, Maç Öncesi Fırsatlar veya Canlı Maç sekmesinde maç taradığınızda verilen
            tahminler dakika ve skor bilgisiyle buraya otomatik kaydedilir; 7 gün sonunda silinir.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Kayıt · Mod</th>
                  <th className="py-3 px-4">Karşılaşma</th>
                  <th className="py-3 px-4">Verilen Analiz</th>
                  <th className="py-3 px-4">Final Skor</th>
                  <th className="py-3 px-4 text-right">Sonuç & İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filtered.map((entry) => (
                  <tr
                    key={entry.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3.5 px-4 align-top whitespace-nowrap">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        {entry.mode === 'live' ? (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            Canlı {entry.loggedMinute || ''}
                            {entry.scoreAtLog ? ` · ${entry.scoreAtLog}` : ''}
                          </span>
                        ) : (
                          <span>
                            {sourceLabel(entry.sourceTag, entry.mode)}
                            {entry.kickoff && entry.kickoff !== '--:--' ? ` · ${entry.kickoff}` : ''}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
                        {formatLoggedTime(entry.loggedAt)}
                        {entry.liveXgAtLog ? ` · xG ${entry.liveXgAtLog}` : ''}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 align-top min-w-[200px]">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {entry.homeTeam} – {entry.awayTeam}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {entry.league} · {entry.matchDate}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 align-top max-w-md">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {entry.recommendedMarket}
                        {entry.recommendedOdds ? (
                          <span className="ml-1.5 font-mono-tabular text-emerald-700 dark:text-emerald-400">
                            @ {entry.recommendedOdds.toFixed(2)}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed line-clamp-2">
                        {entry.rationale}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 align-top whitespace-nowrap font-mono-tabular">
                      {entry.finalScore ? (
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white text-sm">
                            {entry.finalScore}
                          </div>
                          {entry.finalCorners && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Korner {entry.finalCorners}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">-</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                      <div className="flex flex-col items-end gap-1.5">
                        {renderStatusLabel(entry)}
                        {entry.settlementNote && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 max-w-[210px] truncate">
                            {entry.settlementNote}
                          </span>
                        )}
                        <div className="inline-flex items-center gap-1 mt-0.5">
                          <button
                            type="button"
                            onClick={() => onManualStatus(entry.id, 'won')}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                              entry.status === 'won'
                                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-emerald-700 dark:hover:text-emerald-400'
                            }`}
                          >
                            Tuttu
                          </button>
                          <button
                            type="button"
                            onClick={() => onManualStatus(entry.id, 'lost')}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                              entry.status === 'lost'
                                ? 'border-red-600 text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-700 dark:hover:text-red-400'
                            }`}
                          >
                            Yattı
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteEntry(entry.id)}
                            aria-label="Kaydı sil"
                            className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
