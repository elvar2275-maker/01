import { Fragment, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Plus, Trash2, Users } from 'lucide-react';
import type { AnalyzedMatch, SquadReport } from '../types';

interface MatchTableProps {
  matches: AnalyzedMatch[];
  isScanning: boolean;
  error: string | null;
  selectedIds: Set<string>;
  onToggleSelect: (match: AnalyzedMatch) => void;
  onRemoveMatch: (id: string) => void;
  onSquadUpdated: (matchId: string, report: SquadReport) => void;
  onOpenDetails: (match: AnalyzedMatch) => void;
  onQuickScan: () => void;
  onSwitchToPaste: () => void;
}

const MONTH_SHORT_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

function formatMatchDateKickoff(dateStr: string | undefined, kickoff: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return kickoff;
  const now = new Date();
  const todayTr = now.toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  const tomorrowTr = new Date(now.getTime() + 86400000).toLocaleDateString('en-CA', {
    timeZone: 'Europe/Istanbul',
  });
  if (dateStr === todayTr) return `Bugün · ${kickoff}`;
  if (dateStr === tomorrowTr) return `Yarın · ${kickoff}`;
  const [, m, d] = dateStr.split('-');
  const monthIdx = Math.max(0, Math.min(11, parseInt(m, 10) - 1));
  return `${parseInt(d, 10)} ${MONTH_SHORT_TR[monthIdx]} · ${kickoff}`;
}

