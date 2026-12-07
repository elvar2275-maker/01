import type { GoogleGenAI } from '@google/genai';
import type {
  AdvancedMatchAnalytics,
  AttackMomentumAnalysis,
  ContextualSquadAnalysis,
  DroppingOddItem,
  DroppingOddsAnalysis,
  GoldenSignal,
  HistoricalMatchedGame,
  HtFtOutcomeItem,
  MomentumInterval,
  OddsArchiveMatchResult,
  OddsValueContextAnalysis,
  PlayerImpactItem,
  RedCardPredictionSummary,
  RefereeProfile,
  SeasonPlayerStat,
  ShotMapAnalysis,
  ShotMapPoint,
  SpecificPrematchPredictions,
  SubstitutionRecord,
  TeamFatigueInfo,
  TeamMotivationInfo,
  TeamShotSummary,
  TeamSquadImpact,
  ValueBetAnalysis,
  ValueBetOption,
  WeatherInfo,
  XgTimelinePoint,
} from './src/types.ts';
import {
  fetchIddaaEventDetailCached,
  findIddaaOddsForMatch,
  type IddaaMarketQuote,
} from './iddaaClient.ts';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function normalizeText(s: string): string {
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
    .trim();
}

function parseMoneylineToDecimal(ml: unknown): number | null {
  const n = typeof ml === 'number' ? ml : typeof ml === 'string' ? parseFloat(ml) : NaN;
  if (!Number.isFinite(n) || n === 0) return null;
  if (n > 0) return round2(1 + n / 100);
  return round2(1 + 100 / Math.abs(n));
}

function poissonOverProb(lambda: number, line: number): number {
  const threshold = Math.floor(line);
  let p = Math.exp(-lambda);
  let sum = p;
  for (let k = 1; k <= threshold; k++) {
    p = (p * lambda) / k;
    sum += p;
  }
  return clamp(1 - sum, 0.03, 0.96);
}

function poissonResultProbs(lambdaHome: number, lambdaAway: number): { pH: number; pD: number; pA: number } {
  const factorial = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
  const probK = (lam: number, k: number) => (Math.exp(-lam) * Math.pow(lam, k)) / factorial[k];
  let pH = 0;
  let pD = 0;
  let pA = 0;
  for (let h = 0; h <= 7; h++) {
    const ph = probK(lambdaHome, h);
    for (let a = 0; a <= 7; a++) {
      const p = ph * probK(lambdaAway, a);
      if (h > a) pH += p;
      else if (h === a) pD += p;
      else pA += p;
    }
  }
  const sum = Math.max(0.001, pH + pD + pA);
  return {
    pH: pH / sum,
    pD: pD / sum,
    pA: pA / sum,
  };
}

async function fetchJsonSafe(url: string, timeoutMs = 8500): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'PiramitScanner/1.30' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextSafe(url: string, timeoutMs = 9500): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'PiramitScanner/1.30' },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const analyticsCache = new Map<string, { data: any; ts: number }>();
const oddsMovementLog = new Map<
  string,
  {
    home: number | null;
    draw: number | null;
    away: number | null;
    over: number | null;
    firstSeenAt: string;
    lastChangedAt: string | null;
    prevHome: number | null;
    prevDraw: number | null;
    prevAway: number | null;
    prevOver: number | null;
  }
>();

function formatClockHhMm(d = new Date()): string {
  return d.toISOString().slice(11, 16) + ' UTC';
}

// =========================================================================
// 1. ESPN Core Odds (Opening vs Closing / Current Dropping Odds)
// =========================================================================
export async function fetchEspnCoreOddsCached(
  eventId: string,
  leagueSlug: string,
  isLive = false
): Promise<any | null> {
  if (!eventId) return null;
  const key = `coreOdds:${eventId}`;
  const cached = analyticsCache.get(key);
  const ttl = isLive ? 15000 : 300000;
  if (cached && Date.now() - cached.ts < ttl) {
    const hasLiveItem = Array.isArray(cached.data?.items)
      ? cached.data.items.some((i: any) => /live/i.test(String(i?.provider?.name || '')))
      : false;
    if (!isLive || hasLiveItem) return cached.data;
  }

  const slug = leagueSlug && leagueSlug !== 'all' ? leagueSlug : 'all';
  let data = await fetchJsonSafe(
    `https://sports.core.api.espn.com/v2/sports/soccer/leagues/${encodeURIComponent(slug)}/events/${encodeURIComponent(eventId)}/competitions/${encodeURIComponent(eventId)}/odds`,
    8500
  );
  if (!data?.items?.length && slug !== 'all') {
    data = await fetchJsonSafe(
      `https://sports.core.api.espn.com/v2/sports/soccer/leagues/all/events/${encodeURIComponent(eventId)}/competitions/${encodeURIComponent(eventId)}/odds`,
      8500
    );
  }
  if (data) analyticsCache.set(key, { data, ts: Date.now() });
  return data;
}

function readOddDecimal(obj: any): number | null {
  if (!obj) return null;
  if (typeof obj.decimal === 'number' && obj.decimal > 1) return round2(obj.decimal);
  if (typeof obj.value === 'number' && obj.value > 1) return round2(obj.value);
  if (typeof obj.american === 'string' || typeof obj.american === 'number') {
    return parseMoneylineToDecimal(obj.american);
  }
  return null;
}

function isSharpProviderName(name: string): boolean {
  return /pinnacle|bet\s*365|draftkings|circa|bookmaker|unibet|william\s*hill|betfair/i.test(name);
}

function buildDroppingOddItem(
  market: string,
  selection: string,
  openOdds: number | null,
  currentOdds: number | null,
  movementTimeLabel: string | null = null,
  sharpProvider: string | null = null
): DroppingOddItem {
  const impliedOpenPct = openOdds && openOdds > 1 ? round2((1 / openOdds) * 100) : null;
  const impliedCurrentPct = currentOdds && currentOdds > 1 ? round2((1 / currentOdds) * 100) : null;
  if (openOdds && currentOdds && openOdds > 1 && currentOdds > 1) {
    const changePct = round2(((currentOdds - openOdds) / openOdds) * 100);
    const direction: DroppingOddItem['direction'] =
      changePct <= -3 ? 'drop' : changePct >= 3 ? 'rise' : 'stable';
    const isSharpMove = Math.abs(changePct) >= 5 && Boolean(sharpProvider);
    const signalLabel =
      changePct <= -8
        ? 'Sert Düşüş (Yoğun Hacim / Keskin Para)'
        : changePct <= -3
        ? 'Oran Düşüyor'
        : changePct >= 8
        ? 'Sert Yükseliş'
        : changePct >= 3
        ? 'Oran Yükseliyor'
        : 'Dengeli / Sabit';
    return {
      market,
      selection,
      openOdds,
      currentOdds,
      impliedOpenPct,
      impliedCurrentPct,
      changePct,
      direction,
      signalLabel,
      movementTimeLabel: movementTimeLabel || (Math.abs(changePct) >= 3 ? 'Açılış → Güncel' : null),
      isSharpMove,
      sharpProvider,
    };
  }
  return {
    market,
    selection,
    openOdds,
    currentOdds,
    impliedOpenPct,
    impliedCurrentPct,
    changePct: null,
    direction: 'stable',
    signalLabel: currentOdds ? 'Tek Anlık Oran' : 'Veri Yok',
    movementTimeLabel: null,
    isSharpMove: false,
    sharpProvider,
  };
}

function buildDroppingOddsAnalysis(
  coreOdds: any,
  summary: any,
  homeName: string,
  awayName: string,
  fallbackOdds?: { oddsOver15?: number | null; oddsOver25?: number | null; favoriteOdds?: number | null },
  eventId?: string,
  iddaaQuote?: IddaaMarketQuote | null
): DroppingOddsAnalysis {
  const coreItems: any[] = Array.isArray(coreOdds?.items) ? coreOdds.items : [];
  const pickItems: any[] = Array.isArray(summary?.pickcenter)
    ? summary.pickcenter
    : Array.isArray(summary?.odds)
    ? summary.odds
    : [];

  const allRawProviders = [...coreItems, ...pickItems];
  const seenProviders = new Set<string>();
  const providerComparisons: NonNullable<DroppingOddsAnalysis['providerComparisons']> = [];

  if (
    iddaaQuote &&
    (iddaaQuote.homeOdd || iddaaQuote.drawOdd || iddaaQuote.awayOdd || iddaaQuote.over25Odd)
  ) {
    seenProviders.add('iddaa (resmi)');
    providerComparisons.push({
      provider: 'İddaa (Resmi)',
      isSharp: false,
      homeOdd: iddaaQuote.homeOdd,
      drawOdd: iddaaQuote.drawOdd,
      awayOdd: iddaaQuote.awayOdd,
      ouLine: iddaaQuote.over25Odd ? 2.5 : iddaaQuote.over35Odd ? 3.5 : iddaaQuote.over15Odd ? 1.5 : null,
      overOdd: iddaaQuote.over25Odd ?? iddaaQuote.over35Odd ?? iddaaQuote.over15Odd ?? null,
    });
  }

  for (const raw of allRawProviders) {
    const pName = String(raw?.provider?.name || '').trim();
    if (!pName || seenProviders.has(pName.toLowerCase())) continue;
    seenProviders.add(pName.toLowerCase());
    const h =
      readOddDecimal(raw?.homeTeamOdds?.current?.moneyLine) ??
      readOddDecimal(raw?.homeTeamOdds?.close?.moneyLine) ??
      parseMoneylineToDecimal(raw?.homeTeamOdds?.moneyLine) ??
      readOddDecimal(raw?.homeTeamOdds?.open?.moneyLine) ??
      null;
    const d =
      readOddDecimal(raw?.current?.draw) ??
      readOddDecimal(raw?.close?.draw) ??
      parseMoneylineToDecimal(raw?.drawOdds?.moneyLine) ??
      readOddDecimal(raw?.open?.draw) ??
      null;
    const a =
      readOddDecimal(raw?.awayTeamOdds?.current?.moneyLine) ??
      readOddDecimal(raw?.awayTeamOdds?.close?.moneyLine) ??
      parseMoneylineToDecimal(raw?.awayTeamOdds?.moneyLine) ??
      readOddDecimal(raw?.awayTeamOdds?.open?.moneyLine) ??
      null;
    const o =
      readOddDecimal(raw?.current?.over) ??
      readOddDecimal(raw?.close?.over) ??
      parseMoneylineToDecimal(raw?.overOdds) ??
      readOddDecimal(raw?.open?.over) ??
      null;
    if (h !== null || d !== null || a !== null || o !== null) {
      providerComparisons.push({
        provider: pName,
        isSharp: isSharpProviderName(pName),
        homeOdd: h,
        drawOdd: d,
        awayOdd: a,
        ouLine: typeof raw?.overUnder === 'number' && raw.overUnder > 0 ? raw.overUnder : null,
        overOdd: o,
      });
    }
  }

  const preCore =
    coreItems.find((i) => !/live/i.test(String(i?.provider?.name || '')) && isSharpProviderName(String(i?.provider?.name || ''))) ||
    coreItems.find((i) => !/live/i.test(String(i?.provider?.name || ''))) ||
    coreItems[0] ||
    null;
  const pickItem = pickItems[0] || null;
  const src = preCore || pickItem;

  if (!src && !iddaaQuote) {
    return {
      providerName: fallbackOdds?.oddsOver25 ? 'Bülten / Tahmini Oran' : 'Büro Verisi Bekleniyor',
      hasMovement: false,
      sharpMarketBadge: null,
      providerComparisons: [],
      items: [],
      summaryNote: 'Bu karşılaşma için açılış/kapanış büro oranı akışı henüz yayınlanmadı.',
    };
  }

  if (!src && iddaaQuote) {
    const iddaaItems: DroppingOddItem[] = [
      buildDroppingOddItem('Maç Sonucu', `MS 1 (${homeName})`, iddaaQuote.homeOdd, iddaaQuote.homeOdd, null, null),
      buildDroppingOddItem('Maç Sonucu', 'Beraberlik (X)', iddaaQuote.drawOdd, iddaaQuote.drawOdd, null, null),
      buildDroppingOddItem('Maç Sonucu', `MS 2 (${awayName})`, iddaaQuote.awayOdd, iddaaQuote.awayOdd, null, null),
      ...(iddaaQuote.over15Odd
        ? [buildDroppingOddItem('Toplam Gol', '1.5 Üst', iddaaQuote.over15Odd, iddaaQuote.over15Odd, null, null)]
        : []),
      ...(iddaaQuote.over25Odd
        ? [buildDroppingOddItem('Toplam Gol', '2.5 Üst', iddaaQuote.over25Odd, iddaaQuote.over25Odd, null, null)]
        : []),
      ...(iddaaQuote.under25Odd
        ? [buildDroppingOddItem('Toplam Gol', '2.5 Alt', iddaaQuote.under25Odd, iddaaQuote.under25Odd, null, null)]
        : []),
      ...(iddaaQuote.bttsYesOdd
        ? [buildDroppingOddItem('Karşılıklı Gol', 'KG Var', iddaaQuote.bttsYesOdd, iddaaQuote.bttsYesOdd, null, null)]
        : []),
    ].filter((x) => x.currentOdds !== null);

    return {
      providerName: 'İddaa (Resmi Bülten)',
      hasMovement: false,
      sharpMarketBadge: null,
      providerComparisons,
      items: iddaaItems,
      summaryNote: 'Resmi İddaa güncel oranları yüklendi; açılış kayması için seans içi değişimler takip ediliyor.',
    };
  }

  const providerName = iddaaQuote
    ? `İddaa + ${String(src.provider?.name || 'Uluslararası Büro')}`
    : String(src.provider?.name || 'Uluslararası Büro');
  const sharpProvider = isSharpProviderName(String(src.provider?.name || ''))
    ? String(src.provider?.name)
    : providerComparisons.find((p) => p.isSharp)?.provider ?? null;
  const ouLine = Number(src.overUnder) || 2.5;

  const openHomeRaw =
    readOddDecimal(src.homeTeamOdds?.open?.moneyLine) ??
    parseMoneylineToDecimal(src.homeTeamOdds?.moneyLine) ??
    null;
  const currHome =
    readOddDecimal(src.homeTeamOdds?.close?.moneyLine) ??
    readOddDecimal(src.homeTeamOdds?.current?.moneyLine) ??
    parseMoneylineToDecimal(src.homeTeamOdds?.moneyLine) ??
    openHomeRaw;

  const openDrawRaw =
    readOddDecimal(src.open?.draw) ?? parseMoneylineToDecimal(src.drawOdds?.moneyLine) ?? null;
  const currDraw =
    readOddDecimal(src.close?.draw) ??
    readOddDecimal(src.current?.draw) ??
    parseMoneylineToDecimal(src.drawOdds?.moneyLine) ??
    openDrawRaw;

  const openAwayRaw =
    readOddDecimal(src.awayTeamOdds?.open?.moneyLine) ??
    parseMoneylineToDecimal(src.awayTeamOdds?.moneyLine) ??
    null;
  const currAway =
    readOddDecimal(src.awayTeamOdds?.close?.moneyLine) ??
    readOddDecimal(src.awayTeamOdds?.current?.moneyLine) ??
    parseMoneylineToDecimal(src.awayTeamOdds?.moneyLine) ??
    openAwayRaw;

  const openOverRaw =
    readOddDecimal(src.open?.over) ??
    parseMoneylineToDecimal(src.overOdds) ??
    fallbackOdds?.oddsOver25 ??
    null;
  const currOver =
    readOddDecimal(src.close?.over) ??
    readOddDecimal(src.current?.over) ??
    parseMoneylineToDecimal(src.overOdds) ??
    openOverRaw;

  const openUnder = readOddDecimal(src.open?.under) ?? parseMoneylineToDecimal(src.underOdds) ?? null;
  const currUnder =
    readOddDecimal(src.close?.under) ??
    readOddDecimal(src.current?.under) ??
    parseMoneylineToDecimal(src.underOdds) ??
    openUnder;

  // Track intra-session movement timestamps so user sees when odds actually moved
  const logKey = eventId || `${normalizeText(homeName)}-${normalizeText(awayName)}`;
  const prevLog = oddsMovementLog.get(logKey);
  const nowStr = formatClockHhMm();
  let homeTimeLabel: string | null = null;
  let drawTimeLabel: string | null = null;
  let awayTimeLabel: string | null = null;
  let overTimeLabel: string | null = null;

  if (!prevLog) {
    oddsMovementLog.set(logKey, {
      home: currHome,
      draw: currDraw,
      away: currAway,
      over: currOver,
      firstSeenAt: nowStr,
      lastChangedAt: null,
      prevHome: openHomeRaw ?? currHome,
      prevDraw: openDrawRaw ?? currDraw,
      prevAway: openAwayRaw ?? currAway,
      prevOver: openOverRaw ?? currOver,
    });
  } else {
    const changed =
      prevLog.home !== currHome ||
      prevLog.draw !== currDraw ||
      prevLog.away !== currAway ||
      prevLog.over !== currOver;
    if (changed) {
      prevLog.lastChangedAt = nowStr;
      if (prevLog.home !== currHome) prevLog.prevHome = prevLog.home;
      if (prevLog.draw !== currDraw) prevLog.prevDraw = prevLog.draw;
      if (prevLog.away !== currAway) prevLog.prevAway = prevLog.away;
      if (prevLog.over !== currOver) prevLog.prevOver = prevLog.over;
      prevLog.home = currHome;
      prevLog.draw = currDraw;
      prevLog.away = currAway;
      prevLog.over = currOver;
    }
    if (prevLog.lastChangedAt) {
      homeTimeLabel = `Son kayma: ${prevLog.lastChangedAt}`;
      drawTimeLabel = `Son kayma: ${prevLog.lastChangedAt}`;
      awayTimeLabel = `Son kayma: ${prevLog.lastChangedAt}`;
      overTimeLabel = `Son kayma: ${prevLog.lastChangedAt}`;
    }
  }

  const openHome = openHomeRaw ?? prevLog?.prevHome ?? null;
  const openDraw = openDrawRaw ?? prevLog?.prevDraw ?? null;
  const openAway = openAwayRaw ?? prevLog?.prevAway ?? null;
  const openOver = openOverRaw ?? prevLog?.prevOver ?? null;

  const items: DroppingOddItem[] = [
    buildDroppingOddItem('Maç Sonucu', `MS 1 (${homeName})`, openHome, currHome, homeTimeLabel, sharpProvider),
    buildDroppingOddItem('Maç Sonucu', 'Beraberlik (X)', openDraw, currDraw, drawTimeLabel, sharpProvider),
    buildDroppingOddItem('Maç Sonucu', `MS 2 (${awayName})`, openAway, currAway, awayTimeLabel, sharpProvider),
    buildDroppingOddItem('Toplam Gol', `${ouLine} Üst`, openOver, currOver, overTimeLabel, sharpProvider),
    buildDroppingOddItem('Toplam Gol', `${ouLine} Alt`, openUnder, currUnder, null, sharpProvider),
  ].filter((x) => x.openOdds !== null || x.currentOdds !== null);

  const drops = items.filter((i) => i.direction === 'drop').sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0));
  const rises = items.filter((i) => i.direction === 'rise').sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0));
  const hasMovement = drops.length > 0 || rises.length > 0;
  const sharpMoveItem = items.find((i) => i.isSharpMove);

  let sharpMarketBadge: string | null = null;
  if (sharpMoveItem) {
    sharpMarketBadge = `Keskin Piyasa (${sharpMoveItem.sharpProvider || providerName}): ${sharpMoveItem.selection} %${Math.abs(sharpMoveItem.changePct ?? 0).toFixed(1)} ${sharpMoveItem.direction === 'drop' ? 'düştü' : 'yükseldi'}`;
  } else if (providerComparisons.length >= 2) {
    const hOdds = providerComparisons.map((p) => p.homeOdd).filter((v): v is number => v !== null);
    if (hOdds.length >= 2 && Math.max(...hOdds) - Math.min(...hOdds) >= 0.15) {
      sharpMarketBadge = `Bürolar Arası Makas (${providerComparisons.length} büro): MS 1 ${Math.min(...hOdds).toFixed(2)} – ${Math.max(...hOdds).toFixed(2)}`;
    }
  }

  let summaryNote = 'Açılış ve güncel oranlar arasında belirgin bir sert kayma yok.';
  if (drops.length > 0 && rises.length > 0) {
    summaryNote = `${drops[0].selection} oranı %${Math.abs(drops[0].changePct ?? 0).toFixed(1)} düşerken (${drops[0].openOdds} → ${drops[0].currentOdds}), ${rises[0].selection} %${(rises[0].changePct ?? 0).toFixed(1)} yükseldi.`;
  } else if (drops.length > 0) {
    summaryNote = `Piyasa baskısı ${drops[0].selection} tarafında: oran %${Math.abs(drops[0].changePct ?? 0).toFixed(1)} düştü (${drops[0].openOdds} → ${drops[0].currentOdds}).`;
  } else if (rises.length > 0) {
    summaryNote = `${rises[0].selection} oranı açılışa göre %${(rises[0].changePct ?? 0).toFixed(1)} yükseldi (${rises[0].openOdds} → ${rises[0].currentOdds}).`;
  }

  return {
    providerName,
    hasMovement,
    sharpMarketBadge,
    providerComparisons,
    items,
    summaryNote,
  };
}

// =========================================================================
// 2. Free Historical Odds Archive & Referee Stats (football-data.co.uk)
// =========================================================================
interface ArchiveCsvRow {
  season: string;
  leagueCode: string;
  date: string;
  homeTeam: string;
  awayTeam: string;
  fthg: number;
  ftag: number;
  ftr: 'H' | 'D' | 'A';
  htr?: 'H' | 'D' | 'A';
  hc: number | null;
  ac: number | null;
  referee: string;
  hy: number;
  ay: number;
  hr: number;
  ar: number;
  openHome: number | null;
  openDraw: number | null;
  openAway: number | null;
}

interface LeagueArchiveBundle {
  rows: ArchiveCsvRow[];
  seasons: string[];
  referees: Map<string, { name: string; matches: number; yellowSum: number; redSum: number }>;
}

const ESPN_TO_FD: Record<string, { code: string; name: string }> = {
  'eng.1': { code: 'E0', name: 'İngiltere Premier Lig' },
  'eng.2': { code: 'E1', name: 'İngiltere Championship' },
  'ger.1': { code: 'D1', name: 'Almanya Bundesliga' },
  'ger.2': { code: 'D2', name: 'Almanya 2. Bundesliga' },
  'esp.1': { code: 'SP1', name: 'İspanya La Liga' },
  'esp.2': { code: 'SP2', name: 'İspanya La Liga 2' },
  'ita.1': { code: 'I1', name: 'İtalya Serie A' },
  'ita.2': { code: 'I2', name: 'İtalya Serie B' },
  'fra.1': { code: 'F1', name: 'Fransa Ligue 1' },
  'fra.2': { code: 'F2', name: 'Fransa Ligue 2' },
  'ned.1': { code: 'N1', name: 'Hollanda Eredivisie' },
  'por.1': { code: 'P1', name: 'Portekiz Liga Portugal' },
  'tur.1': { code: 'T1', name: 'Türkiye Süper Lig' },
  'bel.1': { code: 'B1', name: 'Belçika Pro League' },
  'sco.1': { code: 'SC0', name: 'İskoçya Premiership' },
  'gre.1': { code: 'G1', name: 'Yunanistan Süper Lig' },
};

