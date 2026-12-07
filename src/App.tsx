import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Gem, Moon, Sun } from 'lucide-react';
import { analyzeMatch, analyzeMatches, DEFAULT_RULES } from './lib/analysis';
import { postJson } from './lib/api';
import { ScannerFilters } from './components/ScannerFilters';
import { MatchTable } from './components/MatchTable';
import { PrematchGoldenTab } from './components/PrematchGoldenTab';
import { LiveScanner } from './components/LiveScanner';
import { PasteBulletin } from './components/PasteBulletin';
import { PyramidCalculator } from './components/PyramidCalculator';
import { LogicGuide } from './components/LogicGuide';
import { MatchDetailModal } from './components/MatchDetailModal';
import { AnalysisHistoryTab } from './components/AnalysisHistoryTab';
import type {
  AnalysisHistoryEntry,
  AnalysisHistoryStatus,
  AnalyzedMatch,
  MatchItem,
  PrematchGoldenItem,
  ScanRules,
  SquadReport,
  TabId,
  ThemeMode,
  WebSource,
} from './types';

const STORAGE_KEYS = {
  matches: 'piramit130_matches_v5',
  rules: 'piramit130_rules_v2',
  selectedIds: 'piramit130_selected_v2',
  bankroll: 'piramit130_bankroll_v2',
  customOdds: 'piramit130_odds_v2',
  stepsCount: 'piramit130_steps_v2',
  takeProfitPct: 'piramit130_takeprofit_v2',
  sources: 'piramit130_sources_v2',
  liveMatches: 'piramit130_live_v2',
  liveSources: 'piramit130_livesources_v2',
  liveAutoRefresh: 'piramit130_live_autorefresh_v2',
  theme: 'piramit130_theme_v2',
  goldenResults: 'piramit130_golden_v4',
  goldenScanAt: 'piramit130_golden_ts_v4',
  goldenCandidatesCount: 'piramit130_golden_cnt_v4',
  history: 'piramit130_history_v1',
} as const;

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_HISTORY_ENTRIES = 350;

function isPollutedPendingEntry(e: AnalysisHistoryEntry): boolean {
  if (e.status !== 'pending' || e.manualOverride) return false;
  const text = `${e.league || ''} ${e.homeTeam || ''} ${e.awayTeam || ''} ${e.espnLeagueSlug || ''}`;
  // Women's, youth U17/U19/U21/U23, reserve/EFL Trophy teams wrongly mixed into "Futbol Ligi"
  if (
    /\b(esp\.w\.1|eng\.w\.1|eng\.trophy|liga-f|madrid cff|u21|u19|u18|u17|u23|women|femenin|femminile|frauen|ladies|kadın|kadin)\b/i.test(
      text
    )
  ) {
    return true;
  }
  // Old unverified "Futbol Ligi" prematch entries with cloned synthetic 1.25 / 1.37 odds
  if (
    e.mode === 'prematch' &&
    e.league === 'Futbol Ligi' &&
    e.sourceTag !== 'paste' &&
    (e.recommendedOdds === 1.25 || e.recommendedOdds === 1.37)
  ) {
    return true;
  }
  return false;
}

function isPrematchItemUpcoming(m: MatchItem): boolean {
  if (!m || m.isManual || m.isLive) return true;
  if (!m.date || !/^\d{4}-\d{2}-\d{2}$/.test(m.date)) return true;
  const nowMs = Date.now();
  const todayTr = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  if (m.date < todayTr) return false;
  if (m.date > todayTr) return true;
  if (m.kickoff && /^\d{2}:\d{2}$/.test(m.kickoff)) {
    const koMs = Date.parse(`${m.date}T${m.kickoff}:00+03:00`);
    if (Number.isFinite(koMs) && koMs < nowMs - 5 * 60 * 1000) return false;
  }
  return true;
}