export function MatchTable({
  matches,
  isScanning,
  error,
  selectedIds,
  onToggleSelect,
  onRemoveMatch,
  onSquadUpdated,
  onOpenDetails,
  onQuickScan,
  onSwitchToPaste,
}: MatchTableProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadingSquadId, setLoadingSquadId] = useState<string | null>(null);

  const handleAnalyzeSquad = async (match: AnalyzedMatch) => {
    setLoadingSquadId(match.id);
    try {
      const res = await fetch('/api/analyze-squad', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          espnEventId: match.espnEventId,
          espnLeagueSlug: match.espnLeagueSlug,
          homeTeam: match.homeTeam,
          awayTeam: match.awayTeam,
          includeWebSearch: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data.report) {
        onSquadUpdated(match.id, data.report);
      }
    } catch {
      // keep existing UI intact
    } finally {
      setLoadingSquadId(null);
    }
  };

  if (isScanning) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-900 dark:text-white">
            Canlı fikstür ve iki taraflı aktif maçlar taranıyor...
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            1.30 bandı &amp; 2.5 Üst banko sinyalleri kontrol ediliyor
          </span>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
              <div className="space-y-2 flex-1">
                <div className="h-3.5 w-36 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-4 w-64 bg-slate-100 dark:bg-slate-800/70 rounded" />
              </div>
              <div className="flex items-center gap-4">
                <div className="h-5 w-14 bg-slate-100 dark:bg-slate-800/70 rounded" />
                <div className="h-5 w-14 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-8 w-24 bg-slate-100 dark:bg-slate-800/70 rounded" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-xl p-6 space-y-3">
        <div className="text-sm font-semibold text-red-700 dark:text-red-400">
          Tarama sırasında bir sorun oluştu
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">{error}</p>
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={onQuickScan}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-emerald-700 hover:bg-slate-800 dark:hover:bg-emerald-800 rounded-lg cursor-pointer"
          >
            Tekrar Dene
          </button>
          <button
            type="button"
            onClick={onSwitchToPaste}
            className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
          >
            Bülten Yapıştır ile Devam Et
          </button>
        </div>
      </div>
    );
  }

  if (matches.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-4">
        <div className="max-w-xl mx-auto space-y-2">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Henüz taranmış maç yok veya seçili filtreye uyan maç bulunamadı
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Canlı fikstür verisiyle bugünün maçlarını tarayabilir, İddaa/Nesine/Mackolik bültenini
            yapıştırabilir veya yukarıdan tek maç ekleyebilirsiniz. 2.5 Üst oranı ~1.30 olan maçlar
            otomatik elenmez; doğrudan banko 1.5 Üst sinyali ve yüksek tempo adayı olarak listelenir.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={onQuickScan}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer"
          >
            Günün Maçlarını Tara
          </button>
          <button
            type="button"
            onClick={onSwitchToPaste}
            className="px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
          >
            Bülten Metni Yapıştır
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-[12px] font-semibold text-slate-600 dark:text-slate-300">
              <th className="py-3 px-4">Karşılaşma ve Lig</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">1.5 Üst</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">2.5 Üst</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">KG Var</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">Gol / KG %</th>
              <th className="py-3 px-4">Piramit Strateji Sinyali</th>
              <th className="py-3 px-4 text-right whitespace-nowrap">İşlem</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
            {matches.map((m) => {
              const selected = selectedIds.has(m.id);
              const expanded = expandedId === m.id;
              const goalAvgStr =
                m.combinedGoalAvg === null ? '—' : `${m.combinedGoalAvg.toFixed(2)} gol`;
              const bttsStr = m.bttsRatePct === null ? '—' : `%${Math.round(m.bttsRatePct)} KG`;
              const hRed = m.homeRedCards ?? 0;
              const aRed = m.awayRedCards ?? 0;
              const hasRed = hRed > 0 || aRed > 0;

              return (
                <Fragment key={m.id}>
                  <tr
                    onClick={() => onOpenDetails(m)}
                    title="Detaylı istatistik, kadro ve oyuncu istatistiklerini aç"
                    className={`transition-colors cursor-pointer ${
                      hasRed
                        ? 'bg-red-50/50 dark:bg-red-950/25 hover:bg-red-50/80 dark:hover:bg-red-950/40'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <td className="py-3.5 px-4 min-w-[260px]">
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                        <span>{m.league}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">{formatMatchDateKickoff(m.date, m.kickoff)}</span>
                        {m.twoSidedActive && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                              İki Taraflı Aktif
                            </span>
                          </>
                        )}
                        {m.cornerSignal && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-sky-700 dark:text-sky-400 font-medium">
                              Korner Baskısı
                            </span>
                          </>
                        )}
                        {hasRed && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 font-semibold text-[11px]"
                            title={m.redCardNotes?.join(' · ') || 'Maçta kırmızı kart var'}
                          >
                            <span className="inline-block w-2 h-2.5 rounded-[1px] bg-red-600" />
                            <span>
                              Kırmızı Kart ({hRed}-{aRed})
                            </span>
                          </span>
                        )}
                      </div>

                      <div className="font-semibold text-slate-900 dark:text-white mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1">
                          {hRed > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-mono-tabular text-red-600 dark:text-red-400">
                              <span className="inline-block w-2 h-2.5 rounded-[1px] bg-red-600" />
                              {hRed > 1 ? hRed : ''}
                            </span>
                          )}
                          <span>{m.homeTeam}</span>
                        </span>
                        <span className="text-slate-400 dark:text-slate-500 font-normal">–</span>
                        <span className="inline-flex items-center gap-1">
                          <span>{m.awayTeam}</span>
                          {aRed > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-mono-tabular text-red-600 dark:text-red-400">
                              <span className="inline-block w-2 h-2.5 rounded-[1px] bg-red-600" />
                              {aRed > 1 ? aRed : ''}
                            </span>
                          )}
                        </span>
                      </div>

                      {hasRed && m.redCardNotes && m.redCardNotes.length > 0 && (
                        <div className="text-[11px] font-medium text-red-700 dark:text-red-400 mt-0.5">
                          {m.redCardNotes.join(' · ')}
                        </div>
                      )}
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                        {m.tempoNote}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 text-right font-mono-tabular whitespace-nowrap">
                      <span
                        className={
                          m.strategyBucket === 'OVER_15_SAFE'
                            ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-700 dark:text-slate-300'
                        }
                      >
                        {m.oddsOver15 === null ? '—' : m.oddsOver15.toFixed(2)}
                      </span>
                    </td>

                    <td className="py-3.5 px-3 text-right font-mono-tabular whitespace-nowrap">
                      <div
                        className={
                          m.over15BankoSignal
                            ? 'font-semibold text-amber-700 dark:text-amber-400'
                            : 'text-slate-700 dark:text-slate-300'
                        }
                      >
                        {m.oddsOver25 === null ? '—' : m.oddsOver25.toFixed(2)}
                      </div>
                      {m.over15BankoSignal && (
                        <div className="text-[11px] font-sans font-medium text-amber-700 dark:text-amber-400">
                          Banko 1.5
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-3 text-right font-mono-tabular whitespace-nowrap text-slate-700 dark:text-slate-300">
                      {m.oddsBttsYes === null ? '—' : m.oddsBttsYes.toFixed(2)}
                    </td>

                    <td className="py-3.5 px-3 text-right font-mono-tabular whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
                      <div>{goalAvgStr}</div>
                      <div className="text-slate-500 dark:text-slate-400">{bttsStr}</div>
                    </td>

                    <td className="py-3.5 px-4 min-w-[200px]">
                      <div className="flex items-baseline gap-2">
                        <span
                          className={`font-semibold text-xs ${
                            m.strategyBucket === 'OVER_25_DIRECT'
                              ? 'text-amber-700 dark:text-amber-400'
                              : m.strategyBucket === 'OVER_15_SAFE'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : m.strategyBucket === 'TEAM_GOAL'
                              ? 'text-indigo-700 dark:text-indigo-400'
                              : m.strategyBucket === 'CORNER_PRESSURE'
                              ? 'text-sky-700 dark:text-sky-400'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {m.recommendedMarket}
                        </span>
                        {m.recommendedOdds !== null && (
                          <span className="font-mono-tabular text-xs font-semibold text-slate-900 dark:text-white">
                            @ {m.recommendedOdds.toFixed(2)}
                          </span>
                        )}
                      </div>

                      {m.squadWarningNote && (
                        <div
                          className={`text-[11px] mt-0.5 line-clamp-1 ${
                            m.teamGoalSquadBlocked
                              ? 'text-red-700 dark:text-red-400 font-medium'
                              : 'text-indigo-700 dark:text-indigo-400'
                          }`}
                        >
                          {m.squadWarningNote}
                        </div>
                      )}

                      {m.cornerProfileNote && m.strategyBucket === 'CORNER_PRESSURE' && (
                        <div className="text-[11px] text-sky-700 dark:text-sky-400 mt-0.5 line-clamp-1">
                          {m.cornerProfileNote}
                        </div>
                      )}

                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                        {m.impliedProbPct !== null && (
                          <span className="font-mono-tabular">Örtük %{m.impliedProbPct}</span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedId(expanded ? null : m.id);
                          }}
                          className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-0.5 underline underline-offset-2 cursor-pointer"
                        >
                          <span>Gerekçe</span>
                          {expanded ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSelect(m);
                          }}
                          disabled={m.recommendedOdds === null}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                            selected
                              ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                          }`}
                        >
                          {selected ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Piramitte</span>
                            </>
                          ) : (
                            <>
                              <Plus className="w-3.5 h-3.5" />
                              <span>Ekle</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveMatch(m.id);
                          }}
                          title="Listeden kaldır"
                          aria-label={`${m.homeTeam} - ${m.awayTeam} maçını kaldır`}
                          className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>

                  {expanded && (
                    <tr className="bg-slate-50/70 dark:bg-slate-800/50">
                      <td
                        colSpan={7}
                        className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              Analiz Gerekçesi:{' '}
                            </span>
                            {m.rationale}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleAnalyzeSquad(m);
                            }}
                            disabled={loadingSquadId === m.id}
                            className="px-2.5 py-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Users className="w-3 h-3" />
                            <span>
                              {loadingSquadId === m.id
                                ? 'Kadro Okunuyor...'
                                : 'Kadro & Sakat/Cezalı Oku'}
                            </span>
                          </button>
                        </div>

                        {m.squadReport && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                            {[m.squadReport.home, m.squadReport.away].map((team) => (
                              <div
                                key={team.teamName}
                                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md p-2.5 space-y-1"
                              >
                                <div className="font-semibold text-slate-900 dark:text-white">
                                  {team.teamName}
                                </div>
                                <div className="text-slate-600 dark:text-slate-300">{team.note}</div>
                                {team.absentKeyPlayers.length > 0 && (
                                  <div className="text-red-700 dark:text-red-400">
                                    Eksik / Kadrodışı: {team.absentKeyPlayers.join(', ')}
                                  </div>
                                )}
                              </div>
                            ))}
                            {m.squadReport.webInjuryNote && (
                              <div className="md:col-span-2 text-slate-700 dark:text-slate-300">
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  Sakat/Cezalı Özeti:{' '}
                                </span>
                                {m.squadReport.webInjuryNote}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