function resolveFdLeagueCodes(leagueSlug: string, leagueName: string): { codes: string[]; label: string } {
  const slugLower = (leagueSlug || '').toLowerCase();
  if (ESPN_TO_FD[slugLower]) {
    return { codes: [ESPN_TO_FD[slugLower].code], label: `${ESPN_TO_FD[slugLower].name} Arşivi` };
  }
  const ln = normalizeText(leagueName || '');
  if (ln.includes('super lig') || ln.includes('turk')) return { codes: ['T1'], label: 'Türkiye Süper Lig Arşivi' };
  if (ln.includes('premier')) return { codes: ['E0'], label: 'İngiltere Premier Lig Arşivi' };
  if (ln.includes('championship')) return { codes: ['E1'], label: 'İngiltere Championship Arşivi' };
  if (ln.includes('bundesliga')) return { codes: ['D1'], label: 'Almanya Bundesliga Arşivi' };
  if (ln.includes('la liga') || ln.includes('primera')) return { codes: ['SP1'], label: 'İspanya La Liga Arşivi' };
  if (ln.includes('serie a')) return { codes: ['I1'], label: 'İtalya Serie A Arşivi' };
  if (ln.includes('ligue 1')) return { codes: ['F1'], label: 'Fransa Ligue 1 Arşivi' };
  if (ln.includes('eredivisie')) return { codes: ['N1'], label: 'Hollanda Eredivisie Arşivi' };
  if (ln.includes('portugal')) return { codes: ['P1'], label: 'Portekiz Liga Portugal Arşivi' };
  return { codes: ['E0', 'D1', 'SP1', 'I1'], label: 'Avrupa Top-4 Ligler Benzer Oran Arşivi' };
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

async function fetchFdArchiveCodeCached(code: string): Promise<LeagueArchiveBundle> {
  const cacheKey = `fdArchive:${code}`;
  const cached = analyticsCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 6 * 3600 * 1000) return cached.data;

  const seasonsToTry = ['2526', '2425', '2324', '2223'];
  const results = await Promise.allSettled(
    seasonsToTry.map(async (season) => ({
      season,
      text: await fetchTextSafe(`https://www.football-data.co.uk/mmz4281/${season}/${code}.csv`, 9000),
    }))
  );

  const rows: ArchiveCsvRow[] = [];
  const seasons: string[] = [];
  const referees = new Map<string, { name: string; matches: number; yellowSum: number; redSum: number }>();

  const toNum = (v: string | undefined): number | null => {
    const n = parseFloat(String(v || ''));
    return Number.isFinite(n) && n > 1 ? round2(n) : null;
  };
  const toInt = (v: string | undefined): number => {
    const n = parseInt(String(v || ''), 10);
    return Number.isFinite(n) ? n : 0;
  };

  for (const res of results) {
    if (res.status !== 'fulfilled' || !res.value.text) continue;
    const { season, text } = res.value;
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) continue;

    const headers = parseCsvLine(lines[0]).map((h) => h.trim());
    const idx = (names: string[]) => {
      for (const n of names) {
        const i = headers.indexOf(n);
        if (i >= 0) return i;
      }
      return -1;
    };

    const iDate = idx(['Date']);
    const iHome = idx(['HomeTeam']);
    const iAway = idx(['AwayTeam']);
    const iFthg = idx(['FTHG']);
    const iFtag = idx(['FTAG']);
    const iFtr = idx(['FTR']);
    const iHtr = idx(['HTR']);
    const iHc = idx(['HC']);
    const iAc = idx(['AC']);
    const iRef = idx(['Referee']);
    const iHy = idx(['HY']);
    const iAy = idx(['AY']);
    const iHr = idx(['HR']);
    const iAr = idx(['AR']);
    const iOh = idx(['B365H', 'AvgH', 'PSH', 'WHH']);
    const iOd = idx(['B365D', 'AvgD', 'PSD', 'WHD']);
    const iOa = idx(['B365A', 'AvgA', 'PSA', 'WHA']);

    if (iHome < 0 || iAway < 0 || iFthg < 0 || iFtag < 0 || iFtr < 0) continue;
    seasons.push(`${season.slice(0, 2)}/${season.slice(2)}`);

    for (let r = 1; r < lines.length; r++) {
      const cols = parseCsvLine(lines[r]);
      const homeTeam = cols[iHome];
      const awayTeam = cols[iAway];
      const ftrRaw = cols[iFtr];
      if (!homeTeam || !awayTeam || (ftrRaw !== 'H' && ftrRaw !== 'D' && ftrRaw !== 'A')) continue;

      const fthg = toInt(cols[iFthg]);
      const ftag = toInt(cols[iFtag]);
      const htrRaw = iHtr >= 0 ? cols[iHtr] : '';
      const htr: 'H' | 'D' | 'A' | undefined =
        htrRaw === 'H' || htrRaw === 'D' || htrRaw === 'A' ? htrRaw : undefined;
      const hcParsed = iHc >= 0 && cols[iHc] !== undefined && cols[iHc] !== '' ? parseInt(cols[iHc], 10) : NaN;
      const acParsed = iAc >= 0 && cols[iAc] !== undefined && cols[iAc] !== '' ? parseInt(cols[iAc], 10) : NaN;
      const hc = Number.isFinite(hcParsed) ? hcParsed : null;
      const ac = Number.isFinite(acParsed) ? acParsed : null;
      const referee = iRef >= 0 ? cols[iRef] || '' : '';
      const hy = iHy >= 0 ? toInt(cols[iHy]) : 0;
      const ay = iAy >= 0 ? toInt(cols[iAy]) : 0;
      const hr = iHr >= 0 ? toInt(cols[iHr]) : 0;
      const ar = iAr >= 0 ? toInt(cols[iAr]) : 0;

      if (referee && (iHy >= 0 || iAy >= 0)) {
        const refKey = normalizeText(referee);
        const cur = referees.get(refKey) || { name: referee, matches: 0, yellowSum: 0, redSum: 0 };
        cur.matches++;
        cur.yellowSum += hy + ay;
        cur.redSum += hr + ar;
        referees.set(refKey, cur);
      }

      const openHome = iOh >= 0 ? toNum(cols[iOh]) : null;
      const openDraw = iOd >= 0 ? toNum(cols[iOd]) : null;
      const openAway = iOa >= 0 ? toNum(cols[iOa]) : null;
      if (!openHome || !openAway) continue;

      rows.push({
        season,
        leagueCode: code,
        date: iDate >= 0 ? cols[iDate] || '' : '',
        homeTeam,
        awayTeam,
        fthg,
        ftag,
        ftr: ftrRaw,
        htr,
        hc,
        ac,
        referee,
        hy,
        ay,
        hr,
        ar,
        openHome,
        openDraw,
        openAway,
      });
    }
  }

  const bundle: LeagueArchiveBundle = { rows, seasons, referees };
  analyticsCache.set(cacheKey, { data: bundle, ts: Date.now() });
  return bundle;
}

interface ArchiveExtraStats {
  htFtSampleCount: number;
  htFtProbs: Record<string, number>;
  avgMatchedCorners: number | null;
  leagueAvgCorners: number | null;
}

async function matchHistoricalOddsArchive(
  leagueSlug: string,
  leagueName: string,
  targetOpenHome: number | null,
  targetOpenDraw: number | null,
  targetOpenAway: number | null
): Promise<{
  result: OddsArchiveMatchResult;
  refereeMap: Map<string, { name: string; matches: number; yellowSum: number; redSum: number }>;
  leagueCardAvg: { matches: number; avgYellow: number | null; avgRed: number | null };
  extraStats: ArchiveExtraStats;
}> {
  const { codes, label } = resolveFdLeagueCodes(leagueSlug, leagueName);
  const bundles = await Promise.all(codes.map((c) => fetchFdArchiveCodeCached(c)));

  const allRows: ArchiveCsvRow[] = [];
  const seasonsSet = new Set<string>();
  const refereeMap = new Map<string, { name: string; matches: number; yellowSum: number; redSum: number }>();

  for (const b of bundles) {
    allRows.push(...b.rows);
    for (const s of b.seasons) seasonsSet.add(s);
    for (const [k, v] of b.referees.entries()) {
      const cur = refereeMap.get(k) || { name: v.name, matches: 0, yellowSum: 0, redSum: 0 };
      cur.matches += v.matches;
      cur.yellowSum += v.yellowSum;
      cur.redSum += v.redSum;
      refereeMap.set(k, cur);
    }
  }

  let cardMatches = 0;
  let cardYellowSum = 0;
  let cardRedSum = 0;
  let leagueCornerMatches = 0;
  let leagueCornerSum = 0;
  for (const r of allRows) {
    if (r.hy + r.ay + r.hr + r.ar > 0 || codes.length === 1) {
      cardMatches++;
      cardYellowSum += r.hy + r.ay;
      cardRedSum += r.hr + r.ar;
    }
    if (r.hc !== null && r.ac !== null && r.hc + r.ac > 0) {
      leagueCornerMatches++;
      leagueCornerSum += r.hc + r.ac;
    }
  }
  const leagueCardAvg = {
    matches: cardMatches,
    avgYellow: cardMatches >= 10 && cardYellowSum > 0 ? round2(cardYellowSum / cardMatches) : null,
    avgRed: cardMatches >= 10 && cardYellowSum > 0 ? round2(cardRedSum / cardMatches) : null,
  };
  const leagueAvgCorners =
    leagueCornerMatches >= 15 ? round2(leagueCornerSum / leagueCornerMatches) : null;

  const emptyExtra: ArchiveExtraStats = {
    htFtSampleCount: 0,
    htFtProbs: {},
    avgMatchedCorners: null,
    leagueAvgCorners,
  };

  const seasonsCovered = Array.from(seasonsSet);
  if (allRows.length === 0 || !targetOpenHome || !targetOpenAway) {
    return {
      refereeMap,
      leagueCardAvg,
      extraStats: emptyExtra,
      result: {
        archiveSource: label,
        seasonsCovered,
        matchedCount: 0,
        targetOpenHome,
        targetOpenDraw,
        targetOpenAway,
        tolerancePct: 12,
        homeWinPct: 0,
        drawPct: 0,
        awayWinPct: 0,
        over15Pct: 0,
        over25Pct: 0,
        bttsPct: 0,
        sampleMatches: [],
        note: 'Açılış 1X2 oranları bulunamadığı için arşiv eşleştirmesi sınırlı kaldı.',
      },
    };
  }

  let tolerancePct = 12;
  let matched: Array<{ row: ArchiveCsvRow; dist: number }> = [];

  for (const tol of [0.12, 0.2, 0.28]) {
    tolerancePct = Math.round(tol * 100);
    const list: Array<{ row: ArchiveCsvRow; dist: number }> = [];
    for (const row of allRows) {
      if (!row.openHome || !row.openAway) continue;
      const dh = Math.abs(row.openHome - targetOpenHome) / targetOpenHome;
      const da = Math.abs(row.openAway - targetOpenAway) / targetOpenAway;
      const dd =
        targetOpenDraw && row.openDraw
          ? Math.abs(row.openDraw - targetOpenDraw) / targetOpenDraw
          : 0;
      if (dh <= tol && da <= tol && dd <= tol + 0.04) {
        list.push({ row, dist: dh + da + dd });
      }
    }
    matched = list;
    if (matched.length >= 18) break;
  }

  matched.sort((a, b) => a.dist - b.dist);
  const count = matched.length;
  if (count === 0) {
    return {
      refereeMap,
      leagueCardAvg,
      extraStats: emptyExtra,
      result: {
        archiveSource: label,
        seasonsCovered,
        matchedCount: 0,
        targetOpenHome,
        targetOpenDraw,
        targetOpenAway,
        tolerancePct,
        homeWinPct: 0,
        drawPct: 0,
        awayWinPct: 0,
        over15Pct: 0,
        over25Pct: 0,
        bttsPct: 0,
        sampleMatches: [],
        note: `${allRows.length} arşiv maçı tarandı ancak ±%${tolerancePct} oran bandında yeterli eşleşme bulunamadı.`,
      },
    };
  }

  let hWins = 0;
  let draws = 0;
  let aWins = 0;
  let over15 = 0;
  let over25 = 0;
  let btts = 0;
  let htFtCount = 0;
  const htFtRawCounts: Record<string, number> = {};
  let matchedCornerCount = 0;
  let matchedCornerSum = 0;

  for (const { row } of matched) {
    if (row.ftr === 'H') hWins++;
    else if (row.ftr === 'D') draws++;
    else aWins++;
    const tot = row.fthg + row.ftag;
    if (tot >= 2) over15++;
    if (tot >= 3) over25++;
    if (row.fthg > 0 && row.ftag > 0) btts++;

    if (row.htr) {
      htFtCount++;
      const codeMap = { H: '1', D: 'X', A: '2' } as const;
      const key = `${codeMap[row.htr]}/${codeMap[row.ftr]}`;
      htFtRawCounts[key] = (htFtRawCounts[key] || 0) + 1;
    }
    if (row.hc !== null && row.ac !== null && row.hc + row.ac > 0) {
      matchedCornerCount++;
      matchedCornerSum += row.hc + row.ac;
    }
  }

  const htFtProbs: Record<string, number> = {};
  if (htFtCount > 0) {
    for (const [k, v] of Object.entries(htFtRawCounts)) {
      htFtProbs[k] = v / htFtCount;
    }
  }

  const sampleMatches: HistoricalMatchedGame[] = matched.slice(0, 6).map(({ row }) => ({
    date: row.date,
    leagueCode: row.leagueCode,
    homeTeam: row.homeTeam,
    awayTeam: row.awayTeam,
    score: `${row.fthg}-${row.ftag}`,
    result: row.ftr,
    openHome: row.openHome,
    openDraw: row.openDraw,
    openAway: row.openAway,
  }));

  const homeWinPct = Math.round((hWins / count) * 100);
  const drawPct = Math.round((draws / count) * 100);
  const awayWinPct = Math.max(0, 100 - homeWinPct - drawPct);
  const over15Pct = Math.round((over15 / count) * 100);
  const over25Pct = Math.round((over25 / count) * 100);
  const bttsPct = Math.round((btts / count) * 100);

  return {
    refereeMap,
    leagueCardAvg,
    extraStats: {
      htFtSampleCount: htFtCount,
      htFtProbs,
      avgMatchedCorners:
        matchedCornerCount >= 10 ? round2(matchedCornerSum / matchedCornerCount) : null,
      leagueAvgCorners,
    },
    result: {
      archiveSource: label,
      seasonsCovered,
      matchedCount: count,
      targetOpenHome,
      targetOpenDraw,
      targetOpenAway,
      tolerancePct,
      homeWinPct,
      drawPct,
      awayWinPct,
      over15Pct,
      over25Pct,
      bttsPct,
      sampleMatches,
      note: `${seasonsCovered.join(', ')} sezonlarında aynı açılış bandından (±%${tolerancePct}) ${count} benzer maç tarandı: %${homeWinPct} MS1 · %${drawPct} X · %${awayWinPct} MS2 · %${over25Pct} 2.5 Üst.`,
    },
  };
}