function parseLiveBaseMin(raw?: string): number {
  const m = String(raw || '').match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

function pruneHistoryEntries(entries: AnalysisHistoryEntry[]): AnalysisHistoryEntry[] {
  const cutoff = Date.now() - SEVEN_DAYS_MS;
  return entries
    .filter((e) => {
      const ts = Date.parse(e.loggedAt);
      if (!Number.isFinite(ts) || ts < cutoff) return false;
      if (isPollutedPendingEntry(e)) return false;
      // Remove legacy auto-logged late/stoppage-time or high-risk live picks (>2.10 odds or 84'+)
      if (
        e.mode === 'live' &&
        !e.manualOverride &&
        ((e.recommendedOdds !== null && e.recommendedOdds >= 2.1) ||
          parseLiveBaseMin(e.loggedMinute) >= 84 ||
          /90'\+/.test(e.loggedMinute || ''))
      ) {
        return false;
      }
      return true;
    })
    .slice(0, MAX_HISTORY_ENTRIES);
}

function normalizeHistKey(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function normPlain(s: string): string {
  return s
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9./+\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function marketMentionsTeamClient(marketNorm: string, teamName: string): boolean {
  const nt = normPlain(teamName);
  if (!nt) return false;
  if (marketNorm.includes(nt)) return true;
  const stop = new Set(['fc', 'sk', 'fk', 'ac', 'sc', 'as', 'cf', 'cd', 'rc', 'us', 'ss', 'sv', 'real', 'club', 'sport', 'al', 'el', 'la', 'le', 'de', 'ust', 'alt', 'gol', 'mac']);
  const tokens = nt.split(/\s+/).filter((t) => t.length >= 3 && !stop.has(t));
  return tokens.some((tok) => marketNorm.includes(tok));
}

function tryInstantLiveWin(
  entry: AnalysisHistoryEntry,
  liveMatch: AnalyzedMatch
): { finalScore: string; finalCorners?: string; settlementNote: string } | null {
  const scoreParts = String(liveMatch.liveScore || '')
    .split(/[-:]/)
    .map((x) => parseInt(x.trim(), 10));
  if (scoreParts.length < 2 || Number.isNaN(scoreParts[0]) || Number.isNaN(scoreParts[1])) {
    return null;
  }
  const homeGoals = scoreParts[0];
  const awayGoals = scoreParts[1];
  const totalGoals = homeGoals + awayGoals;
  const minLabel = liveMatch.liveMinute || "Canlı'";
  const minNum = parseInt(String(minLabel).replace(/[^0-9]/g, ''), 10) || 45;
  const scoreLabel = `${homeGoals}-${awayGoals} (${minLabel})`;
  const hasCorners =
    liveMatch.homeCorners !== null &&
    liveMatch.homeCorners !== undefined &&
    liveMatch.awayCorners !== null &&
    liveMatch.awayCorners !== undefined;
  const totalCorners = hasCorners ? (liveMatch.homeCorners as number) + (liveMatch.awayCorners as number) : null;
  const cornersLabel = hasCorners ? `${totalCorners} (${liveMatch.homeCorners}-${liveMatch.awayCorners})` : undefined;

  const mRaw = String(entry.recommendedMarket || '').trim();
  const mNorm = normPlain(mRaw);
  if (!mNorm || /\balt\b/.test(mNorm) || /ms\s*[12x]|beraberlik|\bkg\s*yok\b|cikmaz/i.test(mNorm)) {
    return null;
  }
  if (/([12x])\s*\/\s*([12x])/i.test(mRaw)) {
    return null;
  }

  // Kırmızı kart var / çıkabilir
  if (mNorm.includes('kirmizi')) {
    const redSum = (liveMatch.homeRedCards ?? 0) + (liveMatch.awayRedCards ?? 0);
    if (redSum >= 1) {
      return {
        finalScore: scoreLabel,
        finalCorners: cornersLabel,
        settlementNote: `Canlı ${minLabel} · Kırmızı kart çıktı (${liveMatch.homeRedCards ?? 0}-${liveMatch.awayRedCards ?? 0})`,
      };
    }
    return null;
  }

  // Sarı kart bekliyor (canlı sarı kart toplamı client nesnesinde yoksa backend çözer)
  if (mNorm.includes('sari kart') || (mNorm.includes('kart') && !mNorm.includes('kirmizi'))) {
    return null;
  }

  // Korner Üst
  if (mNorm.includes('korner')) {
    if (totalCorners === null) return null;
    const lm = mRaw.match(/(\d+(?:[.,]\d+)?)/);
    const line = lm ? parseFloat(lm[1].replace(',', '.')) : 8.5;
    if (totalCorners > line) {
      return {
        finalScore: scoreLabel,
        finalCorners: cornersLabel,
        settlementNote: `Canlı ${minLabel} · Toplam ${totalCorners} korner (${liveMatch.homeCorners}-${liveMatch.awayCorners})`,
      };
    }
    return null;
  }

  // KG Var
  if (/\bkg\s*var\b|karsilikli\s*gol\s*var/i.test(mNorm)) {
    if (homeGoals > 0 && awayGoals > 0) {
      return {
        finalScore: scoreLabel,
        finalCorners: cornersLabel,
        settlementNote: `Canlı ${minLabel} · KG Var geldi (${homeGoals}-${awayGoals})`,
      };
    }
    return null;
  }

  // Taraf Golü (ör: Panetolikos 0.5 Üst, Al Ittihad 2.5 Üst)
  const mentionsHome = marketMentionsTeamClient(mNorm, entry.homeTeam);
  const mentionsAway = marketMentionsTeamClient(mNorm, entry.awayTeam);
  if (mentionsHome !== mentionsAway || mNorm.includes('taraf gol')) {
    const lm = mRaw.match(/(\d+(?:[.,]\d+)?)/);
    const line = lm ? parseFloat(lm[1].replace(',', '.')) : 0.5;
    const targetGoals = mentionsHome ? homeGoals : awayGoals;
    const teamLabel = mentionsHome ? entry.homeTeam : entry.awayTeam;
    if (targetGoals > line) {
      return {
        finalScore: scoreLabel,
        finalCorners: cornersLabel,
        settlementNote: `Canlı ${minLabel} · ${teamLabel} ${targetGoals} gol attı (Skor ${homeGoals}-${awayGoals})`,
      };
    }
    return null;
  }

  // İY gol üst (ilk yarı içi ise)
  if (/\b(iy|ilk\s*yari)\b/i.test(mNorm)) {
    if (minNum <= 45) {
      const lm = mRaw.match(/(\d+(?:[.,]\d+)?)/);
      const line = lm ? parseFloat(lm[1].replace(',', '.')) : 0.5;
      if (totalGoals > line) {
        return {
          finalScore: scoreLabel,
          finalCorners: cornersLabel,
          settlementNote: `Canlı ${minLabel} · İlk yarı ${totalGoals} gol (${homeGoals}-${awayGoals})`,
        };
      }
    }
    return null;
  }

  // Toplam Gol Üst (0.5 Üst, 1.5 Üst, 2.5 Üst...)
  const lm = mRaw.match(/(\d+(?:[.,]\d+)?)/);
  if (lm && /\bust\b/i.test(mNorm)) {
    const line = parseFloat(lm[1].replace(',', '.'));
    if (Number.isFinite(line) && totalGoals > line) {
      return {
        finalScore: scoreLabel,
        finalCorners: cornersLabel,
        settlementNote: `Canlı ${minLabel} · Toplam ${totalGoals} gol (${homeGoals}-${awayGoals})`,
      };
    }
  }

  return null;
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const NAV_TABS: Array<{ id: TabId; label: string }> = [
  { id: 'scanner', label: 'Tarayıcı' },
  { id: 'golden', label: 'Maç Öncesi Fırsatlar' },
  { id: 'live', label: 'Canlı Maç' },
  { id: 'history', label: 'Analiz Geçmişi' },
  { id: 'paste', label: 'Bülten Yapıştır' },
  { id: 'pyramid', label: 'Kasa Piramidi' },
  { id: 'logic', label: 'Analiz Mantığı' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('scanner');
  const [matches, setMatches] = useState<MatchItem[]>(() =>
    readStorage<MatchItem[]>(STORAGE_KEYS.matches, []).filter(isPrematchItemUpcoming)
  );
  const [rules, setRules] = useState<ScanRules>(() =>
    readStorage(STORAGE_KEYS.rules, DEFAULT_RULES)
  );
  const [selectedIdsArr, setSelectedIdsArr] = useState<string[]>(() =>
    readStorage(STORAGE_KEYS.selectedIds, [])
  );
  const [sources, setSources] = useState<WebSource[]>(() => readStorage(STORAGE_KEYS.sources, []));

  const [bankroll, setBankroll] = useState<number>(() => readStorage(STORAGE_KEYS.bankroll, 1000));
  const [customOdds, setCustomOdds] = useState<number>(() =>
    readStorage(STORAGE_KEYS.customOdds, 1.3)
  );
  const [stepsCount, setStepsCount] = useState<number>(() =>
    readStorage(STORAGE_KEYS.stepsCount, 10)
  );
  const [takeProfitPct, setTakeProfitPct] = useState<number>(() =>
    readStorage(STORAGE_KEYS.takeProfitPct, 0)
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [scanTopic, setScanTopic] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [liveMatches, setLiveMatches] = useState<MatchItem[]>(() =>
    readStorage(STORAGE_KEYS.liveMatches, [])
  );
  const [liveSources, setLiveSources] = useState<WebSource[]>(() =>
    readStorage(STORAGE_KEYS.liveSources, [])
  );
  const [isScanningLive, setIsScanningLive] = useState(false);
  const [isRefreshingLiveBg, setIsRefreshingLiveBg] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [lastLiveScanAt, setLastLiveScanAt] = useState<string | null>(null);
  const [liveQuery, setLiveQuery] = useState('');
  const [autoRefreshLive, setAutoRefreshLive] = useState<boolean>(() =>
    readStorage(STORAGE_KEYS.liveAutoRefresh, true)
  );
  const [liveCountdownSec, setLiveCountdownSec] = useState(60);
  const [wsLiveConnected, setWsLiveConnected] = useState(false);
  const liveWsRef = useRef<WebSocket | null>(null);

  const [theme, setTheme] = useState<ThemeMode>(() => readStorage(STORAGE_KEYS.theme, 'light'));
  const [detailTarget, setDetailTarget] = useState<{ id: string; isLive: boolean } | null>(null);

  const [goldenResults, setGoldenResults] = useState<PrematchGoldenItem[]>(() =>
    readStorage<PrematchGoldenItem[]>(STORAGE_KEYS.goldenResults, []).filter((g) =>
      isPrematchItemUpcoming(g.match)
    )
  );
  const [isScanningGolden, setIsScanningGolden] = useState(false);
  const [goldenError, setGoldenError] = useState<string | null>(null);
  const [lastGoldenScanAt, setLastGoldenScanAt] = useState<string | null>(() =>
    readStorage(STORAGE_KEYS.goldenScanAt, null)
  );
  const [goldenCandidatesCount, setGoldenCandidatesCount] = useState<number>(() =>
    readStorage(STORAGE_KEYS.goldenCandidatesCount, 0)
  );

  const [analysisHistory, setAnalysisHistory] = useState<AnalysisHistoryEntry[]>(() =>
    pruneHistoryEntries(readStorage(STORAGE_KEYS.history, []))
  );
  const [isSettlingHistory, setIsSettlingHistory] = useState(false);
  const [lastSettledAt, setLastSettledAt] = useState<string | null>(null);
  const [settleHistoryError, setSettleHistoryError] = useState<string | null>(null);
  const lastAutoSettleAtRef = useRef<number>(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(theme));
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.matches, JSON.stringify(matches));
  }, [matches]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.rules, JSON.stringify(rules));
  }, [rules]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.selectedIds, JSON.stringify(selectedIdsArr));
  }, [selectedIdsArr]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.sources, JSON.stringify(sources));
  }, [sources]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.liveMatches, JSON.stringify(liveMatches));
  }, [liveMatches]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.liveSources, JSON.stringify(liveSources));
  }, [liveSources]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.liveAutoRefresh, JSON.stringify(autoRefreshLive));
  }, [autoRefreshLive]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.bankroll, JSON.stringify(bankroll));
    localStorage.setItem(STORAGE_KEYS.customOdds, JSON.stringify(customOdds));
    localStorage.setItem(STORAGE_KEYS.stepsCount, JSON.stringify(stepsCount));
    localStorage.setItem(STORAGE_KEYS.takeProfitPct, JSON.stringify(takeProfitPct));
  }, [bankroll, customOdds, stepsCount, takeProfitPct]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.goldenResults, JSON.stringify(goldenResults));
    localStorage.setItem(STORAGE_KEYS.goldenScanAt, JSON.stringify(lastGoldenScanAt));
    localStorage.setItem(STORAGE_KEYS.goldenCandidatesCount, JSON.stringify(goldenCandidatesCount));
  }, [goldenResults, lastGoldenScanAt, goldenCandidatesCount]);

  useEffect(() => {
    localStorage.setItem(
      STORAGE_KEYS.history,
      JSON.stringify(pruneHistoryEntries(analysisHistory))
    );
  }, [analysisHistory]);

  const allAnalyzedPre = useMemo(
    () => analyzeMatches(matches, { ...rules, marketFilter: 'ALL' }, ''),
    [matches, rules]
  );
  const allAnalyzedLive = useMemo(
    () => analyzeMatches(liveMatches, { ...rules, marketFilter: 'ALL' }, ''),
    [liveMatches, rules]
  );
  const filteredLive = useMemo(() => analyzeMatches(liveMatches, rules, ''), [liveMatches, rules]);
  const filteredPre = useMemo(
    () => analyzeMatches(matches, rules, searchQuery),
    [matches, rules, searchQuery]
  );

  const selectedIdsSet = useMemo(() => new Set(selectedIdsArr), [selectedIdsArr]);
  const selectedMatches = useMemo(
    () => [...allAnalyzedPre, ...allAnalyzedLive].filter((m) => selectedIdsSet.has(m.id)),
    [allAnalyzedPre, allAnalyzedLive, selectedIdsSet]
  );

  const over25BankoCount = useMemo(
    () => allAnalyzedPre.filter((m) => m.over15BankoSignal).length,
    [allAnalyzedPre]
  );
  const twoSidedCount = useMemo(
    () => allAnalyzedPre.filter((m) => m.twoSidedActive).length,
    [allAnalyzedPre]
  );

  const activeSlipOdds = useMemo(() => {
    const valid = selectedMatches.filter((m) => m.recommendedOdds && m.recommendedOdds > 1);
    if (valid.length === 0) return null;
    const product = valid.reduce((acc, m) => acc * (m.recommendedOdds ?? 1), 1);
    return Math.round(product * 100) / 100;
  }, [selectedMatches]);

  const activeDetailMatch = useMemo(() => {
    if (!detailTarget) return null;
    const pool = detailTarget.isLive ? allAnalyzedLive : allAnalyzedPre;
    const found = pool.find((m) => m.id === detailTarget.id);
    if (found) return found;
    if (!detailTarget.isLive) {
      const goldenItem = goldenResults.find((g) => g.match.id === detailTarget.id);
      if (goldenItem) return analyzeMatch(goldenItem.match, rules);
    }
    return null;
  }, [detailTarget, allAnalyzedPre, allAnalyzedLive, goldenResults, rules]);

  const appendHistoryEntries = (incoming: AnalysisHistoryEntry[]) => {
    if (incoming.length === 0) return;
    setAnalysisHistory((prev) => {
      const prunedPrev = pruneHistoryEntries(prev);
      const existingKeys = new Set(prunedPrev.map((e) => e.dedupKey));
      const additions: AnalysisHistoryEntry[] = [];
      for (const item of incoming) {
        if (!item.dedupKey || existingKeys.has(item.dedupKey)) continue;
        existingKeys.add(item.dedupKey);
        additions.push(item);
      }
      if (additions.length === 0) return prunedPrev.length === prev.length ? prev : prunedPrev;
      return pruneHistoryEntries([...additions, ...prunedPrev]);
    });
  };

  useEffect(() => {
    if (allAnalyzedPre.length === 0) return;
    const nowIso = new Date().toISOString();
    const candidates: AnalysisHistoryEntry[] = allAnalyzedPre
      .filter(
        (m) =>
          m.recommendedMarket &&
          m.recommendedMarket !== 'Açık Oran Yok' &&
          m.recommendedMarket !== 'Temkinli Ol · Bahis Alınmaz' &&
          m.strategyBucket !== 'OUTSIDE_BAND' &&
          m.recommendedOdds !== null &&
          m.recommendedOdds >= 1.14 &&
          m.recommendedOdds <= Math.max(rules.maxOdds + 0.35, 1.85)
      )
      .map((m) => {
        const matchKey = m.espnEventId
          ? `espn-${m.espnEventId}`
          : `${normalizeHistKey(m.homeTeam)}-${normalizeHistKey(m.awayTeam)}-${m.date}`;
        const marketKey = normalizeHistKey(m.recommendedMarket);
        return {
          id: `hist-pre-${matchKey}-${marketKey}-${Date.now()}`,
          dedupKey: `prematch:${matchKey}:${marketKey}`,
          mode: 'prematch',
          sourceTag: m.isManual ? 'paste' : 'scanner',
          espnEventId: m.espnEventId,
          espnLeagueSlug: m.espnLeagueSlug,
          league: m.league,
          matchDate: m.date,
          kickoff: m.kickoff,
          homeTeam: m.homeTeam,
          awayTeam: m.awayTeam,
          loggedAt: nowIso,
          recommendedMarket: m.recommendedMarket,
          recommendedOdds: m.recommendedOdds,
          strategyBucket: m.strategyBucket,
          rationale: m.rationale,
          status: 'pending',
        };
      });
    appendHistoryEntries(candidates);
  }, [allAnalyzedPre, rules.maxOdds]);

  useEffect(() => {
    const pool =
      rules.marketFilter !== 'ALL' ? [...allAnalyzedLive, ...filteredLive] : allAnalyzedLive;
    if (pool.length === 0) return;
    const nowIso = new Date().toISOString();
    const maxAutoLiveOdds = Math.max(rules.maxOdds + 0.32, 1.80);
    const candidates: AnalysisHistoryEntry[] = pool
      .filter((m) => {
        if (
          !m.recommendedMarket ||
          m.recommendedMarket === 'Açık Oran Yok' ||
          m.recommendedMarket === 'Temkinli Ol · Bahis Alınmaz'
        ) {
          return false;
        }
        if (m.strategyBucket === 'OUTSIDE_BAND') return false;
        if (m.recommendedOdds === null || m.recommendedOdds < 1.14 || m.recommendedOdds > maxAutoLiveOdds) {
          return false;
        }
        if (parseLiveBaseMin(m.liveMinute) >= 82 || /90'\+/.test(m.liveMinute || '')) {
          return false;
        }
        return true;
      })
      .map((m) => {
        const matchKey = m.espnEventId
          ? `espn-${m.espnEventId}`
          : `${normalizeHistKey(m.homeTeam)}-${normalizeHistKey(m.awayTeam)}-${m.date}`;
        const marketKey = normalizeHistKey(m.recommendedMarket);
        const liveXgAtLog =
          typeof m.liveHomeXg === 'number' && typeof m.liveAwayXg === 'number'
            ? `${m.liveHomeXg.toFixed(2)}-${m.liveAwayXg.toFixed(2)}`
            : undefined;
        return {
          id: `hist-live-${matchKey}-${marketKey}-${Date.now()}`,
          dedupKey: `live:${matchKey}:${marketKey}`,
          mode: 'live',
          sourceTag: 'live',
          espnEventId: m.espnEventId,
          espnLeagueSlug: m.espnLeagueSlug,
          league: m.league,
          matchDate: m.date,
          kickoff: m.kickoff,
          homeTeam: m.homeTeam,
          awayTeam: m.awayTeam,
          loggedAt: nowIso,
          loggedMinute: m.liveMinute || "Canlı'",
          scoreAtLog: m.liveScore,
          liveXgAtLog,
          recommendedMarket: m.recommendedMarket,
          recommendedOdds: m.recommendedOdds,
          strategyBucket: m.strategyBucket,
          rationale: m.rationale,
          status: 'pending',
        };
      });
    appendHistoryEntries(candidates);

    // Real-time live settlement: immediately mark irreversible Over/Team-Goal/BTTS/Corner wins as Tuttu
    const liveByEvent = new Map<string, AnalyzedMatch>();
    const liveByTeams = new Map<string, AnalyzedMatch>();
    for (const lm of allAnalyzedLive) {
      if (lm.espnEventId) liveByEvent.set(String(lm.espnEventId), lm);
      liveByTeams.set(`${normPlain(lm.homeTeam)}|${normPlain(lm.awayTeam)}`, lm);
    }

    setAnalysisHistory((prev) => {
      let changed = false;
      const next = prev.map((entry) => {
        if (entry.status !== 'pending' || entry.manualOverride) return entry;
        const lm =
          (entry.espnEventId ? liveByEvent.get(String(entry.espnEventId)) : undefined) ||
          liveByTeams.get(`${normPlain(entry.homeTeam)}|${normPlain(entry.awayTeam)}`);
        if (!lm) return entry;
        const win = tryInstantLiveWin(entry, lm);
        if (!win) return entry;
        changed = true;
        return {
          ...entry,
          status: 'won' as AnalysisHistoryStatus,
          finalScore: win.finalScore,
          finalCorners: win.finalCorners ?? entry.finalCorners,
          settledAt: nowIso,
          settlementNote: win.settlementNote,
        };
      });
      return changed ? next : prev;
    });
  }, [allAnalyzedLive, filteredLive, rules.marketFilter]);

  useEffect(() => {
    if (goldenResults.length === 0) return;
    const nowIso = new Date().toISOString();
    const candidates: AnalysisHistoryEntry[] = [];
    for (const g of goldenResults) {
      const m = g.match;
      const analyzed = analyzeMatch(m, rules);
      const market = g.bestValuePick?.market || analyzed.recommendedMarket;
      if (!market || market === 'Açık Oran Yok') continue;
      const odds = g.bestValuePick?.bookmakerOdds ?? analyzed.recommendedOdds;
      const topSig = g.signals[0];
      const rationale = g.bestValuePick
        ? `${topSig?.title ? `${topSig.title}: ` : ''}${g.bestValuePick.rationale}`
        : topSig?.bettingTip || analyzed.rationale;
      const matchKey = m.espnEventId
        ? `espn-${m.espnEventId}`
        : `${normalizeHistKey(m.homeTeam)}-${normalizeHistKey(m.awayTeam)}-${m.date}`;
      const marketKey = normalizeHistKey(market);
      candidates.push({
        id: `hist-gold-${matchKey}-${marketKey}-${Date.now()}`,
        dedupKey: `prematch:${matchKey}:${marketKey}`,
        mode: 'prematch',
        sourceTag: 'golden',
        espnEventId: m.espnEventId,
        espnLeagueSlug: m.espnLeagueSlug,
        league: m.league,
        matchDate: m.date,
        kickoff: m.kickoff,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        loggedAt: nowIso,
        recommendedMarket: market,
        recommendedOdds: odds,
        strategyBucket: analyzed.strategyBucket,
        rationale,
        status: 'pending',
      });
    }
    appendHistoryEntries(candidates);
  }, [goldenResults]);

  const handleSettleHistory = async () => {
    // Prioritize live + oldest pending items first so earlier finished matches are never starved past index 40
    const pendingItems = [...analysisHistory]
      .filter((e) => e.status === 'pending')
      .sort((a, b) => {
        if (a.mode !== b.mode) return a.mode === 'live' ? -1 : 1;
        return Date.parse(a.loggedAt) - Date.parse(b.loggedAt);
      })
      .slice(0, 120);
    if (pendingItems.length === 0 || isSettlingHistory) return;
    setIsSettlingHistory(true);
    setSettleHistoryError(null);
    lastAutoSettleAtRef.current = Date.now();
    try {
      const data = await postJson<{
        settled?: Array<{
          id: string;
          status: AnalysisHistoryStatus;
          finalScore: string;
          finalCorners?: string;
          settledAt: string;
          settlementNote: string;
          espnEventId?: string;
          espnLeagueSlug?: string;
        }>;
      }>(
        '/api/settle-history',
        {
          items: pendingItems.map((it) => ({
            id: it.id,
            espnEventId: it.espnEventId,
            espnLeagueSlug: it.espnLeagueSlug,
            homeTeam: it.homeTeam,
            awayTeam: it.awayTeam,
            matchDate: it.matchDate,
            recommendedMarket: it.recommendedMarket,
          })),
        },
        'Final skorları çekilirken hata oluştu.'
      );
      const settledMap = new Map((data.settled || []).map((s) => [s.id, s]));
      if (settledMap.size > 0) {
        setAnalysisHistory((prev) =>
          pruneHistoryEntries(
            prev.map((entry) => {
              if (entry.manualOverride) return entry;
              const hit = settledMap.get(entry.id);
              if (!hit) return entry;
              return {
                ...entry,
                status: hit.status,
                finalScore: hit.finalScore,
                finalCorners: hit.finalCorners,
                settledAt: hit.settledAt,
                settlementNote: hit.settlementNote,
                espnEventId: entry.espnEventId || hit.espnEventId,
                espnLeagueSlug: entry.espnLeagueSlug || hit.espnLeagueSlug,
              };
            })
          )
        );
      }
      setLastSettledAt(new Date().toISOString());
    } catch (err) {
      setSettleHistoryError(
        err instanceof Error ? err.message : 'Skor güncellemesi sırasında sunucu hatası oluştu.'
      );
    } finally {
      setIsSettlingHistory(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'history') return;
    const hasPending = analysisHistory.some((e) => e.status === 'pending');
    if (!hasPending) return;
    if (Date.now() - lastAutoSettleAtRef.current < 15000) return;
    void handleSettleHistory();
  }, [activeTab]);

  useEffect(() => {
    const hasPending = analysisHistory.some((e) => e.status === 'pending');
    if (!hasPending) return;
    const id = window.setInterval(() => {
      if (Date.now() - lastAutoSettleAtRef.current >= 90000) {
        void handleSettleHistory();
      }
    }, 30000);
    return () => window.clearInterval(id);
  }, [analysisHistory.length]);

  const handleRunScan = async (overrideQuery?: string) => {
    setIsScanning(true);
    setScanError(null);
    setActiveTab('scanner');
    try {
      const data = await postJson<{ matches?: MatchItem[]; sources?: WebSource[] }>(
        '/api/scan-matches',
        {
          query: overrideQuery ?? scanTopic,
          minOdds: rules.minOdds,
          maxOdds: rules.maxOdds,
          targetDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' }),
        },
        'Maç taraması tamamlanamadı.'
      );
      const manuals = matches.filter((m) => m.isManual);
      const scanned = Array.isArray(data.matches) ? data.matches : [];
      setMatches([...manuals, ...scanned]);
      setSources(Array.isArray(data.sources) ? data.sources : []);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Sunucuya bağlanırken bir hata oluştu.');
    } finally {
      setIsScanning(false);
    }
  };

  const handleScanPrematchGolden = async () => {
    setIsScanningGolden(true);
    setGoldenError(null);
    setActiveTab('golden');
    try {
      const prematchCandidates = matches.filter((m) => !m.isLive && isPrematchItemUpcoming(m));
      const data = await postJson<{
        results?: PrematchGoldenItem[];
        upcomingMatches?: MatchItem[];
        scannedCandidatesCount?: number;
        scannedAt?: string;
      }>(
        '/api/scan-prematch-golden',
        {
          matches: prematchCandidates,
          limit: 14,
        },
        'Maç öncesi altın fırsatlar taranamadı.'
      );
      const nextResults: PrematchGoldenItem[] = Array.isArray(data.results) ? data.results : [];
      const upcomingMatches: MatchItem[] = Array.isArray(data.upcomingMatches)
        ? data.upcomingMatches
        : [];
      setGoldenResults(nextResults);
      setGoldenCandidatesCount(Number(data.scannedCandidatesCount ?? upcomingMatches.length));
      setLastGoldenScanAt(data.scannedAt ?? new Date().toISOString());

      if (upcomingMatches.length > 0) {
        setMatches((prev) => {
          // Don't overwrite a user's active league-filtered scanner list
          if (prev.length > 0) return prev;
          return upcomingMatches;
        });
      }
    } catch (err) {
      setGoldenError(
        err instanceof Error
          ? err.message
          : 'Maç öncesi fırsat taraması sırasında sunucu hatası oluştu.'
      );
    } finally {
      setIsScanningGolden(false);
    }
  };

  const handleParseBulletin = async (rawText: string) => {
    setIsParsing(true);
    setParseError(null);
    try {
      const data = await postJson<{ matches?: MatchItem[] }>(
        '/api/parse-bulten',
        { rawText },
        'Bülten ayrıştırılamadı.'
      );
      const parsed: MatchItem[] = (Array.isArray(data.matches) ? data.matches : []).map(
        (m: MatchItem) => ({ ...m, isManual: true })
      );
      if (parsed.length === 0) {
        throw new Error(
          'Yapıştırılan metinden maç bulunamadı. Lütfen satır formatını kontrol edin.'
        );
      }
      setMatches((prev) => [...parsed, ...prev]);
      setActiveTab('scanner');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Bülten ayrıştırma hatası.');
    } finally {
      setIsParsing(false);
    }
  };

  const handleAddManualMatch = (match: MatchItem) => {
    setMatches((prev) => [match, ...prev]);
  };

  const handleToggleSelect = (match: AnalyzedMatch) => {
    setSelectedIdsArr((prev) =>
      prev.includes(match.id) ? prev.filter((id) => id !== match.id) : [...prev, match.id]
    );
  };

  const handleRemoveMatch = (id: string) => {
    setMatches((prev) => prev.filter((m) => m.id !== id));
    setSelectedIdsArr((prev) => prev.filter((sid) => sid !== id));
  };

  const handleScanLive = async (overrideQuery?: string, background = false) => {
    if (background) {
      setIsRefreshingLiveBg(true);
    } else {
      setIsScanningLive(true);
      setActiveTab('live');
    }
    setLiveError(null);
    try {
      const data = await postJson<{
        matches?: MatchItem[];
        sources?: WebSource[];
        scannedAt?: string;
      }>(
        '/api/scan-live',
        {
          query: overrideQuery ?? liveQuery,
          minOdds: rules.minOdds,
          maxOdds: rules.maxOdds,
        },
        'Canlı maç taraması tamamlanamadı.'
      );
      const scanned: MatchItem[] = Array.isArray(data.matches) ? data.matches : [];
      setLiveMatches((prev) => [...prev.filter((m) => m.isManual), ...scanned]);
      setLiveSources(Array.isArray(data.sources) ? data.sources : []);
      setLastLiveScanAt(data.scannedAt ?? new Date().toISOString());
      setLiveCountdownSec(60);
    } catch (err) {
      if (!background) {
        setLiveError(
          err instanceof Error ? err.message : 'Canlı maç sunucusuna bağlanırken hata oluştu.'
        );
      }
    } finally {
      setIsScanningLive(false);
      setIsRefreshingLiveBg(false);
    }
  };

  useEffect(() => {
    const shouldStream = autoRefreshLive && (activeTab === 'live' || liveMatches.length > 0);
    if (!shouldStream || typeof window === 'undefined') {
      setWsLiveConnected(false);
      if (liveWsRef.current) {
        try {
          liveWsRef.current.close();
        } catch {
          // ignore close errors
        }
        liveWsRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProto}//${window.location.host}/ws/live`;

    const connect = () => {
      if (cancelled) return;
      try {
        const ws = new WebSocket(wsUrl);
        liveWsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) {
            ws.close();
            return;
          }
          setWsLiveConnected(true);
          setLiveCountdownSec(10);
          ws.send(JSON.stringify({ type: 'subscribe:live', query: liveQuery }));
        };

        ws.onmessage = (ev) => {
          if (cancelled) return;
          try {
            const msg = JSON.parse(ev.data) as {
              type?: string;
              matches?: MatchItem[];
              sources?: WebSource[];
              scannedAt?: string;
            };
            if (msg.type === 'live:matches' && Array.isArray(msg.matches)) {
              const scanned = msg.matches;
              setLiveMatches((prev) => [...prev.filter((m) => m.isManual), ...scanned]);
              if (Array.isArray(msg.sources)) {
                setLiveSources(msg.sources);
              }
              setLastLiveScanAt(msg.scannedAt ?? new Date().toISOString());
              setLiveCountdownSec(10);
            }
          } catch {
            // ignore malformed frame
          }
        };

        ws.onerror = () => {
          setWsLiveConnected(false);
        };

        ws.onclose = () => {
          setWsLiveConnected(false);
          if (liveWsRef.current === ws) {
            liveWsRef.current = null;
          }
          if (!cancelled) {
            reconnectTimer = window.setTimeout(connect, 4000);
          }
        };
      } catch {
        setWsLiveConnected(false);
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connect, 5000);
        }
      }
    };

    connect();

    return () => {
      cancelled = true;
      setWsLiveConnected(false);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (liveWsRef.current) {
        try {
          if (liveWsRef.current.readyState === WebSocket.OPEN) {
            liveWsRef.current.send(JSON.stringify({ type: 'unsubscribe:live' }));
          }
          liveWsRef.current.close();
        } catch {
          // ignore close errors
        }
        liveWsRef.current = null;
      }
    };
  }, [autoRefreshLive, activeTab, liveMatches.length > 0]);

  useEffect(() => {
    const ws = liveWsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'subscribe:live', query: liveQuery }));
    }
  }, [liveQuery]);

  useEffect(() => {
    if (!autoRefreshLive || (activeTab !== 'live' && liveMatches.length === 0)) return;
    const timer = window.setInterval(() => {
      setLiveCountdownSec((sec) => {
        if (sec <= 1) {
          if (!wsLiveConnected) {
            void handleScanLive(liveQuery, true);
            return 60;
          }
          return 10;
        }
        return sec - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [
    autoRefreshLive,
    activeTab,
    liveMatches.length,
    liveQuery,
    rules.minOdds,
    rules.maxOdds,
    wsLiveConnected,
  ]);

  const handleAddManualLiveMatch = (match: MatchItem) => {
    setLiveMatches((prev) => [match, ...prev]);
  };

  const handleRemoveLiveMatch = (id: string) => {
    setLiveMatches((prev) => prev.filter((m) => m.id !== id));
    setSelectedIdsArr((prev) => prev.filter((sid) => sid !== id));
  };

  const handleSquadUpdated = (matchId: string, isLive: boolean, report: SquadReport) => {
    const updater = (list: MatchItem[]) =>
      list.map((m) =>
        m.id === matchId
          ? {
              ...m,
              homeRedCards: Math.max(m.homeRedCards ?? 0, report.home.redCards),
              awayRedCards: Math.max(m.awayRedCards ?? 0, report.away.redCards),
              squadReport: report,
            }
          : m
      );
    if (isLive) {
      setLiveMatches(updater);
    } else {
      setMatches(updater);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors">
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-30">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('scanner')}
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            Piramit 1.30
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {NAV_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-emerald-700 dark:border-emerald-500 text-slate-900 dark:text-white font-semibold'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {tab.id === 'golden' && (
                      <Gem className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    )}
                    <span>{tab.label}</span>
                  </span>
                  {tab.id === 'golden' && goldenResults.length > 0 && (
                    <span className="ml-1.5 font-mono-tabular text-xs text-amber-700 dark:text-amber-400">
                      ({goldenResults.length})
                    </span>
                  )}
                  {tab.id === 'live' && liveMatches.length > 0 && (
                    <span className="ml-1.5 font-mono-tabular text-xs text-emerald-700 dark:text-emerald-400">
                      ({liveMatches.length})
                    </span>
                  )}
                  {tab.id === 'history' && analysisHistory.length > 0 && (
                    <span className="ml-1.5 font-mono-tabular text-xs text-slate-600 dark:text-slate-400">
                      ({analysisHistory.length})
                    </span>
                  )}
                  {tab.id === 'pyramid' && selectedMatches.length > 0 && (
                    <span className="ml-1.5 font-mono-tabular text-xs text-emerald-700 dark:text-emerald-400">
                      ({selectedMatches.length})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              title={theme === 'dark' ? 'Beyaz (Açık) Temaya Geç' : 'Siyah (Koyu) Temaya Geç'}
              className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  <span>Beyaz</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-slate-600" />
                  <span>Siyah</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleRunScan()}
              disabled={isScanning}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-700/60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isScanning ? 'Taranıyor...' : 'Günün Maçlarını Tara'}
            </button>
          </div>
        </div>

        <div className="md:hidden border-t border-slate-100 dark:border-slate-800 px-4 flex items-center gap-4 overflow-x-auto">
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-2.5 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-emerald-700 dark:border-emerald-500 text-slate-900 dark:text-white font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-400'
                }`}
              >
                <span className="inline-flex items-center gap-1">
                  {tab.id === 'golden' && (
                    <Gem className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                  )}
                  <span>{tab.label}</span>
                  {tab.id === 'golden' && goldenResults.length > 0 && (
                    <span className="font-mono-tabular text-[11px] text-amber-700 dark:text-amber-400">
                      ({goldenResults.length})
                    </span>
                  )}
                  {tab.id === 'history' && analysisHistory.length > 0 && (
                    <span className="font-mono-tabular text-[11px] text-slate-600 dark:text-slate-400">
                      ({analysisHistory.length})
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-7 space-y-6">
        <div className="space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
                1.30 Bandı Aktif Maç ve Gol Tarayıcısı
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                1.5 Üst, 2.5 Üst ve iki taraflı aktif maçları tek ekranda tarar. 2.5 Üst&apos;e
                ~1.30 oran açılan maçlar artık elenmez; banko 1.5 Üst sinyali ve yüksek tempo adayı
                olarak önceliklendirilir.
              </p>
            </div>
            {matches.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMatches([]);
                  setSelectedIdsArr([]);
                  setSources([]);
                }}
                className="self-start lg:self-auto text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 transition-colors cursor-pointer"
              >
                Listeyi Sıfırla
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Taranan Toplam Maç</div>
              <div className="font-mono-tabular text-2xl font-bold text-slate-900 dark:text-white mt-1">
                {matches.length}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                2.5 Üst · Banko 1.5 Sinyali
              </div>
              <div className="font-mono-tabular text-2xl font-bold text-amber-700 dark:text-amber-400 mt-1">
                {over25BankoCount}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">İki Taraflı Aktif Maç</div>
              <div className="font-mono-tabular text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                {twoSidedCount}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('pyramid')}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-600 dark:hover:border-emerald-500 rounded-xl p-4 text-left transition-colors cursor-pointer"
            >
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Aktif Piramit Oranı ({selectedMatches.length} maç)
              </div>
              <div className="font-mono-tabular text-2xl font-bold text-slate-900 dark:text-white mt-1">
                {(activeSlipOdds ?? customOdds).toFixed(2)}
              </div>
            </button>
          </div>
        </div>

        {activeTab === 'scanner' && (
          <div className="space-y-5">
            <ScannerFilters
              rules={rules}
              onRulesChange={setRules}
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
              scanTopic={scanTopic}
              onScanTopicChange={setScanTopic}
              onRunScan={(q) => void handleRunScan(q)}
              isScanning={isScanning}
              onAddManualMatch={handleAddManualMatch}
              totalCount={matches.length}
              filteredCount={filteredPre.length}
              over25BankoCount={over25BankoCount}
            />

            <MatchTable
              matches={filteredPre}
              isScanning={isScanning}
              error={scanError}
              selectedIds={selectedIdsSet}
              onToggleSelect={handleToggleSelect}
              onRemoveMatch={handleRemoveMatch}
              onSquadUpdated={(id, report) => handleSquadUpdated(id, false, report)}
              onOpenDetails={(m) => setDetailTarget({ id: m.id, isLive: false })}
              onQuickScan={() => void handleRunScan()}
              onSwitchToPaste={() => setActiveTab('paste')}
            />

            {sources.length > 0 && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tarama Web Kaynakları
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                  {sources.map((s, idx) => (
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
        )}

        {activeTab === 'golden' && (
          <PrematchGoldenTab
            results={goldenResults}
            isScanning={isScanningGolden}
            error={goldenError}
            lastScanAt={lastGoldenScanAt}
            scannedCandidatesCount={goldenCandidatesCount}
            rules={rules}
            selectedIds={selectedIdsSet}
            onScanGolden={() => void handleScanPrematchGolden()}
            onOpenDetails={(m) => setDetailTarget({ id: m.id, isLive: false })}
            onToggleSelect={handleToggleSelect}
          />
        )}

        {activeTab === 'live' && (
          <LiveScanner
            liveMatches={filteredLive}
            isScanningLive={isScanningLive}
            isRefreshingLiveBg={isRefreshingLiveBg}
            liveError={liveError}
            liveSources={liveSources}
            lastLiveScanAt={lastLiveScanAt}
            liveQuery={liveQuery}
            onLiveQueryChange={setLiveQuery}
            autoRefreshLive={autoRefreshLive}
            onAutoRefreshLiveChange={(val) => {
              setAutoRefreshLive(val);
              if (val) setLiveCountdownSec(60);
            }}
            liveCountdownSec={liveCountdownSec}
            wsLiveConnected={wsLiveConnected}
            rules={rules}
            onRulesChange={setRules}
            onScanLive={(q) => void handleScanLive(q, false)}
            onAddManualLiveMatch={handleAddManualLiveMatch}
            onRemoveLiveMatch={handleRemoveLiveMatch}
            onSquadUpdated={(id, report) => handleSquadUpdated(id, true, report)}
            onOpenDetails={(m) => setDetailTarget({ id: m.id, isLive: true })}
            selectedIds={selectedIdsSet}
            onToggleSelect={handleToggleSelect}
          />
        )}

        {activeTab === 'history' && (
          <AnalysisHistoryTab
            entries={analysisHistory}
            isSettling={isSettlingHistory}
            lastSettledAt={lastSettledAt}
            settleError={settleHistoryError}
            onSettleNow={() => void handleSettleHistory()}
            onManualStatus={(id, status) =>
              setAnalysisHistory((prev) =>
                prev.map((e) =>
                  e.id === id
                    ? {
                        ...e,
                        status,
                        manualOverride: true,
                        settledAt: new Date().toISOString(),
                        settlementNote: 'Kullanıcı tarafından işaretlendi',
                      }
                    : e
                )
              )
            }
            onDeleteEntry={(id) =>
              setAnalysisHistory((prev) => prev.filter((e) => e.id !== id))
            }
            onClearHistory={() => setAnalysisHistory([])}
          />
        )}

        {activeTab === 'paste' && (
          <PasteBulletin
            onParsedMatches={handleParseBulletin}
            isParsing={isParsing}
            error={parseError}
          />
        )}

        {activeTab === 'pyramid' && (
          <PyramidCalculator
            selectedMatches={selectedMatches}
            onRemoveMatch={(id) => setSelectedIdsArr((prev) => prev.filter((x) => x !== id))}
            onClearSlip={() => setSelectedIdsArr([])}
            startBankroll={bankroll}
            onStartBankrollChange={setBankroll}
            customOdds={customOdds}
            onCustomOddsChange={setCustomOdds}
            stepsCount={stepsCount}
            onStepsCountChange={setStepsCount}
            takeProfitPct={takeProfitPct}
            onTakeProfitPctChange={setTakeProfitPct}
          />
        )}

        {activeTab === 'logic' && <LogicGuide />}
      </main>

      <MatchDetailModal
        match={activeDetailMatch}
        onClose={() => setDetailTarget(null)}
        isSelected={activeDetailMatch ? selectedIdsSet.has(activeDetailMatch.id) : false}
        onToggleSelect={handleToggleSelect}
        onSquadUpdated={(id, report) =>
          handleSquadUpdated(id, Boolean(detailTarget?.isLive), report)
        }
        onAddToHistory={({ match: targetMatch, market, odds, rationale }) => {
          const matchKey = targetMatch.espnEventId
            ? `espn-${targetMatch.espnEventId}`
            : `${normalizeHistKey(targetMatch.homeTeam)}-${normalizeHistKey(targetMatch.awayTeam)}-${targetMatch.date}`;
          const marketKey = normalizeHistKey(market);
          appendHistoryEntries([
            {
              id: `hist-spec-${matchKey}-${marketKey}-${Date.now()}`,
              dedupKey: `prematch:${matchKey}:${marketKey}`,
              mode: 'prematch',
              sourceTag: targetMatch.isManual ? 'paste' : 'scanner',
              espnEventId: targetMatch.espnEventId,
              espnLeagueSlug: targetMatch.espnLeagueSlug,
              league: targetMatch.league,
              matchDate: targetMatch.date,
              kickoff: targetMatch.kickoff,
              homeTeam: targetMatch.homeTeam,
              awayTeam: targetMatch.awayTeam,
              loggedAt: new Date().toISOString(),
              recommendedMarket: market,
              recommendedOdds: odds,
              strategyBucket: targetMatch.strategyBucket,
              rationale,
              status: 'pending',
            },
          ]);
        }}
      />

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 mt-12">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>Piramit 1.30 · Aktif Maç ve Gol Oranı Tarama Aracı</span>
          <span>Bilgilendirme ve oran analizi amaçlıdır; kararlar kullanıcı sorumluluğundadır.</span>
        </div>
      </footer>
    </div>
  );
}
