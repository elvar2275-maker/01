import { Fragment, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ExternalLink,
  Filter,
  Flame,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { AnalyzedMatch, MatchItem, ScanRules, SquadReport, WebSource } from '../types';

type ScreenerPresetId =
  | 'all'
  | 'late_home_fav_draw_xg'
  | 'red_card_lag'
  | 'xg_divergence'
  | 'recent15_surge'
  | 'tactical_sub'
  | 'custom';

interface LiveScannerProps {
  liveMatches: AnalyzedMatch[];
  isScanningLive: boolean;
  isRefreshingLiveBg: boolean;
  liveError: string | null;
  liveSources: WebSource[];
  lastLiveScanAt: string | null;
  liveQuery: string;
  onLiveQueryChange: (q: string) => void;
  autoRefreshLive: boolean;
  onAutoRefreshLiveChange: (val: boolean) => void;
  liveCountdownSec: number;
  wsLiveConnected?: boolean;
  rules: ScanRules;
  onRulesChange: (rules: ScanRules) => void;
  onScanLive: (overrideQuery?: string) => void;
  onAddManualLiveMatch: (match: MatchItem) => void;
  onRemoveLiveMatch: (id: string) => void;
  onSquadUpdated: (matchId: string, report: SquadReport) => void;
  onOpenDetails: (match: AnalyzedMatch) => void;
  selectedIds: Set<string>;
  onToggleSelect: (match: AnalyzedMatch) => void;
}

export function LiveScanner({
  liveMatches,
  isScanningLive,
  isRefreshingLiveBg,
  liveError,
  liveSources,
  lastLiveScanAt,
  liveQuery,
  onLiveQueryChange,
  autoRefreshLive,
  onAutoRefreshLiveChange,
  liveCountdownSec,
  wsLiveConnected = false,
  rules,
  onRulesChange,
  onScanLive,
  onAddManualLiveMatch,
  onRemoveLiveMatch,
  onSquadUpdated,
  onOpenDetails,
  selectedIds,
  onToggleSelect,
}: LiveScannerProps) {
  const [showManual, setShowManual] = useState(false);
  const [expandedSquadId, setExpandedSquadId] = useState<string | null>(null);
  const [loadingSquadId, setLoadingSquadId] = useState<string | null>(null);
  const [screenerPreset, setScreenerPreset] = useState<ScreenerPresetId>('all');
  const [customRule, setCustomRule] = useState({
    minMinute: 60,
    maxMinute: 75,
    scoreMode: 'draw' as 'any' | 'draw' | 'home_behind' | 'away_behind',
    homeFavOnly: false,
    minRecent15Xg: 0.65,
    requireRedCardLag: false,
    requireAttackSub: false,
  });

  const [homeTeam, setHomeTeam] = useState('');
  const [awayTeam, setAwayTeam] = useState('');
  const [league, setLeague] = useState('');
  const [liveMin, setLiveMin] = useState("35'");
  const [liveScore, setLiveScore] = useState('1-0');
  const [odds15, setOdds15] = useState('');
  const [odds25, setOdds25] = useState('1.35');
  const [oddsBtts, setOddsBtts] = useState('');
  const [cornersInput, setCornersInput] = useState('');
  const [cornerLine, setCornerLine] = useState('');
  const [cornerOdds, setCornerOdds] = useState('');
  const [note, setNote] = useState('');

  const { filteredMatches, ruleMatchReason } = useMemo(() => {
    const parseMin = (raw?: string): number => {
      if (!raw) return 0;
      const n = parseInt(String(raw).replace(/[^0-9].*$/, ''), 10);
      return Number.isFinite(n) ? n : 0;
    };
    const parseScore = (raw?: string): [number, number] => {
      const parts = String(raw || '0-0').split(/[-:]/);
      return [parseInt(parts[0] || '0', 10) || 0, parseInt(parts[1] || '0', 10) || 0];
    };

    const reasonMap = new Map<string, string>();
    if (screenerPreset === 'all') {
      return { filteredMatches: liveMatches, ruleMatchReason: reasonMap };
    }

    const out = liveMatches.filter((m) => {
      const minNum = parseMin(m.liveMinute);
      const [hScore, aScore] = parseScore(m.liveScore);
      const r15H = m.recent15HomeXg ?? 0;
      const r15A = m.recent15AwayXg ?? 0;
      const hXg = m.liveHomeXg ?? 0;
      const aXg = m.liveAwayXg ?? 0;
      const hasRed = (m.homeRedCards ?? 0) > 0 || (m.awayRedCards ?? 0) > 0;

      if (screenerPreset === 'late_home_fav_draw_xg') {
        const ok =
          minNum >= 60 &&
          minNum <= 75 &&
          hScore === aScore &&
          Boolean(m.homeFavorite) &&
          r15H >= 0.65;
        if (ok) {
          reasonMap.set(
            m.id,
            `${minNum}' Berabere · Ev Favori · Son 15dk Ev xG: ${r15H.toFixed(2)}`
          );
        }
        return ok;
      }

      if (screenerPreset === 'red_card_lag') {
        const ok =
          hasRed &&
          (Boolean(m.liveOddsAnomaly?.isRedCardLag) ||
            (m.homeRedCards ?? 0) !== (m.awayRedCards ?? 0));
        if (ok) {
          reasonMap.set(
            m.id,
            m.liveOddsAnomaly?.badge || `Kırmızı Kart (${m.homeRedCards ?? 0}-${m.awayRedCards ?? 0})`
          );
        }
        return ok;
      }

      if (screenerPreset === 'xg_divergence') {
        const diff = Math.abs(hXg - aXg);
        const ok =
          Boolean(m.xgDivergenceNote) || (Math.abs(hScore - aScore) <= 1 && diff >= 0.55);
        if (ok) {
          reasonMap.set(
            m.id,
            m.xgDivergenceNote || `Canlı xG farkı: ${hXg.toFixed(2)} - ${aXg.toFixed(2)}`
          );
        }
        return ok;
      }

      if (screenerPreset === 'recent15_surge') {
        const max15 = Math.max(r15H, r15A);
        const ok = max15 >= 0.65;
        if (ok) {
          const team = r15H >= r15A ? m.homeTeam : m.awayTeam;
          reasonMap.set(m.id, `Son 15 dk baskı: ${team} (+${max15.toFixed(2)} xG)`);
        }
        return ok;
      }

      if (screenerPreset === 'tactical_sub') {
        const ok = m.latestTacticalSub?.tacticalShiftType === 'attacking';
        if (ok && m.latestTacticalSub) {
          reasonMap.set(
            m.id,
            `${m.latestTacticalSub.clock} Hücum Hamlesi (${m.latestTacticalSub.teamName})`
          );
        }
        return ok;
      }

      // Custom screener rule
      if (minNum < customRule.minMinute || minNum > customRule.maxMinute) return false;
      if (customRule.scoreMode === 'draw' && hScore !== aScore) return false;
      if (customRule.scoreMode === 'home_behind' && hScore >= aScore) return false;
      if (customRule.scoreMode === 'away_behind' && aScore >= hScore) return false;
      if (customRule.homeFavOnly && !m.homeFavorite) return false;
      if (customRule.minRecent15Xg > 0 && Math.max(r15H, r15A) < customRule.minRecent15Xg) {
        return false;
      }
      if (
        customRule.requireRedCardLag &&
        !(hasRed && ((m.homeRedCards ?? 0) !== (m.awayRedCards ?? 0) || m.liveOddsAnomaly?.isRedCardLag))
      ) {
        return false;
      }
      if (customRule.requireAttackSub && m.latestTacticalSub?.tacticalShiftType !== 'attacking') {
        return false;
      }
      reasonMap.set(
        m.id,
        `Özel Kural (${minNum}' · xG ${hXg.toFixed(2)}-${aXg.toFixed(2)} · 15dk +${Math.max(r15H, r15A).toFixed(2)})`
      );
      return true;
    });

    return { filteredMatches: out, ruleMatchReason: reasonMap };
  }, [liveMatches, screenerPreset, customRule]);

  const handleToggleSquad = async (match: AnalyzedMatch) => {
    if (expandedSquadId === match.id) {
      setExpandedSquadId(null);
      return;
    }
    setExpandedSquadId(match.id);
    if (!match.squadReport?.webInjuryNote) {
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
        // ignore network error in inline squad read
      } finally {
        setLoadingSquadId(null);
      }
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!homeTeam.trim() || !awayTeam.trim()) return;
    const parseNum = (val: string) => {
      const n = parseFloat(val.replace(',', '.'));
      return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
    };
    const scoreParts = (liveScore.trim() || '0-0')
      .split(/[-:]/)
      .map((x) => parseInt(x.trim(), 10) || 0);
    const hg = scoreParts[0] ?? 0;
    const ag = scoreParts[1] ?? 0;
    const totalGoals = hg + ag;

    const cornerParts = cornersInput.trim()
      ? cornersInput.split(/[-:]/).map((x) => parseInt(x.trim(), 10) || 0)
      : null;

    onAddManualLiveMatch({
      id: `live-manual-${Date.now()}`,
      league: league.trim() || 'Canlı İddaa',
      date: new Date().toISOString().slice(0, 10),
      kickoff: 'Canlı',
      isLive: true,
      isManual: true,
      liveMinute: liveMin.trim() || "--'",
      liveScore: `${hg}-${ag}`,
      homeTeam: homeTeam.trim(),
      awayTeam: awayTeam.trim(),
      oddsOver15: totalGoals >= 2 ? null : parseNum(odds15),
      oddsOver25: totalGoals >= 3 ? null : parseNum(odds25),
      oddsBttsYes: hg > 0 && ag > 0 ? null : parseNum(oddsBtts),
      settledOver15: totalGoals >= 2,
      settledOver25: totalGoals >= 3,
      settledBtts: hg > 0 && ag > 0,
      liveNextLine: totalGoals + 0.5,
      liveNextOdds: totalGoals >= 3 ? parseNum(odds25) : null,
      homeCorners: cornerParts ? cornerParts[0] ?? 0 : null,
      awayCorners: cornerParts ? cornerParts[1] ?? 0 : null,
      oddsCornerLine: parseNum(cornerLine),
      oddsCornerOver: parseNum(cornerOdds),
      avgGoalsHome: null,
      avgGoalsAway: null,
      bttsRatePct: 65,
      tempoNote: note.trim() || 'Canlı takip — iki taraflı aktif tempo',
    });

    setHomeTeam('');
    setAwayTeam('');
    setCornersInput('');
    setCornerLine('');
    setCornerOdds('');
    setNote('');
    setShowManual(false);
  };

  return (
    <div className="space-y-5">
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Canlı Maç ve Piramit 1.30 Radarı
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Şu an oynanan iki taraflı aktif maçları tarar. Satıra tıklayarak maç istatistiklerini,
              kadro dizilişini ve oyuncu verilerini inceleyebilirsiniz.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular whitespace-nowrap">
            {autoRefreshLive && wsLiveConnected && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70 font-sans font-semibold text-[11px]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>Canlı WebSocket · 10sn</span>
              </span>
            )}
            {lastLiveScanAt && (
              <span>
                Son güncelleme:{' '}
                {new Date(lastLiveScanAt).toLocaleTimeString('tr-TR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            )}
            {autoRefreshLive && (
              <>
                {lastLiveScanAt && <span aria-hidden="true">·</span>}
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  {isRefreshingLiveBg
                    ? 'Yenileniyor...'
                    : wsLiveConnected
                    ? `Anlık akış: ${liveCountdownSec} sn`
                    : `Sonraki tarama: ${liveCountdownSec} sn`}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1 relative">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={liveQuery}
              onChange={(e) => onLiveQueryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isScanningLive) onScanLive();
              }}
              placeholder="Canlı lig veya takım filtrele (boş bırakırsanız tüm aktif canlı maçlar taranır)..."
              className="w-full h-11 pl-10 pr-4 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onScanLive(liveQuery)}
              disabled={isScanningLive}
              className="h-11 px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-700/60 rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 ${isScanningLive || isRefreshingLiveBg ? 'animate-spin' : ''}`}
              />
              <span>
                {isScanningLive
                  ? 'Canlı Taranıyor...'
                  : isRefreshingLiveBg
                  ? 'Güncelleniyor...'
                  : 'Canlı Maçları Tara'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="h-11 px-4 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {showManual ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>Canlı Maç Ekle</span>
            </button>
          </div>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-3 flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefreshLive}
              onChange={(e) => onAutoRefreshLiveChange(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700"
            />
            <span className="font-medium text-slate-800 dark:text-slate-200">
              Canlı WebSocket Akışı (10 sn){wsLiveConnected ? ' · Aktif' : ' · 60 sn Yedek'}
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rules.includeOver25InBand}
              onChange={(e) =>
                onRulesChange({ ...rules, includeOver25InBand: e.target.checked })
              }
              className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700"
            />
            <span className="font-medium text-slate-800 dark:text-slate-200">
              Canlı 2.5 Üst (~1.30) Maçları Dahil Et (Eleme Kapalı)
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rules.prioritizeTwoSidedActive}
              onChange={(e) =>
                onRulesChange({ ...rules, prioritizeTwoSidedActive: e.target.checked })
              }
              className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700"
            />
            <span className="font-medium text-slate-800 dark:text-slate-200">
              İki Taraflı Aktif Tempo Önceliği
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rules.includeCornerPressure}
              onChange={(e) =>
                onRulesChange({ ...rules, includeCornerPressure: e.target.checked })
              }
              className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700"
            />
            <span className="font-medium text-slate-800 dark:text-slate-200">
              Tek Taraflı Korner Baskısı
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md ml-auto">
            {[
              { id: 'ALL' as const, label: 'Tümü' },
              { id: 'OVER_25' as const, label: '2.5 Üst · Banko 1.5' },
              { id: 'TEAM_GOAL' as const, label: 'Taraf Golü' },
              { id: 'CORNER_PRESSURE' as const, label: 'Canlı Korner Baskısı' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => onRulesChange({ ...rules, marketFilter: f.id })}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  rules.marketFilter === f.id
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Kural Tabanlı Canlı Tarayıcı (Live Screener) */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Filter className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Kural Tabanlı Canlı Tarayıcı (Screener)</span>
            </div>
            {liveMatches.length > 0 && (
              <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                {filteredMatches.length} / {liveMatches.length} canlı maç eşleşiyor
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'Tümü' },
                { id: 'late_home_fav_draw_xg', label: "60-75' Berabere · Ev Favori (0.65+ xG)" },
                { id: 'red_card_lag', label: 'Kırmızı Kart · Oran Makası' },
                { id: 'xg_divergence', label: 'Skor Dengede · xG Açılıyor' },
                { id: 'recent15_surge', label: 'Son 15 Dk Baskı (0.65+ xG)' },
                { id: 'tactical_sub', label: 'Hücum Değişikliği' },
                { id: 'custom', label: 'Özel Kural Kur' },
              ] as Array<{ id: ScreenerPresetId; label: string }>
            ).map((preset) => {
              const active = screenerPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setScreenerPreset(preset.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    active
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {preset.id === 'custom' && <SlidersHorizontal className="w-3 h-3" />}
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>

          {screenerPreset === 'custom' && (
            <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Min Dk</span>
                <input
                  type="number"
                  min={1}
                  max={95}
                  value={customRule.minMinute}
                  onChange={(e) =>
                    setCustomRule((r) => ({ ...r, minMinute: Number(e.target.value) || 0 }))
                  }
                  className="w-full h-8 px-2 font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Max Dk</span>
                <input
                  type="number"
                  min={1}
                  max={98}
                  value={customRule.maxMinute}
                  onChange={(e) =>
                    setCustomRule((r) => ({ ...r, maxMinute: Number(e.target.value) || 95 }))
                  }
                  className="w-full h-8 px-2 font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Skor Durumu</span>
                <select
                  value={customRule.scoreMode}
                  onChange={(e) =>
                    setCustomRule((r) => ({
                      ...r,
                      scoreMode: e.target.value as typeof customRule.scoreMode,
                    }))
                  }
                  className="w-full h-8 px-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                >
                  <option value="any">Farketmez</option>
                  <option value="draw">Berabere</option>
                  <option value="home_behind">Ev Sahibi Geride</option>
                  <option value="away_behind">Deplasman Geride</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Min Son 15dk xG
                </span>
                <input
                  type="number"
                  step="0.05"
                  min={0}
                  max={3}
                  value={customRule.minRecent15Xg}
                  onChange={(e) =>
                    setCustomRule((r) => ({
                      ...r,
                      minRecent15Xg: parseFloat(e.target.value) || 0,
                    }))
                  }
                  className="w-full h-8 px-2 font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                />
              </label>
              <label className="flex items-center gap-1.5 pt-4 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={customRule.homeFavOnly}
                  onChange={(e) =>
                    setCustomRule((r) => ({ ...r, homeFavOnly: e.target.checked }))
                  }
                  className="w-3.5 h-3.5 rounded text-emerald-700"
                />
                <span className="text-[11px] text-slate-700 dark:text-slate-200">Ev Favori</span>
              </label>
              <div className="flex flex-col justify-center gap-1 pt-1">
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={customRule.requireRedCardLag}
                    onChange={(e) =>
                      setCustomRule((r) => ({ ...r, requireRedCardLag: e.target.checked }))
                    }
                    className="w-3.5 h-3.5 rounded text-emerald-700"
                  />
                  <span className="text-[11px] text-slate-700 dark:text-slate-200">
                    Kırmızı Kart
                  </span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={customRule.requireAttackSub}
                    onChange={(e) =>
                      setCustomRule((r) => ({ ...r, requireAttackSub: e.target.checked }))
                    }
                    className="w-3.5 h-3.5 rounded text-emerald-700"
                  />
                  <span className="text-[11px] text-slate-700 dark:text-slate-200">
                    Hücum Değişikliği
                  </span>
                </label>
              </div>
            </div>
          )}
        </div>

        {showManual && (
          <form
            onSubmit={handleManualSubmit}
            className="border-t border-slate-200 dark:border-slate-800 pt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3"
          >
            <input
              type="text"
              required
              value={homeTeam}
              onChange={(e) => setHomeTeam(e.target.value)}
              placeholder="Ev Sahibi"
              className="h-10 px-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
            <input
              type="text"
              required
              value={awayTeam}
              onChange={(e) => setAwayTeam(e.target.value)}
              placeholder="Deplasman"
              className="h-10 px-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={liveMin}
                onChange={(e) => setLiveMin(e.target.value)}
                placeholder="Dk (35')"
                className="h-10 px-2.5 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={liveScore}
                onChange={(e) => setLiveScore(e.target.value)}
                placeholder="Skor (1-0)"
                className="h-10 px-2.5 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="grid grid-cols-3 gap-2 lg:col-span-2">
              <input
                type="text"
                value={odds15}
                onChange={(e) => setOdds15(e.target.value)}
                placeholder="1.5 Ü"
                className="h-10 px-2 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={odds25}
                onChange={(e) => setOdds25(e.target.value)}
                placeholder="2.5 Ü"
                className="h-10 px-2 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={oddsBtts}
                onChange={(e) => setOddsBtts(e.target.value)}
                placeholder="KG Var"
                className="h-10 px-2 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              className="h-10 px-4 text-xs font-semibold text-white bg-slate-900 dark:bg-emerald-700 hover:bg-slate-800 dark:hover:bg-emerald-800 rounded-lg cursor-pointer"
            >
              Canlıya Ekle
            </button>

            <input
              type="text"
              value={league}
              onChange={(e) => setLeague(e.target.value)}
              placeholder="Lig adı (isteğe bağlı)"
              className="sm:col-span-2 h-9 px-3 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            <div className="grid grid-cols-3 gap-2 sm:col-span-2">
              <input
                type="text"
                value={cornersInput}
                onChange={(e) => setCornersInput(e.target.value)}
                placeholder="Korner (0-3)"
                className="h-9 px-2 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={cornerLine}
                onChange={(e) => setCornerLine(e.target.value)}
                placeholder="Krn Hat (5.5)"
                className="h-9 px-2 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={cornerOdds}
                onChange={(e) => setCornerOdds(e.target.value)}
                placeholder="Krn Oran (1.70)"
                className="h-9 px-2 text-xs font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Canlı gözlem notu (örn. Karşılıklı ataklar, tek taraflı baskı)"
              className="sm:col-span-2 h-9 px-3 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </form>
        )}
      </section>

      {liveError && (
        <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-xl p-5 text-sm text-red-700 dark:text-red-400 space-y-2">
          <div className="font-semibold">Canlı tarama tamamlanamadı</div>
          <p className="text-slate-600 dark:text-slate-400 text-xs">{liveError}</p>
        </div>
      )}

      {isScanningLive ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
              <div className="space-y-2">
                <div className="h-3 w-32 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-4 w-56 bg-slate-100 dark:bg-slate-800/70 rounded" />
              </div>
              <div className="h-7 w-24 bg-slate-100 dark:bg-slate-800/70 rounded" />
            </div>
          ))}
        </div>
      ) : liveMatches.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Canlı tarama listesi şu an boş
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            Şu anda oynanan canlı futbol maçlarını çekmek için{' '}
            <strong className="text-slate-900 dark:text-white">Canlı Maçları Tara</strong> butonuna
            basın veya Nesine/Flashscore üzerinden takip ettiğiniz maçı{' '}
            <strong className="text-slate-900 dark:text-white">Canlı Maç Ekle</strong> ile anında
            analiz edin.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => onScanLive(liveQuery)}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
            >
              Canlı Maçları Tara
            </button>
          </div>
        </div>
      ) : filteredMatches.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Seçili tarayıcı kuralına uyan canlı maç şu an yok
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Şu anda {liveMatches.length} canlı maç izleniyor; kriteri gevşetebilir veya tümünü
            görüntüleyebilirsiniz.
          </p>
          <button
            type="button"
            onClick={() => setScreenerPreset('all')}
            className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
          >
            Tüm Canlı Maçları Göster
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4 whitespace-nowrap">Dk · Skor</th>
                  <th className="py-3 px-4">Karşılaşma ve Canlı Tempo</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">1.5 Üst</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">2.5 Üst</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">KG Var</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Açık +1 Gol</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Canlı Korner</th>
                  <th className="py-3 px-4">Piramit Strateji Sinyali</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filteredMatches.map((m) => {
                  const selected = selectedIds.has(m.id);
                  const squadOpen = expandedSquadId === m.id;
                  const loadingSquad = loadingSquadId === m.id;
                  const hRed = m.homeRedCards ?? 0;
                  const aRed = m.awayRedCards ?? 0;
                  const hasRed = hRed > 0 || aRed > 0;
                  const matchedRule = ruleMatchReason.get(m.id);

                  return (
                    <Fragment key={m.id}>
                      <tr
                        onClick={() => onOpenDetails(m)}
                        title="Detaylı istatistik, kadro ve oyuncu istatistiklerini aç"
                        className={`transition-colors cursor-pointer ${
                          hasRed || m.liveOddsAnomaly?.severity === 'critical'
                            ? 'bg-red-50/50 dark:bg-red-950/25 hover:bg-red-50/80 dark:hover:bg-red-950/40'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="py-3.5 px-4 whitespace-nowrap font-mono-tabular">
                          <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            {m.liveMinute || 'Canlı'}
                          </div>
                          <div className="text-base font-bold text-slate-900 dark:text-white">
                            {m.liveScore || '0-0'}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 min-w-[260px]">
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                            <span>{m.league}</span>
                            {m.homeFavorite && (
                              <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-medium">
                                Ev Favori
                              </span>
                            )}
                            {m.twoSidedActive && <span>· İki Taraflı Aktif</span>}
                            {m.teamGoalSignal && <span>· Taraf Baskısı</span>}
                            {m.cornerSignal && <span>· Korner Baskısı</span>}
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
                                <span
                                  className="inline-flex items-center gap-0.5 text-[11px] font-mono-tabular text-red-600 dark:text-red-400"
                                  title={`Ev sahibi ${hRed} kırmızı kart`}
                                >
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
                                <span
                                  className="inline-flex items-center gap-0.5 text-[11px] font-mono-tabular text-red-600 dark:text-red-400"
                                  title={`Deplasman ${aRed} kırmızı kart`}
                                >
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

                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                            <span>{m.tempoNote}</span>
                            {m.liveHomeXg !== null &&
                              m.liveHomeXg !== undefined &&
                              m.liveAwayXg !== null &&
                              m.liveAwayXg !== undefined && (
                                <span className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                                  xG: {m.liveHomeXg.toFixed(2)} - {m.liveAwayXg.toFixed(2)}
                                  {Math.max(m.recent15HomeXg ?? 0, m.recent15AwayXg ?? 0) > 0 && (
                                    <span className="text-slate-500 dark:text-slate-400 font-normal">
                                      {' '}
                                      (15dk: +{(m.recent15HomeXg ?? 0).toFixed(2)}/+{(m.recent15AwayXg ?? 0).toFixed(2)})
                                    </span>
                                  )}
                                </span>
                              )}
                            {m.liveHomeOdds && m.liveAwayOdds && (
                              <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                                1X2: {m.liveHomeOdds.toFixed(2)} / {m.liveDrawOdds?.toFixed(2) ?? '-'} /{' '}
                                {m.liveAwayOdds.toFixed(2)}
                              </span>
                            )}
                          </div>

                          {matchedRule && (
                            <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold">
                              <Filter className="w-3 h-3 shrink-0" />
                              <span>{matchedRule}</span>
                            </div>
                          )}

                          {m.xgDivergenceNote && (
                            <div className="mt-1 text-[11px] font-medium text-amber-800 dark:text-amber-300 flex items-center gap-1">
                              <Flame className="w-3 h-3 shrink-0 text-amber-500" />
                              <span>{m.xgDivergenceNote}</span>
                            </div>
                          )}

                          {m.latestTacticalSub?.tacticalComment && (
                            <div className="mt-1 text-[11px] text-sky-800 dark:text-sky-300 flex items-start gap-1">
                              <ArrowLeftRight className="w-3 h-3 shrink-0 mt-0.5 text-sky-500" />
                              <span>
                                <strong>{m.latestTacticalSub.clock}:</strong>{' '}
                                {m.latestTacticalSub.tacticalComment}
                              </span>
                            </div>
                          )}

                          {m.liveOddsAnomaly && (
                            <div
                              className={`mt-1 text-[11px] font-medium flex items-start gap-1 ${
                                m.liveOddsAnomaly.severity === 'critical'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                              <span>
                                <strong>{m.liveOddsAnomaly.badge}:</strong>{' '}
                                {m.liveOddsAnomaly.message}
                              </span>
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono-tabular whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {m.settledOver15 ? (
                            <span className="font-sans text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              Geldi
                            </span>
                          ) : m.oddsOver15 === null ? (
                            '—'
                          ) : (
                            m.oddsOver15.toFixed(2)
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono-tabular whitespace-nowrap">
                          {m.settledOver25 ? (
                            <span className="font-sans text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              Geldi
                            </span>
                          ) : (
                            <>
                              <span
                                className={
                                  m.over15BankoSignal
                                    ? 'font-semibold text-amber-700 dark:text-amber-400'
                                    : 'text-slate-700 dark:text-slate-300'
                                }
                              >
                                {m.oddsOver25 === null ? '—' : m.oddsOver25.toFixed(2)}
                              </span>
                              {m.over15BankoSignal && (
                                <div className="text-[11px] font-sans font-medium text-amber-700 dark:text-amber-400">
                                  Banko 1.5
                                </div>
                              )}
                            </>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono-tabular whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {m.settledBtts ? (
                            <span className="font-sans text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              Geldi
                            </span>
                          ) : m.oddsBttsYes === null ? (
                            '—'
                          ) : (
                            m.oddsBttsYes.toFixed(2)
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {m.liveNextLine && m.liveNextOdds ? (
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {m.liveNextLine} Üst
                              </div>
                              <div className="font-mono-tabular text-xs font-semibold text-slate-900 dark:text-white">
                                {m.liveNextOdds.toFixed(2)}
                              </div>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right whitespace-nowrap">
                          <div className="font-mono-tabular text-xs font-semibold text-slate-900 dark:text-white">
                            {m.homeCorners ?? 0}-{m.awayCorners ?? 0}
                          </div>
                          {m.liveCornerTarget === null ? (
                            <div className="text-[11px] text-slate-400 dark:text-slate-500">
                              Normal
                            </div>
                          ) : (
                            <div className="space-y-0.5 mt-0.5">
                              <div
                                className={`text-[11px] font-medium font-mono-tabular ${
                                  m.cornerSignal
                                    ? 'text-sky-700 dark:text-sky-400 font-semibold'
                                    : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {m.liveCornerTarget} Üst{' '}
                                {m.liveCornerOdds !== null && (
                                  <span>
                                    ({m.liveCornerOddsEstimated ? '~' : ''}
                                    {m.liveCornerOdds.toFixed(2)})
                                  </span>
                                )}
                              </div>
                              {m.liveCornerAltTarget !== null && m.liveCornerAltOdds !== null && (
                                <div className="text-[10px] text-slate-400 dark:text-slate-500 font-mono-tabular">
                                  Üst: {m.liveCornerAltTarget} (~{m.liveCornerAltOdds.toFixed(2)})
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 min-w-[215px]">
                          <div
                            className={`text-xs font-semibold ${
                              m.recommendedMarket === 'Temkinli Ol · Bahis Alınmaz'
                                ? 'text-amber-700 dark:text-amber-400'
                                : m.strategyBucket === 'TEAM_GOAL'
                                ? 'text-indigo-700 dark:text-indigo-400'
                                : m.strategyBucket === 'CORNER_PRESSURE'
                                ? 'text-sky-700 dark:text-sky-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {m.recommendedMarket}{' '}
                            {m.recommendedOdds !== null && (
                              <span className="font-mono-tabular text-emerald-700 dark:text-emerald-400">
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
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {m.rationale}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleSquad(m);
                              }}
                              title="Kadro, sakat ve cezalı analizi"
                              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg inline-flex items-center gap-1 cursor-pointer ${
                                squadOpen
                                  ? 'bg-indigo-700 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                              }`}
                            >
                              <Users className="w-3.5 h-3.5" />
                              <span>Kadro</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleSelect(m);
                              }}
                              disabled={m.recommendedOdds === null}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 ${
                                selected
                                  ? 'bg-emerald-700 text-white'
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
                                onRemoveLiveMatch(m.id);
                              }}
                              aria-label="Canlı maçı kaldır"
                              className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {squadOpen && (
                        <tr className="bg-slate-50/90 dark:bg-slate-800/50">
                          <td
                            colSpan={9}
                            className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 space-y-2"
                          >
                            {loadingSquad ? (
                              <div className="text-slate-500 dark:text-slate-400">
                                Kadro ilk 11, eksik/cezalı oyuncular ve kırmızı kart durumu okunuyor...
                              </div>
                            ) : m.squadReport ? (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {[m.squadReport.home, m.squadReport.away].map((team) => (
                                  <div
                                    key={team.teamName}
                                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-3 space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-slate-900 dark:text-white">
                                        {team.teamName}
                                      </span>
                                      <span
                                        className={`font-medium ${
                                          team.status === 'kirmizi_kart' || team.status === 'eksik'
                                            ? 'text-red-700 dark:text-red-400'
                                            : 'text-emerald-700 dark:text-emerald-400'
                                        }`}
                                      >
                                        {team.status === 'kirmizi_kart'
                                          ? 'Kırmızı Kart'
                                          : team.status === 'eksik'
                                          ? 'Kritik Eksik'
                                          : 'Kadro Hazır'}
                                      </span>
                                    </div>
                                    {team.attackingStarters.length > 0 && (
                                      <div className="text-slate-600 dark:text-slate-300">
                                        <span className="font-medium text-slate-800 dark:text-slate-200">
                                          Sahadaki Hücum:
                                        </span>{' '}
                                        {team.attackingStarters.join(', ')}
                                      </div>
                                    )}
                                    {team.absentKeyPlayers.length > 0 && (
                                      <div className="text-red-700 dark:text-red-400">
                                        <span className="font-medium">Kadrodışı / Eksik:</span>{' '}
                                        {team.absentKeyPlayers.join(', ')}
                                      </div>
                                    )}
                                    {team.benchKeyPlayers.length > 0 && (
                                      <div className="text-amber-700 dark:text-amber-400">
                                        <span className="font-medium">Kulübede:</span>{' '}
                                        {team.benchKeyPlayers.join(', ')}
                                      </div>
                                    )}
                                  </div>
                                ))}
                                {m.squadReport.webInjuryNote && (
                                  <div className="md:col-span-2 text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-3">
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                      Sakat / Cezalı Raporu:{' '}
                                    </span>
                                    {m.squadReport.webInjuryNote}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="text-slate-500 dark:text-slate-400">
                                Bu karşılaşma için detaylı kadro verisi alınamadı; mevcut maç
                                istatistikleri kullanılıyor.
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
      )}

      {liveSources.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Canlı Skor Kaynakları
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
            {liveSources.map((s, idx) => (
              <a
                key={`${s.uri}-${idx}`}
                href={s.uri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 underline underline-offset-2"
              >
                <span className="truncate max-w-[260px]">{s.title || s.uri}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