// =========================================================================
// 3. Contextual & Squad Filters (Impact Weight, Fatigue, Motivation, Referee)
// =========================================================================
export async function fetchTeamRosterCached(teamId: string, leagueSlug: string): Promise<any | null> {
  if (!teamId) return null;
  const key = `roster:${teamId}:${leagueSlug || 'all'}`;
  const cached = analyticsCache.get(key);
  if (cached && Date.now() - cached.ts < 900000) return cached.data;

  let slug = leagueSlug && leagueSlug !== 'all' ? leagueSlug : '';
  if (!slug) {
    // Resolve real league slug from ESPN team profile when scoreboard passed 'all'
    const teamInfo = await fetchJsonSafe(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${encodeURIComponent(teamId)}`,
      6000
    );
    slug = String(teamInfo?.team?.defaultLeague?.slug || '');
  }

  let data = slug
    ? await fetchJsonSafe(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(slug)}/teams/${encodeURIComponent(teamId)}/roster`,
        8500
      )
    : null;

  if (!data?.athletes?.length) {
    data = await fetchJsonSafe(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${encodeURIComponent(teamId)}/roster`,
      8500
    );
  }
  if (data?.athletes?.length) analyticsCache.set(key, { data, ts: Date.now() });
  return data;
}

async function fetchTeamAllScheduleCached(teamId: string): Promise<any | null> {
  if (!teamId) return null;
  const key = `allsched:${teamId}`;
  const cached = analyticsCache.get(key);
  if (cached && Date.now() - cached.ts < 900000) return cached.data;

  const data = await fetchJsonSafe(
    `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${encodeURIComponent(teamId)}/schedule`,
    8500
  );
  if (data) analyticsCache.set(key, { data, ts: Date.now() });
  return data;
}

interface WebContextSupplement {
  refereeName?: string | null;
  refereeYellowAvg?: number | null;
  refereeRedAvg?: number | null;
  refereePenaltyAvg?: number | null;
  refereeNote?: string | null;
  homeAbsent?: Array<{ name: string; reason: string }>;
  awayAbsent?: Array<{ name: string; reason: string }>;
}

async function fetchWebContextSupplementCached(
  eventKey: string,
  homeTeam: string,
  awayTeam: string,
  leagueName: string,
  matchDate: string,
  needReferee: boolean,
  needInjuries: boolean,
  geminiClient: GoogleGenAI | null
): Promise<WebContextSupplement> {
  if (!geminiClient || (!needReferee && !needInjuries)) return {};
  const cacheKey = `webctx:${eventKey}`;
  const cached = analyticsCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 1800000) return cached.data;

  try {
    const prompt = `"${homeTeam} vs ${awayTeam}" (${leagueName}, tarih: ${matchDate}) futbol maçı için web aramasıyla şu güncel bilgileri bul:
1) Atanan orta hakem adı ve maç başı sarı kart / kırmızı kart / penaltı ortalamaları.
2) Maç öncesi kesin sakat veya kart cezalısı olan oyuncular (her iki takım ayrı).
Sadece geçerli JSON döndür:
{
  "refereeName": "Hakem Adı veya null",
  "refereeYellowAvg": 4.2,
  "refereeRedAvg": 0.22,
  "refereePenaltyAvg": 0.28,
  "refereeNote": "Kısa hakem profili",
  "homeAbsent": [{"name":"Oyuncu","reason":"Sakatlık/Cezalı"}],
  "awayAbsent": [{"name":"Oyuncu","reason":"Sakatlık/Cezalı"}]
}`;
    const res = await geminiClient.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: { tools: [{ googleSearch: {} }] },
    });
    const raw = (res.text || '').trim();
    const objMatch = raw.match(/\{[\s\S]*\}/);
    const parsed = objMatch ? JSON.parse(objMatch[0]) : {};
    analyticsCache.set(cacheKey, { data: parsed, ts: Date.now() });
    return parsed;
  } catch {
    return {};
  }
}

function buildTeamSquadImpact(
  teamName: string,
  teamId: string,
  rosterData: any,
  summary: any,
  matchPlayers: Array<{ name: string; starter: boolean; redCards: number }>,
  webAbsent: Array<{ name: string; reason: string }>,
  baselineXg: number | null
): TeamSquadImpact {
  const athletes: any[] = Array.isArray(rosterData?.athletes) ? rosterData.athletes : [];
  const playerStats = athletes.map((a) => {
    const offCat = a.statistics?.splits?.categories?.find((c: any) => c.name === 'offensive');
    const goals = Number(offCat?.stats?.find((s: any) => s.name === 'totalGoals')?.value || 0);
    const assists = Number(offCat?.stats?.find((s: any) => s.name === 'goalAssists')?.value || 0);
    return {
      name: String(a.displayName || a.fullName || a.shortName || ''),
      position: String(a.position?.abbreviation || a.position?.displayName || '-'),
      goals,
      assists,
      ga: goals + assists,
    };
  });

  const totalGA = Math.max(
    1,
    playerStats.reduce((sum, p) => sum + p.ga, 0)
  );
  const hasRealSeasonStats = playerStats.some((p) => p.ga > 0);

  // Collect absent names from ESPN summary.injuries + Web supplement + match red cards
  const absentMap = new Map<string, { name: string; reason: string; status: PlayerImpactItem['status'] }>();
  const injuriesArr = Array.isArray(summary?.injuries) ? summary.injuries : [];
  const teamInjuryGroup = injuriesArr.find(
    (g: any) =>
      String(g.team?.id || '') === teamId ||
      normalizeText(g.team?.displayName || '') === normalizeText(teamName)
  );
  if (teamInjuryGroup && Array.isArray(teamInjuryGroup.injuries)) {
    for (const inj of teamInjuryGroup.injuries) {
      const nm = inj.athlete?.displayName || inj.athlete?.shortName;
      if (nm) {
        absentMap.set(normalizeText(nm), {
          name: nm,
          reason: String(inj.status || inj.type?.description || 'Sakatlık / Şüpheli'),
          status: 'Sakat / Cezalı',
        });
      }
    }
  }
  for (const wa of webAbsent) {
    if (wa?.name) {
      const k = normalizeText(wa.name);
      if (!absentMap.has(k)) {
        absentMap.set(k, {
          name: wa.name,
          reason: wa.reason || 'Sakat / Cezalı',
          status: 'Sakat / Cezalı',
        });
      }
    }
  }
  for (const mp of matchPlayers) {
    if (mp.redCards > 0) {
      absentMap.set(normalizeText(mp.name), {
        name: mp.name,
        reason: 'Maç içi Kırmızı Kart',
        status: 'Sakat / Cezalı',
      });
    }
  }

  const lineupsPublished = matchPlayers.filter((p) => p.starter).length >= 11;
  const matchNamesSet = new Set(matchPlayers.map((p) => normalizeText(p.name)));
  const starterNamesSet = new Set(matchPlayers.filter((p) => p.starter).map((p) => normalizeText(p.name)));

  const sortedLeaders = [...playerStats].filter((p) => p.ga > 0).sort((a, b) => b.ga - a.ga);

  // If lineups are published and a top-5 G+A leader is missing completely from the matchday squad, flag them
  if (lineupsPublished) {
    for (const leader of sortedLeaders.slice(0, 5)) {
      const lk = normalizeText(leader.name);
      const inSquad = Array.from(matchNamesSet).some((mn) => mn.includes(lk) || lk.includes(mn));
      if (!inSquad && !absentMap.has(lk)) {
        absentMap.set(lk, {
          name: leader.name,
          reason: 'Maç kadrosunda yer almadı',
          status: 'Kadrodışı',
        });
      }
    }
  }

  const missingPlayers: PlayerImpactItem[] = [];
  let missingImpactPct = 0;

  for (const [absKey, info] of absentMap.entries()) {
    const matchedSeason = playerStats.find((p) => {
      const pk = normalizeText(p.name);
      return pk === absKey || pk.includes(absKey) || absKey.includes(pk);
    });
    const goals = matchedSeason?.goals ?? 0;
    const assists = matchedSeason?.assists ?? 0;
    const pct = hasRealSeasonStats ? Math.round(((goals + assists) / totalGA) * 100) : 0;
    missingImpactPct += pct;
    missingPlayers.push({
      name: matchedSeason?.name || info.name,
      position: matchedSeason?.position || '-',
      goals,
      assists,
      goalInvolvementPct: pct,
      status: info.status,
      reason: info.reason,
    });
  }

  missingPlayers.sort((a, b) => b.goalInvolvementPct - a.goalInvolvementPct);
  missingImpactPct = Math.min(100, missingImpactPct);

  const topContributors: PlayerImpactItem[] = sortedLeaders.slice(0, 4).map((p) => {
    const pk = normalizeText(p.name);
    const abs = Array.from(absentMap.entries()).find(([ak]) => ak.includes(pk) || pk.includes(ak))?.[1];
    let status: PlayerImpactItem['status'] = 'Sahada';
    if (abs) status = abs.status;
    else if (lineupsPublished) {
      const isStart = Array.from(starterNamesSet).some((sn) => sn.includes(pk) || pk.includes(sn));
      const inMatch = Array.from(matchNamesSet).some((mn) => mn.includes(pk) || pk.includes(mn));
      status = isStart ? 'Sahada' : inMatch ? 'Yedek' : 'Kadrodışı';
    }
    return {
      name: p.name,
      position: p.position,
      goals: p.goals,
      assists: p.assists,
      goalInvolvementPct: Math.round((p.ga / totalGA) * 100),
      status,
      reason: abs?.reason,
    };
  });

  const baseXg = baselineXg !== null && Number.isFinite(baselineXg) ? round2(baselineXg) : 1.35;
  const xgDropFactor = clamp(1 - (missingImpactPct / 100) * 0.45, 0.52, 1.0);
  const adjustedXgAfterAbsences = round2(clamp(baseXg * xgDropFactor, 0.35, 4.2));
  const xgDropDelta = round2(Math.max(0, baseXg - adjustedXgAfterAbsences));
  const topMissingNames = missingPlayers
    .filter((p) => p.goalInvolvementPct > 0 || missingPlayers.length <= 2)
    .slice(0, 2)
    .map((p) => p.name);

  const xgDropNarrative =
    missingPlayers.length > 0 && xgDropDelta >= 0.08
      ? `${topMissingNames.join(' & ')} olmadığında ${teamName}'ın maç başı gol beklentisi ${baseXg.toFixed(2)} xG'den ${adjustedXgAfterAbsences.toFixed(2)} xG'ye düşüyor (-%${Math.round((xgDropDelta / Math.max(0.1, baseXg)) * 100)} hücum kaybı).`
      : missingPlayers.length > 0
      ? `${missingPlayers.length} eksik var ancak ana gol yükü (${baseXg.toFixed(2)} xG) büyük ölçüde korunuyor.`
      : `${teamName}'da ana gol ayakları tam kadro — beklenen gol gücü (${baseXg.toFixed(2)} xG) düşmüyor.`;

  const impactSummary =
    missingPlayers.length === 0
      ? 'Önemli hücum gücü eksiği tespit edilmedi (%0 skor yükü kaybı).'
      : `${missingPlayers.length} eksik/cezalı oyuncu takımın sezonluk gol+asist üretiminin yaklaşık %${missingImpactPct}’ini oluşturuyor.`;

  return {
    teamName,
    totalTeamGoalContributions: hasRealSeasonStats ? totalGA : 0,
    missingImpactPct,
    baselineXg: baseXg,
    adjustedXgAfterAbsences,
    xgDropDelta,
    xgDropNarrative,
    missingPlayers,
    topContributors,
    impactSummary,
  };
}

function buildTeamFatigueInfo(
  teamName: string,
  teamId: string,
  isCurrentHome: boolean,
  matchDateIso: string,
  allScheduleData: any
): TeamFatigueInfo {
  const matchMs = matchDateIso ? new Date(matchDateIso).getTime() : Date.now();
  const events: any[] = Array.isArray(allScheduleData?.events) ? allScheduleData.events : [];

  const pastMatches = events
    .filter((ev) => {
      const evMs = ev.date ? new Date(ev.date).getTime() : 0;
      const completed = ev.competitions?.[0]?.status?.type?.completed;
      return completed && evMs > 0 && evMs < matchMs - 3600 * 1000;
    })
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  if (pastMatches.length === 0) {
    return {
      teamName,
      lastMatchDate: null,
      lastMatchLabel: null,
      restDays: null,
      playedEuropeanMidweek: false,
      consecutiveAwayCount: isCurrentHome ? 0 : 1,
      travelNote: isCurrentHome ? 'İç saha maçı' : 'Deplasman maçı',
      rotationRisk: 'Bilinmiyor',
      fatigueScore: 25,
      fatigueSummary: 'Son fikstür tarih aralığı verisi henüz alınamadı.',
    };
  }

  const lastEv = pastMatches[0];
  const lastMs = new Date(lastEv.date).getTime();
  const restDays = round2((matchMs - lastMs) / 86400000);
  const lastCompSlug = String(lastEv.season?.slug || lastEv.league?.slug || '').toLowerCase();
  const lastMatchLabel = `${lastEv.shortName || 'Önceki Maç'} (${lastEv.date.slice(0, 10)})`;

  const playedEuropeanMidweek = pastMatches.slice(0, 3).some((ev) => {
    const diffDays = (matchMs - new Date(ev.date).getTime()) / 86400000;
    const slug = String(ev.season?.slug || ev.league?.slug || ev.name || '').toLowerCase();
    return (
      diffDays <= 5.5 &&
      (slug.includes('uefa') ||
        slug.includes('champions') ||
        slug.includes('europa') ||
        slug.includes('conference') ||
        slug.includes('libertadores'))
    );
  });

  // Count consecutive away matches leading into this match
  let consecutiveAwayCount = isCurrentHome ? 0 : 1;
  if (!isCurrentHome) {
    for (const ev of pastMatches.slice(0, 4)) {
      const comps = ev.competitions?.[0]?.competitors || [];
      const self = comps.find((c: any) => String(c.team?.id || c.id || '') === teamId);
      if (self?.homeAway === 'away') consecutiveAwayCount++;
      else break;
    }
  } else {
    // Check if previous match was a long away trip
    const prevComps = lastEv.competitions?.[0]?.competitors || [];
    const prevSelf = prevComps.find((c: any) => String(c.team?.id || c.id || '') === teamId);
    if (prevSelf?.homeAway === 'away' && restDays <= 4) {
      consecutiveAwayCount = 0;
    }
  }

  const lastCountry = lastEv.competitions?.[0]?.venue?.address?.country || '';
  const travelNote = playedEuropeanMidweek
    ? `Avrupa kupası dönüşü (${lastCountry || 'uluslararası seyahat'}), ${restDays.toFixed(1)} gün dinlenme`
    : consecutiveAwayCount >= 2
    ? `Üst üste ${consecutiveAwayCount}. deplasman seyahati`
    : isCurrentHome
    ? 'İç saha konforu (seyahat yükü yok)'
    : 'Standart deplasman seyahati';

  let fatigueScore = 20;
  if (restDays <= 3.3) fatigueScore += 45;
  else if (restDays <= 4.3) fatigueScore += 25;
  else if (restDays >= 6.5) fatigueScore -= 10;
  if (playedEuropeanMidweek) fatigueScore += 25;
  if (consecutiveAwayCount >= 2) fatigueScore += 15;
  if (lastCompSlug.includes('cup')) fatigueScore += 10;
  fatigueScore = clamp(Math.round(fatigueScore), 5, 98);

  const rotationRisk: TeamFatigueInfo['rotationRisk'] =
    fatigueScore >= 65 ? 'Yüksek' : fatigueScore >= 40 ? 'Orta' : 'Düşük';

  const fatigueSummary =
    restDays <= 3.5 || playedEuropeanMidweek
      ? `${restDays.toFixed(1)} gün dinlenme${playedEuropeanMidweek ? ' + Avrupa kupası yorgunluğu' : ''}: rotasyon ihtimali ${rotationRisk.toLowerCase()}.`
      : `${restDays.toFixed(1)} gün tam dinlenme ile normal fikstür temposunda.`;

  return {
    teamName,
    lastMatchDate: lastEv.date.slice(0, 10),
    lastMatchLabel,
    restDays,
    playedEuropeanMidweek,
    consecutiveAwayCount,
    travelNote,
    rotationRisk,
    fatigueScore,
    fatigueSummary,
  };
}

function buildTeamMotivation(teamName: string, teamId: string, summary: any): TeamMotivationInfo {
  const groups = Array.isArray(summary?.standings?.groups) ? summary.standings.groups : [];
  const entries: any[] = [];
  for (const g of groups) {
    if (Array.isArray(g?.standings?.entries)) entries.push(...g.standings.entries);
  }
  if (entries.length === 0) {
    return {
      teamName,
      rank: null,
      totalTeams: null,
      points: null,
      goalDiff: null,
      zoneLabel: 'Puan Durumu Verisi Yok',
      motivationLevel: 'Orta',
      note: 'Lig puan durumu tablosu bu karşılaşma özetinde paylaşılmadı.',
    };
  }

  const getStatVal = (e: any, name: string): number | null => {
    const s = (e.stats || []).find((x: any) => x.name === name);
    return typeof s?.value === 'number' ? s.value : null;
  };

  const sorted = [...entries].sort((a, b) => {
    const ra = getStatVal(a, 'rank');
    const rb = getStatVal(b, 'rank');
    if (ra !== null && rb !== null) return ra - rb;
    return (getStatVal(b, 'points') ?? 0) - (getStatVal(a, 'points') ?? 0);
  });

  const totalTeams = sorted.length;
  const idx = sorted.findIndex(
    (e) => String(e.id || '') === teamId || normalizeText(String(e.team || '')) === normalizeText(teamName)
  );
  if (idx < 0) {
    return {
      teamName,
      rank: null,
      totalTeams,
      points: null,
      goalDiff: null,
      zoneLabel: 'Kupa / Turnuva',
      motivationLevel: 'Yüksek',
      note: 'Lig puan tablosu yerine eleme/turnuva formatı.',
    };
  }

  const selfEntry = sorted[idx];
  const rank = getStatVal(selfEntry, 'rank') ?? idx + 1;
  const points = getStatVal(selfEntry, 'points');
  const goalDiff = getStatVal(selfEntry, 'pointDifferential');

  const leaderPts = getStatVal(sorted[0], 'points') ?? points ?? 0;
  const top4Idx = Math.min(totalTeams - 1, 3);
  const top4Pts = getStatVal(sorted[top4Idx], 'points') ?? points ?? 0;
  const relIdx = Math.max(0, totalTeams - 3);
  const relPts = getStatVal(sorted[relIdx], 'points') ?? points ?? 0;

  let zoneLabel = 'Orta Sıra (Rahat)';
  let motivationLevel: TeamMotivationInfo['motivationLevel'] = 'Orta';
  let note = `${totalTeams} takımlı ligde ${rank}. sırada (${points ?? '-'} puan).`;

  if (rank <= 2 || (points !== null && leaderPts - points <= 5)) {
    zoneLabel = 'Şampiyonluk Yarışı';
    motivationLevel = 'Kritik';
    note = `${rank}. sırada, liderin ${Math.max(0, leaderPts - (points ?? 0))} puan gerisinde: mutlak galibiyet motivasyonu.`;
  } else if (rank >= totalTeams - 3 || (points !== null && points - relPts <= 4)) {
    zoneLabel = 'Küme Düşme Hattı';
    motivationLevel = 'Kritik';
    note = `${rank}. sırada, düşme hattıyla fark ${Math.max(0, (points ?? 0) - relPts)} puan: yüksek mücadele ve kart potansiyeli.`;
  } else if (rank <= 6 || (points !== null && Math.abs(points - top4Pts) <= 5)) {
    zoneLabel = 'Avrupa Kupaları Hattı';
    motivationLevel = 'Yüksek';
    note = `${rank}. sırada, ilk 4/Avrupa potası yarışında puan kaybına tahammülü düşük.`;
  }

  return {
    teamName,
    rank,
    totalTeams,
    points,
    goalDiff,
    zoneLabel,
    motivationLevel,
    note,
  };
}

function buildRefereeProfile(
  summary: any,
  webSup: WebContextSupplement,
  refereeMap: Map<string, { name: string; matches: number; yellowSum: number; redSum: number }>,
  leagueCardAvg?: { matches: number; avgYellow: number | null; avgRed: number | null },
  leagueName?: string,
  isLiveOrPlayed?: boolean
): RefereeProfile {
  const officials = Array.isArray(summary?.gameInfo?.officials)
    ? summary.gameInfo.officials
    : Array.isArray(summary?.header?.competitions?.[0]?.officials)
    ? summary.header.competitions[0].officials
    : [];
  const espnRef = officials[0]?.fullName || officials[0]?.displayName || null;
  const refName = espnRef || webSup.refereeName || null;

  if (!refName) {
    if (leagueCardAvg?.avgYellow !== null && leagueCardAvg?.avgYellow !== undefined) {
      const avgY = leagueCardAvg.avgYellow;
      const tone =
        avgY >= 4.4
          ? `Yüksek kart ligi (${avgY} sarı/maç) — ESPN hakem adını yayınlamadığı için lig arşivi (${leagueCardAvg.matches} maç) gösteriliyor.`
          : avgY >= 3.4
          ? `Orta kart ligi (${avgY} sarı/maç) — ESPN hakem adını yayınlamadığı için lig ortalaması gösteriliyor.`
          : `Düşük kart ligi (${avgY} sarı/maç) — ESPN hakem adını yayınlamadığı için lig ortalaması gösteriliyor.`;
      return {
        name: `${leagueName || 'Lig'} Hakem Ortalaması`,
        matchesSampled: leagueCardAvg.matches,
        avgYellowCards: leagueCardAvg.avgYellow,
        avgRedCards: leagueCardAvg.avgRed,
        avgPenalties: null,
        styleNote: tone,
        source: 'Arşiv + Web',
      };
    }

    return {
      name: isLiveOrPlayed ? 'Yayınlanmadı' : null,
      matchesSampled: 0,
      avgYellowCards: null,
      avgRedCards: null,
      avgPenalties: null,
      styleNote: isLiveOrPlayed
        ? 'ESPN veri akışı bu müsabaka için orta hakem ve kart arşivi bilgisini paylaşmadı.'
        : 'Maçın orta hakemi henüz açıklanmadı.',
      source: 'Bilinmiyor',
    };
  }

  // Try matching in football-data.co.uk referee map (exact or last name)
  const norm = normalizeText(refName);
  const parts = norm.split(/\s+/);
  const lastName = parts[parts.length - 1] || norm;
  const firstInit = parts[0]?.[0] || '';

  let csvEntry = refereeMap.get(norm);
  if (!csvEntry && lastName.length >= 3) {
    for (const [k, v] of refereeMap.entries()) {
      if (k === `${firstInit} ${lastName}` || k.endsWith(` ${lastName}`) || k === lastName) {
        csvEntry = v;
        break;
      }
    }
  }

  const avgYellow = csvEntry
    ? round2(csvEntry.yellowSum / csvEntry.matches)
    : typeof webSup.refereeYellowAvg === 'number'
    ? round2(webSup.refereeYellowAvg)
    : leagueCardAvg?.avgYellow ?? null;
  const avgRed = csvEntry
    ? round2(csvEntry.redSum / csvEntry.matches)
    : typeof webSup.refereeRedAvg === 'number'
    ? round2(webSup.refereeRedAvg)
    : leagueCardAvg?.avgRed ?? null;
  const avgPenalties =
    typeof webSup.refereePenaltyAvg === 'number' ? round2(webSup.refereePenaltyAvg) : null;

  const source: RefereeProfile['source'] = csvEntry
    ? 'Arşiv + Web'
    : espnRef
    ? 'ESPN'
    : 'Web Araması';

  const cardTone =
    avgYellow !== null
      ? avgYellow >= 4.4
        ? 'Sert / Kart Sever Hakem'
        : avgYellow >= 3.4
        ? 'Orta Kart Eğilimli'
        : 'Akışa İzin Veren / Az Kart'
      : webSup.refereeNote || 'Hakem istatistik profili';

  return {
    name: refName,
    matchesSampled: csvEntry?.matches ?? leagueCardAvg?.matches ?? 0,
    avgYellowCards: avgYellow,
    avgRedCards: avgRed,
    avgPenalties,
    styleNote: webSup.refereeNote && !csvEntry ? webSup.refereeNote : cardTone,
    source,
  };
}

// =========================================================================
// 4. Value Bet Calculator ((Olasılık % × Oran) > 1.00)
// =========================================================================
interface LiveMatchContext {
  isLive: boolean;
  isFinished: boolean;
  minuteNum: number;
  homeScore: number;
  awayScore: number;
  homeRedCards: number;
  awayRedCards: number;
  homeShots: number | null;
  awayShots: number | null;
  homeCorners: number | null;
  awayCorners: number | null;
  liveNextLine: number | null;
  liveNextOdds: number | null;
}

export function extractPreMatchBookmakerOdds(
  coreOdds: any,
  summary: any
): {
  homeOdd: number | null;
  drawOdd: number | null;
  awayOdd: number | null;
} {
  const items: any[] = Array.isArray(coreOdds?.items) ? coreOdds.items : [];
  const preCore =
    items.find((i) => !/live/i.test(String(i?.provider?.name || ''))) || items[0] || null;
  const pickList: any[] = Array.isArray(summary?.pickcenter) ? summary.pickcenter : [];
  const pickItem = pickList[0] || null;
  const src = preCore || pickItem;
  if (!src) return { homeOdd: null, drawOdd: null, awayOdd: null };

  const homeOdd =
    readOddDecimal(src.homeTeamOdds?.close?.moneyLine) ??
    readOddDecimal(src.homeTeamOdds?.current?.moneyLine) ??
    readOddDecimal(src.homeTeamOdds?.open?.moneyLine) ??
    parseMoneylineToDecimal(src.homeTeamOdds?.moneyLine) ??
    null;
  const drawOdd =
    readOddDecimal(src.close?.draw) ??
    readOddDecimal(src.current?.draw) ??
    readOddDecimal(src.open?.draw) ??
    parseMoneylineToDecimal(src.drawOdds?.moneyLine) ??
    null;
  const awayOdd =
    readOddDecimal(src.awayTeamOdds?.close?.moneyLine) ??
    readOddDecimal(src.awayTeamOdds?.current?.moneyLine) ??
    readOddDecimal(src.awayTeamOdds?.open?.moneyLine) ??
    parseMoneylineToDecimal(src.awayTeamOdds?.moneyLine) ??
    null;
  return { homeOdd, drawOdd, awayOdd };
}

export function extractLiveBookmakerOdds(coreOdds: any, summary: any): {
  providerName: string | null;
  homeOdd: number | null;
  drawOdd: number | null;
  awayOdd: number | null;
  ouLine: number | null;
  overOdd: number | null;
  underOdd: number | null;
} {
  const items: any[] = Array.isArray(coreOdds?.items) ? coreOdds.items : [];
  const liveCore = items.find((i) => /live/i.test(String(i?.provider?.name || '')));
  const pickList: any[] = Array.isArray(summary?.pickcenter) ? summary.pickcenter : [];
  const pickWithLive =
    pickList.find(
      (p) =>
        p?.total?.over?.live ||
        p?.homeTeamOdds?.live ||
        /live/i.test(String(p?.provider?.name || ''))
    ) || pickList[0];

  const homeOdd =
    readOddDecimal(liveCore?.homeTeamOdds?.current?.moneyLine) ??
    parseMoneylineToDecimal(liveCore?.homeTeamOdds?.moneyLine) ??
    readOddDecimal(pickWithLive?.homeTeamOdds?.live?.moneyLine) ??
    null;

  const drawOdd =
    readOddDecimal(liveCore?.current?.draw) ??
    parseMoneylineToDecimal(liveCore?.drawOdds?.moneyLine) ??
    readOddDecimal(pickWithLive?.drawOdds?.live?.moneyLine) ??
    null;

  const awayOdd =
    readOddDecimal(liveCore?.awayTeamOdds?.current?.moneyLine) ??
    parseMoneylineToDecimal(liveCore?.awayTeamOdds?.moneyLine) ??
    readOddDecimal(pickWithLive?.awayTeamOdds?.live?.moneyLine) ??
    null;

  let ouLine: number | null =
    typeof liveCore?.overUnder === 'number' && liveCore.overUnder > 0
      ? liveCore.overUnder
      : null;
  let overOdd: number | null =
    readOddDecimal(liveCore?.current?.over) ??
    parseMoneylineToDecimal(liveCore?.overOdds) ??
    null;
  let underOdd: number | null =
    readOddDecimal(liveCore?.current?.under) ??
    parseMoneylineToDecimal(liveCore?.underOdds) ??
    null;

  if ((!ouLine || !overOdd) && pickWithLive?.total?.over?.live) {
    const rawLine = String(pickWithLive.total.over.live.line || '').replace(/[^0-9.]/g, '');
    const parsedLine = parseFloat(rawLine);
    if (Number.isFinite(parsedLine) && parsedLine > 0) ouLine = parsedLine;
    overOdd =
      parseMoneylineToDecimal(pickWithLive.total.over.live.odds) ?? overOdd;
    underOdd =
      parseMoneylineToDecimal(pickWithLive.total.under?.live?.odds) ?? underOdd;
  }

  const hasAny =
    homeOdd !== null || drawOdd !== null || awayOdd !== null || overOdd !== null;
  const providerName = hasAny
    ? String(
        liveCore?.provider?.name ||
          (pickWithLive?.provider?.name ? `${pickWithLive.provider.name} (Canlı)` : 'ESPN Canlı Büro')
      )
    : null;

  return {
    providerName,
    homeOdd,
    drawOdd,
    awayOdd,
    ouLine,
    overOdd,
    underOdd,
  };
}

export function detectLiveOddsAnomaly(params: {
  homeName: string;
  awayName: string;
  minuteNum: number;
  homeScore: number;
  awayScore: number;
  homeRedCards: number;
  awayRedCards: number;
  homePreMatchOdds: number | null;
  drawPreMatchOdds: number | null;
  awayPreMatchOdds: number | null;
  liveHomeOdds: number | null;
  liveDrawOdds: number | null;
  liveAwayOdds: number | null;
  fairHomeOdds?: number | null;
  fairDrawOdds?: number | null;
  fairAwayOdds?: number | null;
  summary?: any;
}): {
  badge: string;
  severity: 'critical' | 'warning' | 'info';
  message: string;
  isRedCardLag?: boolean;
  eventTrigger?: string;
} | null {
  const {
    homeName,
    awayName,
    minuteNum,
    homeScore,
    awayScore,
    homeRedCards,
    awayRedCards,
    homePreMatchOdds,
    awayPreMatchOdds,
    liveHomeOdds,
    liveAwayOdds,
    fairHomeOdds,
    fairAwayOdds,
    summary,
  } = params;

  // 1. Red-Card Repricing Lag Detector
  if (homeRedCards !== awayRedCards && minuteNum <= 87) {
    const shorthandedIsHome = homeRedCards > awayRedCards;
    const shorthandedTeam = shorthandedIsHome ? homeName : awayName;
    const advTeam = shorthandedIsHome ? awayName : homeName;
    const shPre = shorthandedIsHome ? homePreMatchOdds : awayPreMatchOdds;
    const shLive = shorthandedIsHome ? liveHomeOdds : liveAwayOdds;
    const advPre = shorthandedIsHome ? awayPreMatchOdds : homePreMatchOdds;
    const advLive = shorthandedIsHome ? liveAwayOdds : liveHomeOdds;
    const advFair = shorthandedIsHome ? fairAwayOdds : fairHomeOdds;
    const shScoreLead = shorthandedIsHome ? homeScore - awayScore : awayScore - homeScore;

    // Lag if shorthanded team's live odd hasn't inflated >= 1.35x vs pre-match OR advantaged side's live odd > model fair odd by 10%+
    const oddLagOnShorthanded =
      shPre !== null &&
      shLive !== null &&
      shScoreLead <= 0 &&
      shLive < shPre * 1.38;
    const oddLagOnAdvantaged =
      advLive !== null &&
      ((advPre !== null && shScoreLead <= 0 && advLive >= advPre * 0.94) ||
        (advFair !== null && advFair !== undefined && advFair > 1 && advLive >= advFair * 1.1));

    if (oddLagOnShorthanded || oddLagOnAdvantaged) {
      return {
        badge: 'Kırmızı Kart Oran Makası',
        severity: 'critical',
        isRedCardLag: true,
        eventTrigger: 'Kırmızı Kart',
        message: `${shorthandedTeam} kırmızı kartla eksik kaldı ancak canlı büro oranı henüz tam yeniden fiyatlanmadı${shLive ? ` (${shorthandedTeam}: ${shLive.toFixed(2)}` : ''}${advLive ? ` · ${advTeam}: ${advLive.toFixed(2)}` : ''}${shLive || advLive ? ')' : ''}. ${advTeam} lehine değer penceresi açık!`,
      };
    }

    return {
      badge: 'Kırmızı Kart Etkisi',
      severity: 'warning',
      isRedCardLag: true,
      eventTrigger: 'Kırmızı Kart',
      message: `${shorthandedTeam} sahada eksik (${minuteNum}' · ${homeScore}-${awayScore}); ${advTeam} sayısal üstünlükle piyasa yeniden dengeleniyor.`,
    };
  }

  // 2. Post-Goal / Penalty / VAR recent commentary trigger (within last 6 mins)
  const keyEvents: any[] = Array.isArray(summary?.keyEvents) ? summary.keyEvents : [];
  const commentary: any[] = Array.isArray(summary?.commentary) ? summary.commentary : [];
  const allMsgs = [
    ...keyEvents.map((e: any) => ({
      clock: String(e?.clock?.displayValue || ''),
      text: `${e?.type?.text || ''} ${e?.text || ''}`,
    })),
    ...commentary.map((c: any) => ({
      clock: String(c?.time?.displayValue || c?.play?.clock?.displayValue || ''),
      text: `${c?.play?.type?.text || ''} ${c?.text || ''}`,
    })),
  ];

  let recentTrigger: { trigger: string; clock: string } | null = null;
  for (const m of allMsgs) {
    const evMin = parseInt(m.clock.replace(/[^0-9].*$/, ''), 10);
    if (!Number.isFinite(evMin) || minuteNum - evMin < 0 || minuteNum - evMin > 6) continue;
    const low = m.text.toLowerCase();
    if (low.includes('var') || low.includes('video assistant') || low.includes('review')) {
      recentTrigger = { trigger: 'VAR İncelemesi', clock: m.clock };
      break;
    }
    if (low.includes('penalty')) {
      recentTrigger = { trigger: 'Penaltı Olayı', clock: m.clock };
      break;
    }
    if (low.includes('goal') || low.includes('scores!')) {
      recentTrigger = { trigger: 'Gol Sonrası', clock: m.clock };
    }
  }

  if (recentTrigger) {
    const oddsNote =
      liveHomeOdds && liveAwayOdds
        ? ` (Anlık 1X2: ${liveHomeOdds.toFixed(2)} / ${liveAwayOdds.toFixed(2)})`
        : '';
    return {
      badge: `${recentTrigger.trigger} Oran Hareketi`,
      severity: recentTrigger.trigger === 'Gol Sonrası' ? 'info' : 'warning',
      eventTrigger: recentTrigger.trigger,
      message: `${recentTrigger.clock} ${recentTrigger.trigger.toLowerCase()} sonrası canlı piyasa oranları yeniden dengeleniyor${oddsNote}.`,
    };
  }

  // 3. Pure Model vs Live Bookie Discrepancy (>= 16% EV gap on 1X2)
  if (fairHomeOdds && liveHomeOdds && liveHomeOdds / fairHomeOdds >= 1.18 && minuteNum <= 86) {
    return {
      badge: 'Canlı Oran Makası',
      severity: 'warning',
      eventTrigger: 'Model vs Büro Sapması',
      message: `${homeName} canlı oranı (${liveHomeOdds.toFixed(2)}), modelin adil oranına (${fairHomeOdds.toFixed(2)}) göre %${Math.round((liveHomeOdds / fairHomeOdds - 1) * 100)} yüksek kalmış.`,
    };
  }
  if (fairAwayOdds && liveAwayOdds && liveAwayOdds / fairAwayOdds >= 1.18 && minuteNum <= 86) {
    return {
      badge: 'Canlı Oran Makası',
      severity: 'warning',
      eventTrigger: 'Model vs Büro Sapması',
      message: `${awayName} canlı oranı (${liveAwayOdds.toFixed(2)}), modelin adil oranına (${fairAwayOdds.toFixed(2)}) göre %${Math.round((liveAwayOdds / fairAwayOdds - 1) * 100)} yüksek kalmış.`,
    };
  }

  return null;
}

function buildValueBetAnalysis(
  homeName: string,
  awayName: string,
  droppingOdds: DroppingOddsAnalysis,
  oddsArchive: OddsArchiveMatchResult,
  advanced: AdvancedMatchAnalytics | undefined,
  context: ContextualSquadAnalysis,
  liveCtx: LiveMatchContext,
  fallbackOdds?: {
    oddsOver15?: number | null;
    oddsOver25?: number | null;
    favoriteOdds?: number | null;
    avgGoalsHome?: number | null;
    avgGoalsAway?: number | null;
    liveNextLine?: number | null;
    liveNextOdds?: number | null;
  },
  coreOdds?: any,
  summary?: any,
  iddaaQuote?: IddaaMarketQuote | null
): ValueBetAnalysis {
  // Base expected goals from xG + venue split + fallback
  const hXg =
    advanced?.xg.home.recentAvgXg ??
    advanced?.venueSplits.home.homeAvgScored ??
    fallbackOdds?.avgGoalsHome ??
    1.45;
  const aXga = advanced?.xg.away.recentAvgXga ?? advanced?.venueSplits.away.awayAvgConceded ?? 1.25;
  const aXg =
    advanced?.xg.away.recentAvgXg ??
    advanced?.venueSplits.away.awayAvgScored ??
    fallbackOdds?.avgGoalsAway ??
    1.15;
  const hXga = advanced?.xg.home.recentAvgXga ?? advanced?.venueSplits.home.homeAvgConceded ?? 1.15;

  let lamH = clamp((hXg + aXga) / 2, 0.45, 3.1);
  let lamA = clamp((aXg + hXga) / 2, 0.35, 2.75);

  // Pre-match market reconciliation: anchor cross-league team xG to actual 1X2 & O/U strength
  if (!liveCtx.isLive && !liveCtx.isFinished) {
    const preH = iddaaQuote?.homeOdd ?? droppingOdds.items.find((i) => i.selection.startsWith('MS 1'))?.currentOdds ?? null;
    const preD = iddaaQuote?.drawOdd ?? droppingOdds.items.find((i) => i.selection.startsWith('Beraberlik'))?.currentOdds ?? null;
    const preA = iddaaQuote?.awayOdd ?? droppingOdds.items.find((i) => i.selection.startsWith('MS 2'))?.currentOdds ?? null;
    const preO25 = iddaaQuote?.over25Odd ?? droppingOdds.items.find((i) => i.selection.startsWith('2.5 Üst'))?.currentOdds ?? null;
    const preU25 = iddaaQuote?.under25Odd ?? droppingOdds.items.find((i) => i.selection.startsWith('2.5 Alt'))?.currentOdds ?? null;

    if (preH && preA && preH > 1.01 && preA > 1.01) {
      const pHStr = 1 / preH;
      const pDStr = preD && preD > 1.01 ? 1 / preD : 0.25;
      const pAStr = 1 / preA;
      const normSum = pHStr + pDStr + pAStr;
      const hProbMkt = pHStr / normSum;
      const aProbMkt = pAStr / normSum;
      const mktShareH = clamp(0.5 + (hProbMkt - aProbMkt) * 0.52, 0.20, 0.82);

      let mktTotal = lamH + lamA;
      if (preO25 && preO25 > 1.01) {
        const mktO25Prob =
          preU25 && preU25 > 1.01
            ? (1 / preO25) / (1 / preO25 + 1 / preU25)
            : clamp(0.92 / preO25, 0.08, 0.92);
        // Quick binary search for Poisson total lambda matching market 2.5 O/U
        let lo = 0.7;
        let hi = 5.5;
        for (let iter = 0; iter < 18; iter++) {
          const mid = (lo + hi) / 2;
          if (poissonOverProb(mid, 2.5) < mktO25Prob) lo = mid;
          else hi = mid;
        }
        mktTotal = clamp((lo + hi) / 2, 1.4, 4.6);
      }

      const mktLamH = mktTotal * mktShareH;
      const mktLamA = mktTotal * (1 - mktShareH);
      const isExtremeMismatch = Math.max(preH, preA) >= 4.2 || Math.min(preH, preA) <= 1.25;
      const mktAnchorWeight = isExtremeMismatch ? 0.68 : 0.42;

      lamH = clamp(lamH * (1 - mktAnchorWeight) + mktLamH * mktAnchorWeight, 0.32, 3.25);
      lamA = clamp(lamA * (1 - mktAnchorWeight) + mktLamA * mktAnchorWeight, 0.28, 2.85);
    }
  }

  // Contextual adjustments: Missing offensive load & Fatigue
  const hMissFactor = clamp(1 - (context.squadImpact.home.missingImpactPct / 100) * 0.35, 0.72, 1.0);
  const aMissFactor = clamp(1 - (context.squadImpact.away.missingImpactPct / 100) * 0.35, 0.72, 1.0);
  const hFatigueFactor = context.fatigue.home.fatigueScore >= 65 ? 0.94 : 1.0;
  const aFatigueFactor = context.fatigue.away.fatigueScore >= 65 ? 0.93 : 1.0;

  lamH = clamp(lamH * hMissFactor * hFatigueFactor, 0.32, 3.25);
  lamA = clamp(lamA * aMissFactor * aFatigueFactor, 0.28, 2.95);

  // Red card live impact adjustment
  if (liveCtx.homeRedCards > liveCtx.awayRedCards) {
    lamH *= 0.75;
    lamA *= 1.2;
  } else if (liveCtx.awayRedCards > liveCtx.homeRedCards) {
    lamA *= 0.75;
    lamH *= 1.2;
  }

  let pH: number;
  let pD: number;
  let pA: number;
  let pOver15: number;
  let pOver25: number;
  let pUnder25: number;
  let isOver15Settled = false;
  let isOver25Settled = false;
  let effLamH = lamH;
  let effLamA = lamA;
  let liveContextLabel: string | undefined;

  if (liveCtx.isLive || liveCtx.isFinished) {
    const curTotal = liveCtx.homeScore + liveCtx.awayScore;
    const remFrac = liveCtx.isFinished
      ? 0.0
      : clamp((94 - liveCtx.minuteNum) / 90, 0.05, 0.96);

    // Blend pre-match expectation with actual live xG pace if match has live xG
    const livePaceH =
      advanced?.xg.home.matchXg !== null && advanced?.xg.home.matchXg !== undefined && liveCtx.minuteNum >= 15
        ? clamp((advanced.xg.home.matchXg / Math.max(15, liveCtx.minuteNum)) * 90, 0.35, 3.6)
        : lamH;
    const livePaceA =
      advanced?.xg.away.matchXg !== null && advanced?.xg.away.matchXg !== undefined && liveCtx.minuteNum >= 15
        ? clamp((advanced.xg.away.matchXg / Math.max(15, liveCtx.minuteNum)) * 90, 0.3, 3.2)
        : lamA;

    const fullH = lamH * 0.55 + livePaceH * 0.45;
    const fullA = lamA * 0.55 + livePaceA * 0.45;
    effLamH = fullH * remFrac;
    effLamA = fullA * remFrac;
    const remTotal = effLamH + effLamA;

    if (liveCtx.isFinished) {
      pH = liveCtx.homeScore > liveCtx.awayScore ? 0.99 : 0.005;
      pD = liveCtx.homeScore === liveCtx.awayScore ? 0.99 : 0.005;
      pA = liveCtx.awayScore > liveCtx.homeScore ? 0.99 : 0.005;
    } else {
      const factorial = [1, 1, 2, 6, 24, 120, 720, 5040];
      const probK = (lam: number, k: number) =>
        lam <= 0 ? (k === 0 ? 1 : 0) : (Math.exp(-lam) * Math.pow(lam, k)) / factorial[k];
      let wH = 0;
      let wD = 0;
      let wA = 0;
      for (let dh = 0; dh <= 5; dh++) {
        const ph = probK(effLamH, dh);
        for (let da = 0; da <= 5; da++) {
          const p = ph * probK(effLamA, da);
          const fh = liveCtx.homeScore + dh;
          const fa = liveCtx.awayScore + da;
          if (fh > fa) wH += p;
          else if (fh === fa) wD += p;
          else wA += p;
        }
      }
      const sumW = Math.max(0.001, wH + wD + wA);
      pH = wH / sumW;
      pD = wD / sumW;
      pA = wA / sumW;
    }

    isOver15Settled = curTotal >= 2;
    isOver25Settled = curTotal >= 3;
    pOver15 = isOver15Settled
      ? 1.0
      : liveCtx.isFinished
      ? 0.01
      : poissonOverProb(remTotal, 1 - curTotal + 0.5);
    pOver25 = isOver25Settled
      ? 1.0
      : liveCtx.isFinished
      ? 0.01
      : poissonOverProb(remTotal, 2 - curTotal + 0.5);
    pUnder25 = isOver25Settled ? 0.01 : clamp(1 - pOver25, 0.04, 0.97);
    liveContextLabel = liveCtx.isFinished
      ? `Maç Sonucu (${liveCtx.homeScore}-${liveCtx.awayScore})`
      : `Canlı ${liveCtx.minuteNum}' (${liveCtx.homeScore}-${liveCtx.awayScore}) kalan süre hesabı (Kalan Beklenen Gol: ${remTotal.toFixed(2)})`;
  } else {
    const totalLam = lamH + lamA;
    const poisson1X2 = poissonResultProbs(lamH, lamA);
    pH = poisson1X2.pH;
    pD = poisson1X2.pD;
    pA = poisson1X2.pA;
    pOver15 = poissonOverProb(totalLam, 1.5);
    pOver25 = poissonOverProb(totalLam, 2.5);

    // Blend with Historical Odds Archive empirical probabilities when matchedCount >= 12 (pre-match only)
    if (oddsArchive.matchedCount >= 12) {
      pH = pH * 0.7 + (oddsArchive.homeWinPct / 100) * 0.3;
      pD = pD * 0.7 + (oddsArchive.drawPct / 100) * 0.3;
      pA = pA * 0.7 + (oddsArchive.awayWinPct / 100) * 0.3;
      pOver15 = pOver15 * 0.7 + (oddsArchive.over15Pct / 100) * 0.3;
      pOver25 = pOver25 * 0.7 + (oddsArchive.over25Pct / 100) * 0.3;
    }

    if (context.motivation.home.motivationLevel === 'Kritik' && context.motivation.away.motivationLevel !== 'Kritik') {
      pH = clamp(pH + 0.03, 0.05, 0.9);
    } else if (context.motivation.away.motivationLevel === 'Kritik' && context.motivation.home.motivationLevel !== 'Kritik') {
      pA = clamp(pA + 0.03, 0.05, 0.9);
    }

    const sum1X2 = pH + pD + pA;
    pH /= sum1X2;
    pD /= sum1X2;
    pA /= sum1X2;
    pUnder25 = clamp(1 - pOver25, 0.05, 0.95);
  }

  const findBookOdd = (prefix: string): { odd: number | null; source: 'Büro' | 'Tahmini' } => {
    const found = droppingOdds.items.find((i) => i.selection.startsWith(prefix));
    if (found?.currentOdds) return { odd: found.currentOdds, source: 'Büro' };
    return { odd: null, source: 'Tahmini' };
  };

  const oH =
    !liveCtx.isLive && iddaaQuote?.homeOdd
      ? { odd: iddaaQuote.homeOdd, source: 'Büro' as const }
      : findBookOdd('MS 1');
  const oD =
    !liveCtx.isLive && iddaaQuote?.drawOdd
      ? { odd: iddaaQuote.drawOdd, source: 'Büro' as const }
      : findBookOdd('Beraberlik');
  const oA =
    !liveCtx.isLive && iddaaQuote?.awayOdd
      ? { odd: iddaaQuote.awayOdd, source: 'Büro' as const }
      : findBookOdd('MS 2');
  const oO25 =
    !liveCtx.isLive && iddaaQuote?.over25Odd
      ? { odd: iddaaQuote.over25Odd, source: 'Büro' as const }
      : findBookOdd('2.5 Üst');
  const oU25 =
    !liveCtx.isLive && iddaaQuote?.under25Odd
      ? { odd: iddaaQuote.under25Odd, source: 'Büro' as const }
      : findBookOdd('2.5 Alt');

  const isLiveMode = liveCtx.isLive;
  const isClosedMode = liveCtx.isFinished;
  const curTotal = liveCtx.homeScore + liveCtx.awayScore;
  const liveBook = isLiveMode ? extractLiveBookmakerOdds(coreOdds, summary) : null;

  const over15BookOdd =
    isOver15Settled || isClosedMode
      ? null
      : !isLiveMode && iddaaQuote?.over15Odd
      ? iddaaQuote.over15Odd
      : fallbackOdds?.oddsOver15 ?? null;
  const over25BookOdd =
    isOver25Settled || isClosedMode
      ? null
      : isLiveMode
      ? liveBook?.ouLine === 2.5
        ? liveBook.overOdd
        : fallbackOdds?.oddsOver25 ?? null
      : iddaaQuote?.over25Odd ?? oO25.odd ?? fallbackOdds?.oddsOver25 ?? null;

  // Market-prior calibration: prevent raw cross-league xG from inflating longshot win probabilities
  const hBook1x2 = isLiveMode ? liveBook?.homeOdd ?? null : oH.odd;
  const dBook1x2 = isLiveMode ? liveBook?.drawOdd ?? null : oD.odd;
  const aBook1x2 = isLiveMode ? liveBook?.awayOdd ?? null : oA.odd;
  if (!isClosedMode && hBook1x2 && dBook1x2 && aBook1x2 && hBook1x2 > 1.01 && dBook1x2 > 1.01 && aBook1x2 > 1.01) {
    const invSum = 1 / hBook1x2 + 1 / dBook1x2 + 1 / aBook1x2;
    const mktH = (1 / hBook1x2) / invSum;
    const mktD = (1 / dBook1x2) / invSum;
    const mktA = (1 / aBook1x2) / invSum;
    const blend1x2 = (rawP: number, mktP: number, bookOdd: number) => {
      const ratio = rawP / Math.max(0.02, mktP);
      const mktWeight = ratio >= 1.65 || bookOdd >= 4.2 ? 0.72 : ratio >= 1.3 ? 0.52 : 0.30;
      return rawP * (1 - mktWeight) + mktP * mktWeight;
    };
    pH = blend1x2(pH, mktH, hBook1x2);
    pD = blend1x2(pD, mktD, dBook1x2);
    pA = blend1x2(pA, mktA, aBook1x2);
    const sumCal = Math.max(0.001, pH + pD + pA);
    pH /= sumCal;
    pD /= sumCal;
    pA /= sumCal;
  }

  const u25BookOdd =
    isOver25Settled || isClosedMode
      ? null
      : isLiveMode
      ? liveBook?.ouLine === 2.5
        ? liveBook.underOdd ?? null
        : null
      : oU25.odd;
  if (!isOver25Settled && !isClosedMode && over25BookOdd && over25BookOdd > 1.01) {
    let mktO25: number;
    if (u25BookOdd && u25BookOdd > 1.01) {
      const invOu = 1 / over25BookOdd + 1 / u25BookOdd;
      mktO25 = (1 / over25BookOdd) / invOu;
    } else {
      mktO25 = clamp(0.935 / over25BookOdd, 0.06, 0.93);
    }
    const mktU25 = clamp(1 - mktO25, 0.05, 0.95);
    const o25Ratio = pOver25 / Math.max(0.03, mktO25);
    const u25Ratio = pUnder25 / Math.max(0.03, mktU25);
    const ouWeight = Math.max(o25Ratio, u25Ratio) >= 1.35 ? 0.58 : 0.32;
    pOver25 = clamp(pOver25 * (1 - ouWeight) + mktO25 * ouWeight, 0.04, 0.96);
    pUnder25 = clamp(1 - pOver25, 0.04, 0.96);
  }

  // Calibrate 1.5 Üst against Iddaa 1.5 O/U market when available
  if (!isOver15Settled && !isClosedMode && over15BookOdd && over15BookOdd > 1.01) {
    const u15Odd = !isLiveMode ? iddaaQuote?.under15Odd ?? null : null;
    const mktO15 =
      u15Odd && u15Odd > 1.01
        ? (1 / over15BookOdd) / (1 / over15BookOdd + 1 / u15Odd)
        : clamp(0.92 / over15BookOdd, 0.12, 0.94);
    const o15Ratio = pOver15 / Math.max(0.05, mktO15);
    const w15 = o15Ratio >= 1.22 || o15Ratio <= 0.82 ? 0.52 : 0.30;
    pOver15 = clamp(pOver15 * (1 - w15) + mktO15 * w15, 0.06, 0.96);
  }

  // Compute calibrated BTTS (KG Var) probability anchored to Iddaa BTTS odds when present
  let pBttsModel = clamp((1 - Math.exp(-effLamH)) * (1 - Math.exp(-effLamA)) * 1.03, 0.14, 0.84);
  if (!isLiveMode && !isClosedMode && iddaaQuote?.bttsYesOdd && iddaaQuote.bttsYesOdd > 1.01) {
    const mktBtts =
      iddaaQuote.bttsNoOdd && iddaaQuote.bttsNoOdd > 1.01
        ? (1 / iddaaQuote.bttsYesOdd) / (1 / iddaaQuote.bttsYesOdd + 1 / iddaaQuote.bttsNoOdd)
        : clamp(0.91 / iddaaQuote.bttsYesOdd, 0.12, 0.88);
    const bttsRatio = pBttsModel / Math.max(0.05, mktBtts);
    const wBtts = bttsRatio >= 1.22 || bttsRatio <= 0.80 ? 0.62 : 0.38;
    pBttsModel = clamp(pBttsModel * (1 - wBtts) + mktBtts * wBtts, 0.14, 0.86);
  }

  const makeOpt = (
    market: string,
    prob: number,
    bookOdds: number | null,
    source: 'Büro' | 'Tahmini',
    rationale: string,
    isSettled = false
  ): ValueBetOption => {
    const modelProbPct = Math.round(prob * 1000) / 10;
    const fairOdds = round2(1 / Math.max(0.05, prob));
    const effectiveOdd = isSettled || isClosedMode ? null : bookOdds ?? null;
    const marketImpliedPct =
      effectiveOdd && effectiveOdd > 1 ? Math.round((100 / effectiveOdd) * 10) / 10 : null;
    const valueMultiplier = effectiveOdd ? round2((modelProbPct / 100) * effectiveOdd) : null;
    const edgePct = valueMultiplier !== null ? round2((valueMultiplier - 1) * 100) : null;
    const evPct = edgePct;
    const isValue = !isSettled && !isClosedMode && valueMultiplier !== null && valueMultiplier > 1.0;

    const divergenceRatio = effectiveOdd && fairOdds > 0 ? effectiveOdd / fairOdds : 1;
    let riskTier: ValueBetOption['riskTier'] = 'moderate';
    let warningNote: string | null = null;

    if (
      modelProbPct < 38 ||
      (effectiveOdd !== null && effectiveOdd > 3.6) ||
      divergenceRatio > 1.65
    ) {
      riskTier = 'high_risk';
      if (isValue && effectiveOdd !== null) {
        warningNote = `Yüksek risk (%${modelProbPct.toFixed(0)} ihtimal · ${effectiveOdd.toFixed(2)} oran): Lig/kadro güç farkı olabileceği için Altın Fırsat değildir.`;
      }
    } else if (
      modelProbPct >= 54 &&
      effectiveOdd !== null &&
      effectiveOdd <= 2.35 &&
      divergenceRatio <= 1.55
    ) {
      riskTier = 'ideal';
    }

    return {
      market,
      modelProbPct,
      marketImpliedPct,
      bookmakerOdds: effectiveOdd,
      oddsSource: effectiveOdd ? source : 'Tahmini',
      valueMultiplier,
      edgePct,
      evPct,
      isValue,
      isSettled,
      fairOdds,
      rationale,
      riskTier,
      warningNote,
    };
  };

  const remSum = effLamH + effLamA;
  const liveNextLine = liveCtx.liveNextLine ?? curTotal + 0.5;
  const liveNextProb = clamp(poissonOverProb(remSum, 0.5), 0.04, 0.96);

  const liveOuLine =
    isLiveMode && liveBook?.ouLine && liveBook.ouLine > curTotal
      ? liveBook.ouLine
      : null;
  const liveOuOverProb =
    liveOuLine !== null ? clamp(poissonOverProb(remSum, liveOuLine - curTotal), 0.04, 0.96) : null;
  const liveOuUnderProb = liveOuOverProb !== null ? clamp(1 - liveOuOverProb, 0.04, 0.96) : null;

  const nextGoalBookOdd =
    liveOuLine !== null && Math.abs(liveOuLine - liveNextLine) < 0.05 && liveBook?.overOdd
      ? liveBook.overOdd
      : liveCtx.liveNextOdds;

  const options: ValueBetOption[] = [
    ...(isLiveMode
      ? [
          makeOpt(
            `Canlı ${liveNextLine} Üst (Sıradaki Gol)`,
            liveNextProb,
            nextGoalBookOdd,
            liveOuLine !== null && Math.abs(liveOuLine - liveNextLine) < 0.05 && liveBook?.overOdd
              ? 'Büro'
              : 'Tahmini',
            `Skor ${liveCtx.homeScore}-${liveCtx.awayScore} (${liveCtx.minuteNum}') · Kalan sürede en az 1 gol daha beklentisi λ=${remSum.toFixed(2)}`
          ),
          ...(liveOuLine !== null &&
          liveOuOverProb !== null &&
          Math.abs(liveOuLine - liveNextLine) >= 0.05 &&
          liveBook?.overOdd
            ? [
                makeOpt(
                  `Canlı ${liveOuLine} Üst (Büro Hattı)`,
                  liveOuOverProb,
                  liveBook.overOdd,
                  'Büro',
                  `Anlık canlı büro hattı (${liveBook.providerName || 'Büro'}): kalan sürede ${(liveOuLine - curTotal + 0.5).toFixed(0)}+ gol beklentisi λ=${remSum.toFixed(2)}`
                ),
                ...(liveOuUnderProb !== null && liveBook.underOdd
                  ? [
                      makeOpt(
                        `Canlı ${liveOuLine} Alt (Büro Hattı)`,
                        liveOuUnderProb,
                        liveBook.underOdd,
                        'Büro',
                        `Anlık canlı büro hattı (${liveBook.providerName || 'Büro'}): toplam golün ${liveOuLine} altında kalma ihtimali`
                      ),
                    ]
                  : []),
              ]
            : []),
        ]
      : []),
    makeOpt(
      `MS 1 (${homeName})`,
      pH,
      isLiveMode ? liveBook?.homeOdd ?? null : oH.odd,
      isLiveMode ? (liveBook?.homeOdd ? 'Büro' : 'Tahmini') : oH.source,
      isLiveMode
        ? `Canlı ${liveCtx.minuteNum}' (${liveCtx.homeScore}-${liveCtx.awayScore}) · Kalan ev xG: ${effLamH.toFixed(2)}${liveBook?.homeOdd ? ` (Canlı Büro: ${liveBook.homeOdd.toFixed(2)})` : oH.odd ? ` (Maç önü: ${oH.odd.toFixed(2)})` : ''}`
        : `Beklenen gol ${lamH.toFixed(2)}, eksik etki: %${context.squadImpact.home.missingImpactPct}`
    ),
    makeOpt(
      'Beraberlik (X)',
      pD,
      isLiveMode ? liveBook?.drawOdd ?? null : oD.odd,
      isLiveMode ? (liveBook?.drawOdd ? 'Büro' : 'Tahmini') : oD.source,
      isLiveMode
        ? `Canlı skor (${liveCtx.homeScore}-${liveCtx.awayScore}) denge ihtimali${liveBook?.drawOdd ? ` (Canlı Büro: ${liveBook.drawOdd.toFixed(2)})` : oD.odd ? ` (Maç önü: ${oD.odd.toFixed(2)})` : ''}`
        : 'Dengeli güç ve arşiv beraberlik oranı harmanı'
    ),
    makeOpt(
      `MS 2 (${awayName})`,
      pA,
      isLiveMode ? liveBook?.awayOdd ?? null : oA.odd,
      isLiveMode ? (liveBook?.awayOdd ? 'Büro' : 'Tahmini') : oA.source,
      isLiveMode
        ? `Canlı ${liveCtx.minuteNum}' (${liveCtx.homeScore}-${liveCtx.awayScore}) · Kalan dep xG: ${effLamA.toFixed(2)}${liveBook?.awayOdd ? ` (Canlı Büro: ${liveBook.awayOdd.toFixed(2)})` : oA.odd ? ` (Maç önü: ${oA.odd.toFixed(2)})` : ''}`
        : `Deplasman xG: ${lamA.toFixed(2)}, dinlenme: ${context.fatigue.away.restDays ?? '-'} gün`
    ),
    makeOpt(
      '1.5 Üst',
      pOver15,
      over15BookOdd,
      over15BookOdd ? 'Büro' : 'Tahmini',
      isOver15Settled
        ? 'Maçta şimdiden 2+ gol oldu (1.5 Üst Tuttu)'
        : isLiveMode
        ? `Kalan ${Math.max(1, 93 - liveCtx.minuteNum)} dk için beklenen gol λ=${remSum.toFixed(2)}`
        : `Toplam beklenen gol λ=${remSum.toFixed(2)}${oddsArchive.matchedCount >= 12 ? `, arşiv: %${oddsArchive.over15Pct}` : ''}`,
      isOver15Settled
    ),
    makeOpt(
      '2.5 Üst',
      pOver25,
      over25BookOdd,
      over25BookOdd ? 'Büro' : 'Tahmini',
      isOver25Settled
        ? 'Maçta şimdiden 3+ gol oldu (2.5 Üst Tuttu)'
        : isLiveMode
        ? `Mevcut skor ${liveCtx.homeScore}-${liveCtx.awayScore}, kalan beklenen gol λ=${remSum.toFixed(2)}`
        : `Maç temposu xG=${remSum.toFixed(2)}${oddsArchive.matchedCount >= 12 ? `, arşiv 2.5Ü: %${oddsArchive.over25Pct}` : ''}`,
      isOver25Settled
    ),
    makeOpt(
      '2.5 Alt',
      pUnder25,
      isOver25Settled || isLiveMode ? (liveOuLine === 2.5 ? liveBook?.underOdd ?? null : null) : oU25.odd,
      isLiveMode && liveOuLine === 2.5 && liveBook?.underOdd ? 'Büro' : oU25.source,
      isOver25Settled ? '3+ gol olduğu için kapandı' : `Düşük skor olasılığı %${Math.round(pUnder25 * 100)}`,
      isOver25Settled
    ),
    ...(!isLiveMode && !isClosedMode && iddaaQuote?.bttsYesOdd
      ? [
          makeOpt(
            'KG Var',
            pBttsModel,
            iddaaQuote.bttsYesOdd,
            'Büro',
            `İddaa KG Var: ${iddaaQuote.bttsYesOdd.toFixed(2)} · Kalibre takım xG (${effLamH.toFixed(2)} - ${effLamA.toFixed(2)})`,
            false
          ),
        ]
      : []),
  ];

  const reliableValueCandidates = options
    .filter(
      (o) =>
        o.valueMultiplier !== null &&
        !o.isSettled &&
        o.isValue &&
        o.riskTier !== 'high_risk'
    )
    .sort((a, b) => {
      const score = (o: ValueBetOption) =>
        (o.riskTier === 'ideal' ? 100 : 0) + (o.edgePct ?? 0) * (o.modelProbPct / 100);
      return score(b) - score(a);
    });
  const bestPick = reliableValueCandidates[0] || null;

  return {
    bestPick,
    options,
    isLiveAdjusted: isLiveMode || isClosedMode,
    liveContextLabel,
    methodologyNote: isLiveMode
      ? liveBook?.providerName
        ? `Canlı maç modunda ${liveCtx.minuteNum}' skoru (${liveCtx.homeScore}-${liveCtx.awayScore}), kalan süre ve canlı büro oranları (${liveBook.providerName}) otomatik çekilerek anlık Value hesaplanmıştır.`
        : `Canlı maç modunda ${liveCtx.minuteNum}' skoru (${liveCtx.homeScore}-${liveCtx.awayScore}) ve kalan süre üzerinden tüm olasılıklar ile Value eşik oranları otomatik hesaplanmıştır.`
      : 'Model olasılığı; xG/xGA gücü, iç/dış saha ayrımı, kadro gol-asist eksikliği, yorgunluk ve benzer oran arşivi sonuçlarının ağırlıklı birleşiminden üretilir. (Olasılık % × Büro Oranı) > 1.00 ise Value kabul edilir.',
  };
}

// =========================================================================
// 4B. Specific Pre-Match Models (İY/MS, Korner, Sarı Kart, Kırmızı Kart)
// =========================================================================
function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p =
    d *
    t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

function overdispersedOverProb(mean: number, line: number, dispersion = 1.28): number {
  const sd = Math.max(1.2, Math.sqrt(mean * dispersion));
  const z = (line + 0.05 - mean) / sd;
  return clamp(1 - normalCdf(z), 0.05, 0.94);
}

function buildSpecificPrematchPredictions(params: {
  homeName: string;
  awayName: string;
  advanced?: AdvancedMatchAnalytics;
  context: ContextualSquadAnalysis;
  extraStats: ArchiveExtraStats;
  leagueCardAvg: { matches: number; avgYellow: number | null; avgRed: number | null };
  fallbackOdds?: {
    avgGoalsHome?: number | null;
    avgGoalsAway?: number | null;
  };
}): SpecificPrematchPredictions {
  const { homeName, awayName, advanced, context, extraStats, leagueCardAvg, fallbackOdds } = params;

  // --- 1. İY / MS (Half-Time / Full-Time) ---
  const hXg =
    advanced?.xg.home.recentAvgXg ??
    advanced?.venueSplits.home.homeAvgScored ??
    fallbackOdds?.avgGoalsHome ??
    1.45;
  const aXga = advanced?.xg.away.recentAvgXga ?? advanced?.venueSplits.away.awayAvgConceded ?? 1.25;
  const aXg =
    advanced?.xg.away.recentAvgXg ??
    advanced?.venueSplits.away.awayAvgScored ??
    fallbackOdds?.avgGoalsAway ??
    1.15;
  const hXga = advanced?.xg.home.recentAvgXga ?? advanced?.venueSplits.home.homeAvgConceded ?? 1.15;

  const hMissFactor = clamp(1 - (context.squadImpact.home.missingImpactPct / 100) * 0.35, 0.72, 1.0);
  const aMissFactor = clamp(1 - (context.squadImpact.away.missingImpactPct / 100) * 0.35, 0.72, 1.0);
  const lamH = clamp(((hXg + aXga) / 2) * hMissFactor, 0.45, 3.2);
  const lamA = clamp(((aXg + hXga) / 2) * aMissFactor, 0.38, 2.8);

  const calcFirstHalfShare = (dist?: AdvancedMatchAnalytics['minuteDistribution']['home']) => {
    if (!dist) return 0.43;
    const htBuckets = dist.buckets.filter((b) => b.key === '0-15' || b.key === '16-45' || b.key === '45+');
    const htGoals = htBuckets.reduce((s, b) => s + b.scoredCount, 0);
    const totalGoals = Math.max(0, dist.totalScored);
    if (totalGoals < 3) return 0.43;
    // Bayesian smoothing with 6 pseudo-goals at 0.43 league base
    return clamp((htGoals + 6 * 0.43) / (totalGoals + 6), 0.31, 0.57);
  };

  const hHtShare = calcFirstHalfShare(advanced?.minuteDistribution.home);
  const aHtShare = calcFirstHalfShare(advanced?.minuteDistribution.away);

  const htLamH = lamH * hHtShare;
  const shLamH = Math.max(0.08, lamH - htLamH);
  const htLamA = lamA * aHtShare;
  const shLamA = Math.max(0.08, lamA - htLamA);

  const fact = [1, 1, 2, 6, 24, 120, 720];
  const pois = (lam: number, k: number) => (Math.exp(-lam) * Math.pow(lam, k)) / fact[k];
  const htFtProbs: Record<string, number> = {
    '1/1': 0,
    'X/1': 0,
    '2/1': 0,
    '1/X': 0,
    'X/X': 0,
    '2/X': 0,
    '1/2': 0,
    'X/2': 0,
    '2/2': 0,
  };
  let pHt00 = 0;
  let pHtDraw = 0;

  for (let h1 = 0; h1 <= 4; h1++) {
    const ph1 = pois(htLamH, h1);
    for (let a1 = 0; a1 <= 4; a1++) {
      const pa1 = pois(htLamA, a1);
      const pHt = ph1 * pa1;
      if (h1 === 0 && a1 === 0) pHt00 += pHt;
      if (h1 === a1) pHtDraw += pHt;
      const htRes = h1 > a1 ? '1' : h1 === a1 ? 'X' : '2';

      for (let h2 = 0; h2 <= 5; h2++) {
        const ph2 = pois(shLamH, h2);
        for (let a2 = 0; a2 <= 5; a2++) {
          const p = pHt * ph2 * pois(shLamA, a2);
          const ftH = h1 + h2;
          const ftA = a1 + a2;
          const ftRes = ftH > ftA ? '1' : ftH === ftA ? 'X' : '2';
          htFtProbs[`${htRes}/${ftRes}`] += p;
        }
      }
    }
  }

  // Blend with empirical historical odds-archive HT/FT if sufficient sample
  const archCount = extraStats.htFtSampleCount;
  if (archCount >= 15) {
    for (const k of Object.keys(htFtProbs)) {
      const emp = extraStats.htFtProbs[k] ?? 0;
      htFtProbs[k] = htFtProbs[k] * 0.72 + emp * 0.28;
    }
  }

  const normHtFtSum = Math.max(0.01, Object.values(htFtProbs).reduce((a, b) => a + b, 0));
  for (const k of Object.keys(htFtProbs)) {
    htFtProbs[k] /= normHtFtSum;
  }

  const HTFT_LABELS: Record<string, string> = {
    '1/1': `İY ${homeName} / MS ${homeName}`,
    'X/1': `İY Berabere / MS ${homeName}`,
    '2/1': `İY ${awayName} / MS ${homeName} (Geri Dönüş)`,
    '1/X': `İY ${homeName} / MS Berabere`,
    'X/X': 'İY Berabere / MS Berabere',
    '2/X': `İY ${awayName} / MS Berabere`,
    '1/2': `İY ${homeName} / MS ${awayName} (Geri Dönüş)`,
    'X/2': `İY Berabere / MS ${awayName}`,
    '2/2': `İY ${awayName} / MS ${awayName}`,
  };

  const buildHtFtRationale = (code: string): string => {
    const hEarly = advanced?.minuteDistribution.home.earlyGoalPct ?? 0;
    const hLate = advanced?.minuteDistribution.home.lateGoalPct ?? 0;
    const aEarly = advanced?.minuteDistribution.away.earlyGoalPct ?? 0;
    const aLate = advanced?.minuteDistribution.away.lateGoalPct ?? 0;
    if (code === '1/1') {
      return `${homeName} ilk yarı gol payı %${Math.round(hHtShare * 100)}${hEarly >= 22 ? ` (ilk 15 dk %${hEarly})` : ''} ve xG üstünlüğü (${lamH.toFixed(2)} vs ${lamA.toFixed(2)}) ile baştan sona önde bitirmeye yakın.`;
    }
    if (code === '2/2') {
      return `${awayName} deplasmanda erken baskı (${Math.round(aHtShare * 100)}% İY payı${aEarly >= 22 ? `, ilk 15 dk %${aEarly}` : ''}) ile devreyi de önde kapatabilir.`;
    }
    if (code === 'X/1') {
      return `İlk yarı dengeli geçmeye aday (%${Math.round(pHtDraw * 100)} İY X); ${homeName} ikinci yarı ağırlığını koyuyor${hLate >= 30 ? ` (75'+ gol %${hLate})` : ''}.`;
    }
    if (code === 'X/2') {
      return `İlk devrede denge ihtimali yüksek; ${awayName} ikinci yarı geçişleriyle${aLate >= 30 ? ` (geç gol %${aLate})` : ''} maçı koparabilir.`;
    }
    if (code === 'X/X') {
      return `İki takımın da savunma dengesi öne çıkıyor; düşük tempolu ilk yarı sonrası eşitlik ihtimali güçlü.`;
    }
    return `Devre bazlı gol zamanlaması (${homeName} %${Math.round(hHtShare * 100)} İY, ${awayName} %${Math.round(aHtShare * 100)} İY) ve Poisson matrisi sonucu.`;
  };

  const topPicks: HtFtOutcomeItem[] = Object.entries(htFtProbs)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([code, prob]) => ({
      code,
      label: HTFT_LABELS[code] || code,
      probPct: Math.round(prob * 1000) / 10,
      fairOdds: round2(1 / Math.max(0.04, prob)),
      rationale: buildHtFtRationale(code),
    }));

  const htOver05Prob = clamp(1 - pHt00, 0.35, 0.92);
  const htOver05Pct = Math.round(htOver05Prob * 100);
  const htDrawPct = Math.round(pHtDraw * 100);

  // --- 2. KORNER TAHMİNİ ---
  const hSt = advanced?.styleMetrics.home;
  const aSt = advanced?.styleMetrics.away;

  const baseHCorner =
    hSt?.avgCornersFor !== null && hSt?.avgCornersFor !== undefined && aSt?.avgCornersAgainst !== null && aSt?.avgCornersAgainst !== undefined
      ? (hSt.avgCornersFor + aSt.avgCornersAgainst) / 2
      : hSt?.avgCornersFor ?? aSt?.avgCornersAgainst ?? (4.5 + (lamH - 1.2) * 0.95);
  const baseACorner =
    aSt?.avgCornersFor !== null && aSt?.avgCornersFor !== undefined && hSt?.avgCornersAgainst !== null && hSt?.avgCornersAgainst !== undefined
      ? (aSt.avgCornersFor + hSt.avgCornersAgainst) / 2
      : aSt?.avgCornersFor ?? hSt?.avgCornersAgainst ?? (3.8 + (lamA - 1.0) * 0.9);

  let expHCorner = baseHCorner;
  let expACorner = baseACorner;
  if (hSt?.ppda !== null && hSt?.ppda !== undefined && hSt.ppda <= 9.5) expHCorner *= 1.09;
  if (aSt?.ppda !== null && aSt?.ppda !== undefined && aSt.ppda <= 9.5) expACorner *= 1.09;
  if ((hSt?.avgShots ?? 0) >= 14.5) expHCorner += 0.35;
  if ((aSt?.avgShots ?? 0) >= 13.5) expACorner += 0.35;
  if (context.weather?.isAdverse) {
    expHCorner += 0.35;
    expACorner += 0.35;
  }

  let expTotalCorners = expHCorner + expACorner;
  const archiveCornerRef = extraStats.avgMatchedCorners ?? extraStats.leagueAvgCorners;
  if (archiveCornerRef !== null) {
    const w = extraStats.avgMatchedCorners !== null ? 0.22 : 0.12;
    expTotalCorners = expTotalCorners * (1 - w) + archiveCornerRef * w;
  }
  expTotalCorners = round2(clamp(expTotalCorners, 6.2, 14.2));
  const cornerShareH = expHCorner / Math.max(1, expHCorner + expACorner);
  const expectedHomeCorners = round2(expTotalCorners * cornerShareH);
  const expectedAwayCorners = round2(expTotalCorners - expectedHomeCorners);

  const pC85 = overdispersedOverProb(expTotalCorners, 8.5, 1.25);
  const pC95 = overdispersedOverProb(expTotalCorners, 9.5, 1.25);
  const pC105 = overdispersedOverProb(expTotalCorners, 10.5, 1.25);
  const pC95Under = clamp(1 - pC95, 0.06, 0.94);

  const cornerLines = [
    { label: '8.5 Korner Üst', probPct: Math.round(pC85 * 100), fairOdds: round2(1 / pC85) },
    { label: '9.5 Korner Üst', probPct: Math.round(pC95 * 100), fairOdds: round2(1 / pC95) },
    { label: '10.5 Korner Üst', probPct: Math.round(pC105 * 100), fairOdds: round2(1 / pC105) },
    { label: '9.5 Korner Alt', probPct: Math.round(pC95Under * 100), fairOdds: round2(1 / pC95Under) },
  ];

  let recCornerLabel = '8.5 Korner Üst';
  let recCornerProb = pC85;
  if (expTotalCorners >= 10.3) {
    recCornerLabel = '9.5 Korner Üst';
    recCornerProb = pC95;
  } else if (expTotalCorners <= 8.55) {
    recCornerLabel = '9.5 Korner Alt';
    recCornerProb = pC95Under;
  }
  const cornerDominantSide =
    expectedHomeCorners >= expectedAwayCorners + 0.8
      ? `${homeName} (${expectedHomeCorners.toFixed(1)} korner)`
      : expectedAwayCorners >= expectedHomeCorners + 0.8
      ? `${awayName} (${expectedAwayCorners.toFixed(1)} korner)`
      : `Dengeli (${expectedHomeCorners.toFixed(1)} - ${expectedAwayCorners.toFixed(1)})`;

  // --- 3. SARI KART TAHMİNİ ---
  const hYellow =
    hSt?.avgYellowCards ?? (hSt?.avgFouls ? round2(hSt.avgFouls * 0.175) : null) ?? 1.95;
  const aYellow =
    aSt?.avgYellowCards ?? (aSt?.avgFouls ? round2(aSt.avgFouls * 0.175) : null) ?? 2.1;
  const teamYellowSum = hYellow + aYellow;

  const refYellow = context.referee.avgYellowCards ?? leagueCardAvg.avgYellow ?? 4.1;
  const hasRealRef = Boolean(context.referee.name && context.referee.avgYellowCards !== null);
  let expYellow = hasRealRef
    ? teamYellowSum * 0.52 + refYellow * 0.48
    : teamYellowSum * 0.72 + refYellow * 0.28;

  if (
    context.motivation.home.motivationLevel === 'Kritik' &&
    context.motivation.away.motivationLevel === 'Kritik'
  ) {
    expYellow += 0.55;
  } else if (
    context.motivation.home.motivationLevel === 'Kritik' ||
    context.motivation.away.motivationLevel === 'Kritik'
  ) {
    expYellow += 0.25;
  }
  if ((hSt?.ppda ?? 12) <= 9.5 || (aSt?.ppda ?? 12) <= 9.5) expYellow += 0.3;
  if (context.weather?.isAdverse) expYellow += 0.22;

  expYellow = round2(clamp(expYellow, 2.2, 7.1));
  const yShareH = hYellow / Math.max(0.5, teamYellowSum);
  const expectedHomeYellow = round2(expYellow * yShareH);
  const expectedAwayYellow = round2(expYellow - expectedHomeYellow);

  const pY35 = poissonOverProb(expYellow, 3.5);
  const pY45 = poissonOverProb(expYellow, 4.5);
  const pY55 = poissonOverProb(expYellow, 5.5);
  const pY45Under = clamp(1 - pY45, 0.06, 0.94);

  const yellowLines = [
    { label: '3.5 Sarı Kart Üst', probPct: Math.round(pY35 * 100), fairOdds: round2(1 / pY35) },
    { label: '4.5 Sarı Kart Üst', probPct: Math.round(pY45 * 100), fairOdds: round2(1 / pY45) },
    { label: '5.5 Sarı Kart Üst', probPct: Math.round(pY55 * 100), fairOdds: round2(1 / pY55) },
    { label: '4.5 Sarı Kart Alt', probPct: Math.round(pY45Under * 100), fairOdds: round2(1 / pY45Under) },
  ];

  let recYellowLabel = '3.5 Sarı Kart Üst';
  let recYellowProb = pY35;
  if (expYellow >= 4.7) {
    recYellowLabel = '4.5 Sarı Kart Üst';
    recYellowProb = pY45;
  } else if (expYellow <= 3.55) {
    recYellowLabel = '4.5 Sarı Kart Alt';
    recYellowProb = pY45Under;
  }

  const refereeInfluenceNote = context.referee.name
    ? `${context.referee.name}${context.referee.avgYellowCards !== null ? ` (${context.referee.avgYellowCards.toFixed(2)} sarı/maç)` : ' (kart ort. bekleniyor)'}`
    : leagueCardAvg.avgYellow !== null
    ? `Hakem atanmadı · Lig ortalaması ${leagueCardAvg.avgYellow.toFixed(2)} sarı/maç`
    : 'Hakem atanmadığı için takım faul ve kart ortalaması baz alındı';

  // --- 4. KIRMIZI KART RİSKİ ---
  const recentRedSum = (hSt?.totalRedCardsRecent ?? 0) + (aSt?.totalRedCardsRecent ?? 0);
  const refRed = context.referee.avgRedCards ?? leagueCardAvg.avgRed ?? 0.17;
  const totalFoulsAvg = (hSt?.avgFouls ?? 11.5) + (aSt?.avgFouls ?? 11.5);

  let redProb = clamp(refRed * 0.88, 0.11, 0.25);
  redProb += Math.min(0.13, recentRedSum * 0.042);
  if (expYellow >= 5.1) redProb += 0.055;
  else if (expYellow >= 4.5) redProb += 0.03;
  if (totalFoulsAvg >= 26) redProb += 0.04;
  if (
    context.motivation.home.motivationLevel === 'Kritik' &&
    context.motivation.away.motivationLevel === 'Kritik'
  ) {
    redProb += 0.04;
  }
  const redProbClamped = clamp(redProb, 0.09, 0.45);
  const redProbPct = Math.round(redProbClamped * 100);
  const redRiskLevel: RedCardPredictionSummary['riskLevel'] =
    redProbPct >= 32 ? 'Kritik' : redProbPct >= 24 ? 'Yüksek' : redProbPct >= 17 ? 'Orta' : 'Düşük';
  const redRecommendedPick =
    redProbPct >= 26 ? 'Kırmızı Kart Çıkabilir (Risk Yüksek)' : 'Kırmızı Kart Çıkmaz';

  const redReasons: string[] = [];
  if (context.referee.avgRedCards !== null) {
    redReasons.push(`Hakem ${context.referee.avgRedCards.toFixed(2)} KK/maç`);
  } else if (leagueCardAvg.avgRed !== null) {
    redReasons.push(`Lig KK ort. ${leagueCardAvg.avgRed.toFixed(2)}`);
  }
  if (recentRedSum > 0) {
    redReasons.push(`Son 5 maçta toplam ${recentRedSum} kırmızı kart`);
  }
  if (totalFoulsAvg >= 24) {
    redReasons.push(`Maç başı ~${totalFoulsAvg.toFixed(1)} faul sertliği`);
  }

  return {
    htFt: {
      topPicks,
      htOver05Pct,
      htOver05FairOdds: round2(1 / htOver05Prob),
      htDrawPct,
      htHomeSharePct: Math.round(hHtShare * 100),
      htAwaySharePct: Math.round(aHtShare * 100),
      archiveSampleCount: archCount,
      summaryNote: `${homeName} gollerinin %${Math.round(hHtShare * 100)}'ini, ${awayName} %${Math.round(aHtShare * 100)}'ini ilk yarıda üretiyor · İY 0.5 Üst ihtimali %${htOver05Pct}${archCount >= 15 ? ` (${archCount} arşiv maçı dahil)` : ''}.`,
    },
    corners: {
      expectedTotal: expTotalCorners,
      expectedHome: expectedHomeCorners,
      expectedAway: expectedAwayCorners,
      recommendedPick: recCornerLabel,
      recommendedProbPct: Math.round(recCornerProb * 100),
      fairOdds: round2(1 / recCornerProb),
      cornerDominantSide,
      lines: cornerLines,
      rationale: `${homeName} (${hSt?.avgCornersFor?.toFixed(1) ?? '-'} lehine / ${hSt?.avgCornersAgainst?.toFixed(1) ?? '-'} aleyhine) ve ${awayName} (${aSt?.avgCornersFor?.toFixed(1) ?? '-'} / ${aSt?.avgCornersAgainst?.toFixed(1) ?? '-'}) korner ortalamaları${context.weather?.isAdverse ? ' + olumsuz hava faktörü' : ''} ile toplam ${expTotalCorners.toFixed(1)} korner bekleniyor.`,
    },
    yellowCards: {
      expectedTotal: expYellow,
      expectedHome: expectedHomeYellow,
      expectedAway: expectedAwayYellow,
      recommendedPick: recYellowLabel,
      recommendedProbPct: Math.round(recYellowProb * 100),
      fairOdds: round2(1 / recYellowProb),
      refereeInfluenceNote,
      lines: yellowLines,
      rationale: `Takım kart ortalamaları (${hYellow.toFixed(1)} + ${aYellow.toFixed(1)}) ile ${refereeInfluenceNote} harmanlanarak ~${expYellow.toFixed(1)} sarı kart öngörüldü.`,
    },
    redCard: {
      probPct: redProbPct,
      fairOdds: round2(1 / redProbClamped),
      riskLevel: redRiskLevel,
      recommendedPick: redRecommendedPick,
      recentRedSum,
      refereeRedAvg: context.referee.avgRedCards,
      rationale:
        redReasons.length > 0
          ? `${redReasons.join(' · ')}.`
          : 'Standart lig disiplin ve faul temposu; olağan dışı kırmızı kart sinyali yok.',
    },
    dataSourcesNote: `Dakika bazlı gol zamanlaması, son ${advanced?.sampleMatchesCount ?? 5} maç korner/kart/faul boxscore ortalamaları${context.referee.name ? `, hakem ${context.referee.name} arşivi` : ''}${archCount >= 15 ? ` ve ${archCount} benzer oranlı İY/MS arşiv maçı` : ''} kullanılarak hesaplandı.`,
  };
}

// =========================================================================
// 5. Golden Crystal Detector (💎 CANLI vs MAÇ ÖNCESİ ALTIN FIRSAT)
// =========================================================================
function buildGoldenSignals(params: {
  homeName: string;
  awayName: string;
  liveCtx: LiveMatchContext;
  droppingOdds: DroppingOddsAnalysis;
  oddsArchive: OddsArchiveMatchResult;
  valueBet: ValueBetAnalysis;
  advanced?: AdvancedMatchAnalytics;
  context: ContextualSquadAnalysis;
  specificPredictions?: SpecificPrematchPredictions;
  iddaaQuote?: IddaaMarketQuote | null;
}): GoldenSignal[] {
  const { homeName, awayName, liveCtx, droppingOdds, oddsArchive, valueBet, advanced, context, specificPredictions, iddaaQuote } = params;
  const signals: GoldenSignal[] = [];

  // --- CASE A: FINISHED MATCH ---
  if (liveCtx.isFinished) {
    signals.push({
      id: 'sig-finished',
      title: `Maç Tamamlandı · Nihai Skor ${liveCtx.homeScore}-${liveCtx.awayScore}`,
      badge: 'DİKKAT',
      category: 'Dakika',
      plainSummary: `${homeName} - ${awayName} karşılaşması sona erdiği için yeni bahis fırsatı üretilmez; yukarıdaki veriler maç sonu performans özeti niteliğindedir.`,
      bettingTip: 'Bu verileri takımların bir sonraki fikstür maçlarını değerlendirirken referans alabilirsiniz.',
      targetTab: 'stats',
    });
    return signals;
  }

  // --- CASE B: LIVE MATCH (STRICTLY SCORE-, MINUTE-, RED-CARD- & LIVE-TEMPO-BASED) ---
  if (liveCtx.isLive) {
    const curTotal = liveCtx.homeScore + liveCtx.awayScore;
    const nextLine = liveCtx.liveNextLine ?? curTotal + 0.5;
    const scoreDiff = Math.abs(liveCtx.homeScore - liveCtx.awayScore);
    const trailingTeam =
      liveCtx.homeScore < liveCtx.awayScore
        ? { name: homeName, score: liveCtx.homeScore, opp: awayName, oppScore: liveCtx.awayScore }
        : liveCtx.awayScore < liveCtx.homeScore
        ? { name: awayName, score: liveCtx.awayScore, opp: homeName, oppScore: liveCtx.homeScore }
        : null;
    const leadingTeam =
      liveCtx.homeScore > liveCtx.awayScore
        ? homeName
        : liveCtx.awayScore > liveCtx.homeScore
        ? awayName
        : null;

    // 1. Live Red Card Imbalance (Highest live priority)
    if (liveCtx.homeRedCards !== liveCtx.awayRedCards) {
      const advSide =
        liveCtx.awayRedCards > liveCtx.homeRedCards
          ? { name: homeName, score: liveCtx.homeScore, oppScore: liveCtx.awayScore, opp: awayName, cards: liveCtx.awayRedCards }
          : { name: awayName, score: liveCtx.awayScore, oppScore: liveCtx.homeScore, opp: homeName, cards: liveCtx.homeRedCards };
      const isGoldenRed = liveCtx.minuteNum <= 83 && advSide.score - advSide.oppScore >= -1;
      signals.push({
        id: 'sig-live-red',
        title: `Canlı Kırmızı Kart Avantajı: ${advSide.name} (${liveCtx.minuteNum}' · ${liveCtx.homeScore}-${liveCtx.awayScore})`,
        badge: isGoldenRed ? 'ALTIN FIRSAT' : 'AVANTAJLI',
        category: 'Kadro',
        plainSummary: `${advSide.opp} şu an sahada eksik (${advSide.cards} kırmızı kart). ${advSide.name} sayısal üstünlükle rakip yarı sahada çok daha fazla boşluk bulacaktır.`,
        bettingTip: `${advSide.name} Sıradaki Gol (${advSide.score + 0.5} Üst) veya ${advSide.name} Korner Üstü avantajlı.`,
        targetTab: 'stats',
      });
    }

    // 2. Live Score & Minute Pressure (Trailing by 1 or Tied vs Blowout Control)
    if (scoreDiff <= 1 && liveCtx.minuteNum >= 48 && liveCtx.minuteNum <= 88) {
      if (trailingTeam) {
        const trailingShots =
          trailingTeam.name === homeName ? liveCtx.homeShots ?? 0 : liveCtx.awayShots ?? 0;
        const trailingLiveXg =
          trailingTeam.name === homeName
            ? advanced?.xg.home.matchXg ?? 0
            : advanced?.xg.away.matchXg ?? 0;
        const isGoldenChase =
          liveCtx.minuteNum >= 68 &&
          liveCtx.minuteNum <= 84 &&
          (trailingShots >= 5 || trailingLiveXg >= 0.65);
        signals.push({
          id: 'sig-live-chase',
          title: `Tek Farklı Geride Baskısı (${liveCtx.minuteNum}' · ${liveCtx.homeScore}-${liveCtx.awayScore}): ${trailingTeam.name}`,
          badge: isGoldenChase ? 'ALTIN FIRSAT' : 'AVANTAJLI',
          category: 'Dakika',
          plainSummary: `${trailingTeam.name} sadece 1 gol geride olduğu için son bölümde savunmayı boşaltıp yükleniyor. Hem beraberlik golü hem de kontradan fark golü ihtimali yüksek.`,
          bettingTip: `Canlı ${nextLine} Üst (Sıradaki Gol) veya ${trailingTeam.name} ${trailingTeam.score + 0.5} Üst değerlendirilebilir.`,
          targetTab: 'valueContext',
        });
      } else {
        signals.push({
          id: 'sig-live-draw-push',
          title: `Berabere Son Bölüm Temposu (${liveCtx.minuteNum}' · ${liveCtx.homeScore}-${liveCtx.awayScore})`,
          badge: 'AVANTAJLI',
          category: 'Dakika',
          plainSummary: `Skor ${liveCtx.homeScore}-${liveCtx.awayScore} dengede. Kalan sürede iki takım da galibiyet golü için risk almaya başlayacaktır.`,
          bettingTip: `Canlı ${nextLine} Üst (Sıradaki Gol) için uygun oyun senaryosu.`,
          targetTab: 'valueContext',
        });
      }
    } else if (scoreDiff >= 2 && liveCtx.minuteNum >= 70 && leadingTeam) {
      signals.push({
        id: 'sig-live-control',
        title: `Farklı Skor Koruması (${liveCtx.minuteNum}' · ${liveCtx.homeScore}-${liveCtx.awayScore})`,
        badge: 'DİKKAT',
        category: 'Dakika',
        plainSummary: `${leadingTeam} ${scoreDiff} farkla önde ve maçın son bölümüne girildi. Öndeki takım tempoyu düşürüp top çevirebilir; üst gollerde temkinli olunmalı.`,
        bettingTip: `Riskli yeni gol yerine Canlı ${nextLine} Alt veya ${leadingTeam} Maç Sonucu koruma tarafı daha güvenli.`,
        targetTab: 'stats',
      });
    }

    // 3. Live In-Match xG Gap (ONLY comparing THIS match's live matchXg against THIS match's live score)
    const liveSides = [
      {
        profile: advanced?.xg.home,
        score: liveCtx.homeScore,
        shots: liveCtx.homeShots,
      },
      {
        profile: advanced?.xg.away,
        score: liveCtx.awayScore,
        shots: liveCtx.awayShots,
      },
    ];
    for (const s of liveSides) {
      const mXg = s.profile?.matchXg ?? null;
      const liveGap = mXg !== null ? mXg - s.score : 0;
      if (
        s.profile &&
        mXg !== null &&
        liveGap >= 0.70 &&
        liveCtx.minuteNum >= 20 &&
        liveCtx.minuteNum <= 86
      ) {
        const isGoldenLiveXg =
          liveGap >= 0.90 && liveCtx.minuteNum >= 25 && liveCtx.minuteNum <= 84;
        signals.push({
          id: `sig-live-xg-${s.profile.teamName}`,
          title: `Canlı Pozisyon Baskısı: ${s.profile.teamName} (${liveCtx.minuteNum}' · ${s.score} Gol)`,
          badge: isGoldenLiveXg ? 'ALTIN FIRSAT' : 'AVANTAJLI',
          category: 'xG',
          plainSummary: `${s.profile.teamName} bu maçta şu ana kadar ${mXg.toFixed(2)} net gol pozisyonu (xG) üretti${s.shots ? ` (${s.shots} şut)` : ''} ama skoruna sadece ${s.score} gol yazdırabildi (+${liveGap.toFixed(2)} xG farkı).`,
          bettingTip: `Mevcut skora göre ${s.profile.teamName} ${s.score + 0.5} Üst (Sıradaki Gol) ve Canlı ${nextLine} Üst avantajlı.`,
          targetTab: 'analytics',
        });
      }
    }

    // 4. Live Pressing & Corner Advantage (Score-aware: pressing team not comfortably ahead by 2+ goals)
    if (liveCtx.minuteNum <= 86) {
      const hPpda = advanced?.styleMetrics.home.ppda ?? null;
      const aPpda = advanced?.styleMetrics.away.ppda ?? null;
      const homePressing =
        liveCtx.homeScore - liveCtx.awayScore <= 1 &&
        ((hPpda !== null && hPpda <= 9.5) || (liveCtx.homeCorners !== null && liveCtx.homeCorners >= 5));
      const awayPressing =
        liveCtx.awayScore - liveCtx.homeScore <= 1 &&
        ((aPpda !== null && aPpda <= 9.5) || (liveCtx.awayCorners !== null && liveCtx.awayCorners >= 5));

      if (homePressing || awayPressing) {
        const pick = homePressing
          ? { name: homeName, score: liveCtx.homeScore, ppda: hPpda, corners: liveCtx.homeCorners }
          : { name: awayName, score: liveCtx.awayScore, ppda: aPpda, corners: liveCtx.awayCorners };
        signals.push({
          id: 'sig-live-corner-press',
          title: `Canlı Baskı & Korner Fırsatı: ${pick.name} (${liveCtx.minuteNum}')`,
          badge: 'AVANTAJLI',
          category: 'PPDA',
          plainSummary: `${pick.name} ${pick.score <= (pick.name === homeName ? liveCtx.awayScore : liveCtx.homeScore) ? 'skoru çevirmek için ' : ''}rakibi boğan ön alan baskısı kuruyor${pick.corners !== null ? ` (Bu maç korner: ${pick.corners})` : ''}${pick.ppda !== null ? ` · PPDA ${pick.ppda.toFixed(1)}` : ''}.`,
          bettingTip: `${pick.name} Sıradaki Korner / Korner Üstü ve ${pick.name} ${pick.score + 0.5} Üst seçenekleri avantajlı.`,
          targetTab: 'analytics',
        });
      }
    }

    // 5. Live Late-Goal DNA confirmation (ONLY in 55'-88' with close score)
    const hMin = advanced?.minuteDistribution.home;
    const aMin = advanced?.minuteDistribution.away;
    if (hMin && aMin && liveCtx.minuteNum >= 55 && liveCtx.minuteNum <= 88 && scoreDiff <= 1) {
      const maxLate = Math.max(hMin.lateGoalPct, aMin.lateGoalPct);
      const stopTotal = hMin.stoppageTimeCount + aMin.stoppageTimeCount;
      if (maxLate >= 32 || stopTotal >= 3) {
        signals.push({
          id: 'sig-live-late-dna',
          title: `Canlı 75'+ & Uzatma Gol Eğilimi (${liveCtx.minuteNum}' · ${liveCtx.homeScore}-${liveCtx.awayScore})`,
          badge: 'AVANTAJLI',
          category: 'Dakika',
          plainSummary: `Skor hala ortada (${liveCtx.homeScore}-${liveCtx.awayScore}) ve iki takımın son maçlarında 75' sonrası (%${maxLate}) ile uzatma golleri (${stopTotal} gol) çok yoğun.`,
          bettingTip: `Son düdüğe kadar Canlı ${nextLine} Üst (Sıradaki Gol) için güçlü tarihsel destek var.`,
          targetTab: 'analytics',
        });
      }
    }

    // 6. Live Value Signal (ONLY from genuine reliable live line; never high-risk longshots)
    const liveValPick = valueBet.options.find(
      (o) =>
        !o.isSettled &&
        o.isValue &&
        o.riskTier !== 'high_risk' &&
        o.modelProbPct >= 42 &&
        (o.bookmakerOdds ?? 99) <= 3.2 &&
        (o.valueMultiplier ?? 0) >= 1.08 &&
        (o.valueMultiplier ?? 0) <= 1.55 &&
        (o.market.startsWith('Canlı ') || (curTotal <= 1 && o.market === '1.5 Üst'))
    );
    if (liveValPick && liveCtx.minuteNum <= 86) {
      const isGoldenLiveVal =
        liveValPick.riskTier === 'ideal' &&
        liveValPick.modelProbPct >= 54 &&
        (liveValPick.bookmakerOdds ?? 99) <= 2.35 &&
        (liveValPick.valueMultiplier ?? 0) >= 1.12 &&
        liveCtx.minuteNum <= 84;
      signals.push({
        id: 'sig-live-value',
        title: `Canlı Oran Avantajı: ${liveValPick.market}`,
        badge: isGoldenLiveVal ? 'ALTIN FIRSAT' : 'AVANTAJLI',
        category: 'Value',
        plainSummary: `${liveCtx.minuteNum}' skoru (${liveCtx.homeScore}-${liveCtx.awayScore}) ve kalan süre temposuna göre gerçekleşme ihtimali %${liveValPick.modelProbPct.toFixed(0)} (Adil: ${liveValPick.fairOdds.toFixed(2)}, Büro: ${liveValPick.bookmakerOdds?.toFixed(2)}).`,
        bettingTip: `Oran ${liveValPick.bookmakerOdds?.toFixed(2)} ile %${liveValPick.modelProbPct.toFixed(0)} güven ve ${liveValPick.valueMultiplier?.toFixed(2)}x değer çarpanı dengeli; büronuzdaki oran eşleşiyorsa değerlendirilebilir.`,
        targetTab: 'valueContext',
      });
    }

    // 7. Stoppage Time / Closing Minutes Guidance (88'+) when earlier minute triggers closed
    if (liveCtx.minuteNum >= 88 && signals.length === 0) {
      if (scoreDiff <= 1) {
        signals.push({
          id: 'sig-live-stoppage-close',
          title: `Uzatma / Son Dakika Gerilimi (${liveCtx.minuteNum}' · ${liveCtx.homeScore}-${liveCtx.awayScore})`,
          badge: 'DİKKAT',
          category: 'Dakika',
          plainSummary: `Karşılaşmada normal süre dolmak üzere ve skor ${liveCtx.homeScore}-${liveCtx.awayScore} (fark ${scoreDiff}). Uzatma dakikalarında her an sonuç değiştirebilecek son baskı var.`,
          bettingTip: `Kalan kısa sürede Canlı ${nextLine} Üst sürpriz/uzatma golü kovalayanlar dışındaki tüm yüksek riskli tercihlerde temkinli olunmalı.`,
          targetTab: 'valueContext',
        });
      } else if (leadingTeam) {
        signals.push({
          id: 'sig-live-closing-lock',
          title: `Son Dakika Skor Kontrolü (${liveCtx.minuteNum}' · ${liveCtx.homeScore}-${liveCtx.awayScore})`,
          badge: 'DİKKAT',
          category: 'Dakika',
          plainSummary: `${leadingTeam} ${scoreDiff} farkla önde ve maç bitmek üzere; oyunda tempo düşüşü beklenir.`,
          bettingTip: `Canlı ${nextLine} Alt veya mevcut skorun korunması yönü daha mantıklıdır.`,
          targetTab: 'stats',
        });
      }
    }

    return signals.slice(0, 5);
  }

  // --- CASE C: PRE-MATCH GOLDEN SIGNALS ---
  // Strict Multi-Factor Confluence Rules: high odds / single formula gap NEVER equals ALTIN FIRSAT!
  const hPpda = advanced?.styleMetrics.home.ppda ?? null;
  const aPpda = advanced?.styleMetrics.away.ppda ?? null;
  const hXgRecent = advanced?.xg.home.recentAvgXg ?? 0;
  const aXgRecent = advanced?.xg.away.recentAvgXg ?? 0;
  const combinedXgSum = (advanced?.xg.home.recentAvgXg ?? 1.15) + (advanced?.xg.away.recentAvgXg ?? 1.15);
  const hMiss = context.squadImpact.home.missingImpactPct;
  const aMiss = context.squadImpact.away.missingImpactPct;
  const hFat = context.fatigue.home;
  const aFat = context.fatigue.away;
  const preHomeOdd =
    iddaaQuote?.homeOdd ?? droppingOdds.items.find((i) => i.selection.startsWith('MS 1'))?.currentOdds ?? null;
  const preAwayOdd =
    iddaaQuote?.awayOdd ?? droppingOdds.items.find((i) => i.selection.startsWith('MS 2'))?.currentOdds ?? null;
  const sharpDrop = droppingOdds.items
    .filter((i) => (i.changePct ?? 0) <= -6)
    .sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0))[0];

  // 1. Value Bet Signal (Pre-Match — requires multi-factor confluence for ALTIN FIRSAT)
  if (
    valueBet.bestPick?.isValue &&
    !valueBet.bestPick.isSettled &&
    valueBet.bestPick.riskTier !== 'high_risk' &&
    valueBet.bestPick.modelProbPct >= 44 &&
    (valueBet.bestPick.bookmakerOdds ?? 99) <= 3.1 &&
    (valueBet.bestPick.valueMultiplier ?? 0) >= 1.05 &&
    (valueBet.bestPick.valueMultiplier ?? 0) <= 1.35
  ) {
    const bp = valueBet.bestPick;
    const odd = bp.bookmakerOdds ?? 99;
    const mult = bp.valueMultiplier ?? 0;
    const mLower = bp.market.toLowerCase();

    const isGoalOrBtts = mLower.includes('üst') || mLower.includes('kg var');
    const isSidePick = mLower.startsWith('ms 1') || mLower.startsWith('ms 2');
    const isExtremeUnderdogMismatch =
      (preHomeOdd !== null && preHomeOdd >= 4.2) || (preAwayOdd !== null && preAwayOdd >= 4.2);

    const hasGoalConfluence =
      !context.weather?.isAdverse &&
      ((hXgRecent >= 1.15 && aXgRecent >= 1.0 && combinedXgSum >= 2.55) ||
        (oddsArchive.matchedCount >= 20 &&
          (mLower.includes('1.5') ? oddsArchive.over15Pct >= 76 : oddsArchive.over25Pct >= 62)) ||
        (hPpda !== null && aPpda !== null && hPpda <= 10.5 && aPpda <= 10.5)) &&
      !(mLower.includes('kg var') && (isExtremeUnderdogMismatch || Math.min(hXgRecent, aXgRecent) < 1.05));

    const hasSideConfluence =
      (mLower.startsWith('ms 1') &&
        hXgRecent - aXgRecent >= 0.35 &&
        hMiss < 20 &&
        (aMiss >= 15 || aFat.fatigueScore >= 60 || (oddsArchive.matchedCount >= 20 && oddsArchive.homeWinPct >= 62))) ||
      (mLower.startsWith('ms 2') &&
        aXgRecent - hXgRecent >= 0.35 &&
        aMiss < 20 &&
        (hMiss >= 15 || hFat.fatigueScore >= 60 || (oddsArchive.matchedCount >= 20 && oddsArchive.awayWinPct >= 62)));

    const hasContradictingDrop = Boolean(
      sharpDrop &&
        ((isGoalOrBtts && /\balt\b/i.test(sharpDrop.selection)) ||
          (mLower.startsWith('ms 1') && /ms 2/i.test(sharpDrop.selection)) ||
          (mLower.startsWith('ms 2') && /ms 1/i.test(sharpDrop.selection)))
    );

    const isIdealGoldenVal =
      bp.riskTier === 'ideal' &&
      bp.modelProbPct >= 62 &&
      odd >= 1.22 &&
      odd <= 1.75 &&
      mult >= 1.05 &&
      mult <= 1.18 &&
      !hasContradictingDrop &&
      ((isGoalOrBtts && hasGoalConfluence) || (isSidePick && hasSideConfluence));

    const cautionReason = hasContradictingDrop
      ? `Piyasada ${sharpDrop?.selection} yönüne ters para girişi var; tek oran farkıyla Altın Fırsat verilmedi.`
      : odd > 1.75
      ? `Büro ${odd.toFixed(2)} oran açtıysa maçta gerçek risk payı vardır; yüksek oran tek başına Altın Fırsat sayılmaz.`
      : mult > 1.18
      ? `Model-büro farkı (${mult.toFixed(2)}x) geniş; kadro/lig farkı riskine karşı çoklu teyit beklenmeli.`
      : 'İstatistiksel oran avantajı mevcut ancak tam çoklu sinyal onayı oluşmadığı için Avantajlı sınıfında listelendi.';

    signals.push({
      id: 'sig-value',
      title: isIdealGoldenVal
        ? `Çoklu Onaylı Değerli Oran: ${bp.market}`
        : `Oran Avantajı Adayı: ${bp.market}`,
      badge: isIdealGoldenVal ? 'ALTIN FIRSAT' : 'AVANTAJLI',
      category: 'Value',
      plainSummary: `Gerçekleşme ihtimali %${bp.modelProbPct.toFixed(0)} (Adil oran ${bp.fairOdds.toFixed(2)}); büro ${bp.bookmakerOdds?.toFixed(2)} açmış.`,
      bettingTip: isIdealGoldenVal
        ? `%${bp.modelProbPct.toFixed(0)} olasılık, 1.22–1.75 ideal oran bandı ve saha/arşiv verilerinin ortak onayıyla dengeli fırsat (${bp.valueMultiplier?.toFixed(2)}x).`
        : `${cautionReason}`,
      targetTab: 'valueContext',
    });
  }

  // 2. PPDA High Pressing & Corner/Card/Goal Advantage
  if (hPpda !== null && aPpda !== null && hPpda <= 10.5 && aPpda <= 10.5) {
    const isGoldenPpda =
      hPpda <= 9.5 && aPpda <= 9.5 && combinedXgSum >= 2.6 && !context.weather?.isAdverse;
    signals.push({
      id: 'sig-ppda-both',
      title: 'Çift Taraflı Ön Alan Baskısı (Yüksek Tempo)',
      badge: isGoldenPpda ? 'ALTIN FIRSAT' : 'AVANTAJLI',
      category: 'PPDA',
      plainSummary: `İki takım da rakibe pas izni vermeyen sert baskı kuruyor (PPDA: ${hPpda.toFixed(1)} ve ${aPpda.toFixed(1)} · Top. xG: ${combinedXgSum.toFixed(2)}). Top orta sahada durmaz, iki kale arası açık oynanır.`,
      bettingTip: 'KG Var, 2.5 Üst ve Yüksek Korner için güçlü tempo zemini.',
      targetTab: 'analytics',
    });
  } else {
    const pressingTeam =
      hPpda !== null && hPpda <= 9.5
        ? { name: homeName, val: hPpda, oppName: awayName, oppVal: aPpda }
        : aPpda !== null && aPpda <= 9.5
        ? { name: awayName, val: aPpda, oppName: homeName, oppVal: hPpda }
        : null;
    if (pressingTeam) {
      signals.push({
        id: 'sig-ppda-one',
        title: `Sert Ön Alan Baskısı: ${pressingTeam.name} (PPDA ${pressingTeam.val.toFixed(1)})`,
        badge: 'AVANTAJLI',
        category: 'PPDA',
        plainSummary: `${pressingTeam.name} rakibin oyun kurmasını boğan boğucu bir pres uyguluyor${pressingTeam.oppVal && pressingTeam.oppVal >= 13.5 ? ` (${pressingTeam.oppName} ise derinde bekliyor)` : ''}.`,
        bettingTip: `${pressingTeam.name} Korner Üstü, Takım Golü ve Rakibe Sarı Kart seçenekleri avantajlı.`,
        targetTab: 'analytics',
      });
    }
  }

  // 3. xG Explosion Signal (Pre-Match Gol Borcu Var — calibrated realistic thresholds)
  for (const [idx, side] of [advanced?.xg.home, advanced?.xg.away].entries()) {
    const sideMiss = idx === 0 ? hMiss : aMiss;
    const sideOdd = idx === 0 ? preHomeOdd : preAwayOdd;
    const isHeavyUnderdog = sideOdd !== null && sideOdd >= 4.2;
    const gap =
      side?.recentAvgXg !== null &&
      side?.recentAvgXg !== undefined &&
      side?.recentAvgGoalsFor !== null &&
      side?.recentAvgGoalsFor !== undefined
        ? round2(side.recentAvgXg - side.recentAvgGoalsFor)
        : 0;
    if (side && (side.recentAvgXg ?? 0) >= 1.45 && gap >= 0.45) {
      const isGoldenXg =
        (side.recentAvgXg ?? 0) >= 1.7 && gap >= 0.65 && sideMiss < 22 && !isHeavyUnderdog;
      signals.push({
        id: `sig-xg-${side.teamName}`,
        title: `Gol Patlamasına Hazır: ${side.teamName}`,
        badge: isGoldenXg ? 'ALTIN FIRSAT' : 'AVANTAJLI',
        category: 'xG',
        plainSummary: `${side.teamName} son maçlarda ortalama ${side.recentAvgXg?.toFixed(2) ?? '-'} net gol pozisyonu (xG) üretmiş ama sadece ${side.recentAvgGoalsFor?.toFixed(2) ?? '-'} gol atabilmiş (+${gap.toFixed(2)} gol borcu).`,
        bettingTip: isHeavyUnderdog
          ? `${side.teamName} son maçlarda pozisyon üretmiş olsa da bu eşleşmede yüksek oranlı zayıf taraf; taraf golü öncesi maç içi şut baskısı takip edilmeli.`
          : `${side.teamName} Takım Golü (0.5 Üst / 1.5 Üst) için güçlü pozisyon üretim sinyali.`,
        targetTab: 'analytics',
      });
    }
  }

  // 4. Dropping Odds (Pre-Match Smart Money Flow)
  if (sharpDrop) {
    signals.push({
      id: 'sig-drop',
      title: `Sert Oran Düşüşü: ${sharpDrop.selection}`,
      badge: 'DİKKAT',
      category: 'Oran',
      plainSummary: `Açılışta ${sharpDrop.openOdds?.toFixed(2)} olan oran piyasadaki yoğun para girişi sonrası ${sharpDrop.currentOdds?.toFixed(2)} seviyesine (%${Math.abs(sharpDrop.changePct ?? 0).toFixed(1)} düşüş) indi.`,
      bettingTip: 'Bürolar bu tercihten kaçıyor; kupon öncesi mutlaka dikkate alınmalı.',
      targetTab: 'valueContext',
    });
  }

  // 5. Minute Distribution Fast Start / Late Goal Advantage
  const hMin = advanced?.minuteDistribution.home;
  const aMin = advanced?.minuteDistribution.away;
  if (hMin && aMin) {
    const maxEarly = Math.max(hMin.earlyGoalPct, aMin.earlyGoalPct);
    const maxLate = Math.max(hMin.lateGoalPct, aMin.lateGoalPct);
    if (maxEarly >= 26) {
      const who = hMin.earlyGoalPct >= aMin.earlyGoalPct ? homeName : awayName;
      signals.push({
        id: 'sig-early-goal',
        title: `Erken Gol Alışkanlığı: ${who} (İlk 15 Dk %${maxEarly})`,
        badge: 'AVANTAJLI',
        category: 'Dakika',
        plainSummary: `${who} maçlarında atılan/yenilen gollerin %${maxEarly}’i ilk 15 dakikada geliyor; maça çok hızlı giriyorlar.`,
        bettingTip: 'İlk Yarı 0.5 Üst / İlk 15 Dakika Gol seçenekleri avantajlı.',
        targetTab: 'analytics',
      });
    } else if (maxLate >= 33 || hMin.stoppageTimeCount + aMin.stoppageTimeCount >= 3) {
      signals.push({
        id: 'sig-late-goal',
        title: `75'+ ve Uzatma Gol Potansiyeli Yüksek`,
        badge: 'AVANTAJLI',
        category: 'Dakika',
        plainSummary: `İki takımın son maçlarında son 15 dakika (%${maxLate}) ve 45+ uzatmalarda (${hMin.stoppageTimeCount + aMin.stoppageTimeCount} gol) gol trafiği çok yoğun.`,
        bettingTip: 'Maç içinde 70. dakikadan sonra Sonraki Gol (Üst) için ideal profil.',
        targetTab: 'analytics',
      });
    }
  }

  // 6. Squad Absence / Fatigue Imbalance
  if (hMiss >= 22 || aMiss >= 22) {
    const hurtTeam = hMiss >= aMiss ? homeName : awayName;
    const hurtPct = Math.max(hMiss, aMiss);
    const oppTeam = hurtTeam === homeName ? awayName : homeName;
    signals.push({
      id: 'sig-squad-hurt',
      title: `Kritik Gol Yükü Eksik: ${hurtTeam} (-%${hurtPct})`,
      badge: 'DİKKAT',
      category: 'Kadro',
      plainSummary: `${hurtTeam} takımında sezonun gol/asist üretiminin %${hurtPct}’ini çeken oyuncular kadroda yok.`,
      bettingTip: `${hurtTeam} gol yollarında zorlanabilir; ${oppTeam} yenilmezliği avantajlı.`,
      targetTab: 'valueContext',
    });
  } else if (aFat.fatigueScore >= 65 && hFat.fatigueScore <= 45) {
    signals.push({
      id: 'sig-fatigue',
      title: `Yorgunluk Avantajı: ${homeName} Daha Dinç`,
      badge: 'AVANTAJLI',
      category: 'Kadro',
      plainSummary: `${awayName} sadece ${aFat.restDays?.toFixed(1) ?? '-'} gün dinlenebildi${aFat.playedEuropeanMidweek ? ' ve hafta içi Avrupa maçına çıktı' : ''}.`,
      bettingTip: `Maçın son bölümünde ${homeName} fiziksel üstünlük kurabilir.`,
      targetTab: 'valueContext',
    });
  }

  // 7. Historical Odds Archive Strong Trend
  if (oddsArchive.matchedCount >= 20) {
    if (oddsArchive.over15Pct >= 80) {
      signals.push({
        id: 'sig-archive-o15',
        title: `Tarih Arşivi Onayı: %${oddsArchive.over15Pct} 1.5 Üst`,
        badge: 'AVANTAJLI',
        category: 'Arşiv',
        plainSummary: `Geçmiş sezonlarda bu ligde aynı açılış oranıyla oynanan ${oddsArchive.matchedCount} maçın %${oddsArchive.over15Pct}’inde en az 2 gol çıkmış.`,
        bettingTip: 'Piramit 1.5 Üst kuponu için istatistiksel olarak güçlü destek.',
        targetTab: 'valueContext',
      });
    } else if (oddsArchive.over25Pct >= 62) {
      signals.push({
        id: 'sig-archive-o25',
        title: `Tarih Arşivi Onayı: %${oddsArchive.over25Pct} 2.5 Üst`,
        badge: 'AVANTAJLI',
        category: 'Arşiv',
        plainSummary: `Bu açılış oranlarına sahip ${oddsArchive.matchedCount} benzer geçmiş maçın %${oddsArchive.over25Pct}’i 3+ golle sonuçlanmış.`,
        bettingTip: '2.5 Üst / KG Var için tarihsel oran arşivi yeşil ışık yakıyor.',
        targetTab: 'valueContext',
      });
    }
  }

  // 8. Specific Pre-Match Signals (İY/MS, Korner, Sarı Kart, Kırmızı Kart)
  if (specificPredictions) {
    const { corners, yellowCards, redCard, htFt } = specificPredictions;
    if (corners.recommendedProbPct >= 63 && corners.expectedTotal >= 10.0) {
      const iddaaCornerHighRisk =
        iddaaQuote?.cornerOverOdd !== null &&
        iddaaQuote?.cornerOverOdd !== undefined &&
        iddaaQuote.cornerOverOdd >= 1.85;
      const isGoldenCorner =
        corners.recommendedProbPct >= 72 &&
        corners.expectedTotal >= 10.8 &&
        !iddaaCornerHighRisk;
      signals.push({
        id: 'sig-spec-corner',
        title: `Maç Öncesi Korner Fırsatı: ${corners.recommendedPick} (%${corners.recommendedProbPct})`,
        badge: isGoldenCorner ? 'ALTIN FIRSAT' : 'AVANTAJLI',
        category: 'Özel',
        plainSummary: corners.rationale,
        bettingTip: `${corners.recommendedPick} (Adil Oran ${corners.fairOdds.toFixed(2)}${iddaaQuote?.cornerOverOdd ? ` · İddaa ${iddaaQuote.cornerLine}Ü: ${iddaaQuote.cornerOverOdd.toFixed(2)}` : ''}) · Üstünlük: ${corners.cornerDominantSide}.`,
        targetTab: 'valueContext',
      });
    }
    const hasRealRef = Boolean(context.referee.name && context.referee.avgYellowCards !== null);
    if (yellowCards.recommendedProbPct >= 62 && yellowCards.expectedTotal >= 4.65) {
      const isGoldenYellow =
        hasRealRef &&
        yellowCards.recommendedProbPct >= 72 &&
        yellowCards.expectedTotal >= 5.25;
      signals.push({
        id: 'sig-spec-yellow',
        title: `Kart Eğilimi Yüksek: ${yellowCards.recommendedPick} (%${yellowCards.recommendedProbPct})`,
        badge: isGoldenYellow ? 'ALTIN FIRSAT' : 'AVANTAJLI',
        category: 'Özel',
        plainSummary: yellowCards.rationale,
        bettingTip: `${yellowCards.recommendedPick} (Adil Oran ${yellowCards.fairOdds.toFixed(2)})${!hasRealRef ? ' · Hakem kart verisi bekleniyor' : ''}${redCard.probPct >= 26 ? ` · Kırmızı Kart riski %${redCard.probPct}` : ''}.`,
        targetTab: 'valueContext',
      });
    }
    if (redCard.probPct >= 27) {
      signals.push({
        id: 'sig-spec-red',
        title: `Kırmızı Kart Alarmı: %${redCard.probPct} (${redCard.riskLevel} Risk)`,
        badge: 'DİKKAT',
        category: 'Özel',
        plainSummary: redCard.rationale,
        bettingTip: `Sertlik kaynaklı kart/kırmızı kart piyasaları ve hakem kararlarına dikkat edilmeli (Adil Oran ${redCard.fairOdds.toFixed(2)}).`,
        targetTab: 'valueContext',
      });
    } else if (htFt.topPicks[0] && htFt.topPicks[0].probPct >= 34) {
      const top = htFt.topPicks[0];
      signals.push({
        id: 'sig-spec-htft',
        title: `İY/MS Öne Çıkan Senaryo: ${top.code} (%${top.probPct.toFixed(0)})`,
        badge: 'AVANTAJLI',
        category: 'Özel',
        plainSummary: top.rationale,
        bettingTip: `İY/MS ${top.code} (${top.label} · Adil Oran ${top.fairOdds.toFixed(2)}) · İY 0.5 Üst %${htFt.htOver05Pct}.`,
        targetTab: 'valueContext',
      });
    }
  }

  // Cap ALTIN FIRSAT badges at max 2 per match so only the strongest aligned signals stay golden
  let goldenCount = 0;
  const cappedSignals = signals.map((s) => {
    if (s.badge !== 'ALTIN FIRSAT') return s;
    goldenCount++;
    return goldenCount > 2 ? { ...s, badge: 'AVANTAJLI' as const } : s;
  });

  return cappedSignals.slice(0, 6);
}

