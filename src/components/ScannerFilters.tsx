import { useState, type FormEvent } from 'react';
import { Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import type { MarketFilter, MatchItem, ScanRules } from '../types';

const QUICK_SCANS = [
  { label: 'Bugünün Tüm Aktif Ligleri', query: 'Bugünün gollü Avrupa ve Türkiye ligi maçları' },
  { label: 'Süper Lig & TFF 1. Lig', query: 'Türkiye Süper Lig ve TFF 1. Lig yaklaşan maçlar' },
  { label: 'Premier Lig & Championship', query: 'İngiltere Premier Lig ve Championship yaklaşan maçlar' },
  { label: 'Bundesliga & Eredivisie', query: 'Almanya Bundesliga ve Hollanda Eredivisie gollü maçlar' },
  { label: 'Serie A & La Liga', query: 'İtalya Serie A ve İspanya La Liga yaklaşan maçlar' },
];

const MARKET_FILTERS: Array<{ id: MarketFilter; label: string }> = [
  { id: 'ALL', label: 'Tüm Uygun Maçlar' },
  { id: 'OVER_25', label: '2.5 Üst · Banko 1.5' },
  { id: 'OVER_15', label: '1.5 Üst (1.30 Bandı)' },
  { id: 'TWO_SIDED', label: 'İki Taraflı / Aktif' },
  { id: 'TEAM_GOAL', label: 'Taraf Golü' },
  { id: 'CORNER_PRESSURE', label: 'Korner · Tek Taraflı Baskı' },
];

interface ScannerFiltersProps {
  rules: ScanRules;
  onRulesChange: (rules: ScanRules) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  scanTopic: string;
  onScanTopicChange: (q: string) => void;
  onRunScan: (overrideQuery?: string) => void;
  isScanning: boolean;
  onAddManualMatch: (match: MatchItem) => void;
  totalCount: number;
  filteredCount: number;
  over25BankoCount: number;
}

export function ScannerFilters({
  rules,
  onRulesChange,
  searchQuery,
  onSearchQueryChange,
  scanTopic,
  onScanTopicChange,
  onRunScan,
  isScanning,
  onAddManualMatch,
  totalCount,
  filteredCount,
  over25BankoCount,
}: ScannerFiltersProps) {
  const [showManual, setShowManual] = useState(false);
  const [homeTeam, setHomeTeam] = useState('');
  const [awayTeam, setAwayTeam] = useState('');
  const [league, setLeague] = useState('');
  const [kickoff] = useState('20:00');
  const [odds15, setOdds15] = useState('');
  const [odds25, setOdds25] = useState('1.30');
  const [oddsBtts, setOddsBtts] = useState('');
  const [bttsPct, setBttsPct] = useState('65');
  const [tempoNote, setTempoNote] = useState('');

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!homeTeam.trim() || !awayTeam.trim()) return;
    const parseNum = (val: string) => {
      const n = parseFloat(val.replace(',', '.'));
      return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
    };
    onAddManualMatch({
      id: `manual-${Date.now()}`,
      league: league.trim() || 'Manuel Giriş',
      date: new Date().toISOString().slice(0, 10),
      kickoff: kickoff.trim() || '--:--',
      homeTeam: homeTeam.trim(),
      awayTeam: awayTeam.trim(),
      oddsOver15: parseNum(odds15),
      oddsOver25: parseNum(odds25),
      oddsBttsYes: parseNum(oddsBtts),
      avgGoalsHome: null,
      avgGoalsAway: null,
      bttsRatePct: parseNum(bttsPct),
      tempoNote: tempoNote.trim() || 'Kullanıcı tarafından eklenen aktif maç profili',
      isManual: true,
    });
    setHomeTeam('');
    setAwayTeam('');
    setTempoNote('');
    setShowManual(false);
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="flex-1 relative">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={scanTopic}
            onChange={(e) => onScanTopicChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isScanning) onRunScan();
            }}
            placeholder="Canlı web taraması için lig, tarih veya maç yazın (örn. Süper Lig, Bundesliga, bugünkü maçlar)..."
            className="w-full h-11 pl-10 pr-4 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 dark:focus:border-emerald-500 transition-colors"
          />
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onRunScan()}
            disabled={isScanning}
            className="h-11 px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-700/60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isScanning ? 'Maçlar Taranıyor...' : 'Günün Maçlarını Tara'}
          </button>

          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="h-11 px-4 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showManual ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>Manuel Maç Ekle</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500 dark:text-slate-400 font-medium mr-1">Hızlı Tarama:</span>
        {QUICK_SCANS.map((item) => (
          <button
            key={item.label}
            type="button"
            disabled={isScanning}
            onClick={() => {
              onScanTopicChange(item.query);
              onRunScan(item.query);
            }}
            className="px-2.5 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {item.label}
          </button>
        ))}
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
            placeholder="Ev Sahibi Takım"
            className="h-10 px-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600"
          />
          <input
            type="text"
            required
            value={awayTeam}
            onChange={(e) => setAwayTeam(e.target.value)}
            placeholder="Deplasman Takım"
            className="h-10 px-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600"
          />
          <input
            type="text"
            value={league}
            onChange={(e) => setLeague(e.target.value)}
            placeholder="Lig (örn. Bundesliga)"
            className="h-10 px-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600"
          />
          <div className="grid grid-cols-3 gap-2 lg:col-span-2">
            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">1.5 Üst</label>
              <input
                type="text"
                value={odds15}
                onChange={(e) => setOdds15(e.target.value)}
                placeholder="1.12"
                className="w-full h-9 px-2.5 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">2.5 Üst</label>
              <input
                type="text"
                value={odds25}
                onChange={(e) => setOdds25(e.target.value)}
                placeholder="1.30"
                className="w-full h-9 px-2.5 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">KG Var</label>
              <input
                type="text"
                value={oddsBtts}
                onChange={(e) => setOddsBtts(e.target.value)}
                placeholder="1.55"
                className="w-full h-9 px-2.5 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex items-end gap-2">
            <div className="w-20">
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">KG %</label>
              <input
                type="text"
                value={bttsPct}
                onChange={(e) => setBttsPct(e.target.value)}
                placeholder="65"
                className="w-full h-9 px-2 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              className="flex-1 h-9 px-3 text-xs font-semibold text-white bg-slate-900 dark:bg-emerald-700 hover:bg-slate-800 dark:hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              Analiz Et
            </button>
          </div>

          <div className="sm:col-span-2 lg:col-span-6">
            <input
              type="text"
              value={tempoNote}
              onChange={(e) => setTempoNote(e.target.value)}
              placeholder="Maç notu (isteğe bağlı — örn. İki takım da son 5 maçta karşılıklı gol attı)"
              className="w-full h-9 px-3 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600"
            />
          </div>
        </form>
      )}

      <div className="border-t border-slate-200 dark:border-slate-800 pt-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          {MARKET_FILTERS.map((f) => {
            const active = rules.marketFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => onRulesChange({ ...rules, marketFilter: f.id })}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
            <span className="text-slate-600 dark:text-slate-300 font-medium">Oran Bandı:</span>
            <input
              type="number"
              step="0.01"
              min="1.05"
              max="2.50"
              value={rules.minOdds}
              onChange={(e) =>
                onRulesChange({ ...rules, minOdds: parseFloat(e.target.value) || 1.2 })
              }
              aria-label="Minimum oran"
              className="w-16 h-8 px-2 text-center font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
            />
            <span className="text-slate-400 dark:text-slate-500">–</span>
            <input
              type="number"
              step="0.01"
              min="1.10"
              max="3.50"
              value={rules.maxOdds}
              onChange={(e) =>
                onRulesChange({ ...rules, maxOdds: parseFloat(e.target.value) || 1.42 })
              }
              aria-label="Maksimum oran"
              className="w-16 h-8 px-2 text-center font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
            />
          </div>

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rules.includeOver25InBand}
              onChange={(e) =>
                onRulesChange({ ...rules, includeOver25InBand: e.target.checked })
              }
              className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700 focus:ring-emerald-600"
            />
            <span className="font-medium text-slate-800 dark:text-slate-200">
              2.5 Üst (~1.30) Maçları Dahil Et (Eleme Kapalı)
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rules.prioritizeTwoSidedActive}
              onChange={(e) =>
                onRulesChange({ ...rules, prioritizeTwoSidedActive: e.target.checked })
              }
              className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700 focus:ring-emerald-600"
            />
            <span className="font-medium text-slate-800 dark:text-slate-200">
              İki Taraflı Aktif Önceliği
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rules.includeCornerPressure}
              onChange={(e) =>
                onRulesChange({ ...rules, includeCornerPressure: e.target.checked })
              }
              className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700 focus:ring-emerald-600"
            />
            <span className="font-medium text-slate-800 dark:text-slate-200">
              Tek Taraflı Korner Baskısı
            </span>
          </label>
        </div>
      </div>

      {totalCount > 0 && (
        <div className="border-t border-slate-100 dark:border-slate-800 pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
            <span>
              Listelenen:{' '}
              <strong className="text-slate-900 dark:text-white font-mono-tabular">
                {filteredCount}
              </strong>{' '}
              / <span className="font-mono-tabular">{totalCount}</span> maç
            </span>
            <span aria-hidden="true">·</span>
            <span>
              2.5 Üst / Banko 1.5 Sinyali:{' '}
              <strong className="text-emerald-700 dark:text-emerald-400 font-mono-tabular">
                {over25BankoCount}
              </strong>{' '}
              maç
            </span>
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Sonuçlar içinde takım veya lig filtrele..."
            className="sm:w-72 h-9 px-3 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-500"
          />
        </div>
      )}
    </section>
  );
}
