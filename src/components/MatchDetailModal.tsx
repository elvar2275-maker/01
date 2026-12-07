import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Award,
  BatteryWarning,
  Check,
  Clock,
  CloudRain,
  Flame,
  Gavel,
  Gem,
  History,
  Home,
  Info,
  Plane,
  Plus,
  RefreshCw,
  Scale,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Users,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import { translatePosition } from '../lib/analysis';
import { postJson } from '../lib/api';
import { PitchShotMap } from './PitchShotMap';
import { LiveXgFlowChart } from './LiveXgFlowChart';
import { AttackMomentumChart } from './AttackMomentumChart';
import type {
  AnalyzedMatch,
  MatchDetailPlayer,
  MatchDetails,
  SeasonPlayerStat,
  SquadReport,
  SubstitutionRecord,
  TeamXgProfile,
} from '../types';

interface MatchDetailModalProps {
  match: AnalyzedMatch | null;
  onClose: () => void;
  isSelected: boolean;
  onToggleSelect: (match: AnalyzedMatch) => void;
  onSquadUpdated: (matchId: string, report: SquadReport) => void;
  onAddToHistory?: (entry: {
    match: AnalyzedMatch;
    market: string;
    odds: number | null;
    rationale: string;
  }) => void;
}

type DetailTab = 'stats' | 'lineups' | 'players' | 'analytics' | 'valueContext';

function fmtNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `%${Math.round(val)}`;
}

function renderFormTokens(formStr: string) {
  const tokens = formStr
    .split('-')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (tokens.length === 0) {
    return <span className="text-xs text-slate-400">—</span>;
  }
  return (
    <div className="flex items-center gap-1">
      {tokens.map((t, idx) => {
        const label = t === 'W' ? 'G' : t === 'D' ? 'B' : t === 'L' ? 'M' : t;
        const cls =
          t === 'W'
            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
            : t === 'D'
            ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border-red-200 dark:border-red-800';
        return (
          <span
            key={`${t}-${idx}`}
            className={`w-5 h-5 rounded text-[10px] font-bold inline-flex items-center justify-center border ${cls}`}
          >
            {label}
          </span>
        );
      })}
    </div>
  );
}