// =========================================================================
// Orchestrator
// =========================================================================
export async function buildOddsValueAndContext(params: {
  eventId: string;
  leagueSlug: string;
  leagueName: string;
  homeName: string;
  awayName: string;
  matchDateIso: string;
  summary: any;
  homePlayers: Array<{ name: string; starter: boolean; redCards: number }>;
  awayPlayers: Array<{ name: string; starter: boolean; redCards: number }>;
  advancedAnalytics?: AdvancedMatchAnalytics;
  fallbackOdds?: {
    oddsOver15?: number | null;
    oddsOver25?: number | null;
    favoriteOdds?: number | null;
    avgGoalsHome?: number | null;
    avgGoalsAway?: number | null;
    isLive?: boolean;
    liveMinute?: string;
    liveScore?: string;
    liveNextLine?: number | null;
    liveNextOdds?: number | null;
    homeRedCards?: number;
    awayRedCards?: number;
    homeShots?: number | null;
    awayShots?: number | null;
    homeCorners?: number | null;
    awayCorners?: number | null;
    iddaaOdds?: IddaaMarketQuote | null;
    iddaaEventId?: number | null;
  };
  geminiClient: GoogleGenAI | null;
}): Promise<OddsValueContextAnalysis> {
  const {
    eventId,
    leagueSlug,
    leagueName,
    homeName,
    awayName,
    matchDateIso,
    summary,
    homePlayers,
    awayPlayers,
    advancedAnalytics,
    fallbackOdds,
    geminiClient,
  } = params;

  const headerComp = summary?.header?.competitions?.[0];
  const competitors = Array.isArray(headerComp?.competitors) ? headerComp.competitors : [];
  const homeHeader = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
  const awayHeader = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
  const homeTeamId = String(homeHeader?.team?.id || homeHeader?.id || '');
  const awayTeamId = String(awayHeader?.team?.id || awayHeader?.id || '');

  const statusState = headerComp?.status?.type?.state;
  const isLive = statusState === 'in' || Boolean(fallbackOdds?.isLive && statusState !== 'post');
  const isFinished = statusState === 'post';
  const rawClock = String(
    headerComp?.status?.displayClock ||
      headerComp?.status?.type?.shortDetail ||
      fallbackOdds?.liveMinute ||
      '45'
  );
  const minuteNum = clamp(parseInt(rawClock.replace(/[^0-9].*$/, ''), 10) || (isFinished ? 90 : 45), 1, 95);

  const scoreParts = String(fallbackOdds?.liveScore || '').split('-');
  const hScoreEspn = parseInt(String(homeHeader?.score ?? ''), 10);
  const aScoreEspn = parseInt(String(awayHeader?.score ?? ''), 10);
  const homeScore = Number.isFinite(hScoreEspn)
    ? hScoreEspn
    : parseInt(scoreParts[0] || '0', 10) || 0;
  const awayScore = Number.isFinite(aScoreEspn)
    ? aScoreEspn
    : parseInt(scoreParts[1] || '0', 10) || 0;

  const readBoxStatNum = (stats: any[], keys: string[]): number | null => {
    if (!Array.isArray(stats)) return null;
    const item = stats.find((s) => keys.includes(s.name) || keys.includes(s.abbreviation));
    if (!item) return null;
    const n = parseFloat(String(item.displayValue ?? '').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  const boxTeams = Array.isArray(summary?.boxscore?.teams) ? summary.boxscore.teams : [];
  const boxHome = boxTeams.find((b: any) => b.homeAway === 'home') || boxTeams[0];
  const boxAway = boxTeams.find((b: any) => b.homeAway === 'away') || boxTeams[1];
  const homeShotsLive =
    readBoxStatNum(boxHome?.statistics, ['totalShots', 'SHOT']) ?? fallbackOdds?.homeShots ?? null;
  const awayShotsLive =
    readBoxStatNum(boxAway?.statistics, ['totalShots', 'SHOT']) ?? fallbackOdds?.awayShots ?? null;
  const homeCornersLive =
    readBoxStatNum(boxHome?.statistics, ['wonCorners', 'CW']) ?? fallbackOdds?.homeCorners ?? null;
  const awayCornersLive =
    readBoxStatNum(boxAway?.statistics, ['wonCorners', 'CW']) ?? fallbackOdds?.awayCorners ?? null;

  const liveCtx: LiveMatchContext = {
    isLive,
    isFinished,
    minuteNum,
    homeScore,
    awayScore,
    homeRedCards:
      fallbackOdds?.homeRedCards ?? homePlayers.reduce((a, p) => a + (p.redCards || 0), 0),
    awayRedCards:
      fallbackOdds?.awayRedCards ?? awayPlayers.reduce((a, p) => a + (p.redCards || 0), 0),
    homeShots: homeShotsLive,
    awayShots: awayShotsLive,
    homeCorners: homeCornersLive,
    awayCorners: awayCornersLive,
    liveNextLine: isLive
      ? Math.max(
          homeScore + awayScore + 0.5,
          typeof fallbackOdds?.liveNextLine === 'number' ? fallbackOdds.liveNextLine : 0
        )
      : null,
    liveNextOdds:
      isLive &&
      typeof fallbackOdds?.liveNextOdds === 'number' &&
      (typeof fallbackOdds?.liveNextLine !== 'number' ||
        fallbackOdds.liveNextLine >= homeScore + awayScore + 0.5)
        ? fallbackOdds.liveNextOdds
        : null,
  };

  const hasOfficials = Array.isArray(summary?.gameInfo?.officials) && summary.gameInfo.officials.length > 0;
  const hasInjuries = Array.isArray(summary?.injuries) && summary.injuries.length > 0;

  // Fetch Core Odds, Rosters, All-Competitions Schedules, Weather, Web Context, and Iddaa Official Odds in parallel
  const [coreOdds, homeRoster, awayRoster, homeAllSched, awayAllSched, weather, webSup, matchedIddaa] = await Promise.all([
    fetchEspnCoreOddsCached(eventId, leagueSlug, isLive),
    fetchTeamRosterCached(homeTeamId, leagueSlug),
    fetchTeamRosterCached(awayTeamId, leagueSlug),
    fetchTeamAllScheduleCached(homeTeamId),
    fetchTeamAllScheduleCached(awayTeamId),
    fetchWeatherForVenueCached(summary, matchDateIso),
    fetchWebContextSupplementCached(
      eventId || `${normalizeText(homeName)}-${normalizeText(awayName)}`,
      homeName,
      awayName,
      leagueName,
      matchDateIso.slice(0, 10),
      !hasOfficials,
      !hasInjuries,
      geminiClient
    ),
    fallbackOdds?.iddaaOdds
      ? Promise.resolve(null)
      : findIddaaOddsForMatch(homeName, awayName, matchDateIso, false),
  ]);

  let iddaaQuote: IddaaMarketQuote | null = fallbackOdds?.iddaaOdds ?? matchedIddaa ?? null;
  const resolvedIddaaEventId = fallbackOdds?.iddaaEventId ?? matchedIddaa?.eventId ?? null;
  if (!fallbackOdds?.iddaaOdds && resolvedIddaaEventId && !isFinished) {
    const detailedQuote = await fetchIddaaEventDetailCached(resolvedIddaaEventId);
    if (detailedQuote) {
      iddaaQuote = {
        ...iddaaQuote,
        ...detailedQuote,
        homeOdd: detailedQuote.homeOdd ?? iddaaQuote?.homeOdd ?? null,
        drawOdd: detailedQuote.drawOdd ?? iddaaQuote?.drawOdd ?? null,
        awayOdd: detailedQuote.awayOdd ?? iddaaQuote?.awayOdd ?? null,
        over15Odd: detailedQuote.over15Odd ?? iddaaQuote?.over15Odd ?? null,
        over25Odd: detailedQuote.over25Odd ?? iddaaQuote?.over25Odd ?? null,
        under25Odd: detailedQuote.under25Odd ?? iddaaQuote?.under25Odd ?? null,
        bttsYesOdd: detailedQuote.bttsYesOdd ?? iddaaQuote?.bttsYesOdd ?? null,
      };
    }
  }

  const droppingOdds = buildDroppingOddsAnalysis(coreOdds, summary, homeName, awayName, fallbackOdds, eventId, iddaaQuote);

  const openHomeItem = droppingOdds.items.find((i) => i.selection.startsWith('MS 1'));
  const openDrawItem = droppingOdds.items.find((i) => i.selection.startsWith('Beraberlik'));
  const openAwayItem = droppingOdds.items.find((i) => i.selection.startsWith('MS 2'));

  // Derive fallback 1X2 target odds from xG if ESPN odds were unavailable so archive matching still works
  let targetOpenHome = openHomeItem?.openOdds ?? openHomeItem?.currentOdds ?? null;
  let targetOpenDraw = openDrawItem?.openOdds ?? openDrawItem?.currentOdds ?? null;
  let targetOpenAway = openAwayItem?.openOdds ?? openAwayItem?.currentOdds ?? null;

  if (!targetOpenHome || !targetOpenAway) {
    const hLam = advancedAnalytics?.xg.home.recentAvgXg ?? fallbackOdds?.avgGoalsHome ?? 1.45;
    const aLam = advancedAnalytics?.xg.away.recentAvgXg ?? fallbackOdds?.avgGoalsAway ?? 1.15;
    const probs = poissonResultProbs(hLam, aLam);
    targetOpenHome = round2(0.94 / probs.pH);
    targetOpenDraw = round2(0.94 / probs.pD);
    targetOpenAway = round2(0.94 / probs.pA);
  }

  const { result: oddsArchive, refereeMap, leagueCardAvg, extraStats } = await matchHistoricalOddsArchive(
    leagueSlug,
    leagueName,
    targetOpenHome,
    targetOpenDraw,
    targetOpenAway
  );

  const homeBaseXg =
    advancedAnalytics?.xg.home.recentAvgXg ??
    advancedAnalytics?.venueSplits.home.homeAvgScored ??
    fallbackOdds?.avgGoalsHome ??
    1.45;
  const awayBaseXg =
    advancedAnalytics?.xg.away.recentAvgXg ??
    advancedAnalytics?.venueSplits.away.awayAvgScored ??
    fallbackOdds?.avgGoalsAway ??
    1.18;

  const squadImpact = {
    home: buildTeamSquadImpact(
      homeName,
      homeTeamId,
      homeRoster,
      summary,
      homePlayers,
      Array.isArray(webSup.homeAbsent) ? webSup.homeAbsent : [],
      homeBaseXg
    ),
    away: buildTeamSquadImpact(
      awayName,
      awayTeamId,
      awayRoster,
      summary,
      awayPlayers,
      Array.isArray(webSup.awayAbsent) ? webSup.awayAbsent : [],
      awayBaseXg
    ),
  };

  const fatigue = {
    home: buildTeamFatigueInfo(homeName, homeTeamId, true, matchDateIso, homeAllSched),
    away: buildTeamFatigueInfo(awayName, awayTeamId, false, matchDateIso, awayAllSched),
  };

  const motivation = {
    home: buildTeamMotivation(homeName, homeTeamId, summary),
    away: buildTeamMotivation(awayName, awayTeamId, summary),
  };

  const referee = buildRefereeProfile(
    summary,
    webSup,
    refereeMap,
    leagueCardAvg,
    leagueName,
    isLive || isFinished
  );

  const contextFilters: ContextualSquadAnalysis = {
    squadImpact,
    fatigue,
    motivation,
    referee,
    weather,
  };

  const valueBet = buildValueBetAnalysis(
    homeName,
    awayName,
    droppingOdds,
    oddsArchive,
    advancedAnalytics,
    contextFilters,
    liveCtx,
    fallbackOdds,
    coreOdds,
    summary,
    iddaaQuote
  );

  const specificPredictions =
    !isLive && !isFinished
      ? buildSpecificPrematchPredictions({
          homeName,
          awayName,
          advanced: advancedAnalytics,
          context: contextFilters,
          extraStats,
          leagueCardAvg,
          fallbackOdds,
        })
      : undefined;

  const goldenSignals = buildGoldenSignals({
    homeName,
    awayName,
    liveCtx,
    droppingOdds,
    oddsArchive,
    valueBet,
    advanced: advancedAnalytics,
    context: contextFilters,
    specificPredictions,
    iddaaQuote,
  });

  const liveBookNow = isLive ? extractLiveBookmakerOdds(coreOdds, summary) : null;
  const preBookNow = extractPreMatchBookmakerOdds(coreOdds, summary);
  const fairH = valueBet.options.find((o) => o.market.startsWith('MS 1'))?.fairOdds ?? null;
  const fairD = valueBet.options.find((o) => o.market.startsWith('Beraberlik'))?.fairOdds ?? null;
  const fairA = valueBet.options.find((o) => o.market.startsWith('MS 2'))?.fairOdds ?? null;

  const liveOddsAnomaly = isLive
    ? detectLiveOddsAnomaly({
        homeName,
        awayName,
        minuteNum,
        homeScore,
        awayScore,
        homeRedCards: liveCtx.homeRedCards,
        awayRedCards: liveCtx.awayRedCards,
        homePreMatchOdds: preBookNow.homeOdd ?? openHomeItem?.currentOdds ?? null,
        drawPreMatchOdds: preBookNow.drawOdd ?? openDrawItem?.currentOdds ?? null,
        awayPreMatchOdds: preBookNow.awayOdd ?? openAwayItem?.currentOdds ?? null,
        liveHomeOdds: liveBookNow?.homeOdd ?? null,
        liveDrawOdds: liveBookNow?.drawOdd ?? null,
        liveAwayOdds: liveBookNow?.awayOdd ?? null,
        fairHomeOdds: fairH,
        fairDrawOdds: fairD,
        fairAwayOdds: fairA,
        summary,
      })
    : null;

  const signalMode: OddsValueContextAnalysis['signalMode'] = isFinished
    ? 'finished'
    : isLive
    ? 'live'
    : 'prematch';
  const liveSummaryLabel = isLive
    ? `Canlı ${minuteNum}' · Skor ${homeScore}-${awayScore}`
    : isFinished
    ? `Maç Sonucu ${homeScore}-${awayScore}`
    : undefined;

  return {
    droppingOdds,
    oddsArchive,
    valueBet,
    contextFilters,
    goldenSignals,
    specificPredictions,
    signalMode,
    liveSummaryLabel,
    liveOddsAnomaly,
  };
}

// =========================================================================
// 6. Weather (Open-Meteo), Season Player Stats, Shot Map, Attack Momentum,
//    Tactical Substitution Interpreter & 3-Bullet TL;DR Summary
// =========================================================================
function decodeWeatherCodeTr(code: number): string {
  if (code === 0) return 'Açık / Güneşli';
  if ([1, 2, 3].includes(code)) return 'Parçalı Bulutlu';
  if ([45, 48].includes(code)) return 'Sisli';
  if ([51, 53, 55, 56, 57].includes(code)) return 'Çisenti / Hafif Yağış';
  if ([61, 63, 80, 81].includes(code)) return 'Yağmurlu';
  if ([65, 82].includes(code)) return 'Şiddetli Yağmur';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'Kar Yağışlı';
  if ([95, 96, 99].includes(code)) return 'Fırtına / Gök Gürültülü';
  return 'Bulutlu';
}

async function fetchWeatherForVenueCached(
  summary: any,
  matchDateIso: string
): Promise<WeatherInfo> {
  const venue = summary?.gameInfo?.venue;
  const stadium = venue?.fullName || venue?.shortName || null;
  const city = venue?.address?.city || null;
  const country = venue?.address?.country || '';

  if (!city) {
    return {
      city: null,
      stadium,
      temperatureC: null,
      windKmh: null,
      rainMm: null,
      conditionLabel: 'Şehir bilgisi bekleniyor',
      tempoImpactNote: 'Stadyum şehir bilgisi oluştuğunda hava koşulları otomatik çekilir.',
      isAdverse: false,
    };
  }

  const targetDateMs = matchDateIso ? new Date(matchDateIso).getTime() : Date.now();
  const dateHourKey = Number.isFinite(targetDateMs)
    ? new Date(targetDateMs).toISOString().slice(0, 13)
    : new Date().toISOString().slice(0, 13);
  const cacheKey = `weather:${normalizeText(city)}:${dateHourKey}`;
  const cached = analyticsCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 1800000) return cached.data;

  try {
    const geo = await fetchJsonSafe(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=5&language=en&format=json`,
      4500
    );
    const results: any[] = Array.isArray(geo?.results) ? geo.results : [];
    const pick =
      results.find(
        (r) =>
          country &&
          normalizeText(String(r.country || '')).includes(normalizeText(country))
      ) || results[0];

    if (!pick || typeof pick.latitude !== 'number' || typeof pick.longitude !== 'number') {
      throw new Error('no geo');
    }

    const forecast = await fetchJsonSafe(
      `https://api.open-meteo.com/v1/forecast?latitude=${pick.latitude}&longitude=${pick.longitude}&hourly=temperature_2m,precipitation,rain,wind_speed_10m,weather_code&timezone=UTC&forecast_days=5`,
      4500
    );
    const times: string[] = Array.isArray(forecast?.hourly?.time) ? forecast.hourly.time : [];
    if (times.length === 0) throw new Error('no forecast');

    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < times.length; i++) {
      const tMs = new Date(`${times[i]}:00Z`).getTime();
      const diff = Math.abs(tMs - targetDateMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }

    const temp = forecast.hourly.temperature_2m?.[bestIdx];
    const rain = forecast.hourly.rain?.[bestIdx] ?? forecast.hourly.precipitation?.[bestIdx] ?? 0;
    const wind = forecast.hourly.wind_speed_10m?.[bestIdx] ?? 0;
    const code = Number(forecast.hourly.weather_code?.[bestIdx] ?? 0);

    const temperatureC = Number.isFinite(Number(temp)) ? round2(Number(temp)) : null;
    const rainMm = Number.isFinite(Number(rain)) ? round2(Number(rain)) : 0;
    const windKmh = Number.isFinite(Number(wind)) ? Math.round(Number(wind)) : 0;
    const conditionLabel = decodeWeatherCodeTr(code);
    const isAdverse =
      windKmh >= 28 || rainMm >= 1.5 || [65, 82, 95, 96, 99, 75].includes(code);

    const tempoImpactNote = isAdverse
      ? `Hava Uyarısı (${conditionLabel}, Rüzgar ${windKmh} km/s, Yağış ${rainMm} mm): Pas temposu ve bitiricilik düşebilir; uzun top, korner ve Alt ihtimali artabilir.`
      : windKmh >= 18 || rainMm >= 0.4
      ? `Hafif rüzgar/yağış (${windKmh} km/s, ${rainMm} mm) var ancak maç temposunu bozacak düzeyde değil.`
      : `Hava koşulları normal (${temperatureC ?? '-'}°C, ${windKmh} km/s rüzgar); zemin tempoyu olumsuz etkilemiyor.`;

    const out: WeatherInfo = {
      city,
      stadium,
      temperatureC,
      windKmh,
      rainMm,
      conditionLabel,
      tempoImpactNote,
      isAdverse,
    };
    analyticsCache.set(cacheKey, { data: out, ts: Date.now() });
    return out;
  } catch {
    return {
      city,
      stadium,
      temperatureC: null,
      windKmh: null,
      rainMm: null,
      conditionLabel: 'Hava verisi alınamadı',
      tempoImpactNote: 'Stadyum hava tahmini geçici olarak çekilemedi.',
      isAdverse: false,
    };
  }
}

function translatePosShort(rawPos: string): string {
  const p = rawPos.toUpperCase();
  if (p === 'G' || p === 'GK') return 'Kaleci';
  if (p === 'D' || p.includes('CB') || p.includes('LB') || p.includes('RB') || p === 'CD') return 'Defans';
  if (p === 'M' || p.includes('CM') || p.includes('DM') || p.includes('AM') || p.includes('LM') || p.includes('RM')) return 'Orta Saha';
  if (p === 'F' || p === 'FW' || p.includes('ST') || p.includes('CF') || p.includes('LW') || p.includes('RW')) return 'Forvet';
  return rawPos || 'Oyuncu';
}

export function extractSeasonPlayersFromRoster(
  teamName: string,
  teamId: string,
  rosterData: any,
  summary: any,
  matchPlayers: Array<{ name: string; starter: boolean; redCards: number }>
): SeasonPlayerStat[] {
  const athletes: any[] = Array.isArray(rosterData?.athletes) ? rosterData.athletes : [];
  if (athletes.length === 0) return [];

  const injMap = new Set<string>();
  const injuriesArr = Array.isArray(summary?.injuries) ? summary.injuries : [];
  const teamInjuryGroup = injuriesArr.find(
    (g: any) =>
      String(g.team?.id || '') === teamId ||
      normalizeText(g.team?.displayName || '') === normalizeText(teamName)
  );
  if (teamInjuryGroup && Array.isArray(teamInjuryGroup.injuries)) {
    for (const inj of teamInjuryGroup.injuries) {
      const nm = inj.athlete?.displayName || inj.athlete?.shortName;
      if (nm) injMap.add(normalizeText(nm));
    }
  }

  const lineupsPublished = matchPlayers.filter((p) => p.starter).length >= 11;
  const starterSet = new Set(matchPlayers.filter((p) => p.starter).map((p) => normalizeText(p.name)));
  const squadSet = new Set(matchPlayers.map((p) => normalizeText(p.name)));

  const readCatStat = (cats: any[], catName: string, statName: string): number => {
    const cat = cats.find((c: any) => c.name === catName);
    const st = cat?.stats?.find((s: any) => s.name === statName);
    return Number(st?.value || 0);
  };

  const rows = athletes.map((a) => {
    const cats = Array.isArray(a.statistics?.splits?.categories)
      ? a.statistics.splits.categories
      : [];
    const appearances = readCatStat(cats, 'general', 'appearances');
    const goals = readCatStat(cats, 'offensive', 'totalGoals');
    const assists = readCatStat(cats, 'offensive', 'goalAssists');
    const shots = readCatStat(cats, 'offensive', 'totalShots');
    const shotsOnTarget = readCatStat(cats, 'offensive', 'shotsOnTarget');
    const yellowCards = readCatStat(cats, 'general', 'yellowCards');
    const redCards = readCatStat(cats, 'general', 'redCards');
    const saves = readCatStat(cats, 'goalKeeping', 'saves');
    const name = String(a.displayName || a.fullName || a.shortName || 'Oyuncu');
    const nk = normalizeText(name);

    let squadStatus: SeasonPlayerStat['squadStatus'] = 'Kadroda';
    if (Array.from(injMap).some((ik) => ik.includes(nk) || nk.includes(ik))) {
      squadStatus = 'Sakat / Cezalı';
    } else if (lineupsPublished) {
      const isStart = Array.from(starterSet).some((sk) => sk.includes(nk) || nk.includes(sk));
      const inMatch = Array.from(squadSet).some((mk) => mk.includes(nk) || nk.includes(mk));
      squadStatus = isStart ? 'İlk 11' : inMatch ? 'Yedek' : 'Kadrodışı';
    }

    return {
      name,
      jersey: String(a.jersey || '-'),
      position: translatePosShort(String(a.position?.abbreviation || a.position?.displayName || '')),
      appearances,
      goals,
      assists,
      goalContrib: goals + assists,
      shots,
      shotsOnTarget,
      yellowCards,
      redCards,
      saves,
      teamGoalSharePct: 0,
      squadStatus,
    };
  });

  const totalTeamGA = Math.max(
    1,
    rows.reduce((sum, r) => sum + r.goalContrib, 0)
  );
  for (const r of rows) {
    r.teamGoalSharePct = Math.round((r.goalContrib / totalTeamGA) * 100);
  }

  return rows
    .filter((r) => r.appearances > 0 || r.goalContrib > 0 || r.squadStatus !== 'Kadroda')
    .sort(
      (a, b) =>
        b.goalContrib - a.goalContrib ||
        b.goals - a.goals ||
        b.shotsOnTarget - a.shotsOnTarget ||
        b.appearances - a.appearances
    )
    .slice(0, 26);
}

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function buildShotMapAnalysis(params: {
  summary: any;
  homeTeamId: string;
  awayTeamId: string;
  homeName: string;
  awayName: string;
  boxHomeShots: number | null;
  boxAwayShots: number | null;
  boxHomeSot: number | null;
  boxAwaySot: number | null;
  homeScore: number;
  awayScore: number;
  currentMinute?: number;
}): ShotMapAnalysis | undefined {
  const {
    summary,
    homeTeamId,
    awayTeamId,
    homeName,
    awayName,
    boxHomeShots,
    boxAwayShots,
    boxHomeSot,
    boxAwaySot,
    homeScore,
    awayScore,
    currentMinute,
  } = params;

  const parseShotMinute = (clockStr: string): number => {
    const clean = String(clockStr || '').trim();
    const plusMatch = clean.match(/(\d+)\s*\+\s*(\d+)/);
    if (plusMatch) {
      return clamp(parseInt(plusMatch[1], 10) + Math.min(8, parseInt(plusMatch[2], 10)), 1, 98);
    }
    const base = parseInt(clean.replace(/[^0-9].*$/, ''), 10);
    return Number.isFinite(base) ? clamp(base, 1, 98) : 1;
  };

  const commentary: any[] = Array.isArray(summary?.commentary) ? summary.commentary : [];
  const shots: ShotMapPoint[] = [];

  for (let idx = 0; idx < commentary.length; idx++) {
    const c = commentary[idx];
    const text = String(c.text || '');
    const playType = String(c.play?.type?.text || '');
    const combined = `${playType} ${text}`.toLowerCase();

    const isShot =
      combined.includes('attempt') ||
      combined.includes('shot') ||
      combined.includes('goal!') ||
      playType.toLowerCase().includes('goal') ||
      combined.includes('hits the bar') ||
      combined.includes('hits the post') ||
      combined.includes('penalty');

    if (!isShot || combined.includes('conceded') || combined.includes('foul')) continue;
    // Skip non-shot corner/line mentions unless it's an attempt
    if (
      !combined.includes('attempt') &&
      !combined.includes('goal') &&
      !combined.includes('shot') &&
      !combined.includes('hits the')
    ) {
      continue;
    }

    let outcome: ShotMapPoint['outcome'] = 'missed';
    if (playType.toLowerCase().includes('goal') || /^goal!/i.test(text) || combined.includes('scores!')) {
      outcome = 'goal';
    } else if (combined.includes('hits the bar') || combined.includes('hits the post') || combined.includes('woodwork')) {
      outcome = 'post';
    } else if (combined.includes('saved') || combined.includes('on target')) {
      outcome = 'saved';
    } else if (combined.includes('blocked')) {
      outcome = 'blocked';
    }

    const playTeamId = String(c.play?.team?.id || '');
    const playTeamName = String(c.play?.team?.displayName || '');
    const isAway =
      (playTeamId && awayTeamId && playTeamId === awayTeamId) ||
      (playTeamName && normalizeText(playTeamName) === normalizeText(awayName)) ||
      (!playTeamId &&
        !playTeamName &&
        normalizeText(text).includes(`(${normalizeText(awayName)})`));
    const teamSide: 'home' | 'away' = isAway ? 'away' : 'home';

    const isHeader = combined.includes('header');
    let zone: ShotMapPoint['zone'] = 'box_center';
    let zoneLabel = 'Ceza Sahası İçi';
    let xg = isHeader ? 0.13 : 0.17;

    if (combined.includes('penalty')) {
      zone = 'penalty';
      zoneLabel = 'Penaltı';
      xg = 0.76;
    } else if (combined.includes('six yard') || combined.includes('very close range')) {
      zone = 'six_yard';
      zoneLabel = 'Altıpas';
      xg = isHeader ? 0.31 : 0.41;
    } else if (combined.includes('outside the box') || combined.includes('long range') || combined.includes('more than 35 yards')) {
      zone = 'outside_box';
      zoneLabel = 'Ceza Sahası Dışı';
      xg = 0.045;
    } else if (combined.includes('left side of the box')) {
      zone = 'box_left';
      zoneLabel = 'Ceza Sahası Sol';
      xg = 0.11;
    } else if (combined.includes('right side of the box')) {
      zone = 'box_right';
      zoneLabel = 'Ceza Sahası Sağ';
      xg = 0.11;
    } else if (combined.includes('centre of the box') || combined.includes('center of the box')) {
      zone = 'box_center';
      zoneLabel = 'Ceza Sahası Merkezi';
      xg = isHeader ? 0.15 : 0.22;
    }

    if (outcome === 'post') xg = round2(Math.min(0.65, xg + 0.06));
    if (outcome === 'blocked') xg = round2(xg * 0.72);
    if (outcome === 'goal' && zone !== 'outside_box' && zone !== 'penalty') {
      xg = round2(Math.max(xg, 0.2));
    }

    const r1 = stableHash(`${idx}-${text}-x`);
    const r2 = stableHash(`${idx}-${text}-y`);
    let hx = 88;
    let hy = 50;
    if (zone === 'penalty') {
      hx = 89;
      hy = 50;
    } else if (zone === 'six_yard') {
      hx = 94.5 + r1 * 3.5;
      hy = 41 + r2 * 18;
    } else if (zone === 'box_center') {
      hx = 84.5 + r1 * 8.5;
      hy = 37 + r2 * 26;
    } else if (zone === 'box_left') {
      hx = 85 + r1 * 8;
      hy = 20 + r2 * 16;
    } else if (zone === 'box_right') {
      hx = 85 + r1 * 8;
      hy = 64 + r2 * 16;
    } else {
      hx = 67 + r1 * 15;
      hy = 22 + r2 * 56;
    }

    const x = round2(teamSide === 'home' ? hx : 100 - hx);
    const y = round2(teamSide === 'home' ? hy : 100 - hy);

    const playerName =
      c.play?.participants?.[0]?.athlete?.displayName ||
      c.play?.participants?.[0]?.athlete?.shortName ||
      'Oyuncu';

    shots.push({
      id: `shot-${idx}`,
      clock: String(c.time?.displayValue || c.play?.clock?.displayValue || "--'"),
      teamSide,
      teamName: teamSide === 'home' ? homeName : awayName,
      player: playerName,
      outcome,
      zone,
      zoneLabel,
      xg: round2(xg),
      x,
      y,
      description: text.slice(0, 140),
    });
  }

  const summarizeSide = (
    side: 'home' | 'away',
    boxTotal: number | null,
    boxSot: number | null,
    goals: number
  ): TeamShotSummary => {
    const sideShots = shots.filter((s) => s.teamSide === side);
    if (sideShots.length === 0) {
      const tot = boxTotal ?? 0;
      const sot = boxSot ?? 0;
      const estXg = round2(Math.max(goals * 0.45, sot * 0.24 + Math.max(0, tot - sot) * 0.045));
      return {
        totalShots: tot,
        shotsOnTarget: sot,
        insideBoxShots: Math.round(tot * 0.55),
        outsideBoxShots: Math.max(0, tot - Math.round(tot * 0.55)),
        bigChances: Math.max(goals, Math.floor(sot / 2.2)),
        liveXg: estXg,
      };
    }
    const inside = sideShots.filter((s) => s.zone !== 'outside_box').length;
    const outside = sideShots.filter((s) => s.zone === 'outside_box').length;
    const bigChances = sideShots.filter((s) => s.xg >= 0.16).length;
    const liveXg = round2(sideShots.reduce((acc, s) => acc + s.xg, 0));
    const sotCount = sideShots.filter((s) => s.outcome === 'goal' || s.outcome === 'saved').length;
    return {
      totalShots: Math.max(sideShots.length, boxTotal ?? 0),
      shotsOnTarget: Math.max(sotCount, boxSot ?? 0),
      insideBoxShots: inside,
      outsideBoxShots: outside,
      bigChances,
      liveXg,
    };
  };

  if (shots.length === 0 && (boxHomeShots ?? 0) + (boxAwayShots ?? 0) === 0) {
    return undefined;
  }

  const homeSum = summarizeSide('home', boxHomeShots, boxHomeSot, homeScore);
  const awaySum = summarizeSide('away', boxAwayShots, boxAwaySot, awayScore);

  // Build chronological cumulative xG timeline + last-15-minute xG flow
  const chronoShots = shots
    .map((s) => ({ ...s, minNum: parseShotMinute(s.clock) }))
    .sort((a, b) => a.minNum - b.minNum);

  const maxShotMin = chronoShots.length > 0 ? chronoShots[chronoShots.length - 1].minNum : 1;
  const refMinute = clamp(currentMinute ?? maxShotMin, 1, 98);
  const recentWindowStart = Math.max(1, refMinute - 15);

  const xgTimeline: XgTimelinePoint[] = [{ minute: 0, homeCumXg: 0, awayCumXg: 0 }];
  let cumH = 0;
  let cumA = 0;
  let recent15HomeXg = 0;
  let recent15AwayXg = 0;

  if (chronoShots.length > 0) {
    for (const s of chronoShots) {
      if (s.teamSide === 'home') {
        cumH = round2(cumH + s.xg);
        if (s.minNum >= recentWindowStart && s.minNum <= refMinute) {
          recent15HomeXg = round2(recent15HomeXg + s.xg);
        }
      } else {
        cumA = round2(cumA + s.xg);
        if (s.minNum >= recentWindowStart && s.minNum <= refMinute) {
          recent15AwayXg = round2(recent15AwayXg + s.xg);
        }
      }
      const eventLabel = s.outcome === 'goal' ? `GOL ${s.teamName} (${s.clock})` : undefined;
      const last = xgTimeline[xgTimeline.length - 1];
      if (last && last.minute === s.minNum) {
        last.homeCumXg = cumH;
        last.awayCumXg = cumA;
        if (eventLabel) last.eventLabel = last.eventLabel ? `${last.eventLabel} · ${eventLabel}` : eventLabel;
      } else {
        xgTimeline.push({
          minute: s.minNum,
          homeCumXg: cumH,
          awayCumXg: cumA,
          eventLabel,
        });
      }
    }
    const lastPt = xgTimeline[xgTimeline.length - 1];
    if (lastPt && refMinute > lastPt.minute) {
      xgTimeline.push({ minute: refMinute, homeCumXg: cumH, awayCumXg: cumA });
    }
  } else {
    // Boxscore-only timeline estimation across 3 checkpoints
    const midMin = Math.max(1, Math.round(refMinute * 0.5));
    xgTimeline.push({
      minute: midMin,
      homeCumXg: round2(homeSum.liveXg * 0.45),
      awayCumXg: round2(awaySum.liveXg * 0.45),
    });
    xgTimeline.push({
      minute: refMinute,
      homeCumXg: homeSum.liveXg,
      awayCumXg: awaySum.liveXg,
    });
    const frac = Math.min(1, 15 / Math.max(15, refMinute));
    recent15HomeXg = round2(homeSum.liveXg * frac);
    recent15AwayXg = round2(awaySum.liveXg * frac);
  }

  let xgDivergenceAlert: string | null = null;
  const scoreGap = Math.abs(homeScore - awayScore);
  const xgGap = round2(homeSum.liveXg - awaySum.liveXg);
  if (scoreGap <= 1 && xgGap >= 0.55) {
    xgDivergenceAlert = `Skor dengede (${homeScore}-${awayScore}) ama ${homeName} canlı xG'si hızla açılıyor (${homeSum.liveXg.toFixed(2)} vs ${awaySum.liveXg.toFixed(2)}).`;
  } else if (scoreGap <= 1 && xgGap <= -0.55) {
    xgDivergenceAlert = `Skor dengede (${homeScore}-${awayScore}) ama ${awayName} canlı xG'si hızla açılıyor (${awaySum.liveXg.toFixed(2)} vs ${homeSum.liveXg.toFixed(2)}).`;
  } else if (recent15HomeXg >= 0.65) {
    xgDivergenceAlert = `Son 15 dk baskı patlaması: ${homeName} +${recent15HomeXg.toFixed(2)} xG üretti.`;
  } else if (recent15AwayXg >= 0.65) {
    xgDivergenceAlert = `Son 15 dk baskı patlaması: ${awayName} +${recent15AwayXg.toFixed(2)} xG üretti.`;
  }

  let qualityWarning: string | null = null;
  for (const [tName, sum] of [
    [homeName, homeSum],
    [awayName, awaySum],
  ] as Array<[string, TeamShotSummary]>) {
    if (sum.totalShots >= 7 && sum.shotsOnTarget <= 2 && sum.liveXg < 0.85) {
      qualityWarning = `Cılız Şut Tuzağı (${tName}): ${sum.totalShots} şut çekmesine rağmen yalnızca ${sum.shotsOnTarget} isabet buldu (${sum.outsideBoxShots} şut ceza sahası dışından · Canlı xG: ${sum.liveXg.toFixed(2)}). Şut sayısı aldatıcı olabilir!`;
      break;
    }
    if (sum.outsideBoxShots > sum.insideBoxShots && sum.totalShots >= 6 && sum.bigChances === 0) {
      qualityWarning = `Düşük Tehlike (${tName}): Şutların çoğu ceza sahası dışından (${sum.outsideBoxShots}/${sum.totalShots}); net altıpas/ceza sahası fırsatı henüz yok (xG: ${sum.liveXg.toFixed(2)}).`;
      break;
    }
  }
  if (!qualityWarning) {
    if (homeSum.bigChances >= 2 && homeSum.liveXg >= awaySum.liveXg + 0.5) {
      qualityWarning = `Yüksek Gol Tehlikesi (${homeName}): Ceza sahası içinden ${homeSum.bigChances} net fırsat üretti (Canlı xG: ${homeSum.liveXg.toFixed(2)}).`;
    } else if (awaySum.bigChances >= 2 && awaySum.liveXg >= homeSum.liveXg + 0.5) {
      qualityWarning = `Yüksek Gol Tehlikesi (${awayName}): Ceza sahası içinden ${awaySum.bigChances} net fırsat üretti (Canlı xG: ${awaySum.liveXg.toFixed(2)}).`;
    }
  }

  return {
    shots,
    home: homeSum,
    away: awaySum,
    qualityWarning,
    xgTimeline,
    recent15HomeXg,
    recent15AwayXg,
    xgDivergenceAlert,
    source: shots.length > 0 ? 'commentary' : 'boxscore',
  };
}

export function buildAttackMomentumAnalysis(params: {
  summary: any;
  homeTeamId: string;
  awayTeamId: string;
  homeName: string;
  awayName: string;
  minuteNum: number;
  homePoss: number | null;
  awayPoss: number | null;
  homeShots: number | null;
  awayShots: number | null;
  homeCorners: number | null;
  awayCorners: number | null;
}): AttackMomentumAnalysis | undefined {
  const {
    summary,
    homeTeamId,
    awayTeamId,
    homeName,
    awayName,
    minuteNum,
    homePoss,
    awayPoss,
    homeShots,
    awayShots,
    homeCorners,
    awayCorners,
  } = params;

  const commentary: any[] = Array.isArray(summary?.commentary) ? summary.commentary : [];
  const keyEvents: any[] = Array.isArray(summary?.keyEvents) ? summary.keyEvents : [];

  const maxMin = Math.max(45, Math.min(95, minuteNum || 90));
  const bucketCount = Math.ceil(maxMin / 5);
  const intervals: MomentumInterval[] = Array.from({ length: bucketCount }, (_, i) => ({
    label: `${i * 5 + 1}-${Math.min(95, (i + 1) * 5)}`,
    minuteStart: i * 5 + 1,
    minuteEnd: (i + 1) * 5,
    homeScore: 0,
    awayScore: 0,
    netPressure: 0,
  }));

  const addScore = (clockStr: string, side: 'home' | 'away', weight: number) => {
    const m = clamp(parseInt(clockStr.replace(/[^0-9].*$/, ''), 10) || 1, 1, 95);
    const idx = Math.min(intervals.length - 1, Math.floor((m - 1) / 5));
    if (side === 'home') intervals[idx].homeScore += weight;
    else intervals[idx].awayScore += weight;
  };

  if (commentary.length > 0) {
    for (const c of commentary) {
      const text = String(c.text || '').toLowerCase();
      const type = String(c.play?.type?.text || '').toLowerCase();
      const clock = String(c.time?.displayValue || c.play?.clock?.displayValue || '');
      if (!clock) continue;

      const playTeamId = String(c.play?.team?.id || '');
      const playTeamName = String(c.play?.team?.displayName || '');
      const isAway =
        (playTeamId && awayTeamId && playTeamId === awayTeamId) ||
        (playTeamName && normalizeText(playTeamName) === normalizeText(awayName));
      const side: 'home' | 'away' = isAway ? 'away' : 'home';

      let weight = 0;
      if (type.includes('goal') || text.startsWith('goal!')) weight = 34;
      else if (text.includes('saved') || text.includes('hits the bar') || text.includes('hits the post')) weight = 18;
      else if (text.includes('attempt') || text.includes('shot')) weight = 11;
      else if (type.includes('corner') || text.startsWith('corner,')) weight = 9;
      else if (text.includes('offside') || text.includes('free kick in the attacking')) weight = 4;
      else if (type.includes('red card') || text.includes('red card')) {
        addScore(clock, side === 'home' ? 'away' : 'home', 22);
        continue;
      }

      if (weight > 0) addScore(clock, side, weight);
    }

    for (const iv of intervals) {
      const total = iv.homeScore + iv.awayScore;
      iv.netPressure =
        total === 0
          ? 0
          : clamp(Math.round(((iv.homeScore - iv.awayScore) / Math.max(18, total)) * 100), -100, 100);
    }

    const activeRecent = intervals.slice(-3);
    const hSum = activeRecent.reduce((a, b) => a + b.homeScore, 0);
    const aSum = activeRecent.reduce((a, b) => a + b.awayScore, 0);
    const tot = Math.max(1, hSum + aSum);
    const recentHomePct = hSum + aSum === 0 ? 50 : Math.round((hSum / tot) * 100);
    const recentAwayPct = 100 - recentHomePct;
    const dominantSide: AttackMomentumAnalysis['dominantSide'] =
      recentHomePct >= 58 ? 'home' : recentAwayPct >= 58 ? 'away' : 'balanced';

    const summaryText =
      dominantSide === 'home'
        ? `Son 15 dk baskı yönü: ${homeName} oyunu rakip yarı sahaya yıktı (%${recentHomePct} baskı).`
        : dominantSide === 'away'
        ? `Son 15 dk baskı yönü: ${awayName} tehlikeli ataklarla baskıyı artırdı (%${recentAwayPct} baskı).`
        : `Son 15 dk: İki takım arasında dengeli tempo (%${recentHomePct} / %${recentAwayPct}).`;

    return {
      intervals,
      dominantSide,
      recentHomePct,
      recentAwayPct,
      summaryText,
      source: 'commentary',
    };
  }

  // Fallback to boxscore + keyEvents pressure if commentary isn't published
  if ((homeShots ?? 0) + (awayShots ?? 0) > 0 || (homePoss ?? 0) > 0 || keyEvents.length > 0) {
    const hPower = (homePoss ?? 50) * 0.4 + (homeShots ?? 0) * 4 + (homeCorners ?? 0) * 3;
    const aPower = (awayPoss ?? 50) * 0.4 + (awayShots ?? 0) * 4 + (awayCorners ?? 0) * 3;
    const tot = Math.max(1, hPower + aPower);
    const recentHomePct = Math.round((hPower / tot) * 100);
    const recentAwayPct = 100 - recentHomePct;
    const dominantSide: AttackMomentumAnalysis['dominantSide'] =
      recentHomePct >= 57 ? 'home' : recentAwayPct >= 57 ? 'away' : 'balanced';

    return {
      intervals: [
        {
          label: `1-${maxMin}'`,
          minuteStart: 1,
          minuteEnd: maxMin,
          homeScore: Math.round(hPower),
          awayScore: Math.round(aPower),
          netPressure: clamp(Math.round(((hPower - aPower) / tot) * 100), -100, 100),
        },
      ],
      dominantSide,
      recentHomePct,
      recentAwayPct,
      summaryText:
        dominantSide === 'home'
          ? `Genel baskı üstünlüğü ${homeName} tarafında (%${recentHomePct} baskı · şut/korner/top).`
          : dominantSide === 'away'
          ? `Genel baskı üstünlüğü ${awayName} tarafında (%${recentAwayPct} baskı · şut/korner/top).`
          : `Maçta baskı dengeli ilerliyor (%${recentHomePct} / %${recentAwayPct}).`,
      source: 'stats',
    };
  }

  return undefined;
}

function getRoleCategory(posText: string): { tier: number; label: string } {
  const p = posText.toLowerCase();
  if (p.includes('kaleci') || p === 'gk' || p === 'g') return { tier: 0, label: 'Kaleci' };
  if (
    p.includes('stoper') ||
    p.includes('defans') ||
    p.includes('bek') ||
    p.includes('cb') ||
    p.includes('lb') ||
    p.includes('rb') ||
    p === 'd'
  ) {
    return { tier: 1, label: posText || 'Savunma' };
  }
  if (
    p.includes('orta') ||
    p.includes('ön libero') ||
    p.includes('dm') ||
    p.includes('cm') ||
    p.includes('am') ||
    p === 'm'
  ) {
    return { tier: 2, label: posText || 'Orta Saha' };
  }
  if (
    p.includes('forvet') ||
    p.includes('kanat') ||
    p.includes('hücum') ||
    p.includes('fw') ||
    p.includes('st') ||
    p === 'f'
  ) {
    return { tier: 3, label: posText || 'Forvet/Kanat' };
  }
  return { tier: 2, label: posText || 'Oyuncu' };
}

export function classifyTacticalSubstitution(
  playerInPos: string,
  playerOutPos: string,
  teamName: string
): Pick<SubstitutionRecord, 'playerInRole' | 'playerOutRole' | 'tacticalShiftType' | 'tacticalComment'> {
  const inRole = getRoleCategory(playerInPos);
  const outRole = getRoleCategory(playerOutPos);

  if (inRole.tier > outRole.tier && outRole.tier >= 1) {
    return {
      playerInRole: inRole.label,
      playerOutRole: outRole.label,
      tacticalShiftType: 'attacking',
      tacticalComment: `${outRole.label} çıkıp ${inRole.label} girdi → ${teamName} hücuma dönüp risk alıyor (Gol/tempo artabilir).`,
    };
  }
  if (inRole.tier < outRole.tier && inRole.tier >= 1) {
    return {
      playerInRole: inRole.label,
      playerOutRole: outRole.label,
      tacticalShiftType: 'defensive',
      tacticalComment: `${outRole.label} çıkıp ${inRole.label} girdi → ${teamName} savunmayı sıkılaştırıp skoru korumaya yöneldi.`,
    };
  }
  return {
    playerInRole: inRole.label,
    playerOutRole: outRole.label,
    tacticalShiftType: 'neutral',
    tacticalComment: `Mevki içi taze kan (${inRole.label} ↔ ${outRole.label}); oyun planı korunuyor.`,
  };
}

export function buildTldrSummary(params: {
  homeName: string;
  awayName: string;
  isLive: boolean;
  isFinished: boolean;
  minuteNum: number;
  homeScore: number;
  awayScore: number;
  advanced?: AdvancedMatchAnalytics;
  ovc?: OddsValueContextAnalysis;
  shotMap?: ShotMapAnalysis;
  momentum?: AttackMomentumAnalysis;
  substitutions?: SubstitutionRecord[];
}): string[] {
  const {
    homeName,
    awayName,
    isLive,
    isFinished,
    minuteNum,
    homeScore,
    awayScore,
    advanced,
    ovc,
    shotMap,
    momentum,
    substitutions,
  } = params;

  const bullets: string[] = [];

  // Bullet 1: Live Shot Quality / Momentum OR Pre-match xG + Tempo
  if (isLive && shotMap) {
    if (shotMap.qualityWarning) {
      bullets.push(shotMap.qualityWarning);
    } else if (momentum) {
      bullets.push(
        `Canlı ${minuteNum}' (${homeScore}-${awayScore}): ${momentum.summaryText} (Canlı xG: ${homeName} ${shotMap.home.liveXg.toFixed(2)} - ${shotMap.away.liveXg.toFixed(2)} ${awayName}).`
      );
    }
  } else if (advanced) {
    const hXg = advanced.xg.home;
    const aXg = advanced.xg.away;
    const highEarly =
      advanced.minuteDistribution.home.earlyGoalPct >= 26 ||
      advanced.minuteDistribution.away.earlyGoalPct >= 26;
    const leaderXg = (hXg.recentAvgXg ?? 0) >= (aXg.recentAvgXg ?? 0) ? hXg : aXg;
    if (leaderXg.explosionSignal) {
      bullets.push(
        `${leaderXg.teamName} son maçlarda ort. ${leaderXg.recentAvgXg?.toFixed(2)} xG üretip ${leaderXg.recentAvgGoalsFor?.toFixed(2)} gol atabildi (gol patlamasına hazır${highEarly ? ', ilk 15 dk baskısı yüksek' : ''}).`
      );
    } else {
      bullets.push(
        `Hücum kalitesi: ${homeName} ${hXg.recentAvgXg?.toFixed(2) ?? '-'} xG vs ${awayName} ${aXg.recentAvgXg?.toFixed(2) ?? '-'} xG${highEarly ? '; ilk yarı erken gol ihtimali yüksek' : ''}.`
      );
    }
  }

  // Bullet 2: Missing xG Drop, Tactical Subs, or PPDA / Late Goals
  const attSubs = (substitutions || []).filter((s) => s.tacticalShiftType === 'attacking');
  const defSubs = (substitutions || []).filter((s) => s.tacticalShiftType === 'defensive');
  const hDrop = ovc?.contextFilters.squadImpact.home.xgDropDelta ?? 0;
  const aDrop = ovc?.contextFilters.squadImpact.away.xgDropDelta ?? 0;

  if (isLive && (attSubs.length > 0 || defSubs.length > 0)) {
    const pick = attSubs[attSubs.length - 1] || defSubs[defSubs.length - 1];
    bullets.push(`Taktik Hamle (${pick.clock}): ${pick.tacticalComment}`);
  } else if (hDrop >= 0.2 || aDrop >= 0.2) {
    const hurt =
      hDrop >= aDrop
        ? ovc?.contextFilters.squadImpact.home
        : ovc?.contextFilters.squadImpact.away;
    if (hurt?.xgDropNarrative) {
      bullets.push(hurt.xgDropNarrative);
    }
  } else if (advanced) {
    const hPpda = advanced.styleMetrics.home.ppda;
    const aPpda = advanced.styleMetrics.away.ppda;
    if (hPpda !== null && aPpda !== null) {
      const tighter = hPpda <= aPpda ? { n: homeName, v: hPpda } : { n: awayName, v: aPpda };
      bullets.push(
        `Oyun tarzı: ${tighter.n} (PPDA ${tighter.v.toFixed(1)}) daha agresif ön alan baskısı kuruyor; bu da korner ve kart sayısını yukarı çekiyor.`
      );
    }
  }

  // Bullet 3: Referee, Weather & Value / Golden summary
  const ref = ovc?.contextFilters.referee;
  const weather = ovc?.contextFilters.weather;
  const bestVal = ovc?.valueBet.bestPick;
  if (weather?.isAdverse) {
    bullets.push(
      `Hava & Hakem: ${weather.tempoImpactNote}${ref?.name ? ` · Hakem ${ref.name}${ref.avgYellowCards ? ` (${ref.avgYellowCards} sarı kart ort.)` : ''}.` : ''}`
    );
  } else if (ref?.name && ref.avgYellowCards !== null) {
    bullets.push(
      `Hakem ${ref.name} maç başı ${ref.avgYellowCards} sarı kart gösteriyor${bestVal?.isValue && !bestVal.isSettled ? ` · Öne çıkan Value: ${bestVal.market} (${bestVal.valueMultiplier?.toFixed(2)}x)` : ''}.`
    );
  } else if (bestVal?.isValue && !bestVal.isSettled) {
    bullets.push(
      `Matematiksel Fırsat: ${bestVal.market} tercihi ${bestVal.valueMultiplier?.toFixed(2)}x (>1.00) çarpanla Value bölgede.`
    );
  } else if (!isFinished && ovc?.goldenSignals?.[0]) {
    bullets.push(
      `Öne Çıkan Sinyal: ${ovc.goldenSignals[0].title} — ${ovc.goldenSignals[0].bettingTip}`
    );
  }

  return bullets.slice(0, 3);
}
