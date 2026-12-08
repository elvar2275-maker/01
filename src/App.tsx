import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  parseBulletinClient,
  scanLiveMatchesClient,
  scanPrematchGoldenClient,
  scanPrematchMatchesClient,
  settleHistoryClient,
} from './lib/clientScanner';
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
  matches: 'piramit130_matches_v1',
  liveMatches: 'piramit130_live_matches_v1',
  rules: 'piramit130_rules_v1',
  history: 'piramit130_history_v1',
  theme: 'piramit130_theme_v1',
};

const DEFAULT_RULES: ScanRules = {
  minOdds: 1.15,
  maxOdds: 1.65,
  minHomeGf: 1.1,
  minAwayGf: 0.9,
  maxHomeGa: 1.8,
  maxAwayGa: 2.0,
  minBttsPct: 45,
};

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function pruneHistoryEntries(entries: AnalysisHistoryEntry[]): AnalysisHistoryEntry[] {
  return [...entries]
    .sort((a, b) => new Date(b.loggedAt).getTime() - new Date(a.loggedAt).getTime())
    .slice(0, 200);
}

function isPrematchItemUpcoming(match: MatchItem): boolean {
  if (match.isLive) return false;
  if (!match.date) return true;
  const todayTr = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  return match.date >= todayTr;
}

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('scanner');
  const [theme, setTheme] = useState<ThemeMode>(() =>
    loadFromStorage<ThemeMode>(STORAGE_KEYS.theme, 'dark')
  );

  const [rules, setRules] = useState<ScanRules>(() =>
    loadFromStorage<ScanRules>(STORAGE_KEYS.rules, DEFAULT_RULES)
  );
  const [scanTopic, setScanTopic] = useState('');
  const [matches, setMatches] = useState<MatchItem[]>(() =>
    loadFromStorage<MatchItem[]>(STORAGE_KEYS.matches, [])
  );
  const [sources, setSources] = useState<WebSource[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [goldenResults, setGoldenResults] = useState<PrematchGoldenItem[]>([]);
  const [goldenCandidatesCount, setGoldenCandidatesCount] = useState(0);
  const [lastGoldenScanAt, setLastGoldenScanAt] = useState<string | null>(null);
  const [isScanningGolden, setIsScanningGolden] = useState(false);
  const [goldenError, setGoldenError] = useState<string | null>(null);

  const [liveQuery, setLiveQuery] = useState('');
  const [liveMatches, setLiveMatches] = useState<MatchItem[]>(() =>
    loadFromStorage<MatchItem[]>(STORAGE_KEYS.liveMatches, [])
  );
  const [liveSources, setLiveSources] = useState<WebSource[]>([]);
  const [lastLiveScanAt, setLastLiveScanAt] = useState<string | null>(null);
  const [isScanningLive, setIsScanningLive] = useState(false);
  const [isRefreshingLiveBg, setIsRefreshingLiveBg] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [autoRefreshLive, setAutoRefreshLive] = useState(true);
  const [liveCountdownSec, setLiveCountdownSec] = useState(60);
  const [wsLiveConnected, setWsLiveConnected] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [detailMatch, setDetailMatch] = useState<AnalyzedMatch | null>(null);

  const [analysisHistory, setAnalysisHistory] = useState<AnalysisHistoryEntry[]>(() =>
    pruneHistoryEntries(loadFromStorage<AnalysisHistoryEntry[]>(STORAGE_KEYS.history, []))
  );
  const [isSettlingHistory, setIsSettlingHistory] = useState(false);
  const [settleHistoryError, setSettleHistoryError] = useState<string | null>(null);
  const [lastSettledAt, setLastSettledAt] = useState<string | null>(null);

  const lastAutoSettleAtRef = useRef<number>(0);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(theme));
    } catch {
      // ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.matches, JSON.stringify(matches));
    } catch {
      // ignore
    }
  }, [matches]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.liveMatches, JSON.stringify(liveMatches));
    } catch {
      // ignore
    }
  }, [liveMatches]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.rules, JSON.stringify(rules));
    } catch {
      // ignore
    }
  }, [rules]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.history,
        JSON.stringify(pruneHistoryEntries(analysisHistory))
      );
    } catch {
      // ignore
    }
  }, [analysisHistory]);

  const analyzedMatches: AnalyzedMatch[] = useMemo(() => {
    const combined = [...liveMatches, ...matches];
    return combined.map((m) => {
      const oddsCandidates = [m.odds15Over, m.odds25Over, m.oddsBttsYes].filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 1
      );
      const bestOdds =
        oddsCandidates.length > 0 ? Math.min(...oddsCandidates) : 1.32;
      const inRange = bestOdds >= rules.minOdds && bestOdds <= rules.maxOdds;
      const hGf = m.homeAvgGoalsFor ?? 1.4;
      const aGf = m.awayAvgGoalsFor ?? 1.2;
      const bttsAvg =
        m.homeBttsPct != null && m.awayBttsPct != null
          ? Math.round((m.homeBttsPct + m.awayBttsPct) / 2)
          : 55;
      const statsOk =
        hGf >= rules.minHomeGf &&
        aGf >= rules.minAwayGf &&
        bttsAvg >= rules.minBttsPct;

      const confidence = Math.max(
        52,
        Math.min(92, Math.round((inRange ? 72 : 58) + (statsOk ? 12 : -4)))
      );

      return {
        ...m,
        recommendedMarket: m.odds15Over ? '1.5 Üst' : m.odds25Over ? '2.5 Üst' : 'KG Var',
        recommendedOdds: bestOdds,
        confidence,
        matchesRules: inRange && statsOk,
        summary: `${m.homeTeam} - ${m.awayTeam} için tahmini güven skoru %${confidence}.`,
      };
    });
  }, [matches, liveMatches, rules]);

  const handleSettleHistory = async () => {
    const pendingItems = [...analysisHistory]
      .filter((e) => e.status === 'pending')
      .slice(0, 25);
    if (pendingItems.length === 0 || isSettlingHistory) return;
    setIsSettlingHistory(true);
    setSettleHistoryError(null);
    lastAutoSettleAtRef.current = Date.now();
    try {
      const settled = await settleHistoryClient(
        pendingItems.map((it) => ({
          id: it.id,
          espnEventId: it.espnEventId,
          espnLeagueSlug: it.espnLeagueSlug,
          homeTeam: it.homeTeam,
          awayTeam: it.awayTeam,
        }))
      );
      const settledMap = new Map(settled.map((s) => [s.id, s]));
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
                settledAt: hit.settledAt,
                settlementNote: hit.settlementNote,
              };
            })
          )
        );
      }
      setLastSettledAt(new Date().toISOString());
    } catch (err) {
      setSettleHistoryError(
        err instanceof Error ? err.message : 'Skor güncellemesi sırasında hata oluştu.'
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
      const data = await scanPrematchMatchesClient({
        query: overrideQuery ?? scanTopic,
        minOdds: rules.minOdds,
        maxOdds: rules.maxOdds,
        targetDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' }),
      });
      const manuals = matches.filter((m) => m.isManual);
      setMatches([...manuals, ...data.matches]);
      setSources(data.sources);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Maç taraması tamamlanamadı.');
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
      const data = await scanPrematchGoldenClient(prematchCandidates);
      setGoldenResults(data.results);
      setGoldenCandidatesCount(prematchCandidates.length || data.results.length);
      setLastGoldenScanAt(data.scannedAt);
    } catch (err) {
      setGoldenError(
        err instanceof Error ? err.message : 'Maç öncesi fırsat taraması tamamlanamadı.'
      );
    } finally {
      setIsScanningGolden(false);
    }
  };

  const handleParseBulletin = async (rawText: string) => {
    setIsParsing(true);
    setParseError(null);
    try {
      const parsed = (await parseBulletinClient(rawText)).map((m) => ({
        ...m,
        isManual: true,
      }));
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

  const handleScanLive = async (overrideQuery?: string, background = false) => {
    if (background) {
      setIsRefreshingLiveBg(true);
    } else {
      setIsScanningLive(true);
      setActiveTab('live');
    }
    setLiveError(null);
    try {
      const data = await scanLiveMatchesClient(overrideQuery ?? liveQuery);
      setLiveMatches((prev) => [...prev.filter((m) => m.isManual), ...data.matches]);
      setLiveSources(data.sources);
      setLastLiveScanAt(data.scannedAt);
      setLiveCountdownSec(60);
    } catch (err) {
      if (!background) {
        setLiveError(
          err instanceof Error ? err.message : 'Canlı maç verilerine erişilirken hata oluştu.'
        );
      }
    } finally {
      setIsScanningLive(false);
      setIsRefreshingLiveBg(false);
    }
  };

  useEffect(() => {
    setWsLiveConnected(false);
  }, [autoRefreshLive, activeTab, liveMatches.length]);

  useEffect(() => {
    if (!autoRefreshLive || (activeTab !== 'live' && liveMatches.length === 0)) return;
    const timer = window.setInterval(() => {
      setLiveCountdownSec((sec) => {
        if (sec <= 1) {
          void handleScanLive(liveQuery, true);
          return 60;
        }
        return sec - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshLive, activeTab, liveMatches.length, liveQuery]);

  const handleAddManualLiveMatch = (match: MatchItem) => {
    setLiveMatches((prev) => [{ ...match, isLive: true }, ...prev]);
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAllFiltered = (ids: string[]) => {
    setSelectedIds(ids);
  };

  const handleClearSelection = () => {
    setSelectedIds([]);
  };

  const handleLogHistory = (
    targetMatch: AnalyzedMatch,
    market: string,
    odds: number,
    sourceTab: TabId
  ) => {
    const newEntry: AnalysisHistoryEntry = {
      id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      matchId: targetMatch.id,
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
      confidence: targetMatch.confidence,
      sourceTab,
      status: 'pending',
    };
    setAnalysisHistory((prev) => pruneHistoryEntries([newEntry, ...prev]));
  };

  const handleManualStatusChange = (id: string, status: AnalysisHistoryStatus) => {
    setAnalysisHistory((prev) =>
      pruneHistoryEntries(
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                status,
                manualOverride: status !== 'pending',
                settledAt: status !== 'pending' ? new Date().toISOString() : undefined,
                settlementNote:
                  status !== 'pending' ? 'Kullanıcı tarafından manuel güncellendi' : undefined,
              }
            : item
        )
      )
    );
  };

  const handleDeleteHistory = (id: string) => {
    setAnalysisHistory((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearHistory = () => {
    setAnalysisHistory([]);
  };

  const selectedMatches = useMemo(
    () => analyzedMatches.filter((m) => selectedIds.includes(m.id)),
    [analyzedMatches, selectedIds]
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 z-30">
        <div className="max-w-[1280px] mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold tracking-tight">Piramit 1.30</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Maç Tarama, Bülten Ayrıştırma &amp; Piramit Kasa Yönetimi
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? 'Aydınlık Tema' : 'Karanlık Tema'}
            </button>
          </div>
        </div>

        <nav className="max-w-[1280px] mx-auto px-4 flex gap-2 overflow-x-auto pb-2">
          {(
            [
              ['scanner', 'Maç Tarama'],
              ['golden', 'Altın Fırsatlar'],
              ['live', 'Canlı Maçlar'],
              ['paste', 'Bülten Yapıştır'],
              ['pyramid', `Piramit (${selectedIds.length})`],
              ['history', `Geçmiş (${analysisHistory.length})`],
              ['guide', 'Rehber'],
            ] as Array<[TabId, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                activeTab === id
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="max-w-[1280px] mx-auto px-4 py-5 space-y-5">
        {activeTab === 'scanner' && (
          <>
            <ScannerFilters
              rules={rules}
              onChangeRules={setRules}
              scanTopic={scanTopic}
              onChangeScanTopic={setScanTopic}
              isScanning={isScanning}
              onRunScan={() => void handleRunScan()}
              onAddManualMatch={handleAddManualMatch}
              error={scanError}
              sources={sources}
            />
            <MatchTable
              matches={analyzedMatches}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelect}
              onSelectAll={handleSelectAllFiltered}
              onClearSelection={handleClearSelection}
              onInspectMatch={setDetailMatch}
              onLogHistory={(m, market, odds) => handleLogHistory(m, market, odds, 'scanner')}
            />
          </>
        )}

        {activeTab === 'golden' && (
          <PrematchGoldenTab
            results={goldenResults}
            candidatesCount={goldenCandidatesCount}
            lastScannedAt={lastGoldenScanAt}
            isScanning={isScanningGolden}
            error={goldenError}
            onScanGolden={() => void handleScanPrematchGolden()}
            onLogHistory={(m, market, odds) => {
              const found = analyzedMatches.find((am) => am.id === m.id) || {
                ...m,
                recommendedMarket: market,
                recommendedOdds: odds,
                confidence: 80,
                matchesRules: true,
                summary: `${m.homeTeam} - ${m.awayTeam} altın fırsat analizi.`,
              };
              handleLogHistory(found, market, odds, 'golden');
            }}
          />
        )}

        {activeTab === 'live' && (
          <LiveScanner
            query={liveQuery}
            onChangeQuery={setLiveQuery}
            matches={liveMatches}
            sources={liveSources}
            lastScannedAt={lastLiveScanAt}
            isScanning={isScanningLive}
            isRefreshingBg={isRefreshingLiveBg}
            error={liveError}
            autoRefresh={autoRefreshLive}
            onToggleAutoRefresh={setAutoRefreshLive}
            countdownSec={liveCountdownSec}
            wsConnected={wsLiveConnected}
            onScanLive={(q) => void handleScanLive(q, false)}
            onAddManualLiveMatch={handleAddManualLiveMatch}
            onInspectMatch={(m) => {
              const found = analyzedMatches.find((am) => am.id === m.id) || {
                ...m,
                recommendedMarket: '1.5 Üst',
                recommendedOdds: m.odds15Over ?? 1.3,
                confidence: 75,
                matchesRules: true,
                summary: `${m.homeTeam} - ${m.awayTeam} canlı analiz.`,
              };
              setDetailMatch(found);
            }}
            onLogHistory={(m, market, odds) => {
              const found = analyzedMatches.find((am) => am.id === m.id) || {
                ...m,
                recommendedMarket: market,
                recommendedOdds: odds,
                confidence: 75,
                matchesRules: true,
                summary: `${m.homeTeam} - ${m.awayTeam} canlı kupon kaydı.`,
              };
              handleLogHistory(found, market, odds, 'live');
            }}
          />
        )}

        {activeTab === 'paste' && (
          <PasteBulletin
            isParsing={isParsing}
            error={parseError}
            onParseBulletin={(text) => void handleParseBulletin(text)}
          />
        )}

        {activeTab === 'pyramid' && (
          <PyramidCalculator
            selectedMatches={selectedMatches}
            onRemoveMatch={handleToggleSelect}
            onClearSelection={handleClearSelection}
            onLogHistory={(m, market, odds) => handleLogHistory(m, market, odds, 'pyramid')}
          />
        )}

        {activeTab === 'history' && (
          <AnalysisHistoryTab
            entries={analysisHistory}
            isSettling={isSettlingHistory}
            settleError={settleHistoryError}
            lastSettledAt={lastSettledAt}
            onSettleNow={() => void handleSettleHistory()}
            onChangeStatus={handleManualStatusChange}
            onDeleteEntry={handleDeleteHistory}
            onClearAll={handleClearHistory}
          />
        )}

        {activeTab === 'guide' && <LogicGuide rules={rules} />}
      </main>

      {detailMatch && (
        <MatchDetailModal
          match={detailMatch}
          onClose={() => setDetailMatch(null)}
          onLogHistory={(market, odds) =>
            handleLogHistory(detailMatch, market, odds, activeTab)
          }
        />
      )}

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 mt-12">
        <div className="max-w-[1280px] mx-auto px-4 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>Piramit 1.30 · Aktif Maç ve Gol Oranı Tarama Aracı</span>
          <span>Bilgilendirme ve oran analizi amaçlıdır; kararlar kullanıcı sorumluluğundadır.</span>
        </div>
      </footer>
    </div>
  );
}

export default App;