function XgTeamCard({
  profile,
  isHome,
  isLive,
}: {
  profile: TeamXgProfile;
  isHome: boolean;
  isLive?: boolean;
}) {
  const diffPositive = (profile.xgDiff ?? 0) >= 0.2;
  const diffNegative = (profile.xgDiff ?? 0) <= -0.3;
  const showLiveBadge = !isLive && profile.explosionSignal;

  return (
    <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/50 dark:bg-slate-950/50 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {isHome ? 'Ev Sahibi' : 'Deplasman'}
          </div>
          <div className="font-semibold text-sm text-slate-900 dark:text-white">
            {profile.teamName}
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
            showLiveBadge
              ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
              : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
          }`}
        >
          {showLiveBadge && <Gem className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />}
          <span>
            {showLiveBadge
              ? `AVANTAJLI · ${profile.signalLabel}`
              : isLive && profile.explosionSignal
              ? `Maç Önü Formu: ${profile.signalLabel}`
              : profile.signalLabel}
          </span>
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
          <div className="text-[10px] text-slate-500 dark:text-slate-400">Ort. xG (Üretilen)</div>
          <div className="font-mono-tabular font-bold text-base text-emerald-700 dark:text-emerald-400 mt-0.5">
            {fmtNum(profile.recentAvgXg)}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400">
            Gerçek: <span className="font-mono-tabular font-semibold">{fmtNum(profile.recentAvgGoalsFor)}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
          <div className="text-[10px] text-slate-500 dark:text-slate-400">Ort. xGA (Verilen)</div>
          <div className="font-mono-tabular font-bold text-base text-rose-700 dark:text-rose-400 mt-0.5">
            {fmtNum(profile.recentAvgXga)}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400">
            Yenilen: <span className="font-mono-tabular font-semibold">{fmtNum(profile.recentAvgGoalsAgainst)}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
          <div className="text-[10px] text-slate-500 dark:text-slate-400">xG − Gerçek Fark</div>
          <div
            className={`font-mono-tabular font-bold text-base mt-0.5 ${
              diffPositive
                ? 'text-amber-700 dark:text-amber-400'
                : diffNegative
                ? 'text-sky-700 dark:text-sky-400'
                : 'text-slate-800 dark:text-slate-200'
            }`}
          >
            {profile.xgDiff !== null
              ? `${profile.xgDiff > 0 ? '+' : ''}${profile.xgDiff.toFixed(2)}`
              : '—'}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400">
            {diffPositive ? 'Gol Borcu Var' : diffNegative ? 'Verimli Bitiricilik' : 'Dengeli'}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
          <div className="text-[10px] text-slate-500 dark:text-slate-400">Bu Maç xG / xGA</div>
          <div className="font-mono-tabular font-bold text-base text-slate-900 dark:text-slate-100 mt-0.5">
            {profile.matchXg !== null ? `${profile.matchXg.toFixed(2)} / ${fmtNum(profile.matchXga)}` : '—'}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400">Canlı / Maç içi</div>
        </div>
      </div>

      <div className="flex items-center justify-between pt-1 text-xs">
        <span className="text-slate-500 dark:text-slate-400">Son Maçlar Formu:</span>
        {renderFormTokens(profile.recentForm)}
      </div>
    </div>
  );
}

export function MatchDetailModal({
  match,
  onClose,
  isSelected,
  onToggleSelect,
  onSquadUpdated,
  onAddToHistory,
}: MatchDetailModalProps) {
  const [activeTab, setActiveTab] = useState<DetailTab>('stats');
  const [details, setDetails] = useState<MatchDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playerSide, setPlayerSide] = useState<'home' | 'away'>('home');
  const [playerViewMode, setPlayerViewMode] = useState<'season' | 'match'>('season');
  const [wsLiveConnected, setWsLiveConnected] = useState(false);
  const [scanningWebSquad, setScanningWebSquad] = useState(false);
  const [customOddsMap, setCustomOddsMap] = useState<Record<string, string>>({});
  const [savedSpecific, setSavedSpecific] = useState<Record<string, boolean>>({});

  const loadDetails = useCallback(
    async (target: AnalyzedMatch) => {
      setLoading(true);
      setError(null);
      try {
        const data = await postJson<{ details: MatchDetails }>(
          '/api/match-details',
          {
            espnEventId: target.espnEventId,
            espnLeagueSlug: target.espnLeagueSlug,
            homeTeam: target.homeTeam,
            awayTeam: target.awayTeam,
            matchMeta: {
              league: target.league,
              date: target.date,
              oddsOver15: target.oddsOver15,
              oddsOver25: target.oddsOver25,
              favoriteOdds: target.favoriteOdds,
              avgGoalsHome: target.avgGoalsHome,
              avgGoalsAway: target.avgGoalsAway,
              isLive: target.isLive,
              liveMinute: target.liveMinute,
              liveScore: target.liveScore,
              liveNextLine: target.liveNextLine,
              liveNextOdds: target.liveNextOdds,
              homeRedCards: target.homeRedCards ?? 0,
              awayRedCards: target.awayRedCards ?? 0,
              homeShots: target.homeShots,
              awayShots: target.awayShots,
              homeCorners: target.homeCorners,
              awayCorners: target.awayCorners,
            },
          },
          'Maç detayları yüklenemedi.'
        );
        setDetails(data.details);
        if (data.details?.squadReport) {
          onSquadUpdated(target.id, data.details.squadReport);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Maç verileri alınamadı.');
      } finally {
        setLoading(false);
      }
    },
    [onSquadUpdated]
  );

  useEffect(() => {
    if (match) {
      setActiveTab('stats');
      setPlayerSide('home');
      setPlayerViewMode('season');
      setCustomOddsMap({});
      setSavedSpecific({});
      void loadDetails(match);
    } else {
      setDetails(null);
      setWsLiveConnected(false);
      setSavedSpecific({});
    }
  }, [match?.id]);

  // Low-latency WebSocket push subscription while viewing a live ESPN match
  useEffect(() => {
    if (!match?.isLive || !match.espnEventId) {
      setWsLiveConnected(false);
      return;
    }

    let closedByCleanup = false;
    let ws: WebSocket | null = null;
    try {
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${wsProto}//${window.location.host}/ws/live`);

      ws.onopen = () => {
        if (closedByCleanup) return;
        setWsLiveConnected(true);
        ws?.send(
          JSON.stringify({
            type: 'subscribe:match',
            espnEventId: match.espnEventId,
            espnLeagueSlug: match.espnLeagueSlug || 'all',
            homeTeam: match.homeTeam,
            awayTeam: match.awayTeam,
            matchMeta: {
              league: match.league,
              date: match.date,
              oddsOver15: match.oddsOver15,
              oddsOver25: match.oddsOver25,
              favoriteOdds: match.favoriteOdds,
              avgGoalsHome: match.avgGoalsHome,
              avgGoalsAway: match.avgGoalsAway,
              isLive: match.isLive,
              liveMinute: match.liveMinute,
              liveScore: match.liveScore,
              liveNextLine: match.liveNextLine,
              liveNextOdds: match.liveNextOdds,
            },
          })
        );
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'match:update' && msg.espnEventId === match.espnEventId && msg.details) {
            setDetails(msg.details);
            if (msg.details.squadReport) {
              onSquadUpdated(match.id, msg.details.squadReport);
            }
          }
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        if (!closedByCleanup) setWsLiveConnected(false);
      };
      ws.onerror = () => {
        if (!closedByCleanup) setWsLiveConnected(false);
      };
    } catch {
      setWsLiveConnected(false);
    }

    return () => {
      closedByCleanup = true;
      setWsLiveConnected(false);
      if (ws) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'unsubscribe:match' }));
          }
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [match?.id, match?.isLive, match?.espnEventId]);

  useEffect(() => {
    if (!match) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [match, onClose]);

  if (!match) return null;

  const handleWebInjuryScan = async () => {
    setScanningWebSquad(true);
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
        const report: SquadReport = data.report;
        setDetails((prev) => (prev ? { ...prev, squadReport: report } : prev));
        onSquadUpdated(match.id, report);
      }
    } catch {
      // keep existing state
    } finally {
      setScanningWebSquad(false);
    }
  };

  const displayStats =
    details?.stats && details.stats.length > 0
      ? details.stats
      : [
          ...(match.homePossession !== null &&
          match.homePossession !== undefined &&
          match.awayPossession !== null &&
          match.awayPossession !== undefined
            ? [
                {
                  label: 'Topla Oynama (%)',
                  homeValue: `%${match.homePossession}`,
                  awayValue: `%${match.awayPossession}`,
                  homeNum: match.homePossession,
                  awayNum: match.awayPossession,
                },
              ]
            : []),
          ...(match.homeShots !== null &&
          match.homeShots !== undefined &&
          match.awayShots !== null &&
          match.awayShots !== undefined
            ? [
                {
                  label: 'Toplam Şut',
                  homeValue: String(match.homeShots),
                  awayValue: String(match.awayShots),
                  homeNum: match.homeShots,
                  awayNum: match.awayShots,
                },
              ]
            : []),
          ...(match.homeCorners !== null &&
          match.homeCorners !== undefined &&
          match.awayCorners !== null &&
          match.awayCorners !== undefined
            ? [
                {
                  label: 'Korner',
                  homeValue: String(match.homeCorners),
                  awayValue: String(match.awayCorners),
                  homeNum: match.homeCorners,
                  awayNum: match.awayCorners,
                },
              ]
            : []),
          {
            label: 'Kırmızı Kart',
            homeValue: String(match.homeRedCards ?? 0),
            awayValue: String(match.awayRedCards ?? 0),
            homeNum: match.homeRedCards ?? 0,
            awayNum: match.awayRedCards ?? 0,
          },
        ];

  const hasRedCard = (match.homeRedCards ?? 0) > 0 || (match.awayRedCards ?? 0) > 0;
  const activeSquadReport = details?.squadReport ?? match.squadReport;
  const adv = details?.advancedAnalytics;
  const ovc = details?.oddsValueContext;

  const sortPlayers = (list: MatchDetailPlayer[]) =>
    [...list].sort((a, b) => {
      if (a.starter !== b.starter) return a.starter ? -1 : 1;
      const scoreA = a.goals * 10 + a.assists * 6 + a.shotsOnTarget * 3 + a.shots + a.redCards * 5;
      const scoreB = b.goals * 10 + b.assists * 6 + b.shotsOnTarget * 3 + b.shots + b.redCards * 5;
      return scoreB - scoreA;
    });

  const shownPlayers = sortPlayers(
    playerSide === 'home' ? details?.homePlayers ?? [] : details?.awayPlayers ?? []
  );

  const getTeamSubstitutions = (side: 'home' | 'away'): SubstitutionRecord[] => {
    const explicit = (details?.substitutions ?? []).filter((s) => s.teamSide === side);
    if (explicit.length > 0) return explicit;
    // Fallback if substitutions array is missing but players have sub flags
    const players = side === 'home' ? details?.homePlayers ?? [] : details?.awayPlayers ?? [];
    const subbedIn = players.filter((p) => p.subbedIn);
    const subbedOut = players.filter((p) => p.subbedOut);
    return subbedIn.map((pIn, i) => ({
      clock: pIn.subInMinute || subbedOut[i]?.subOutMinute || "--'",
      teamSide: side,
      teamName: side === 'home' ? match.homeTeam : match.awayTeam,
      playerIn: pIn.name,
      playerOut: pIn.replacedPlayer || subbedOut[i]?.name || 'Çıkan Oyuncu',
    }));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
              <span>{match.league}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                {match.isLive ? match.liveMinute || 'Canlı' : match.kickoff}
              </span>
              {match.isLive && wsLiveConnected && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 text-[10px] font-bold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>Canlı WS · 10sn</span>
                </span>
              )}
              {match.recommendedOdds !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {match.recommendedMarket} @{' '}
                    <span className="font-mono-tabular text-emerald-700 dark:text-emerald-400">
                      {match.recommendedOdds.toFixed(2)}
                    </span>
                  </span>
                </>
              )}
            </div>

            <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-2.5">
              <span>{match.homeTeam}</span>
              {(match.homeRedCards ?? 0) > 0 && (
                <span
                  title="Kırmızı Kart"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400"
                >
                  <span className="w-2.5 h-3.5 rounded-[2px] bg-red-600 inline-block" />
                  <span>{match.homeRedCards}</span>
                </span>
              )}
              <span className="font-mono-tabular px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-base">
                {match.isLive ? match.liveScore || '0-0' : 'vs'}
              </span>
              <span>{match.awayTeam}</span>
              {(match.awayRedCards ?? 0) > 0 && (
                <span
                  title="Kırmızı Kart"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400"
                >
                  <span className="w-2.5 h-3.5 rounded-[2px] bg-red-600 inline-block" />
                  <span>{match.awayRedCards}</span>
                </span>
              )}
            </h3>

            {hasRedCard && (
              <div className="text-xs font-medium text-red-700 dark:text-red-400 flex flex-wrap items-center gap-2">
                <span>Kırmızı Kart Etkisi:</span>
                <span>
                  {match.redCardNotes && match.redCardNotes.length > 0
                    ? match.redCardNotes.join(' · ')
                    : match.squadWarningNote || 'Eksik kişi bahis dengesini etkiliyor'}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadDetails(match)}
              disabled={loading}
              aria-label="Detayları yenile"
              className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center gap-4 text-sm font-medium overflow-x-auto">
          {[
            { id: 'stats' as const, label: '1. İstatistik' },
            { id: 'lineups' as const, label: '2. Kadro' },
            { id: 'players' as const, label: '3. Oyuncu İstatistikleri' },
            { id: 'analytics' as const, label: '4. Derin Analiz' },
            { id: 'valueContext' as const, label: '5. Oran & Value' },
          ].map((tab) => {
            const active = activeTab === tab.id;
            const hasAnalyticsCrystal =
              tab.id === 'analytics' &&
              Boolean(
                ovc?.goldenSignals?.some(
                  (s) => s.category === 'xG' || s.category === 'PPDA' || s.category === 'Dakika'
                ) ||
                  adv?.xg.home.explosionSignal ||
                  adv?.xg.away.explosionSignal
              );
            const hasValueCrystal =
              tab.id === 'valueContext' &&
              Boolean(
                ovc?.goldenSignals?.some(
                  (s) =>
                    s.category === 'Value' ||
                    s.category === 'Oran' ||
                    s.category === 'Arşiv' ||
                    s.category === 'Kadro' ||
                    s.category === 'Özel'
                ) || ovc?.valueBet.bestPick?.isValue
              );
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-3 border-b-2 transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5 ${
                  active
                    ? 'border-emerald-600 text-slate-900 dark:text-white font-semibold'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                {hasAnalyticsCrystal && (
                  <span title="Bu sekmede altın değerinde analiz fırsatı var" className="inline-flex">
                    <Gem className="w-3.5 h-3.5 text-amber-500" />
                  </span>
                )}
                {hasValueCrystal && (
                  <span title="Değerli oran veya önemli bağlam avantajı" className="inline-flex">
                    <Gem className="w-3.5 h-3.5 text-amber-500" />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-3">
              {error}
            </div>
          )}

          {/* Tek Bakışta Özet (TL;DR 3 Maddelik Kart) */}
          {!loading && details?.tldrSummary && details.tldrSummary.length > 0 && (
            <section className="rounded-xl border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/60 dark:bg-indigo-950/30 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-indigo-900 dark:text-indigo-300">
                <Zap className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>Tek Bakışta Özet (3 Maddede Karar Özeti)</span>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-800 dark:text-slate-200">
                {details.tldrSummary.map((line, i) => (
                  <li key={i} className="flex items-start gap-2 leading-relaxed">
                    <span className="font-mono-tabular font-bold text-indigo-700 dark:text-indigo-400 shrink-0">
                      {i + 1}.
                    </span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!loading &&
            ovc?.goldenSignals &&
            ovc.goldenSignals.length > 0 &&
            (activeTab === 'stats' || activeTab === 'analytics' || activeTab === 'valueContext') && (
              <section
                className={`rounded-xl border p-4 space-y-3 ${
                  ovc.signalMode === 'live'
                    ? 'border-rose-300/90 dark:border-rose-700/70 bg-gradient-to-br from-rose-50/70 via-amber-50/50 to-white dark:from-rose-950/30 dark:via-amber-950/20 dark:to-slate-900'
                    : 'border-amber-300/90 dark:border-amber-700/70 bg-gradient-to-br from-amber-50/90 via-yellow-50/50 to-white dark:from-amber-950/40 dark:via-slate-900 dark:to-slate-900'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-amber-100 dark:bg-amber-900/60 border border-amber-300 dark:border-amber-700 flex items-center justify-center shrink-0">
                      <Gem className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-xs font-bold uppercase tracking-wide text-amber-950 dark:text-amber-200">
                          {ovc.signalMode === 'live'
                            ? `Canlı Maç Altın Fırsatları (${ovc.goldenSignals.length})`
                            : ovc.signalMode === 'finished'
                            ? 'Maç Sonu Özeti'
                            : `Maç Öncesi Altın Değerinde Avantajlar (${ovc.goldenSignals.length})`}
                        </h4>
                        {ovc.signalMode === 'live' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300 dark:border-rose-700 text-[10px] font-bold">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse inline-block" />
                            <span>{ovc.liveSummaryLabel || 'CANLI SKOR BAZLI'}</span>
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                        {ovc.signalMode === 'live'
                          ? 'Güncel canlı skor, kalan dakika, kart dengesi ve bu maçtaki şut/xG temposuna göre hesaplandı.'
                          : 'Maç öncesi xG, PPDA baskısı, oran düşüşleri ve tarihsel arşiv verilerinden seçildi.'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {ovc.goldenSignals.map((sig) => (
                    <div
                      key={sig.id}
                      className="rounded-lg border border-amber-200/90 dark:border-amber-800/70 bg-white/95 dark:bg-slate-900/90 p-3 space-y-1.5 shadow-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold tracking-wide ${
                              sig.badge === 'ALTIN FIRSAT'
                                ? 'bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-700'
                                : sig.badge === 'AVANTAJLI'
                                ? 'bg-emerald-100 text-emerald-900 border border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800'
                                : 'bg-sky-100 text-sky-900 border border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800'
                            }`}
                          >
                            <Gem className="w-3 h-3 shrink-0" />
                            <span>{sig.badge}</span>
                          </span>
                          <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                            {sig.category}
                          </span>
                        </div>
                        {activeTab !== sig.targetTab && (
                          <button
                            type="button"
                            onClick={() => setActiveTab(sig.targetTab)}
                            className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer shrink-0"
                          >
                            Detaya Git →
                          </button>
                        )}
                      </div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {sig.title}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                        {sig.plainSummary}
                      </p>
                      <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-900/60 rounded px-2 py-1">
                        Ne Yapmalı? {sig.bettingTip}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

          {loading && !details ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Maç istatistikleri, kadrolar, oyuncu değişiklikleri ve xG analizleri yükleniyor...
            </div>
          ) : activeTab === 'stats' ? (
            <div className="space-y-6">
              {details?.shotMap && (
                <PitchShotMap
                  shotMap={details.shotMap}
                  homeTeam={match.homeTeam}
                  awayTeam={match.awayTeam}
                />
              )}

              {details?.shotMap?.xgTimeline && details.shotMap.xgTimeline.length > 0 && (
                <LiveXgFlowChart
                  shotMap={details.shotMap}
                  homeTeam={match.homeTeam}
                  awayTeam={match.awayTeam}
                />
              )}

              {details?.attackMomentum && (
                <AttackMomentumChart
                  momentum={details.attackMomentum}
                  homeTeam={match.homeTeam}
                  awayTeam={match.awayTeam}
                />
              )}

              {adv && (
                <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Son Maç xG Ort:</span>
                    </span>
                    <span className="font-mono-tabular text-slate-900 dark:text-white font-semibold">
                      {match.homeTeam} {fmtNum(adv.xg.home.recentAvgXg)} xG
                    </span>
                    <span className="text-slate-400">|</span>
                    <span className="font-mono-tabular text-slate-900 dark:text-white font-semibold">
                      {match.awayTeam} {fmtNum(adv.xg.away.recentAvgXg)} xG
                    </span>
                    {(adv.xg.home.explosionSignal || adv.xg.away.explosionSignal) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 font-semibold">
                        <Flame className="w-3 h-3" />
                        <span>
                          Patlamaya Hazır:{' '}
                          {[
                            adv.xg.home.explosionSignal ? match.homeTeam : null,
                            adv.xg.away.explosionSignal ? match.awayTeam : null,
                          ]
                            .filter(Boolean)
                            .join(' & ')}
                        </span>
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('analytics')}
                    className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                  >
                    Derin Analizi Aç →
                  </button>
                </div>
              )}

              {!match.isLive && ovc?.specificPredictions && (
                <div className="bg-slate-50/70 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      Maç Öncesi Özel Tahmin Özeti (İY/MS · Korner · Kart)
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('valueContext')}
                      className="text-amber-700 dark:text-amber-400 font-semibold hover:underline cursor-pointer"
                    >
                      Tüm Özel Tahminleri Aç →
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2">
                      <div className="text-slate-500 dark:text-slate-400">İY / MS</div>
                      <div className="font-mono-tabular font-bold text-slate-900 dark:text-white mt-0.5">
                        {ovc.specificPredictions.htFt.topPicks[0]?.code ?? '—'} (%
                        {ovc.specificPredictions.htFt.topPicks[0]?.probPct ?? '—'})
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2">
                      <div className="text-slate-500 dark:text-slate-400">Korner</div>
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5 truncate">
                        {ovc.specificPredictions.corners.recommendedPick}
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2">
                      <div className="text-slate-500 dark:text-slate-400">Sarı Kart</div>
                      <div className="font-semibold text-amber-700 dark:text-amber-400 mt-0.5 truncate">
                        {ovc.specificPredictions.yellowCards.recommendedPick}
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2">
                      <div className="text-slate-500 dark:text-slate-400">Kırmızı Kart</div>
                      <div
                        className={`font-semibold mt-0.5 truncate ${
                          ovc.specificPredictions.redCard.probPct >= 26
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        %{ovc.specificPredictions.redCard.probPct} ·{' '}
                        {ovc.specificPredictions.redCard.riskLevel}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {displayStats.length > 0 ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <span>{match.homeTeam}</span>
                    <span>Takım İstatistikleri</span>
                    <span>{match.awayTeam}</span>
                  </div>
                  <div className="space-y-3">
                    {displayStats.map((stat) => {
                      const hn = stat.homeNum ?? 0;
                      const an = stat.awayNum ?? 0;
                      const sum = Math.max(0.01, hn + an);
                      const hPct = Math.round((hn / sum) * 100);
                      const aPct = 100 - hPct;
                      const isRedStat = stat.label.includes('Kırmızı');
                      return (
                        <div key={stat.label} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span
                              className={`font-mono-tabular font-semibold ${
                                isRedStat && hn > 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {stat.homeValue}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">{stat.label}</span>
                            <span
                              className={`font-mono-tabular font-semibold ${
                                isRedStat && an > 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {stat.awayValue}
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden flex">
                            <div
                              className={isRedStat ? 'bg-red-600' : 'bg-emerald-600'}
                              style={{ width: `${hn + an === 0 ? 50 : hPct}%` }}
                            />
                            <div
                              className={isRedStat ? 'bg-red-400' : 'bg-slate-400 dark:bg-slate-600'}
                              style={{ width: `${hn + an === 0 ? 50 : aPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="text-sm text-slate-500 dark:text-slate-400">
                  Bu karşılaşma için henüz canlı maç istatistiği oluşmamış.
                </div>
              )}

              {details?.events && details.events.length > 0 && (
                <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Maç Olayları (Gol, Kart ve Oyuncu Değişiklikleri)
                  </h4>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {details.events.map((ev, idx) => {
                      const matchedSub = ev.isSubstitution
                        ? details.substitutions.find(
                            (s) =>
                              s.teamSide === ev.teamSide &&
                              (s.clock === ev.clock ||
                                (ev.playerIn && s.playerIn === ev.playerIn))
                          )
                        : undefined;
                      return (
                        <div
                          key={`${ev.clock}-${ev.player}-${idx}`}
                          className={`px-3.5 py-2 space-y-1 text-xs ${
                            ev.isRedCard
                              ? 'bg-red-50/70 dark:bg-red-950/30'
                              : ev.isSubstitution
                              ? 'bg-slate-50/50 dark:bg-slate-900/40'
                              : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono-tabular font-semibold text-slate-500 dark:text-slate-400 w-9 shrink-0">
                                {ev.clock || "--'"}
                              </span>
                              {ev.isRedCard && (
                                <span className="w-2.5 h-3.5 rounded-[2px] bg-red-600 inline-block shrink-0" />
                              )}
                              {ev.isYellowCard && (
                                <span className="w-2.5 h-3.5 rounded-[2px] bg-amber-400 inline-block shrink-0" />
                              )}
                              {ev.isSubstitution && (
                                <ArrowLeftRight className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                              )}
                              <span
                                className={`font-semibold ${
                                  ev.isRedCard
                                    ? 'text-red-700 dark:text-red-400'
                                    : ev.isGoal
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : ev.isSubstitution
                                    ? 'text-sky-700 dark:text-sky-400'
                                    : 'text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                {ev.type}
                              </span>
                              {ev.isSubstitution && ev.playerIn && ev.playerOut ? (
                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                  <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-400">
                                    <ArrowUp className="w-3 h-3" />
                                    {ev.playerIn}
                                  </span>
                                  <span className="text-slate-400">/</span>
                                  <span className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-400">
                                    <ArrowDown className="w-3 h-3" />
                                    {ev.playerOut}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-slate-900 dark:text-slate-100">{ev.player}</span>
                              )}
                            </div>
                            <span className="text-slate-500 dark:text-slate-400 shrink-0">
                              {ev.teamName}
                            </span>
                          </div>
                          {matchedSub?.tacticalComment && (
                            <div
                              className={`ml-11 text-[11px] font-medium px-2 py-0.5 rounded inline-block ${
                                matchedSub.tacticalShiftType === 'attacking'
                                  ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                                  : matchedSub.tacticalShiftType === 'defensive'
                                  ? 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {matchedSub.tacticalComment}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : activeTab === 'lineups' ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  İlk 11, yedek kulübesi, giren/çıkan oyuncu değişiklikleri ve sakat/cezalı raporu
                </div>
                <button
                  type="button"
                  onClick={() => void handleWebInjuryScan()}
                  disabled={scanningWebSquad}
                  className="px-3 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded-lg hover:bg-indigo-100 dark:hover:bg-indigo-900/50 cursor-pointer disabled:opacity-50"
                >
                  {scanningWebSquad ? 'Sakat/Cezalı Taranıyor...' : 'Web Sakat & Cezalı Tara'}
                </button>
              </div>

              {activeSquadReport?.webInjuryNote && (
                <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3 text-xs text-slate-700 dark:text-slate-200">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Sakat / Cezalı Raporu:{' '}
                  </span>
                  {activeSquadReport.webInjuryNote}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  {
                    sideKey: 'home' as const,
                    teamName: match.homeTeam,
                    formation: details?.homeFormation,
                    players: details?.homePlayers ?? [],
                    snap: activeSquadReport?.home,
                  },
                  {
                    sideKey: 'away' as const,
                    teamName: match.awayTeam,
                    formation: details?.awayFormation,
                    players: details?.awayPlayers ?? [],
                    snap: activeSquadReport?.away,
                  },
                ].map((side) => {
                  const starters = side.players.filter((p) => p.starter);
                  const subs = side.players.filter((p) => !p.starter);
                  const teamSubs = getTeamSubstitutions(side.sideKey);
                  return (
                    <div
                      key={side.teamName}
                      className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3.5 bg-slate-50/40 dark:bg-slate-950/40"
                    >
                      <div className="flex items-center justify-between">
                        <div className="font-semibold text-sm text-slate-900 dark:text-white">
                          {side.teamName}
                        </div>
                        <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                          {side.formation ? `Diziliş: ${side.formation}` : ''}
                        </div>
                      </div>

                      {side.snap?.absentKeyPlayers && side.snap.absentKeyPlayers.length > 0 && (
                        <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
                          <span className="font-semibold">Kadrodışı / Eksik: </span>
                          {side.snap.absentKeyPlayers.join(', ')}
                        </div>
                      )}

                      {teamSubs.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-400 flex items-center gap-1.5">
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            <span>Oyuncu Değişiklikleri ({teamSubs.length})</span>
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                            {teamSubs.map((sub, i) => (
                              <div
                                key={`${sub.clock}-${sub.playerIn}-${i}`}
                                className="px-3 py-2 space-y-1 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono-tabular font-bold text-slate-500 dark:text-slate-400 w-7 shrink-0">
                                      {sub.clock || "--'"}
                                    </span>
                                    <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-400">
                                      <ArrowUp className="w-3 h-3" />
                                      {sub.playerIn}
                                    </span>
                                    <span className="text-slate-400 text-[10px]">↔</span>
                                    <span className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-400 font-medium">
                                      <ArrowDown className="w-3 h-3" />
                                      {sub.playerOut}
                                    </span>
                                  </div>
                                  {sub.reason && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 font-medium shrink-0">
                                      {sub.reason}
                                    </span>
                                  )}
                                </div>
                                {sub.tacticalComment && (
                                  <div
                                    className={`text-[11px] font-medium px-2 py-0.5 rounded inline-block ${
                                      sub.tacticalShiftType === 'attacking'
                                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                                        : sub.tacticalShiftType === 'defensive'
                                        ? 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-300'
                                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                    }`}
                                  >
                                    {sub.tacticalComment}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {starters.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            İlk 11 ({starters.length})
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                            {starters.map((p, idx) => (
                              <div
                                key={`${p.name}-${idx}`}
                                className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                  <span className="font-mono-tabular text-slate-400 w-5 shrink-0">
                                    #{p.jersey}
                                  </span>
                                  <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                    {p.name}
                                  </span>
                                  {p.redCards > 0 && (
                                    <span
                                      title="Kırmızı Kart"
                                      className="w-2 h-3 rounded-[1px] bg-red-600 inline-block shrink-0"
                                    />
                                  )}
                                  {p.yellowCards > 0 && (
                                    <span
                                      title="Sarı Kart"
                                      className="w-2 h-3 rounded-[1px] bg-amber-400 inline-block shrink-0"
                                    />
                                  )}
                                  {p.goals > 0 && (
                                    <span className="font-mono-tabular text-emerald-700 dark:text-emerald-400 font-semibold">
                                      {p.goals}G
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {p.subbedOut && (
                                    <span
                                      title={p.replacedBy ? `Yerine giren: ${p.replacedBy}` : 'Oyundan çıktı'}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] font-semibold"
                                    >
                                      <ArrowDown className="w-2.5 h-2.5" />
                                      <span>{p.subOutMinute ? `${p.subOutMinute} ` : ''}Çıktı</span>
                                    </span>
                                  )}
                                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                    {translatePosition(p.position, p.starter)}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {side.snap?.note || 'Maç ilk 11 listesi henüz yayınlanmadı.'}
                        </div>
                      )}

                      {subs.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Yedekler ({subs.length})
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                            {subs.map((p, idx) => (
                              <div
                                key={`${p.name}-sub-${idx}`}
                                className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                  <span className="font-mono-tabular text-slate-400 w-5 shrink-0">
                                    #{p.jersey}
                                  </span>
                                  <span
                                    className={`truncate ${
                                      p.subbedIn
                                        ? 'font-semibold text-slate-900 dark:text-slate-100'
                                        : 'text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {p.name}
                                  </span>
                                  {p.redCards > 0 && (
                                    <span
                                      title="Kırmızı Kart"
                                      className="w-2 h-3 rounded-[1px] bg-red-600 inline-block shrink-0"
                                    />
                                  )}
                                  {p.yellowCards > 0 && (
                                    <span
                                      title="Sarı Kart"
                                      className="w-2 h-3 rounded-[1px] bg-amber-400 inline-block shrink-0"
                                    />
                                  )}
                                  {p.goals > 0 && (
                                    <span className="font-mono-tabular text-emerald-700 dark:text-emerald-400 font-semibold">
                                      {p.goals}G
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {p.subbedIn && (
                                    <span
                                      title={p.replacedPlayer ? `Çıkan: ${p.replacedPlayer}` : 'Oyuna girdi'}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-semibold"
                                    >
                                      <ArrowUp className="w-2.5 h-2.5" />
                                      <span>{p.subInMinute ? `${p.subInMinute} ` : ''}Girdi</span>
                                    </span>
                                  )}
                                  {p.subbedOut && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] font-semibold">
                                      <ArrowDown className="w-2.5 h-2.5" />
                                      <span>{p.subOutMinute ? `${p.subOutMinute} ` : ''}Çıktı</span>
                                    </span>
                                  )}
                                  <span className="text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
                                    {translatePosition(p.position, p.starter)}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : activeTab === 'players' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
                  <button
                    type="button"
                    onClick={() => setPlayerSide('home')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      playerSide === 'home'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {match.homeTeam}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlayerSide('away')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      playerSide === 'away'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {match.awayTeam}
                  </button>
                </div>

                {shownPlayers.length > 0 && (
                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit text-xs">
                    <button
                      type="button"
                      onClick={() => setPlayerViewMode('season')}
                      className={`px-3 py-1.5 font-medium rounded-md cursor-pointer ${
                        playerViewMode === 'season'
                          ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-sm font-semibold'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Sezonluk İstatistik (Maç Öncesi Güç)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlayerViewMode('match')}
                      className={`px-3 py-1.5 font-medium rounded-md cursor-pointer ${
                        playerViewMode === 'match'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm font-semibold'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Bu Maç İçi
                    </button>
                  </div>
                )}
              </div>

              {playerViewMode === 'season' || shownPlayers.length === 0 ? (
                (() => {
                  const seasonList: SeasonPlayerStat[] =
                    playerSide === 'home'
                      ? details?.seasonHomePlayers ?? []
                      : details?.seasonAwayPlayers ?? [];
                  return seasonList.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Maç öncesi sezonluk performans (Gol, Asist, Maç Sayısı ve takım gol yükü payı — en etkili oyunculardan başlayarak sıralıdır).
                      </p>
                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                              <th className="py-2.5 px-3">Oyuncu</th>
                              <th className="py-2.5 px-2">Mevki</th>
                              <th className="py-2.5 px-2 text-right">Maç</th>
                              <th className="py-2.5 px-2 text-right">Gol</th>
                              <th className="py-2.5 px-2 text-right">Asist</th>
                              <th className="py-2.5 px-2 text-right">G+A</th>
                              <th className="py-2.5 px-2 text-right">Şut (İsb)</th>
                              <th className="py-2.5 px-2 text-right">Gol Yükü</th>
                              <th className="py-2.5 px-3 text-right">Durum</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                            {seasonList.map((sp, idx) => (
                              <tr
                                key={`${sp.name}-${idx}`}
                                className={
                                  sp.squadStatus === 'Sakat / Cezalı' || sp.squadStatus === 'Kadrodışı'
                                    ? 'bg-red-50/50 dark:bg-red-950/20'
                                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                                }
                              >
                                <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                                  <span className="font-mono-tabular text-slate-400 mr-1.5">
                                    #{sp.jersey}
                                  </span>
                                  {sp.name}
                                </td>
                                <td className="py-2 px-2 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                  {sp.position}
                                </td>
                                <td className="py-2 px-2 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                                  {sp.appearances}
                                </td>
                                <td className="py-2 px-2 text-right font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400">
                                  {sp.goals}
                                </td>
                                <td className="py-2 px-2 text-right font-mono-tabular font-semibold text-sky-700 dark:text-sky-400">
                                  {sp.assists}
                                </td>
                                <td className="py-2 px-2 text-right font-mono-tabular font-bold text-slate-900 dark:text-white">
                                  {sp.goalContrib}
                                </td>
                                <td className="py-2 px-2 text-right font-mono-tabular text-slate-600 dark:text-slate-400">
                                  {sp.shots} ({sp.shotsOnTarget})
                                </td>
                                <td className="py-2 px-2 text-right font-mono-tabular font-semibold text-amber-700 dark:text-amber-400">
                                  %{sp.teamGoalSharePct}
                                </td>
                                <td className="py-2 px-3 text-right whitespace-nowrap">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                      sp.squadStatus === 'İlk 11'
                                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                        : sp.squadStatus === 'Sakat / Cezalı' ||
                                          sp.squadStatus === 'Kadrodışı'
                                        ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                    }`}
                                  >
                                    {sp.squadStatus}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div className="text-sm text-slate-500 dark:text-slate-400">
                      Bu takım için sezonluk oyuncu istatistiği bulunamadı.
                    </div>
                  );
                })()
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                        <th className="py-2.5 px-3">Oyuncu</th>
                        <th className="py-2.5 px-2">Mevki</th>
                        <th className="py-2.5 px-2 text-right">Gol</th>
                        <th className="py-2.5 px-2 text-right">Asist</th>
                        <th className="py-2.5 px-2 text-right">Şut (İsb)</th>
                        <th className="py-2.5 px-2 text-right">Faul</th>
                        <th className="py-2.5 px-2 text-right">Kart</th>
                        <th className="py-2.5 px-3 text-right">Kurtarış</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {shownPlayers.map((p, idx) => (
                        <tr
                          key={`${p.name}-${idx}`}
                          className={
                            p.redCards > 0
                              ? 'bg-red-50/70 dark:bg-red-950/30'
                              : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/50'
                          }
                        >
                          <td className="py-2 px-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              <span className="font-mono-tabular text-slate-400 mr-1.5">
                                #{p.jersey}
                              </span>
                              {p.name}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span>{p.starter ? 'İlk 11' : p.subbedIn ? 'Yedekten Girdi' : 'Yedek'}</span>
                              {p.subbedIn && (
                                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                  ↑ {p.subInMinute || ''}
                                  {p.replacedPlayer ? ` (← ${p.replacedPlayer})` : ''}
                                </span>
                              )}
                              {p.subbedOut && (
                                <span className="text-amber-700 dark:text-amber-400 font-semibold">
                                  ↓ {p.subOutMinute || ''} Çıktı
                                  {p.replacedBy ? ` (→ ${p.replacedBy})` : ''}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {translatePosition(p.position, p.starter)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                            {p.goals}
                          </td>
                          <td className="py-2 px-2 text-right font-mono-tabular text-slate-700 dark:text-slate-300">
                            {p.assists}
                          </td>
                          <td className="py-2 px-2 text-right font-mono-tabular text-slate-700 dark:text-slate-300">
                            {p.shots} ({p.shotsOnTarget})
                          </td>
                          <td className="py-2 px-2 text-right font-mono-tabular text-slate-600 dark:text-slate-400">
                            {p.fouls}
                          </td>
                          <td className="py-2 px-2 text-right whitespace-nowrap">
                            {p.redCards > 0 ? (
                              <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-semibold">
                                <span className="w-2 h-3 rounded-[1px] bg-red-600 inline-block" />
                                {p.redCards}
                              </span>
                            ) : p.yellowCards > 0 ? (
                              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold">
                                <span className="w-2 h-3 rounded-[1px] bg-amber-400 inline-block" />
                                {p.yellowCards}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-tabular text-slate-600 dark:text-slate-400">
                            {p.saves}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : activeTab === 'analytics' ? (
            !adv ? (
              <div className="py-10 text-center space-y-2 text-sm text-slate-500 dark:text-slate-400">
                <p>
                  Bu maç için geçmiş maç özetlerine dayalı xG, iç/dış saha ayrımı ve dakika bazlı gol verisi bulunamadı.
                </p>
                <p className="text-xs">
                  ESPN lig takvimi bulunan karşılaşmalarda son maç verilerinden otomatik hesaplanır.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {/* 1. xG & xGA + Patlama Sinyali */}
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Flame className="w-4 h-4 text-amber-500" />
                      <span>xG (Beklenen Gol) &amp; xGA Kalitesi</span>
                    </h4>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Son {adv.sampleMatchesCount} maçlık pozisyon kalitesi analizi
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 flex items-start gap-2">
                    <Info className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-slate-900 dark:text-white">xG Nedir?</strong>{' '}
                      Takımın girdiği net gol pozisyonlarının kalitesidir.{' '}
                      <strong className="text-amber-700 dark:text-amber-400">
                        Ort. xG, gerçekte attığı golden yüksekse (+ fark)
                      </strong>{' '}
                      takım çok pozisyona girip şanssız kalmıştır — bir sonraki maçta{' '}
                      <strong>gol patlamasına hazır (AVANTAJLI)</strong> kabul edilir.
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <XgTeamCard profile={adv.xg.home} isHome isLive={match.isLive} />
                    <XgTeamCard profile={adv.xg.away} isHome={false} isLive={match.isLive} />
                  </div>
                </section>

                {/* 2. İç Saha / Deplasman Ayrımı */}
                <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-5">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Home className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>İç Saha / Deplasman Ayrımı (Tempo &amp; Gol Alışkanlıkları)</span>
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {[
                      {
                        split: adv.venueSplits.home,
                        matchRole: 'home' as const,
                      },
                      {
                        split: adv.venueSplits.away,
                        matchRole: 'away' as const,
                      },
                    ].map(({ split, matchRole }) => (
                      <div
                        key={split.teamName}
                        className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900"
                      >
                        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                          <span className="font-semibold text-xs text-slate-900 dark:text-white">
                            {split.teamName}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                            {matchRole === 'home' ? (
                              <>
                                <Home className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                <span>Bu Maç: İç Saha</span>
                              </>
                            ) : (
                              <>
                                <Plane className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                                <span>Bu Maç: Deplasman</span>
                              </>
                            )}
                          </span>
                        </div>
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                              <th className="py-2 px-3 text-left font-medium">Metrik</th>
                              <th
                                className={`py-2 px-3 text-right font-semibold ${
                                  matchRole === 'home'
                                    ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                                    : ''
                                }`}
                              >
                                İç Saha ({split.sampleSizeHome})
                              </th>
                              <th
                                className={`py-2 px-3 text-right font-semibold ${
                                  matchRole === 'away'
                                    ? 'bg-sky-50/70 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300'
                                    : ''
                                }`}
                              >
                                Deplasman ({split.sampleSizeAway})
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {[
                              {
                                label: 'Atılan Gol Ort.',
                                homeVal: fmtNum(split.homeAvgScored),
                                awayVal: fmtNum(split.awayAvgScored),
                              },
                              {
                                label: 'Yenilen Gol Ort.',
                                homeVal: fmtNum(split.homeAvgConceded),
                                awayVal: fmtNum(split.awayAvgConceded),
                              },
                              {
                                label: 'Ort. xG',
                                homeVal: fmtNum(split.homeAvgXg),
                                awayVal: fmtNum(split.awayAvgXg),
                              },
                              {
                                label: 'Ort. Şut',
                                homeVal: fmtNum(split.homeAvgShots, 1),
                                awayVal: fmtNum(split.awayAvgShots, 1),
                              },
                              {
                                label: '2.5 Üst Oranı',
                                homeVal: fmtPct(split.homeOver25Pct),
                                awayVal: fmtPct(split.awayOver25Pct),
                              },
                              {
                                label: 'KG Var Oranı',
                                homeVal: fmtPct(split.homeBttsPct),
                                awayVal: fmtPct(split.awayBttsPct),
                              },
                            ].map((row) => (
                              <tr key={row.label}>
                                <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                                  {row.label}
                                </td>
                                <td
                                  className={`py-2 px-3 text-right font-mono-tabular font-semibold ${
                                    matchRole === 'home'
                                      ? 'bg-emerald-50/40 dark:bg-emerald-950/20 text-slate-900 dark:text-white'
                                      : 'text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {row.homeVal}
                                </td>
                                <td
                                  className={`py-2 px-3 text-right font-mono-tabular font-semibold ${
                                    matchRole === 'away'
                                      ? 'bg-sky-50/40 dark:bg-sky-950/20 text-slate-900 dark:text-white'
                                      : 'text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {row.awayVal}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 3. Dakika Bazlı Gol Dağılımı */}
                <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-5">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span>Dakika Bazlı Gol Dağılımı (Atılan &amp; Yenilen Yüzdeleri)</span>
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {[adv.minuteDistribution.home, adv.minuteDistribution.away].map((dist) => (
                      <div
                        key={dist.teamName}
                        className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/40 dark:bg-slate-950/40 space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-xs text-slate-900 dark:text-white">
                            {dist.teamName}
                          </span>
                          <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                            {dist.matchesAnalyzed} maç · {dist.totalScored}A / {dist.totalConceded}Y
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2">
                            <div className="text-slate-500 dark:text-slate-400">İlk 15 Dk</div>
                            <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                              %{dist.earlyGoalPct}
                            </div>
                          </div>
                          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2">
                            <div className="text-slate-500 dark:text-slate-400">45+ Uzatma</div>
                            <div className="font-mono-tabular font-bold text-amber-700 dark:text-amber-400">
                              {dist.stoppageTimeCount} gol
                            </div>
                          </div>
                          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2">
                            <div className="text-slate-500 dark:text-slate-400">75&apos;+ Geç Gol</div>
                            <div className="font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400">
                              %{dist.lateGoalPct}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-2 pt-1">
                          {dist.buckets.map((b) => (
                            <div key={b.key} className="space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span
                                  className={`font-medium ${
                                    b.key === '0-15' || b.key === '45+' || b.key === '76-90+'
                                      ? 'text-slate-900 dark:text-slate-100 font-semibold'
                                      : 'text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  {b.title}
                                </span>
                                <div className="flex items-center gap-3 font-mono-tabular">
                                  <span className="text-emerald-700 dark:text-emerald-400">
                                    Atılan: %{b.scoredPct} ({b.scoredCount})
                                  </span>
                                  <span className="text-rose-700 dark:text-rose-400">
                                    Yenilen: %{b.concededPct} ({b.concededCount})
                                  </span>
                                </div>
                              </div>
                              <div className="grid grid-cols-2 gap-1.5">
                                <div className="h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-600 rounded-full"
                                    style={{ width: `${Math.min(100, b.scoredPct)}%` }}
                                  />
                                </div>
                                <div className="h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-rose-500 rounded-full"
                                    style={{ width: `${Math.min(100, b.concededPct)}%` }}
                                  />
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 4. Oyun Tarzı ve Baskı Metrikleri */}
                <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-5">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <span>Oyun Tarzı ve Baskı Metrikleri (PPDA · Korner · Kart · Topla Oynama)</span>
                  </h4>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-sky-50/60 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-900/60 rounded-lg px-3 py-2 flex items-start gap-2">
                    <Info className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-slate-900 dark:text-white">PPDA Nedir? Neye Dikkat Etmeli?</strong>{' '}
                      Takımın, rakibine pas izni vermeden ne kadar sert ön alan baskısı kurduğunu ölçer.{' '}
                      <strong className="text-amber-700 dark:text-amber-400">
                        Düşük sayı (≤ 9.5) = Boğucu Pres
                      </strong>{' '}
                      (rakip hata yapar; <strong>bol korner, kart ve takım golü</strong> için altın fırsattır).{' '}
                      <strong>Yüksek sayı (≥ 14.0)</strong> = geride bekleyen savunma.
                    </span>
                  </div>
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                          <th className="py-2.5 px-3 text-left font-semibold">Baskı / Stil Metriği</th>
                          <th className="py-2.5 px-3 text-right font-semibold">{match.homeTeam}</th>
                          <th className="py-2.5 px-3 text-right font-semibold">{match.awayTeam}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                        <tr>
                          <td className="py-2.5 px-3 font-medium text-slate-700 dark:text-slate-200">
                            <div>PPDA (Savunma Aksiyonu Başına Rakip Pas)</div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 font-normal">
                              Sayı ne kadar düşükse ön alan baskısı o kadar serttir
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {adv.styleMetrics.home.ppda !== null && adv.styleMetrics.home.ppda <= 9.5 && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 text-[10px] font-bold">
                                  <Gem className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400" />
                                  AVANTAJLI
                                </span>
                              )}
                              <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                                {fmtNum(adv.styleMetrics.home.ppda, 1)}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {adv.styleMetrics.home.ppdaLabel}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {adv.styleMetrics.away.ppda !== null && adv.styleMetrics.away.ppda <= 9.5 && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 text-[10px] font-bold">
                                  <Gem className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400" />
                                  AVANTAJLI
                                </span>
                              )}
                              <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                                {fmtNum(adv.styleMetrics.away.ppda, 1)}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {adv.styleMetrics.away.ppdaLabel}
                            </div>
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 px-3 font-medium text-slate-700 dark:text-slate-200">
                            Korner Ort. (Lehine / Aleyhine)
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                            {(adv.styleMetrics.home.avgCornersFor ?? 0) >= 5.8 && (
                              <span title="Yüksek korner üretimi avantajı" className="inline-flex align-middle mr-1">
                                <Gem className="w-3 h-3 text-amber-500" />
                              </span>
                            )}
                            {fmtNum(adv.styleMetrics.home.avgCornersFor, 1)} /{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              {fmtNum(adv.styleMetrics.home.avgCornersAgainst, 1)}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                            {(adv.styleMetrics.away.avgCornersFor ?? 0) >= 5.8 && (
                              <span title="Yüksek korner üretimi avantajı" className="inline-flex align-middle mr-1">
                                <Gem className="w-3 h-3 text-amber-500" />
                              </span>
                            )}
                            {fmtNum(adv.styleMetrics.away.avgCornersFor, 1)} /{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              {fmtNum(adv.styleMetrics.away.avgCornersAgainst, 1)}
                            </span>
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 px-3 font-medium text-slate-700 dark:text-slate-200">
                            Kart Eğilimi (Sarı Ort. / Son Kırmızı)
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular">
                            <span className="font-semibold text-amber-700 dark:text-amber-400">
                              {fmtNum(adv.styleMetrics.home.avgYellowCards, 1)} Sarı
                            </span>{' '}
                            ·{' '}
                            <span
                              className={
                                adv.styleMetrics.home.totalRedCardsRecent > 0
                                  ? 'font-bold text-red-600 dark:text-red-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              {adv.styleMetrics.home.totalRedCardsRecent} KK
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular">
                            <span className="font-semibold text-amber-700 dark:text-amber-400">
                              {fmtNum(adv.styleMetrics.away.avgYellowCards, 1)} Sarı
                            </span>{' '}
                            ·{' '}
                            <span
                              className={
                                adv.styleMetrics.away.totalRedCardsRecent > 0
                                  ? 'font-bold text-red-600 dark:text-red-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              {adv.styleMetrics.away.totalRedCardsRecent} KK
                            </span>
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 px-3 font-medium text-slate-700 dark:text-slate-200">
                            Faul Ortalaması
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-800 dark:text-slate-200">
                            {fmtNum(adv.styleMetrics.home.avgFouls, 1)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-800 dark:text-slate-200">
                            {fmtNum(adv.styleMetrics.away.avgFouls, 1)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 px-3 font-medium text-slate-700 dark:text-slate-200">
                            Topla Oynama Ort. (%)
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                            {fmtPct(adv.styleMetrics.home.avgPossessionPct)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                            {fmtPct(adv.styleMetrics.away.avgPossessionPct)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 px-3 font-medium text-slate-700 dark:text-slate-200">
                            Şut Ort. (İsabetli Şut)
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-800 dark:text-slate-200">
                            {fmtNum(adv.styleMetrics.home.avgShots, 1)} (
                            {fmtNum(adv.styleMetrics.home.avgShotsOnTarget, 1)})
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-800 dark:text-slate-200">
                            {fmtNum(adv.styleMetrics.away.avgShots, 1)} (
                            {fmtNum(adv.styleMetrics.away.avgShotsOnTarget, 1)})
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )
          ) : !ovc ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Oran hareketleri, tarihsel oran arşivi, Value Bet ve bağlamsal veriler yüklenemedi.
            </div>
          ) : (
            <div className="space-y-6">
              {ovc.liveOddsAnomaly && (
                <div
                  className={`rounded-xl border p-4 flex items-start gap-3 text-xs ${
                    ovc.liveOddsAnomaly.severity === 'critical'
                      ? 'bg-red-50/90 dark:bg-red-950/40 border-red-300 dark:border-red-700 text-red-900 dark:text-red-200'
                      : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-200'
                  }`}
                >
                  <AlertTriangle
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      ovc.liveOddsAnomaly.severity === 'critical'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  />
                  <div className="space-y-1">
                    <div className="font-bold uppercase tracking-wide flex items-center gap-2">
                      <span>Canlı Oran Makası / Anomali Uyarısı: {ovc.liveOddsAnomaly.badge}</span>
                      {ovc.liveOddsAnomaly.eventTrigger && (
                        <span className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 text-[10px]">
                          {ovc.liveOddsAnomaly.eventTrigger}
                        </span>
                      )}
                    </div>
                    <p className="leading-relaxed">{ovc.liveOddsAnomaly.message}</p>
                  </div>
                </div>
              )}

              {/* 1. Value Bet Hesaplayıcı */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Scale className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Value Bet (+EV Motoru) — Model Olasılığı vs. Büro İma Edilen İhtimal</span>
                  </h4>
                  {ovc.valueBet.bestPick?.isValue &&
                    !ovc.valueBet.bestPick.isSettled &&
                    ovc.valueBet.bestPick.riskTier !== 'high_risk' && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-100 text-amber-950 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 text-[11px] font-bold">
                      <Gem className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      <span>
                        +EV FIRSAT: {ovc.valueBet.bestPick.market} @{' '}
                        {ovc.valueBet.bestPick.bookmakerOdds?.toFixed(2)} (%
                        {ovc.valueBet.bestPick.modelProbPct.toFixed(0)} ·{' '}
                        {ovc.valueBet.bestPick.evPct !== null && ovc.valueBet.bestPick.evPct !== undefined
                          ? `+EV %${ovc.valueBet.bestPick.evPct.toFixed(1)}`
                          : `${ovc.valueBet.bestPick.valueMultiplier?.toFixed(2)}x`}
                        )
                      </span>
                    </span>
                  )}
                </div>

                <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-3 space-y-1.5 text-[11px] text-slate-700 dark:text-slate-200">
                  <div className="font-bold text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span>Value Bet Nedir? Neye Dikkat Etmeli? (Basit Anlatım)</span>
                  </div>
                  <p className="leading-relaxed">
                    <strong>Anlamı:</strong> Bahis bürosunun bir tercihe{' '}
                    <strong>gerçek ihtimalinden daha yüksek (cömert) oran</strong> açmasıdır.{' '}
                    <strong>Örnek:</strong> Model %55 ihtimal veriyorken büro <strong>2.20</strong>{' '}
                    (%45.5 ima edilen ihtimal) açıyorsa{' '}
                    <span className="font-mono-tabular">0.55 × 2.20 = 1.21</span> yani{' '}
                    <strong>+EV (+%21.0 beklenen değer)</strong> oluşur.
                  </p>
                  {ovc.valueBet.liveContextLabel && (
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-sky-100 text-sky-900 dark:bg-sky-950/70 dark:text-sky-300 font-semibold">
                      <Clock className="w-3 h-3" />
                      <span>Canlı Hesaplama Aktif: {ovc.valueBet.liveContextLabel}</span>
                    </div>
                  )}
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {ovc.valueBet.methodologyNote} İsterseniz kutuya kendi büronuzun (Nesine/İddaa vb.) anlık oranını yazarak özel +EV testi yapabilirsiniz.
                </p>

                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                        <th className="py-2.5 px-3 text-left font-semibold">Tercih</th>
                        <th className="py-2.5 px-2 text-right font-semibold">Model %</th>
                        <th className="py-2.5 px-2 text-right font-semibold">Büro İma %</th>
                        <th className="py-2.5 px-2 text-right font-semibold">Adil Oran</th>
                        <th className="py-2.5 px-2 text-right font-semibold">
                          {ovc.signalMode === 'live'
                            ? 'Canlı Büro'
                            : 'Büro / Özel'}
                        </th>
                        <th className="py-2.5 px-2 text-right font-semibold">Çarpan</th>
                        <th className="py-2.5 px-3 text-right font-semibold">+EV / Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                      {ovc.valueBet.options.map((opt) => {
                        const isSettled = Boolean(opt.isSettled);
                        const rawCustom = customOddsMap[opt.market];
                        const parsedCustom =
                          rawCustom !== undefined && rawCustom.trim() !== ''
                            ? parseFloat(rawCustom.replace(',', '.'))
                            : null;
                        const activeOdd = isSettled
                          ? null
                          : parsedCustom && Number.isFinite(parsedCustom) && parsedCustom > 1
                          ? parsedCustom
                          : opt.bookmakerOdds;
                        const activeMultiplier =
                          !isSettled && activeOdd !== null ? (opt.modelProbPct / 100) * activeOdd : null;
                        const activeEdge =
                          activeMultiplier !== null ? (activeMultiplier - 1) * 100 : null;
                        const isVal = !isSettled && activeMultiplier !== null && activeMultiplier > 1.0;
                        const isHighRiskLongshot =
                          isVal &&
                          (opt.modelProbPct < 38 ||
                            (activeOdd !== null && activeOdd > 3.6) ||
                            (activeMultiplier !== null && activeMultiplier > 1.6));
                        const isGoldenVal =
                          isVal &&
                          !isHighRiskLongshot &&
                          opt.modelProbPct >= 54 &&
                          activeOdd !== null &&
                          activeOdd <= 2.35 &&
                          activeMultiplier !== null &&
                          activeMultiplier >= 1.1 &&
                          activeMultiplier <= 1.55;
                        const isStrongVal =
                          isVal &&
                          !isHighRiskLongshot &&
                          activeMultiplier !== null &&
                          activeMultiplier >= 1.06;
                        const minValueThreshold = (Math.ceil(opt.fairOdds * 1.03 * 100) / 100).toFixed(2);

                        return (
                          <tr
                            key={opt.market}
                            className={
                              isSettled
                                ? 'bg-slate-50/70 dark:bg-slate-900/40 opacity-75'
                                : isHighRiskLongshot
                                ? 'bg-rose-50/40 dark:bg-rose-950/10'
                                : isGoldenVal
                                ? 'bg-amber-50/60 dark:bg-amber-950/20'
                                : isVal
                                ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
                                : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
                            }
                          >
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {opt.market}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {opt.rationale}
                              </div>
                              {isHighRiskLongshot && (
                                <div className="text-[10px] text-rose-700 dark:text-rose-400 font-medium mt-0.5">
                                  {opt.warningNote ||
                                    'Yüksek oran / düşük olasılık: Sürpriz riski yüksek, Altın Fırsat sayılmaz.'}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono-tabular font-bold text-slate-900 dark:text-white">
                              %{opt.modelProbPct.toFixed(1)}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-500 dark:text-slate-400">
                              {!isSettled && activeOdd && activeOdd > 1
                                ? `%${(100 / activeOdd).toFixed(1)}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-500 dark:text-slate-400">
                              {isSettled ? '—' : opt.fairOdds.toFixed(2)}
                            </td>
                            <td className="py-2.5 px-2 text-right">
                              {isSettled ? (
                                <span className="text-[11px] font-mono-tabular text-slate-400">Kapandı</span>
                              ) : (
                                <input
                                  type="number"
                                  step="0.01"
                                  min="1.01"
                                  placeholder={
                                    opt.bookmakerOdds
                                      ? opt.bookmakerOdds.toFixed(2)
                                      : 'Oran...'
                                  }
                                  value={rawCustom ?? (opt.bookmakerOdds ? opt.bookmakerOdds.toFixed(2) : '')}
                                  onChange={(e) =>
                                    setCustomOddsMap((prev) => ({
                                      ...prev,
                                      [opt.market]: e.target.value,
                                    }))
                                  }
                                  className="w-24 px-2 py-1 text-right font-mono-tabular text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                                />
                              )}
                            </td>
                            <td
                              className={`py-2.5 px-2 text-right font-mono-tabular font-bold ${
                                isGoldenVal
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : isVal
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {activeMultiplier !== null ? activeMultiplier.toFixed(2) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              {isSettled ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300 font-semibold text-[11px]">
                                  Maçta Geldi
                                </span>
                              ) : activeMultiplier === null ? (
                                <span
                                  className="inline-flex items-center px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800/70 font-mono-tabular font-semibold text-[11px]"
                                  title="Büronuz bu oranın üzerini veriyorsa matematiksel Value oluşur"
                                >
                                  Value ≥ {minValueThreshold}
                                </span>
                              ) : isHighRiskLongshot ? (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800 font-semibold text-[11px]"
                                  title="Düşük olasılık veya aşırı yüksek oran nedeniyle Altın Fırsat olarak işaretlenmez"
                                >
                                  Yüksek Risk (+%{activeEdge?.toFixed(0)})
                                </span>
                              ) : isGoldenVal ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-700 font-bold text-[11px]">
                                  <Gem className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                                  +EV (+%{activeEdge?.toFixed(1)})
                                </span>
                              ) : isVal ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 font-semibold text-[11px]">
                                  {isStrongVal ? (
                                    <Gem className="w-3 h-3 text-amber-500" />
                                  ) : (
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
                                  )}
                                  +EV (+%{activeEdge?.toFixed(1)})
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                                  -EV ({activeEdge?.toFixed(1)}%)
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 2. Açılış vs. Kapanış Oranları (Dropping Odds) & 3. Oran Arşivi Eşleştirme */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-5 border-t border-slate-200 dark:border-slate-800 pt-5">
                {/* Dropping Odds */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <TrendingDown className="w-4 h-4 text-amber-500" />
                      <span>Açılış vs. Güncel Oran Hareketleri</span>
                    </h4>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {ovc.droppingOdds.providerName}
                    </span>
                  </div>

                  {ovc.droppingOdds.sharpMarketBadge && (
                    <div className="text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>{ovc.droppingOdds.sharpMarketBadge}</span>
                    </div>
                  )}

                  <div className="text-xs bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3 text-slate-700 dark:text-slate-200">
                    {ovc.droppingOdds.summaryNote}
                  </div>

                  {ovc.droppingOdds.items.length > 0 && (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                            <th className="py-2 px-3 text-left font-medium">Seçim</th>
                            <th className="py-2 px-2 text-right font-medium">Açılış</th>
                            <th className="py-2 px-2 text-right font-medium">Güncel</th>
                            <th className="py-2 px-3 text-right font-medium">Değişim</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                          {ovc.droppingOdds.items.map((item) => {
                            const sharpDrop = item.changePct !== null && item.changePct <= -6;
                            return (
                              <tr
                                key={item.selection}
                                className={
                                  sharpDrop || item.isSharpMove
                                    ? 'bg-amber-50/50 dark:bg-amber-950/20'
                                    : ''
                                }
                              >
                                <td className="py-2 px-3">
                                  <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1">
                                    {(sharpDrop || item.isSharpMove) && (
                                      <span title="Keskin piyasa / sert oran hareketi" className="inline-flex shrink-0">
                                        <Gem className="w-3 h-3 text-amber-500" />
                                      </span>
                                    )}
                                    <span>{item.selection}</span>
                                  </div>
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                                    <span>{item.signalLabel}</span>
                                    {item.movementTimeLabel && (
                                      <span className="font-mono-tabular text-sky-600 dark:text-sky-400">
                                        · {item.movementTimeLabel}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2 px-2 text-right font-mono-tabular text-slate-500 dark:text-slate-400">
                                  <div>{item.openOdds ? item.openOdds.toFixed(2) : '—'}</div>
                                  {item.impliedOpenPct && (
                                    <div className="text-[10px] text-slate-400">
                                      %{item.impliedOpenPct.toFixed(0)}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-2 text-right font-mono-tabular font-bold text-slate-900 dark:text-white">
                                  <div>{item.currentOdds ? item.currentOdds.toFixed(2) : '—'}</div>
                                  {item.impliedCurrentPct && (
                                    <div className="text-[10px] font-normal text-slate-400">
                                      %{item.impliedCurrentPct.toFixed(0)}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-3 text-right font-mono-tabular font-semibold whitespace-nowrap">
                                  {item.changePct === null ? (
                                    '—'
                                  ) : item.direction === 'drop' ? (
                                    <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400">
                                      <TrendingDown className="w-3 h-3" />
                                      {item.changePct.toFixed(1)}%
                                    </span>
                                  ) : item.direction === 'rise' ? (
                                    <span className="inline-flex items-center gap-0.5 text-rose-600 dark:text-rose-400">
                                      <TrendingUp className="w-3 h-3" />+{item.changePct.toFixed(1)}%
                                    </span>
                                  ) : (
                                    <span className="text-slate-500 dark:text-slate-400">
                                      {item.changePct > 0 ? '+' : ''}
                                      {item.changePct.toFixed(1)}%
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {ovc.droppingOdds.providerComparisons &&
                    ovc.droppingOdds.providerComparisons.length > 1 && (
                      <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                        <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          Büro &amp; Keskin Piyasa Karşılaştırması ({ovc.droppingOdds.providerComparisons.length})
                        </div>
                        <table className="w-full text-[11px] border-collapse">
                          <thead>
                            <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-400">
                              <th className="py-1.5 px-3 text-left font-medium">Büro</th>
                              <th className="py-1.5 px-2 text-right font-medium">MS 1</th>
                              <th className="py-1.5 px-2 text-right font-medium">X</th>
                              <th className="py-1.5 px-2 text-right font-medium">MS 2</th>
                              <th className="py-1.5 px-3 text-right font-medium">Üst</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900 font-mono-tabular">
                            {ovc.droppingOdds.providerComparisons.map((p) => (
                              <tr key={p.provider}>
                                <td className="py-1.5 px-3 font-sans font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                                  <span>{p.provider}</span>
                                  {p.isSharp && (
                                    <span className="px-1 py-0.2 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 text-[9px] font-bold">
                                      Keskin
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-right">{p.homeOdd?.toFixed(2) ?? '—'}</td>
                                <td className="py-1.5 px-2 text-right">{p.drawOdd?.toFixed(2) ?? '—'}</td>
                                <td className="py-1.5 px-2 text-right">{p.awayOdd?.toFixed(2) ?? '—'}</td>
                                <td className="py-1.5 px-3 text-right">
                                  {p.overOdd ? `${p.ouLine ?? 2.5}Ü @ ${p.overOdd.toFixed(2)}` : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                </div>

                {/* Historical Odds Archive Matching */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <History className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>Oran Arşivi Eşleştirme (Ücretsiz)</span>
                    </h4>
                    <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                      {ovc.oddsArchive.matchedCount} benzer maç
                    </span>
                  </div>

                  <div className="text-xs bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center justify-between gap-2">
                      <span>{ovc.oddsArchive.archiveSource}</span>
                      <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                        Hedef: {ovc.oddsArchive.targetOpenHome?.toFixed(2) ?? '-'} /{' '}
                        {ovc.oddsArchive.targetOpenDraw?.toFixed(2) ?? '-'} /{' '}
                        {ovc.oddsArchive.targetOpenAway?.toFixed(2) ?? '-'}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{ovc.oddsArchive.note}</p>
                  </div>

                  {ovc.oddsArchive.matchedCount > 0 && (
                    <>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        {[
                          { label: 'MS 1', val: ovc.oddsArchive.homeWinPct },
                          { label: 'Beraberlik', val: ovc.oddsArchive.drawPct },
                          { label: 'MS 2', val: ovc.oddsArchive.awayWinPct },
                          { label: '1.5 Üst', val: ovc.oddsArchive.over15Pct },
                          { label: '2.5 Üst', val: ovc.oddsArchive.over25Pct },
                          { label: 'KG Var', val: ovc.oddsArchive.bttsPct },
                        ].map((stat) => (
                          <div
                            key={stat.label}
                            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5"
                          >
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {stat.label}
                            </div>
                            <div className="font-mono-tabular font-bold text-sm text-slate-900 dark:text-white">
                              %{stat.val}
                            </div>
                          </div>
                        ))}
                      </div>

                      {ovc.oddsArchive.sampleMatches.length > 0 && (
                        <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900 text-[11px]">
                          {ovc.oddsArchive.sampleMatches.map((g, i) => (
                            <div
                              key={`${g.date}-${g.homeTeam}-${i}`}
                              className="px-3 py-1.5 flex items-center justify-between gap-2"
                            >
                              <div className="truncate">
                                <span className="font-mono-tabular text-slate-400 mr-1.5">{g.date}</span>
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {g.homeTeam} vs {g.awayTeam}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 font-mono-tabular">
                                <span className="text-slate-400 text-[10px]">
                                  ({g.openHome?.toFixed(2)}/{g.openDraw?.toFixed(2)}/{g.openAway?.toFixed(2)})
                                </span>
                                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                  {g.score}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </section>

              {/* 3B. Maç Öncesi Özel Tahminler (İY/MS · Korner · Sarı & Kırmızı Kart) */}
              {ovc.specificPredictions && (
                <section className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Gem className="w-4 h-4 text-amber-500" />
                      <span>Maç Öncesi Özel Tahminler (İY/MS · Korner · Sarı &amp; Kırmızı Kart)</span>
                    </h4>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {ovc.specificPredictions.dataSourcesNote}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* 1) İY / MS */}
                    <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-slate-900 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            İY / MS (İlk Yarı / Maç Sonucu)
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            İY 0.5 Üst: %{ovc.specificPredictions.htFt.htOver05Pct} (Adil{' '}
                            {ovc.specificPredictions.htFt.htOver05FairOdds.toFixed(2)}) · İY X: %
                            {ovc.specificPredictions.htFt.htDrawPct}
                          </div>
                        </div>
                        {onAddToHistory && ovc.specificPredictions.htFt.topPicks[0] && (
                          <button
                            type="button"
                            onClick={() => {
                              const top = ovc.specificPredictions!.htFt.topPicks[0];
                              onAddToHistory({
                                match,
                                market: `İY/MS ${top.code}`,
                                odds: top.fairOdds,
                                rationale: top.rationale,
                              });
                              setSavedSpecific((prev) => ({ ...prev, htft: true }));
                            }}
                            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer border transition-colors shrink-0 ${
                              savedSpecific.htft
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {savedSpecific.htft ? 'Geçmişe Eklendi' : '+ Geçmişe Kaydet'}
                          </button>
                        )}
                      </div>

                      <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
                        {ovc.specificPredictions.htFt.topPicks.map((pick, idx) => (
                          <div
                            key={pick.code}
                            className={`px-3 py-2 space-y-0.5 ${
                              idx === 0 ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                <span className="font-mono-tabular mr-1.5">{pick.code}</span>
                                <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                  {pick.label}
                                </span>
                              </div>
                              <div className="font-mono-tabular font-bold text-slate-900 dark:text-white shrink-0">
                                %{pick.probPct.toFixed(1)}{' '}
                                <span className="text-[11px] font-normal text-slate-500">
                                  (Adil {pick.fairOdds.toFixed(2)})
                                </span>
                              </div>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400">
                              {pick.rationale}
                            </p>
                          </div>
                        ))}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {ovc.specificPredictions.htFt.summaryNote}
                      </p>
                    </div>

                    {/* 2) Korner Tahmini */}
                    <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-slate-900 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            Korner Tahmini
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                            Beklenen: {ovc.specificPredictions.corners.expectedTotal.toFixed(1)} (
                            {ovc.specificPredictions.corners.expectedHome.toFixed(1)} -{' '}
                            {ovc.specificPredictions.corners.expectedAway.toFixed(1)})
                          </div>
                        </div>
                        {onAddToHistory && (
                          <button
                            type="button"
                            onClick={() => {
                              const c = ovc.specificPredictions!.corners;
                              onAddToHistory({
                                match,
                                market: c.recommendedPick,
                                odds: c.fairOdds,
                                rationale: c.rationale,
                              });
                              setSavedSpecific((prev) => ({ ...prev, corner: true }));
                            }}
                            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer border transition-colors shrink-0 ${
                              savedSpecific.corner
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {savedSpecific.corner ? 'Geçmişe Eklendi' : '+ Geçmişe Kaydet'}
                          </button>
                        )}
                      </div>

                      <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/20 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="text-[10px] font-medium text-emerald-800 dark:text-emerald-300">
                            Önerilen Korner Tercihi
                          </div>
                          <div className="font-bold text-slate-900 dark:text-white">
                            {ovc.specificPredictions.corners.recommendedPick}
                          </div>
                        </div>
                        <div className="text-right font-mono-tabular">
                          <div className="font-bold text-emerald-700 dark:text-emerald-400">
                            %{ovc.specificPredictions.corners.recommendedProbPct}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Adil {ovc.specificPredictions.corners.fairOdds.toFixed(2)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        {ovc.specificPredictions.corners.lines.map((ln) => (
                          <div
                            key={ln.label}
                            className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 flex items-center justify-between"
                          >
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {ln.label}
                            </span>
                            <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                              %{ln.probPct}{' '}
                              <span className="text-[10px] font-normal text-slate-400">
                                ({ln.fairOdds.toFixed(2)})
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        Baskın taraf: {ovc.specificPredictions.corners.cornerDominantSide} ·{' '}
                        {ovc.specificPredictions.corners.rationale}
                      </p>
                    </div>

                    {/* 3) Sarı Kart Tahmini */}
                    <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-slate-900 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            Sarı Kart Tahmini
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                            Beklenen: {ovc.specificPredictions.yellowCards.expectedTotal.toFixed(1)} (
                            {ovc.specificPredictions.yellowCards.expectedHome.toFixed(1)} -{' '}
                            {ovc.specificPredictions.yellowCards.expectedAway.toFixed(1)})
                          </div>
                        </div>
                        {onAddToHistory && (
                          <button
                            type="button"
                            onClick={() => {
                              const yc = ovc.specificPredictions!.yellowCards;
                              onAddToHistory({
                                match,
                                market: yc.recommendedPick,
                                odds: yc.fairOdds,
                                rationale: yc.rationale,
                              });
                              setSavedSpecific((prev) => ({ ...prev, yellow: true }));
                            }}
                            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer border transition-colors shrink-0 ${
                              savedSpecific.yellow
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {savedSpecific.yellow ? 'Geçmişe Eklendi' : '+ Geçmişe Kaydet'}
                          </button>
                        )}
                      </div>

                      <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/20 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="text-[10px] font-medium text-amber-800 dark:text-amber-300">
                            Önerilen Sarı Kart Tercihi
                          </div>
                          <div className="font-bold text-slate-900 dark:text-white">
                            {ovc.specificPredictions.yellowCards.recommendedPick}
                          </div>
                        </div>
                        <div className="text-right font-mono-tabular">
                          <div className="font-bold text-amber-700 dark:text-amber-400">
                            %{ovc.specificPredictions.yellowCards.recommendedProbPct}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Adil {ovc.specificPredictions.yellowCards.fairOdds.toFixed(2)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        {ovc.specificPredictions.yellowCards.lines.map((ln) => (
                          <div
                            key={ln.label}
                            className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 flex items-center justify-between"
                          >
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {ln.label}
                            </span>
                            <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                              %{ln.probPct}{' '}
                              <span className="text-[10px] font-normal text-slate-400">
                                ({ln.fairOdds.toFixed(2)})
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        {ovc.specificPredictions.yellowCards.rationale}
                      </p>
                    </div>

                    {/* 4) Kırmızı Kart Riski */}
                    <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-slate-900 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            Kırmızı Kart Riski
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Risk Seviyesi: {ovc.specificPredictions.redCard.riskLevel} · Son 5 maç:{' '}
                            {ovc.specificPredictions.redCard.recentRedSum} KK
                          </div>
                        </div>
                        {onAddToHistory && (
                          <button
                            type="button"
                            onClick={() => {
                              const rc = ovc.specificPredictions!.redCard;
                              onAddToHistory({
                                match,
                                market: rc.recommendedPick,
                                odds: rc.fairOdds,
                                rationale: rc.rationale,
                              });
                              setSavedSpecific((prev) => ({ ...prev, red: true }));
                            }}
                            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer border transition-colors shrink-0 ${
                              savedSpecific.red
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {savedSpecific.red ? 'Geçmişe Eklendi' : '+ Geçmişe Kaydet'}
                          </button>
                        )}
                      </div>

                      <div
                        className={`rounded-lg border px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
                          ovc.specificPredictions.redCard.probPct >= 26
                            ? 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/25'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60'
                        }`}
                      >
                        <div>
                          <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                            Model Kararı
                          </div>
                          <div
                            className={`font-bold ${
                              ovc.specificPredictions.redCard.probPct >= 26
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {ovc.specificPredictions.redCard.recommendedPick}
                          </div>
                        </div>
                        <div className="text-right font-mono-tabular">
                          <div className="font-bold text-slate-900 dark:text-white">
                            Çıkma Riski %{ovc.specificPredictions.redCard.probPct}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Adil Oran {ovc.specificPredictions.redCard.fairOdds.toFixed(2)}
                          </div>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        {ovc.specificPredictions.redCard.rationale}
                      </p>
                    </div>
                  </div>
                </section>
              )}

              {/* 4. Bağlamsal ve Kadro Filtreleri */}
              <section className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-5">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-rose-500" />
                  <span>Bağlamsal ve Kadro Filtreleri (Etki Ağırlığı · Yorgunluk · Motivasyon · Hakem)</span>
                </h4>

                {/* A) Kadro Eksikleri & Gol/Asist Etki Puanı */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[ovc.contextFilters.squadImpact.home, ovc.contextFilters.squadImpact.away].map(
                    (imp) => (
                      <div
                        key={imp.teamName}
                        className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/40 dark:bg-slate-950/40 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-xs text-slate-900 dark:text-white">
                            {imp.teamName} — Kadro Etki Puanı
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-mono-tabular font-bold ${
                              imp.missingImpactPct >= 25
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                : imp.missingImpactPct > 0
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            }`}
                          >
                            Eksik Yükü: %{imp.missingImpactPct}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          {imp.impactSummary}
                        </p>

                        {imp.xgDropNarrative && (
                          <div
                            className={`rounded-lg border px-2.5 py-2 text-[11px] font-medium ${
                              (imp.xgDropDelta ?? 0) >= 0.15
                                ? 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-200'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-0.5 font-mono-tabular text-[10px] font-bold">
                              <span>xG ETKİ ANALİZİ</span>
                              <span>
                                {imp.baselineXg?.toFixed(2) ?? '-'} xG →{' '}
                                {imp.adjustedXgAfterAbsences?.toFixed(2) ?? '-'} xG
                              </span>
                            </div>
                            {imp.xgDropNarrative}
                          </div>
                        )}

                        {imp.missingPlayers.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase text-red-700 dark:text-red-400">
                              Eksik / Cezalı Oyuncular
                            </div>
                            <div className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-red-200/70 dark:border-red-900/50 rounded-lg text-[11px]">
                              {imp.missingPlayers.map((mp, idx) => (
                                <div
                                  key={`${mp.name}-${idx}`}
                                  className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                                >
                                  <div>
                                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                                      {mp.name}
                                    </span>{' '}
                                    <span className="text-slate-400">({mp.reason || mp.status})</span>
                                  </div>
                                  <span className="font-mono-tabular font-bold text-red-600 dark:text-red-400 shrink-0">
                                    %{mp.goalInvolvementPct} pay ({mp.goals}G {mp.assists}A)
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {imp.topContributors.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                              Skor Yükünü Çeken İlk 4 Oyuncu
                            </div>
                            <div className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-[11px]">
                              {imp.topContributors.map((tp) => (
                                <div
                                  key={tp.name}
                                  className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                                >
                                  <div className="flex items-center gap-1.5 truncate">
                                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {tp.name}
                                    </span>
                                    <span
                                      className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                                        tp.status === 'Sahada'
                                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                          : tp.status === 'Yedek'
                                          ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                          : 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                                      }`}
                                    >
                                      {tp.status}
                                    </span>
                                  </div>
                                  <span className="font-mono-tabular font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                                    %{tp.goalInvolvementPct} ({tp.goals}G {tp.assists}A)
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  )}
                </div>

                {/* B) Fikstür Yorgunluğu & C) Motivasyon + Hakem */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[ovc.contextFilters.fatigue.home, ovc.contextFilters.fatigue.away].map((fat) => (
                    <div
                      key={fat.teamName}
                      className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-slate-900 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                          <BatteryWarning
                            className={`w-4 h-4 ${
                              fat.rotationRisk === 'Yüksek'
                                ? 'text-red-500'
                                : fat.rotationRisk === 'Orta'
                                ? 'text-amber-500'
                                : 'text-emerald-500'
                            }`}
                          />
                          <span>{fat.teamName} — Fikstür Yorgunluğu</span>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            fat.rotationRisk === 'Yüksek'
                              ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                              : fat.rotationRisk === 'Orta'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          }`}
                        >
                          Rotasyon: {fat.rotationRisk}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-[11px]">
                        <div className="bg-slate-50 dark:bg-slate-950 rounded-lg p-2 border border-slate-200 dark:border-slate-800">
                          <div className="text-slate-500 dark:text-slate-400">Dinlenme</div>
                          <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                            {fat.restDays !== null ? `${fat.restDays.toFixed(1)} gün` : '—'}
                          </div>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-950 rounded-lg p-2 border border-slate-200 dark:border-slate-800">
                          <div className="text-slate-500 dark:text-slate-400">Avrupa Kupası</div>
                          <div
                            className={`font-bold ${
                              fat.playedEuropeanMidweek
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {fat.playedEuropeanMidweek ? 'Evet (Hafta içi)' : 'Hayır'}
                          </div>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-950 rounded-lg p-2 border border-slate-200 dark:border-slate-800">
                          <div className="text-slate-500 dark:text-slate-400">Yorgunluk</div>
                          <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                            {fat.fatigueScore}/100
                          </div>
                        </div>
                      </div>

                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        <div>{fat.travelNote}</div>
                        {fat.lastMatchLabel && (
                          <div className="text-slate-400 mt-0.5">Son maç: {fat.lastMatchLabel}</div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {[ovc.contextFilters.motivation.home, ovc.contextFilters.motivation.away].map(
                    (mot) => (
                      <div
                        key={mot.teamName}
                        className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-slate-900 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Award className="w-4 h-4 text-indigo-500" />
                            <span>{mot.teamName}</span>
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              mot.motivationLevel === 'Kritik'
                                ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {mot.zoneLabel}
                          </span>
                        </div>
                        <div className="text-xs font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
                          {mot.rank !== null
                            ? `${mot.rank}. Sıra / ${mot.totalTeams} · ${mot.points ?? '-'} Puan (Av: ${
                                mot.goalDiff !== null && mot.goalDiff > 0 ? `+${mot.goalDiff}` : mot.goalDiff ?? '-'
                              })`
                            : mot.zoneLabel}
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">{mot.note}</p>
                      </div>
                    )
                  )}

                  {/* Referee Card */}
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-slate-900 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Gavel className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                        <span>Maçın Hakemi</span>
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {ovc.contextFilters.referee.source}
                      </span>
                    </div>
                    <div className="font-bold text-sm text-slate-900 dark:text-white">
                      {ovc.contextFilters.referee.name || 'Henüz Atanmadı'}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono-tabular">
                      <div className="bg-slate-50 dark:bg-slate-950 p-1.5 rounded border border-slate-200 dark:border-slate-800">
                        <div className="text-[10px] text-slate-500">Sarı/Maç</div>
                        <div className="font-bold text-amber-700 dark:text-amber-400">
                          {fmtNum(ovc.contextFilters.referee.avgYellowCards, 2)}
                        </div>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-950 p-1.5 rounded border border-slate-200 dark:border-slate-800">
                        <div className="text-[10px] text-slate-500">Kırmızı</div>
                        <div className="font-bold text-red-600 dark:text-red-400">
                          {fmtNum(ovc.contextFilters.referee.avgRedCards, 2)}
                        </div>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-950 p-1.5 rounded border border-slate-200 dark:border-slate-800">
                        <div className="text-[10px] text-slate-500">Penaltı</div>
                        <div className="font-bold text-slate-900 dark:text-white">
                          {fmtNum(ovc.contextFilters.referee.avgPenalties, 2)}
                        </div>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      {ovc.contextFilters.referee.styleNote}
                      {ovc.contextFilters.referee.matchesSampled > 0
                        ? ` (${ovc.contextFilters.referee.matchesSampled} arşiv maçı)`
                        : ''}
                    </p>
                  </div>
                </div>

                {/* D) Stadyum Hava Durumu Faktörü */}
                {ovc.contextFilters.weather && (
                  <div
                    className={`border rounded-xl p-4 space-y-2 ${
                      ovc.contextFilters.weather.isAdverse
                        ? 'border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/25'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                        <CloudRain className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                        <span>
                          Stadyum Hava Durumu Faktörü
                          {ovc.contextFilters.weather.city
                            ? ` (${ovc.contextFilters.weather.city})`
                            : ''}
                        </span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          ovc.contextFilters.weather.isAdverse
                            ? 'bg-amber-200 text-amber-950 dark:bg-amber-900 dark:text-amber-200'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {ovc.contextFilters.weather.conditionLabel}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs font-mono-tabular text-slate-700 dark:text-slate-300">
                      <span>
                        Sıcaklık:{' '}
                        <strong>
                          {ovc.contextFilters.weather.temperatureC !== null
                            ? `${ovc.contextFilters.weather.temperatureC}°C`
                            : '—'}
                        </strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Wind className="w-3.5 h-3.5 text-slate-400" />
                        Rüzgar:{' '}
                        <strong>
                          {ovc.contextFilters.weather.windKmh !== null
                            ? `${ovc.contextFilters.weather.windKmh} km/s`
                            : '—'}
                        </strong>
                      </span>
                      <span>
                        Yağış:{' '}
                        <strong>
                          {ovc.contextFilters.weather.rainMm !== null
                            ? `${ovc.contextFilters.weather.rainMm} mm`
                            : '—'}
                        </strong>
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      {ovc.contextFilters.weather.tempoImpactNote}
                    </p>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3">
          <div className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
            {match.rationale}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onToggleSelect(match)}
              disabled={match.recommendedOdds === null}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                isSelected
                  ? 'bg-emerald-700 text-white'
                  : 'bg-slate-900 dark:bg-emerald-700 text-white hover:bg-slate-800 dark:hover:bg-emerald-600'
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
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer"
            >
              Kapat
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
