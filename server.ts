import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Type } from '@google/genai';
import {
  buildAttackMomentumAnalysis,
  buildOddsValueAndContext,
  buildShotMapAnalysis,
  buildTldrSummary,
  classifyTacticalSubstitution,
  detectLiveOddsAnomaly,
  extractLiveBookmakerOdds,
  extractPreMatchBookmakerOdds,
  extractSeasonPlayersFromRoster,
  fetchEspnCoreOddsCached,
  fetchTeamRosterCached,
} from './serverAnalytics.ts';
import {
  fetchIddaaBulletinCached,
  findIddaaOddsForMatch,
  normalizeIddaaText,
  type IddaaMatchOdds,
} from './iddaaClient.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

const app = express();
app.use(express.json({ limit: '2mb' }));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY tanımlı değil. Lütfen Ayarlar > Secrets bölümünü kontrol edin.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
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

function parseMoneylineToDecimal(ml: unknown): number | null {
  const n = typeof ml === 'number' ? ml : typeof ml === 'string' ? parseFloat(ml) : NaN;
  if (!Number.isFinite(n) || n === 0) return null;
  if (n > 0) return round2(1 + n / 100);
  return round2(1 + 100 / Math.abs(n));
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

const POSITION_TR_MAP: Record<string, string> = {
  G: 'Kaleci',
  GK: 'Kaleci',
  GOALKEEPER: 'Kaleci',
  SW: 'Stoper',
  CD: 'Stoper',
  CB: 'Stoper',
  'CD-L': 'Sol Stoper',
  LCB: 'Sol Stoper',
  'CD-R': 'Sağ Stoper',
  RCB: 'Sağ Stoper',
  LB: 'Sol Bek',
  LWB: 'Sol Kanat Bek',
  RB: 'Sağ Bek',
  RWB: 'Sağ Kanat Bek',
  D: 'Defans',
  DF: 'Defans',
  DEFENDER: 'Defans',
  DM: 'Ön Libero',
  'DM-L': 'Ön Libero',
  'DM-R': 'Ön Libero',
  CDM: 'Ön Libero',
  CM: 'Orta Saha',
  'CM-L': 'Sol Orta Saha',
  'CM-R': 'Sağ Orta Saha',
  LCM: 'Sol Orta Saha',
  RCM: 'Sağ Orta Saha',
  LM: 'Sol Orta',
  RM: 'Sağ Orta',
  AM: 'Ofansif Orta Saha',
  CAM: 'Ofansif Orta Saha',
  'AM-L': 'Sol Ofansif Orta',
  'AM-R': 'Sağ Ofansif Orta',
  M: 'Orta Saha',
  MF: 'Orta Saha',
  MIDFIELDER: 'Orta Saha',
  LW: 'Sol Kanat',
  LF: 'Sol Kanat',
  RW: 'Sağ Kanat',
  RF: 'Sağ Kanat',
  W: 'Kanat',
  CF: 'Santrafor',
  'CF-L': 'Santrafor',
  'CF-R': 'Santrafor',
  ST: 'Santrafor',
  STRIKER: 'Santrafor',
  F: 'Forvet',
  FW: 'Forvet',
  FORWARD: 'Forvet',
  SUB: 'Yedek',
};

function translatePos(pos: string, starter?: boolean): string {
  const raw = (pos || '').trim();
  if (!raw || raw === '-') return starter === false ? 'Yedek' : '-';
  const up = raw.toUpperCase();
  if (POSITION_TR_MAP[up]) return POSITION_TR_MAP[up];
  if (/GOALKEEPER|^GK$|^G$/i.test(raw)) return 'Kaleci';
  if (/LEFT.*BACK/i.test(raw)) return 'Sol Bek';
  if (/RIGHT.*BACK/i.test(raw)) return 'Sağ Bek';
  if (/DEFENSIVE.*MID/i.test(raw)) return 'Ön Libero';
  if (/ATTACKING.*MID/i.test(raw)) return 'Ofansif Orta Saha';
  if (/MIDFIELDER/i.test(raw)) return 'Orta Saha';
  if (/DEFENDER/i.test(raw)) return 'Defans';
  if (/FORWARD|STRIKER/i.test(raw)) return 'Forvet';
  if (/SUB/i.test(raw)) return 'Yedek';
  return raw;
}

function getStatNum(stats: Array<{ name?: string; abbreviation?: string; displayValue?: string; value?: number }> | undefined, names: string[]): number | null {
  if (!Array.isArray(stats)) return null;
  for (const s of stats) {
    const key = (s.name || '').toLowerCase();
    const abbr = (s.abbreviation || '').toLowerCase();
    if (names.some((n) => n.toLowerCase() === key || n.toLowerCase() === abbr)) {
      if (typeof s.value === 'number' && Number.isFinite(s.value)) return s.value;
      const parsed = parseFloat(String(s.displayValue ?? '').replace('%', '').replace(',', '.'));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function isAttackingPosition(pos: string): boolean {
  const p = pos.toUpperCase();
  return (
    p.includes('F') ||
    p.includes('ST') ||
    p.includes('W') ||
    p.includes('AM') ||
    p.includes('FORWARD') ||
    p.includes('STRIKER') ||
    p.includes('WING') ||
    p.includes('ATTACKING')
  );
}

interface ParsedSummaryData {
  stats: Array<{ label: string; homeValue: string; awayValue: string; homeNum: number; awayNum: number }>;
  events: Array<{
    clock: string;
    teamSide: 'home' | 'away';
    teamName: string;
    type: string;
    player: string;
    isRedCard: boolean;
    isYellowCard: boolean;
    isGoal: boolean;
    isSubstitution?: boolean;
    playerIn?: string;
    playerOut?: string;
  }>;
  substitutions: Array<{
    clock: string;
    teamSide: 'home' | 'away';
    teamName: string;
    playerIn: string;
    playerOut: string;
    playerInRole?: string;
    playerOutRole?: string;
    tacticalShiftType?: 'attacking' | 'defensive' | 'neutral';
    tacticalComment?: string;
    reason?: string;
  }>;
  homeFormation: string;
  awayFormation: string;
  homePlayers: Array<{
    name: string;
    jersey: string;
    position: string;
    starter: boolean;
    subbedIn: boolean;
    subbedOut: boolean;
    subInMinute?: string;
    subOutMinute?: string;
    replacedPlayer?: string;
    replacedBy?: string;
    goals: number;
    assists: number;
    shots: number;
    shotsOnTarget: number;
    fouls: number;
    yellowCards: number;
    redCards: number;
    saves: number;
  }>;
  awayPlayers: Array<{
    name: string;
    jersey: string;
    position: string;
    starter: boolean;
    subbedIn: boolean;
    subbedOut: boolean;
    subInMinute?: string;
    subOutMinute?: string;
    replacedPlayer?: string;
    replacedBy?: string;
    goals: number;
    assists: number;
    shots: number;
    shotsOnTarget: number;
    fouls: number;
    yellowCards: number;
    redCards: number;
    saves: number;
  }>;
  homeCorners: number | null;
  awayCorners: number | null;
  homeShots: number | null;
  awayShots: number | null;
  homeShotsOnTarget: number | null;
  awayShotsOnTarget: number | null;
  homePossession: number | null;
  awayPossession: number | null;
  homeRedCards: number;
  awayRedCards: number;
  homeYellowCards: number;
  awayYellowCards: number;
  redCardNotes: string[];
  homeXg: number | null;
  awayXg: number | null;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  htHomeScore: number | null;
  htAwayScore: number | null;
  minuteNum: number;
  isLiveMatch: boolean;
  isFinishedMatch: boolean;
  squadReport: {
    eventId?: string;
    leagueSlug?: string;
    home: {
      teamName: string;
      startersReady: number;
      attackingStarters: string[];
      absentKeyPlayers: string[];
      benchKeyPlayers: string[];
      redCards: number;
      status: 'tam' | 'eksik' | 'kirmizi_kart' | 'bilinmiyor';
      note: string;
    };
    away: {
      teamName: string;
      startersReady: number;
      attackingStarters: string[];
      absentKeyPlayers: string[];
      benchKeyPlayers: string[];
      redCards: number;
      status: 'tam' | 'eksik' | 'kirmizi_kart' | 'bilinmiyor';
      note: string;
    };
    webInjuryNote?: string;
    checkedAt: string;
  };
}

async function fetchJsonSafe(url: string, timeoutMs = 9000): Promise<any | null> {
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

const espnCache = new Map<string, { data: any; ts: number }>();

async function fetchEspnSummary(eventId: string, leagueSlug = 'all'): Promise<any | null> {
  const primaryUrl = `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(leagueSlug || 'all')}/summary?event=${encodeURIComponent(eventId)}`;
  const data = await fetchJsonSafe(primaryUrl, 9000);
  if (data && (data.boxscore || data.rosters || data.header || data.keyEvents)) return data;
  if (leagueSlug && leagueSlug !== 'all') {
    return await fetchJsonSafe(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${encodeURIComponent(eventId)}`,
      9000
    );
  }
  return data;
}

async function fetchEspnSummaryCached(eventId: string, leagueSlug = 'all', ttlMs = 600000): Promise<any | null> {
  const key = `sum:${eventId}`;
  const cached = espnCache.get(key);
  if (cached && Date.now() - cached.ts < ttlMs) return cached.data;
  const data = await fetchEspnSummary(eventId, leagueSlug);
  if (data) espnCache.set(key, { data, ts: Date.now() });
  return data;
}

async function fetchTeamScheduleCached(teamId: string, leagueSlug = 'all', ttlMs = 900000): Promise<any | null> {
  if (!teamId) return null;
  const key = `sched:${teamId}`;
  const cached = espnCache.get(key);
  if (cached && Date.now() - cached.ts < ttlMs) return cached.data;
  let data = await fetchJsonSafe(
    `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(leagueSlug || 'all')}/teams/${encodeURIComponent(teamId)}/schedule`,
    9000
  );
  if (!data?.events && leagueSlug !== 'all') {
    data = await fetchJsonSafe(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${encodeURIComponent(teamId)}/schedule`,
      9000
    );
  }
  if (data) espnCache.set(key, { data, ts: Date.now() });
  return data;
}

function estimateTeamMatchXg(statsArr: any[]): number | null {
  const totalShots = getStatNum(statsArr, ['totalShots', 'SHOT']);
  const shotsOnTarget = getStatNum(statsArr, ['shotsOnTarget', 'SOG']);
  if (totalShots === null && shotsOnTarget === null) return null;
  const sot = shotsOnTarget ?? Math.round((totalShots ?? 0) * 0.34);
  const blocked = getStatNum(statsArr, ['blockedShots']) ?? 0;
  const penShots = getStatNum(statsArr, ['penaltyKickShots']) ?? 0;

  const openSot = Math.max(0, sot - penShots);
  const offTarget = Math.max(0, (totalShots ?? sot) - sot - blocked);
  const rawXg =
    openSot * 0.21 +
    offTarget * 0.036 +
    blocked * 0.02 +
    penShots * 0.76;
  return round2(clamp(rawXg, 0.04, 4.6));
}

function parseSummaryData(
  summary: any,
  eventId: string,
  leagueSlug: string,
  fallbackHome: string,
  fallbackAway: string
): ParsedSummaryData {
  const headerComp = summary?.header?.competitions?.[0];
  const competitors = Array.isArray(headerComp?.competitors) ? headerComp.competitors : [];
  const homeHeader = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
  const awayHeader = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];

  const homeTeamId = String(homeHeader?.team?.id || homeHeader?.id || '');
  const awayTeamId = String(awayHeader?.team?.id || awayHeader?.id || '');
  const homeName = homeHeader?.team?.displayName || homeHeader?.team?.shortDisplayName || fallbackHome;
  const awayName = awayHeader?.team?.displayName || awayHeader?.team?.shortDisplayName || fallbackAway;

  // Boxscore stats
  const boxTeams = Array.isArray(summary?.boxscore?.teams) ? summary.boxscore.teams : [];
  const findBoxTeam = (side: 'home' | 'away', teamId: string, teamName: string) =>
    boxTeams.find((t: any) => String(t.team?.id || '') === teamId) ||
    boxTeams.find((t: any) => t.homeAway === side) ||
    boxTeams.find((t: any) => normalizeText(t.team?.displayName || '') === normalizeText(teamName)) ||
    (side === 'home' ? boxTeams[0] : boxTeams[1]);

  const homeBox = findBoxTeam('home', homeTeamId, homeName);
  const awayBox = findBoxTeam('away', awayTeamId, awayName);

  const homeStatsArr = homeBox?.statistics || [];
  const awayStatsArr = awayBox?.statistics || [];

  const homePoss = getStatNum(homeStatsArr, ['possessionPct', 'PP']);
  const awayPoss = getStatNum(awayStatsArr, ['possessionPct', 'PP']);
  const homeShots = getStatNum(homeStatsArr, ['totalShots', 'SHOT']);
  const awayShots = getStatNum(awayStatsArr, ['totalShots', 'SHOT']);
  const homeSot = getStatNum(homeStatsArr, ['shotsOnTarget', 'SOG']);
  const awaySot = getStatNum(awayStatsArr, ['shotsOnTarget', 'SOG']);
  const homeCorners = getStatNum(homeStatsArr, ['wonCorners', 'CW']);
  const awayCorners = getStatNum(awayStatsArr, ['wonCorners', 'CW']);
  const homeFouls = getStatNum(homeStatsArr, ['foulsCommitted', 'FC']);
  const awayFouls = getStatNum(awayStatsArr, ['foulsCommitted', 'FC']);
  const homeSaves = getStatNum(homeStatsArr, ['saves', 'SV']);
  const awaySaves = getStatNum(awayStatsArr, ['saves', 'SV']);
  const homeOffsides = getStatNum(homeStatsArr, ['offsides', 'OFF']);
  const awayOffsides = getStatNum(awayStatsArr, ['offsides', 'OFF']);
  let homeYellow = getStatNum(homeStatsArr, ['yellowCards', 'YC']) ?? 0;
  let awayYellow = getStatNum(awayStatsArr, ['yellowCards', 'YC']) ?? 0;
  let homeRed = getStatNum(homeStatsArr, ['redCards', 'RC']) ?? 0;
  let awayRed = getStatNum(awayStatsArr, ['redCards', 'RC']) ?? 0;

  const homeXg = estimateTeamMatchXg(homeStatsArr);
  const awayXg = estimateTeamMatchXg(awayStatsArr);

  // Rosters & Players
  const rosters = Array.isArray(summary?.rosters) ? summary.rosters : [];
  const homeRosterObj =
    rosters.find((r: any) => r.homeAway === 'home' || String(r.team?.id || '') === homeTeamId) || rosters[0];
  const awayRosterObj =
    rosters.find((r: any) => r.homeAway === 'away' || String(r.team?.id || '') === awayTeamId) || rosters[1];

  const homeFormation = homeRosterObj?.formation || '';
  const awayFormation = awayRosterObj?.formation || '';

  const mapRosterPlayers = (rosterObj: any) => {
    const list = Array.isArray(rosterObj?.roster) ? rosterObj.roster : [];
    return list.map((p: any) => {
      const stats = Array.isArray(p.stats) ? p.stats : [];
      const posRaw =
        p.position?.abbreviation ||
        p.position?.displayName ||
        p.position?.name ||
        (p.starter ? 'Oyuncu' : 'SUB');
      return {
        athleteId: String(p.athlete?.id || ''),
        name: p.athlete?.displayName || p.athlete?.fullName || p.athlete?.shortName || 'Oyuncu',
        jersey: String(p.jersey || '-'),
        position: translatePos(posRaw, p.starter),
        rawPosition: posRaw,
        starter: Boolean(p.starter),
        subbedIn: Boolean(p.subbedIn) || (getStatNum(stats, ['subIns', 'SUBIN']) ?? 0) > 0,
        subbedOut: Boolean(p.subbedOut) || (getStatNum(stats, ['subOuts']) ?? 0) > 0,
        subInMinute: undefined as string | undefined,
        subOutMinute: undefined as string | undefined,
        replacedPlayer: undefined as string | undefined,
        replacedBy: undefined as string | undefined,
        goals: getStatNum(stats, ['totalGoals', 'G']) ?? 0,
        assists: getStatNum(stats, ['goalAssists', 'A']) ?? 0,
        shots: getStatNum(stats, ['totalShots', 'SHOT']) ?? 0,
        shotsOnTarget: getStatNum(stats, ['shotsOnTarget', 'SOG']) ?? 0,
        fouls: getStatNum(stats, ['foulsCommitted', 'FC']) ?? 0,
        yellowCards: getStatNum(stats, ['yellowCards', 'YC']) ?? 0,
        redCards: getStatNum(stats, ['redCards', 'RC']) ?? 0,
        saves: getStatNum(stats, ['saves', 'SV']) ?? 0,
      };
    });
  };

  const homePlayersFull = mapRosterPlayers(homeRosterObj);
  const awayPlayersFull = mapRosterPlayers(awayRosterObj);

  const playerRedHome = homePlayersFull.reduce((acc: number, p: any) => acc + (p.redCards || 0), 0);
  const playerRedAway = awayPlayersFull.reduce((acc: number, p: any) => acc + (p.redCards || 0), 0);
  const playerYellowHome = homePlayersFull.reduce((acc: number, p: any) => acc + (p.yellowCards || 0), 0);
  const playerYellowAway = awayPlayersFull.reduce((acc: number, p: any) => acc + (p.yellowCards || 0), 0);

  // Events & Substitutions from keyEvents and header.competitions[0].details
  const events: ParsedSummaryData['events'] = [];
  const substitutions: ParsedSummaryData['substitutions'] = [];
  const redCardNotes: string[] = [];
  let eventRedHome = 0;
  let eventRedAway = 0;
  let eventYellowHome = 0;
  let eventYellowAway = 0;

  const keyEvents = Array.isArray(summary?.keyEvents) ? summary.keyEvents : [];
  const detailEvents = Array.isArray(headerComp?.details) ? headerComp.details : [];

  const seenEventKeys = new Set<string>();
  const seenSubKeys = new Set<string>();

  const findRosterPlayer = (playersList: any[], athleteId: string, playerName: string) => {
    if (athleteId) {
      const byId = playersList.find((p) => p.athleteId === athleteId);
      if (byId) return byId;
    }
    const target = normalizeText(playerName);
    if (!target) return null;
    return (
      playersList.find((p) => normalizeText(p.name) === target) ||
      playersList.find((p) => normalizeText(p.name).includes(target) || target.includes(normalizeText(p.name))) ||
      null
    );
  };

  const pushEvent = (
    clock: string,
    teamId: string,
    teamDisplayName: string,
    rawType: string,
    player: string,
    isGoal: boolean,
    isRedCard: boolean,
    isYellowCard: boolean,
    subMeta?: {
      playerIn: string;
      playerOut: string;
      playerInId?: string;
      playerOutId?: string;
      reason?: string;
    }
  ) => {
    const teamSide: 'home' | 'away' =
      teamId && awayTeamId && teamId === awayTeamId
        ? 'away'
        : teamDisplayName && normalizeText(teamDisplayName) === normalizeText(awayName)
        ? 'away'
        : 'home';
    const resolvedTeamName = teamSide === 'home' ? homeName : awayName;
    const isSub = Boolean(subMeta);
    const trType = isRedCard
      ? /second|2nd/i.test(rawType)
        ? 'İkinci Sarıdan Kırmızı Kart'
        : 'Kırmızı Kart'
      : isYellowCard
      ? 'Sarı Kart'
      : isGoal
      ? /pen/i.test(rawType)
        ? 'Penaltı Golü'
        : /own/i.test(rawType)
        ? 'Kendi Kalesine Gol'
        : 'Gol'
      : isSub || /sub/i.test(rawType)
      ? 'Oyuncu Değişikliği'
      : rawType;

    const displayPlayer = subMeta
      ? `↑ ${subMeta.playerIn} ↔ ↓ ${subMeta.playerOut}`
      : player || '-';

    const dedupeKey = `${clock}|${teamSide}|${isGoal ? 'G' : isRedCard ? 'R' : isYellowCard ? 'Y' : isSub ? 'S' : trType}|${normalizeText(displayPlayer)}`;
    if (seenEventKeys.has(dedupeKey)) return;
    seenEventKeys.add(dedupeKey);

    if (isRedCard) {
      if (teamSide === 'home') eventRedHome++;
      else eventRedAway++;
      const note = `${resolvedTeamName}: ${player || 'Oyuncu'} (${clock || "--'"} KK)`;
      if (!redCardNotes.includes(note)) redCardNotes.push(note);
    } else if (isYellowCard) {
      if (teamSide === 'home') eventYellowHome++;
      else eventYellowAway++;
    }

    if (subMeta) {
      const subKey = `${clock}|${teamSide}|${normalizeText(subMeta.playerIn)}|${normalizeText(subMeta.playerOut)}`;
      if (!seenSubKeys.has(subKey)) {
        seenSubKeys.add(subKey);
        const sidePlayers = teamSide === 'home' ? homePlayersFull : awayPlayersFull;
        const pIn = findRosterPlayer(sidePlayers, subMeta.playerInId || '', subMeta.playerIn);
        const pOut = findRosterPlayer(sidePlayers, subMeta.playerOutId || '', subMeta.playerOut);
        if (pIn) {
          pIn.subbedIn = true;
          pIn.subInMinute = clock || pIn.subInMinute;
          pIn.replacedPlayer = subMeta.playerOut || pIn.replacedPlayer;
        }
        if (pOut) {
          pOut.subbedOut = true;
          pOut.subOutMinute = clock || pOut.subOutMinute;
          pOut.replacedBy = subMeta.playerIn || pOut.replacedBy;
        }
        const tactical = classifyTacticalSubstitution(
          pIn?.position || '',
          pOut?.position || '',
          resolvedTeamName
        );
        substitutions.push({
          clock,
          teamSide,
          teamName: resolvedTeamName,
          playerIn: subMeta.playerIn,
          playerOut: subMeta.playerOut,
          playerInRole: tactical.playerInRole,
          playerOutRole: tactical.playerOutRole,
          tacticalShiftType: tactical.tacticalShiftType,
          tacticalComment: tactical.tacticalComment,
          reason: subMeta.reason,
        });
      }
    }

    events.push({
      clock,
      teamSide,
      teamName: resolvedTeamName,
      type: trType,
      player: displayPlayer,
      isRedCard,
      isYellowCard,
      isGoal,
      isSubstitution: isSub,
      playerIn: subMeta?.playerIn,
      playerOut: subMeta?.playerOut,
    });
  };

  for (const d of detailEvents) {
    const rawType = String(d.type?.text || '');
    const isRed = Boolean(d.redCard) || /red card/i.test(rawType);
    const isYellow = !isRed && (Boolean(d.yellowCard) || /yellow card/i.test(rawType));
    const isGoal = Boolean(d.scoringPlay) || /goal/i.test(rawType);
    if (!isRed && !isYellow && !isGoal) continue;
    const player = d.athletesInvolved?.[0]?.displayName || d.athletesInvolved?.[0]?.shortName || '';
    pushEvent(
      String(d.clock?.displayValue || ''),
      String(d.team?.id || ''),
      '',
      rawType,
      player,
      isGoal,
      isRed,
      isYellow
    );
  }

  for (const ke of keyEvents) {
    const rawType = String(ke.type?.text || ke.type?.type || '');
    const lowerType = rawType.toLowerCase();
    const isRed =
      lowerType.includes('red card') ||
      lowerType.includes('red-card') ||
      /red card/i.test(String(ke.text || ''));
    const isYellow = !isRed && (lowerType.includes('yellow card') || lowerType.includes('yellow-card'));
    const isGoal = Boolean(ke.scoringPlay) || lowerType === 'goal' || lowerType.includes('goal');
    const isSub = lowerType.includes('substitution');
    if (!isRed && !isYellow && !isGoal && !isSub) continue;

    if (isSub) {
      let playerIn = ke.participants?.[0]?.athlete?.displayName || '';
      let playerOut = ke.participants?.[1]?.athlete?.displayName || '';
      const playerInId = String(ke.participants?.[0]?.athlete?.id || '');
      const playerOutId = String(ke.participants?.[1]?.athlete?.id || '');
      const fullText = String(ke.text || '');
      if ((!playerIn || !playerOut) && fullText) {
        const repMatch = fullText.match(/,\s*[^.]+\.\s*(.+?)\s+replaces\s+(.+?)(?:\s+because|\.)/i);
        if (repMatch) {
          playerIn = playerIn || repMatch[1].trim();
          playerOut = playerOut || repMatch[2].trim();
        }
      }
      const reason = /injury/i.test(fullText) ? 'Sakatlık' : undefined;
      pushEvent(
        String(ke.clock?.displayValue || ''),
        String(ke.team?.id || ''),
        String(ke.team?.displayName || ''),
        rawType,
        playerIn || 'Oyuncu',
        false,
        false,
        false,
        {
          playerIn: playerIn || 'Giren Oyuncu',
          playerOut: playerOut || 'Çıkan Oyuncu',
          playerInId,
          playerOutId,
          reason,
        }
      );
      continue;
    }

    const player =
      ke.participants?.[0]?.athlete?.displayName ||
      ke.athletesInvolved?.[0]?.displayName ||
      String(ke.shortText || '').replace(/\s*(Yellow Card|Red Card|Goal).*/i, '').trim() ||
      '';
    pushEvent(
      String(ke.clock?.displayValue || ''),
      String(ke.team?.id || ''),
      String(ke.team?.displayName || ''),
      rawType,
      player,
      isGoal,
      isRed,
      isYellow
    );
  }

  homeRed = Math.max(homeRed, playerRedHome, eventRedHome);
  awayRed = Math.max(awayRed, playerRedAway, eventRedAway);
  homeYellow = Math.max(homeYellow, playerYellowHome, eventYellowHome);
  awayYellow = Math.max(awayYellow, playerYellowAway, eventYellowAway);

  // Fallback red card notes if stat showed red card without event
  if (homeRed > 0 && !redCardNotes.some((n) => n.startsWith(homeName))) {
    const flagged = homePlayersFull.filter((p: any) => p.redCards > 0).map((p: any) => p.name);
    redCardNotes.push(
      flagged.length > 0 ? `${homeName}: ${flagged.join(', ')} (KK)` : `${homeName}: ${homeRed} Kırmızı Kart`
    );
  }
  if (awayRed > 0 && !redCardNotes.some((n) => n.startsWith(awayName))) {
    const flagged = awayPlayersFull.filter((p: any) => p.redCards > 0).map((p: any) => p.name);
    redCardNotes.push(
      flagged.length > 0 ? `${awayName}: ${flagged.join(', ')} (KK)` : `${awayName}: ${awayRed} Kırmızı Kart`
    );
  }

  const stats: ParsedSummaryData['stats'] = [];
  if (homeXg !== null && awayXg !== null) {
    stats.push({
      label: 'Beklenen Gol (xG)',
      homeValue: homeXg.toFixed(2),
      awayValue: awayXg.toFixed(2),
      homeNum: homeXg,
      awayNum: awayXg,
    });
  }
  if (homePoss !== null && awayPoss !== null) {
    stats.push({
      label: 'Topla Oynama (%)',
      homeValue: `%${homePoss}`,
      awayValue: `%${awayPoss}`,
      homeNum: homePoss,
      awayNum: awayPoss,
    });
  }
  if (homeShots !== null && awayShots !== null) {
    stats.push({
      label: 'Toplam Şut',
      homeValue: String(homeShots),
      awayValue: String(awayShots),
      homeNum: homeShots,
      awayNum: awayShots,
    });
  }
  if (homeSot !== null && awaySot !== null) {
    stats.push({
      label: 'İsabetli Şut',
      homeValue: String(homeSot),
      awayValue: String(awaySot),
      homeNum: homeSot,
      awayNum: awaySot,
    });
  }
  if (homeCorners !== null && awayCorners !== null) {
    stats.push({
      label: 'Korner',
      homeValue: String(homeCorners),
      awayValue: String(awayCorners),
      homeNum: homeCorners,
      awayNum: awayCorners,
    });
  }
  if (homeFouls !== null && awayFouls !== null) {
    stats.push({
      label: 'Faul',
      homeValue: String(homeFouls),
      awayValue: String(awayFouls),
      homeNum: homeFouls,
      awayNum: awayFouls,
    });
  }
  if (homeSaves !== null && awaySaves !== null) {
    stats.push({
      label: 'Kurtarış',
      homeValue: String(homeSaves),
      awayValue: String(awaySaves),
      homeNum: homeSaves,
      awayNum: awaySaves,
    });
  }
  if (homeOffsides !== null && awayOffsides !== null) {
    stats.push({
      label: 'Ofsayt',
      homeValue: String(homeOffsides),
      awayValue: String(awayOffsides),
      homeNum: homeOffsides,
      awayNum: awayOffsides,
    });
  }
  if (stats.length > 0 || homeYellow > 0 || awayYellow > 0 || homeRed > 0 || awayRed > 0) {
    stats.push({
      label: 'Sarı Kart',
      homeValue: String(homeYellow),
      awayValue: String(awayYellow),
      homeNum: homeYellow,
      awayNum: awayYellow,
    });
    stats.push({
      label: 'Kırmızı Kart',
      homeValue: String(homeRed),
      awayValue: String(awayRed),
      homeNum: homeRed,
      awayNum: awayRed,
    });
  }

  // Injuries if provided
  const injuriesArr = Array.isArray(summary?.injuries) ? summary.injuries : [];
  const getInjuredNames = (teamId: string, teamName: string): string[] => {
    const found = injuriesArr.find(
      (inj: any) =>
        String(inj.team?.id || '') === teamId ||
        normalizeText(inj.team?.displayName || '') === normalizeText(teamName)
    );
    if (!found || !Array.isArray(found.injuries)) return [];
    return found.injuries
      .slice(0, 5)
      .map((item: any) => item.athlete?.displayName || item.athlete?.shortName)
      .filter(Boolean);
  };

  const buildSquadSnap = (teamName: string, teamId: string, playersFull: any[], redCount: number) => {
    const starters = playersFull.filter((p) => p.starter);
    const bench = playersFull.filter((p) => !p.starter);
    const attackingStarters = starters
      .filter((p) => isAttackingPosition(p.rawPosition))
      .map((p) => p.name)
      .slice(0, 5);
    const benchKeyPlayers = bench
      .filter((p) => isAttackingPosition(p.rawPosition))
      .map((p) => p.name)
      .slice(0, 4);
    const absentKeyPlayers = getInjuredNames(teamId, teamName);

    const status: 'tam' | 'eksik' | 'kirmizi_kart' | 'bilinmiyor' =
      redCount > 0
        ? 'kirmizi_kart'
        : absentKeyPlayers.length >= 2
        ? 'eksik'
        : starters.length >= 11
        ? 'tam'
        : 'bilinmiyor';

    const note =
      redCount > 0
        ? `${teamName}: ${redCount} kırmızı kart ile eksik oynuyor`
        : starters.length === 0
        ? `${teamName}: Maç ilk 11 listesi henüz açıklanmadı`
        : attackingStarters.length > 0
        ? `${teamName}: Hücum hattı sahada (${attackingStarters.slice(0, 3).join(', ')})`
        : `${teamName}: İlk 11 hazır (${starters.length} oyuncu)`;

    return {
      teamName,
      startersReady: starters.length,
      attackingStarters,
      absentKeyPlayers,
      benchKeyPlayers,
      redCards: redCount,
      status,
      note,
    };
  };

  const stripMeta = (arr: any[]) =>
    arr.map(({ rawPosition: _rp, athleteId: _aid, ...rest }) => rest);

  const headerState = headerComp?.status?.type?.state;
  const rawClock = String(
    headerComp?.status?.displayClock || headerComp?.status?.type?.shortDetail || '45'
  );
  const minuteNum = clamp(
    parseInt(rawClock.replace(/[^0-9].*$/, ''), 10) || (headerState === 'post' ? 90 : 45),
    1,
    95
  );
  const homeScoreVal = parseInt(String(homeHeader?.score ?? '0'), 10) || 0;
  const awayScoreVal = parseInt(String(awayHeader?.score ?? '0'), 10) || 0;

  // Halftime score extraction (ESPN linescores or verified 1st-half goal events)
  let htHomeScore: number | null = null;
  let htAwayScore: number | null = null;
  const homeLs = Array.isArray(homeHeader?.linescores) ? homeHeader.linescores : [];
  const awayLs = Array.isArray(awayHeader?.linescores) ? awayHeader.linescores : [];
  if (homeLs.length >= 2 && awayLs.length >= 2) {
    const lsH = Number(homeLs[0]?.value);
    const lsA = Number(awayLs[0]?.value);
    if (
      Number.isFinite(lsH) &&
      Number.isFinite(lsA) &&
      lsH >= 0 &&
      lsA >= 0 &&
      lsH <= homeScoreVal &&
      lsA <= awayScoreVal
    ) {
      htHomeScore = lsH;
      htAwayScore = lsA;
    }
  }
  if (htHomeScore === null && (headerState === 'post' || (headerState === 'in' && minuteNum >= 46))) {
    if (homeScoreVal === 0 && awayScoreVal === 0) {
      htHomeScore = 0;
      htAwayScore = 0;
    } else {
      const goalEvents = events.filter((e) => e.isGoal && !/shootout/i.test(e.type));
      if (goalEvents.length >= homeScoreVal + awayScoreVal) {
        let g1H = 0;
        let g1A = 0;
        for (const ge of goalEvents) {
          const clk = String(ge.clock || '').trim();
          const isFirstHalf = /^45\s*\+/i.test(clk)
            ? true
            : (() => {
                const base = parseInt(clk.replace(/[^0-9].*$/, ''), 10);
                return Number.isFinite(base) && base >= 1 && base <= 45;
              })();
          if (isFirstHalf) {
            if (ge.teamSide === 'home') g1H++;
            else g1A++;
          }
        }
        htHomeScore = Math.min(homeScoreVal, g1H);
        htAwayScore = Math.min(awayScoreVal, g1A);
      }
    }
  }

  return {
    stats,
    events,
    substitutions,
    homeFormation,
    awayFormation,
    homePlayers: stripMeta(homePlayersFull),
    awayPlayers: stripMeta(awayPlayersFull),
    homeCorners,
    awayCorners,
    homeShots,
    awayShots,
    homeShotsOnTarget: homeSot,
    awayShotsOnTarget: awaySot,
    homePossession: homePoss,
    awayPossession: awayPoss,
    homeRedCards: homeRed,
    awayRedCards: awayRed,
    homeYellowCards: homeYellow,
    awayYellowCards: awayYellow,
    redCardNotes,
    homeXg,
    awayXg,
    homeTeamId,
    awayTeamId,
    homeScore: homeScoreVal,
    awayScore: awayScoreVal,
    htHomeScore,
    htAwayScore,
    minuteNum,
    isLiveMatch: headerState === 'in',
    isFinishedMatch: headerState === 'post',
    squadReport: {
      eventId,
      leagueSlug,
      home: buildSquadSnap(homeName, homeTeamId, homePlayersFull, homeRed),
      away: buildSquadSnap(awayName, awayTeamId, awayPlayersFull, awayRed),
      checkedAt: new Date().toISOString(),
    },
  };
}

function classifyMinuteBucket(clockStr: string, periodNum?: number): '0-15' | '16-45' | '45+' | '46-75' | '76-90+' {
  const cleaned = String(clockStr || '').trim();
  if (/^45\s*\+/i.test(cleaned)) return '45+';
  const baseMin = parseInt(cleaned.replace(/[^0-9].*$/, ''), 10);
  if (!Number.isFinite(baseMin)) return '46-75';
  if (periodNum === 1) {
    if (baseMin <= 15) return '0-15';
    if (baseMin > 45 || cleaned.includes('+')) return '45+';
    return '16-45';
  }
  if (baseMin <= 15) return '0-15';
  if (baseMin <= 45) return '16-45';
  if (baseMin <= 75) return '46-75';
  return '76-90+';
}

async function computeTeamAnalytics(
  teamId: string,
  teamName: string,
  leagueSlug: string,
  lastFiveSection: any,
  currentMatchXg: number | null,
  currentMatchXga: number | null,
  currentSummaryIfPlayed: any | null
) {
  const recentEvents: Array<{ id: string; isHome: boolean; goalsFor: number; goalsAgainst: number; result: string }> = [];
  const seenIds = new Set<string>();

  if (Array.isArray(lastFiveSection?.events)) {
    for (const ev of lastFiveSection.events) {
      const id = String(ev.id || '');
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const isHome = String(ev.homeTeamId || '') === teamId || ev.atVs === 'vs';
      const hg = parseInt(String(ev.homeTeamScore ?? '0'), 10) || 0;
      const ag = parseInt(String(ev.awayTeamScore ?? '0'), 10) || 0;
      recentEvents.push({
        id,
        isHome,
        goalsFor: isHome ? hg : ag,
        goalsAgainst: isHome ? ag : hg,
        result: String(ev.gameResult || ''),
      });
    }
  }

  // Supplement Home/Away splits with team schedule completed matches
  const schedule = await fetchTeamScheduleCached(teamId, leagueSlug);
  const splitSamples: Array<{ isHome: boolean; goalsFor: number; goalsAgainst: number }> = [];
  const seenSchedIds = new Set<string>();
  if (Array.isArray(schedule?.events)) {
    const completed = schedule.events.filter((e: any) => e.competitions?.[0]?.status?.type?.completed);
    for (const ev of completed.slice(-16)) {
      const id = String(ev.id || '');
      if (!id || seenSchedIds.has(id)) continue;
      seenSchedIds.add(id);
      const comps = ev.competitions?.[0]?.competitors || [];
      const self = comps.find((c: any) => String(c.team?.id || c.id || '') === teamId);
      const opp = comps.find((c: any) => String(c.team?.id || c.id || '') !== teamId);
      if (!self || !opp) continue;
      const gf = parseInt(String(self.score?.value ?? self.score ?? '0'), 10) || 0;
      const ga = parseInt(String(opp.score?.value ?? opp.score ?? '0'), 10) || 0;
      splitSamples.push({
        isHome: self.homeAway === 'home',
        goalsFor: gf,
        goalsAgainst: ga,
      });
      if (recentEvents.length < 6 && !seenIds.has(id)) {
        seenIds.add(id);
        recentEvents.push({
          id,
          isHome: self.homeAway === 'home',
          goalsFor: gf,
          goalsAgainst: ga,
          result: gf > ga ? 'W' : gf < ga ? 'L' : 'D',
        });
      }
    }
  }

  // Merge recentEvents into splitSamples if schedule didn't cover them
  if (splitSamples.length === 0) {
    for (const r of recentEvents) {
      splitSamples.push({ isHome: r.isHome, goalsFor: r.goalsFor, goalsAgainst: r.goalsAgainst });
    }
  }

  const summariesToInspect = await Promise.allSettled(
    recentEvents.slice(0, 5).map(async (r) => ({
      meta: r,
      sum: await fetchEspnSummaryCached(r.id, leagueSlug),
    }))
  );

  let xgSum = 0;
  let xgaSum = 0;
  let xgCount = 0;
  let gfSum = 0;
  let gaSum = 0;
  let cornersForSum = 0;
  let cornersAgainstSum = 0;
  let cornerMatches = 0;
  let yellowSum = 0;
  let redTotal = 0;
  let foulSum = 0;
  let possSum = 0;
  let possMatches = 0;
  let shotsSum = 0;
  let sotSum = 0;
  let shotMatches = 0;
  let oppPassesSum = 0;
  let defActionsSum = 0;

  let homeBoxCount = 0;
  let homeBoxXgSum = 0;
  let homeBoxShotsSum = 0;
  let awayBoxCount = 0;
  let awayBoxXgSum = 0;
  let awayBoxShotsSum = 0;

  const minuteCounts: Record<'0-15' | '16-45' | '45+' | '46-75' | '76-90+', { scored: number; conceded: number }> = {
    '0-15': { scored: 0, conceded: 0 },
    '16-45': { scored: 0, conceded: 0 },
    '45+': { scored: 0, conceded: 0 },
    '46-75': { scored: 0, conceded: 0 },
    '76-90+': { scored: 0, conceded: 0 },
  };
  let minuteMatches = 0;

  const inspectOneSummary = (sum: any, isHomeOverride?: boolean) => {
    if (!sum) return;
    const hComp = sum.header?.competitions?.[0];
    const comps = Array.isArray(hComp?.competitors) ? hComp.competitors : [];
    const selfComp =
      comps.find((c: any) => String(c.team?.id || c.id || '') === teamId) ||
      comps.find((c: any) => normalizeText(c.team?.displayName || '') === normalizeText(teamName));
    const oppComp = comps.find((c: any) => c !== selfComp);
    const selfId = String(selfComp?.team?.id || teamId);
    const selfIsHome = isHomeOverride ?? (selfComp?.homeAway === 'home');

    const boxTeams = Array.isArray(sum.boxscore?.teams) ? sum.boxscore.teams : [];
    const selfBox =
      boxTeams.find((b: any) => String(b.team?.id || '') === selfId) ||
      boxTeams.find((b: any) => b.homeAway === (selfIsHome ? 'home' : 'away'));
    const oppBox = boxTeams.find((b: any) => b !== selfBox);

    const sArr = selfBox?.statistics || [];
    const oArr = oppBox?.statistics || [];

    const mXg = estimateTeamMatchXg(sArr);
    const mXga = estimateTeamMatchXg(oArr);
    if (mXg !== null && mXga !== null) {
      xgSum += mXg;
      xgaSum += mXga;
      xgCount++;
      if (selfIsHome) {
        homeBoxCount++;
        homeBoxXgSum += mXg;
      } else {
        awayBoxCount++;
        awayBoxXgSum += mXg;
      }
    }

    const shots = getStatNum(sArr, ['totalShots', 'SHOT']);
    const sot = getStatNum(sArr, ['shotsOnTarget', 'SOG']);
    if (shots !== null) {
      shotsSum += shots;
      sotSum += sot ?? 0;
      shotMatches++;
      if (selfIsHome) homeBoxShotsSum += shots;
      else awayBoxShotsSum += shots;
    }

    const cw = getStatNum(sArr, ['wonCorners', 'CW']);
    const oCw = getStatNum(oArr, ['wonCorners', 'CW']);
    if (cw !== null) {
      cornersForSum += cw;
      cornersAgainstSum += oCw ?? 0;
      cornerMatches++;
    }

    const yc = getStatNum(sArr, ['yellowCards', 'YC']);
    const rc = getStatNum(sArr, ['redCards', 'RC']);
    const fc = getStatNum(sArr, ['foulsCommitted', 'FC']);
    if (yc !== null) yellowSum += yc;
    if (rc !== null) redTotal += rc;
    if (fc !== null) foulSum += fc;

    const poss = getStatNum(sArr, ['possessionPct', 'PP']);
    if (poss !== null) {
      possSum += poss;
      possMatches++;
    }

    const oppPasses = getStatNum(oArr, ['totalPasses']);
    const tackles = getStatNum(sArr, ['totalTackles']) ?? 0;
    const interceptions = getStatNum(sArr, ['interceptions']) ?? 0;
    const fouls = fc ?? 0;
    const defAct = tackles + interceptions + fouls;
    if (oppPasses !== null && oppPasses > 0 && defAct > 0) {
      oppPassesSum += oppPasses;
      defActionsSum += defAct;
    }

    // Minute goals from keyEvents or header details
    const goalEventsSeen = new Set<string>();
    const addGoalMinute = (clockStr: string, periodNum: number | undefined, isSelfGoalTeam: boolean) => {
      const bucket = classifyMinuteBucket(clockStr, periodNum);
      if (isSelfGoalTeam) minuteCounts[bucket].scored++;
      else minuteCounts[bucket].conceded++;
    };

    const kEvents = Array.isArray(sum.keyEvents) ? sum.keyEvents : [];
    const dEvents = Array.isArray(hComp?.details) ? hComp.details : [];
    if (kEvents.length > 0 || dEvents.length > 0) minuteMatches++;

    for (const ke of kEvents) {
      if (ke.shootout) continue;
      const rawT = String(ke.type?.text || ke.type?.type || '').toLowerCase();
      if (!ke.scoringPlay && !rawT.includes('goal')) continue;
      const clk = String(ke.clock?.displayValue || '');
      const tid = String(ke.team?.id || '');
      const tName = String(ke.team?.displayName || '');
      const isSelf = tid ? tid === selfId : normalizeText(tName) === normalizeText(teamName);
      const dedupe = `${clk}|${isSelf ? '1' : '0'}`;
      if (goalEventsSeen.has(dedupe)) continue;
      goalEventsSeen.add(dedupe);
      addGoalMinute(clk, ke.period?.number, isSelf);
    }
    for (const de of dEvents) {
      if (de.shootout) continue;
      const rawT = String(de.type?.text || '').toLowerCase();
      if (!de.scoringPlay && !rawT.includes('goal')) continue;
      const clk = String(de.clock?.displayValue || '');
      const tid = String(de.team?.id || '');
      const isSelf = tid === selfId;
      const dedupe = `${clk}|${isSelf ? '1' : '0'}`;
      if (goalEventsSeen.has(dedupe)) continue;
      goalEventsSeen.add(dedupe);
      addGoalMinute(clk, undefined, isSelf);
    }
  };

  for (const res of summariesToInspect) {
    if (res.status !== 'fulfilled') continue;
    gfSum += res.value.meta.goalsFor;
    gaSum += res.value.meta.goalsAgainst;
    if (res.value.sum) {
      inspectOneSummary(res.value.sum, res.value.meta.isHome);
    }
  }

  // Also include current match if it has live/finished events & isn't already in recentEvents
  if (currentSummaryIfPlayed) {
    inspectOneSummary(currentSummaryIfPlayed);
  }

  const recentCount = recentEvents.slice(0, 5).length;
  const recentAvgXg = xgCount > 0 ? round2(xgSum / xgCount) : currentMatchXg;
  const recentAvgXga = xgCount > 0 ? round2(xgaSum / xgCount) : currentMatchXga;
  const recentAvgGf = recentCount > 0 ? round2(gfSum / recentCount) : null;
  const recentAvgGa = recentCount > 0 ? round2(gaSum / recentCount) : null;
  const xgDiff =
    recentAvgXg !== null && recentAvgGf !== null ? round2(recentAvgXg - recentAvgGf) : null;

  const recentResults = recentEvents.slice(0, 5).map((r) => r.result || (r.goalsFor > r.goalsAgainst ? 'W' : r.goalsFor < r.goalsAgainst ? 'L' : 'D'));
  const lossesOrDraws = recentResults.filter((r) => r === 'L' || r === 'D').length;
  const explosionSignal =
    recentAvgXg !== null &&
    recentAvgGf !== null &&
    xgDiff !== null &&
    recentAvgXg >= 1.45 &&
    (xgDiff >= 0.40 || (lossesOrDraws >= 3 && recentAvgXg >= 1.65 && xgDiff >= 0.35));

  const signalLabel = explosionSignal
    ? 'Patlamaya Hazır (xG > Gerçek Gol)'
    : recentAvgXg !== null && recentAvgXg >= 1.65
    ? 'Yüksek xG Üretimi'
    : xgDiff !== null && xgDiff <= -0.45
    ? 'Skor Şansı Yüksek (Gerileme Riski)'
    : recentAvgXg !== null
    ? 'Dengeli xG / Skor Uyumu'
    : 'Veri Bekleniyor';

  // Venue splits
  const homeSamples = splitSamples.filter((s) => s.isHome);
  const awaySamples = splitSamples.filter((s) => !s.isHome);
  const calcSplitAvg = (arr: typeof splitSamples, key: 'goalsFor' | 'goalsAgainst') =>
    arr.length > 0 ? round2(arr.reduce((a, b) => a + b[key], 0) / arr.length) : null;
  const calcSplitRate = (arr: typeof splitSamples, pred: (s: typeof splitSamples[number]) => boolean) =>
    arr.length > 0 ? Math.round((arr.filter(pred).length / arr.length) * 100) : null;

  // Minute distribution
  const totalScoredMin = Object.values(minuteCounts).reduce((a, b) => a + b.scored, 0);
  const totalConcededMin = Object.values(minuteCounts).reduce((a, b) => a + b.conceded, 0);
  const bucketDefs: Array<{ key: '0-15' | '16-45' | '45+' | '46-75' | '76-90+'; title: string }> = [
    { key: '0-15', title: "0'–15'" },
    { key: '16-45', title: "16'–45'" },
    { key: '45+', title: '45+ Uzatma' },
    { key: '46-75', title: "46'–75'" },
    { key: '76-90+', title: "76'–90+'" },
  ];
  const buckets = bucketDefs.map((b) => {
    const c = minuteCounts[b.key];
    return {
      key: b.key,
      title: b.title,
      scoredCount: c.scored,
      scoredPct: totalScoredMin > 0 ? Math.round((c.scored / totalScoredMin) * 100) : 0,
      concededCount: c.conceded,
      concededPct: totalConcededMin > 0 ? Math.round((c.conceded / totalConcededMin) * 100) : 0,
    };
  });
  const totalBothMin = totalScoredMin + totalConcededMin;
  const earlyGoalPct =
    totalBothMin > 0
      ? Math.round(((minuteCounts['0-15'].scored + minuteCounts['0-15'].conceded) / totalBothMin) * 100)
      : 0;
  const lateGoalPct =
    totalBothMin > 0
      ? Math.round(((minuteCounts['76-90+'].scored + minuteCounts['76-90+'].conceded) / totalBothMin) * 100)
      : 0;
  const stoppageTimeCount = minuteCounts['45+'].scored + minuteCounts['45+'].conceded;

  // Style & Pressing Metrics
  const ppda = defActionsSum > 0 ? round2(oppPassesSum / defActionsSum) : null;
  const ppdaLabel =
    ppda === null
      ? 'Veri Sınırlı'
      : ppda <= 9.5
      ? 'Yüksek Ön Alan Baskısı'
      : ppda <= 13.5
      ? 'Dengeli Orta Blok'
      : 'Derin / Kontrollü Savunma';

  return {
    sampleCount: Math.max(recentCount, splitSamples.length),
    xg: {
      teamName,
      matchXg: currentMatchXg,
      matchXga: currentMatchXga,
      recentAvgXg,
      recentAvgXga,
      recentAvgGoalsFor: recentAvgGf,
      recentAvgGoalsAgainst: recentAvgGa,
      xgDiff,
      recentForm: recentResults.join('-'),
      explosionSignal,
      signalLabel,
    },
    venueSplit: {
      teamName,
      sampleSizeHome: homeSamples.length,
      sampleSizeAway: awaySamples.length,
      homeAvgScored: calcSplitAvg(homeSamples, 'goalsFor'),
      homeAvgConceded: calcSplitAvg(homeSamples, 'goalsAgainst'),
      homeAvgShots: homeBoxCount > 0 ? round2(homeBoxShotsSum / homeBoxCount) : null,
      homeAvgXg: homeBoxCount > 0 ? round2(homeBoxXgSum / homeBoxCount) : null,
      awayAvgScored: calcSplitAvg(awaySamples, 'goalsFor'),
      awayAvgConceded: calcSplitAvg(awaySamples, 'goalsAgainst'),
      awayAvgShots: awayBoxCount > 0 ? round2(awayBoxShotsSum / awayBoxCount) : null,
      awayAvgXg: awayBoxCount > 0 ? round2(awayBoxXgSum / awayBoxCount) : null,
      homeOver25Pct: calcSplitRate(homeSamples, (s) => s.goalsFor + s.goalsAgainst >= 3),
      awayOver25Pct: calcSplitRate(awaySamples, (s) => s.goalsFor + s.goalsAgainst >= 3),
      homeBttsPct: calcSplitRate(homeSamples, (s) => s.goalsFor > 0 && s.goalsAgainst > 0),
      awayBttsPct: calcSplitRate(awaySamples, (s) => s.goalsFor > 0 && s.goalsAgainst > 0),
    },
    minuteDistribution: {
      teamName,
      matchesAnalyzed: minuteMatches,
      totalScored: totalScoredMin,
      totalConceded: totalConcededMin,
      buckets,
      earlyGoalPct,
      stoppageTimeCount,
      lateGoalPct,
    },
    styleMetrics: {
      teamName,
      ppda,
      ppdaLabel,
      avgCornersFor: cornerMatches > 0 ? round2(cornersForSum / cornerMatches) : null,
      avgCornersAgainst: cornerMatches > 0 ? round2(cornersAgainstSum / cornerMatches) : null,
      avgYellowCards: xgCount > 0 ? round2(yellowSum / xgCount) : null,
      totalRedCardsRecent: redTotal,
      avgFouls: xgCount > 0 ? round2(foulSum / xgCount) : null,
      avgPossessionPct: possMatches > 0 ? round2(possSum / possMatches) : null,
      avgShots: shotMatches > 0 ? round2(shotsSum / shotMatches) : null,
      avgShotsOnTarget: shotMatches > 0 ? round2(sotSum / shotMatches) : null,
    },
  };
}

async function buildAdvancedMatchAnalytics(
  summary: any,
  leagueSlug: string,
  parsed: ParsedSummaryData,
  fallbackHome: string,
  fallbackAway: string
) {
  const headerComp = summary?.header?.competitions?.[0];
  const competitors = Array.isArray(headerComp?.competitors) ? headerComp.competitors : [];
  const homeHeader = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
  const awayHeader = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];

  const homeTeamId = String(homeHeader?.team?.id || homeHeader?.id || '');
  const awayTeamId = String(awayHeader?.team?.id || awayHeader?.id || '');
  const homeName = homeHeader?.team?.displayName || fallbackHome;
  const awayName = awayHeader?.team?.displayName || fallbackAway;

  const lastFiveArr = Array.isArray(summary?.lastFiveGames) ? summary.lastFiveGames : [];
  const homeLastFive =
    lastFiveArr.find((t: any) => String(t.team?.id || '') === homeTeamId) ||
    lastFiveArr.find((t: any) => normalizeText(t.team?.displayName || '') === normalizeText(homeName)) ||
    lastFiveArr[0];
  const awayLastFive =
    lastFiveArr.find((t: any) => String(t.team?.id || '') === awayTeamId) ||
    lastFiveArr.find((t: any) => normalizeText(t.team?.displayName || '') === normalizeText(awayName)) ||
    lastFiveArr[1];

  const isStarted = headerComp?.status?.type?.state === 'in' || headerComp?.status?.type?.state === 'post';

  const [homeAn, awayAn] = await Promise.all([
    computeTeamAnalytics(
      homeTeamId,
      homeName,
      leagueSlug,
      homeLastFive,
      parsed.homeXg,
      parsed.awayXg,
      isStarted ? summary : null
    ),
    computeTeamAnalytics(
      awayTeamId,
      awayName,
      leagueSlug,
      awayLastFive,
      parsed.awayXg,
      parsed.homeXg,
      isStarted ? summary : null
    ),
  ]);

  return {
    sampleMatchesCount: Math.max(homeAn.sampleCount, awayAn.sampleCount),
    xg: { home: homeAn.xg, away: awayAn.xg },
    venueSplits: { home: homeAn.venueSplit, away: awayAn.venueSplit },
    minuteDistribution: { home: homeAn.minuteDistribution, away: awayAn.minuteDistribution },
    styleMetrics: { home: homeAn.styleMetrics, away: awayAn.styleMetrics },
  };
}

function estimateFromRecordSummary(summary?: string): number {
  if (!summary) return 1.32;
  const parts = summary.split('-').map((x) => parseInt(x, 10));
  if (parts.length < 3 || parts.some(Number.isNaN)) return 1.32;
  const [w, d, l] = parts;
  const gp = Math.max(1, w + d + l);
  const ppg = (w * 3 + d) / gp;
  return clamp(0.85 + ppg * 0.32, 0.75, 2.25);
}

const ESPN_LEAGUE_LABELS: Record<string, string> = {
  'uefa.champions': 'UEFA Şampiyonlar Ligi',
  'uefa.europa': 'UEFA Avrupa Ligi',
  'uefa.europa.conf': 'UEFA Konferans Ligi',
  'eng.1': 'İngiltere Premier Lig',
  'eng.2': 'İngiltere Championship',
  'eng.3': 'İngiltere League One',
  'eng.4': 'İngiltere League Two',
  'eng.5': 'İngiltere National League',
  'eng.fa': 'İngiltere FA Cup',
  'eng.league_cup': 'İngiltere Lig Kupası',
  'eng.trophy': 'İngiltere EFL Trophy',
  'esp.1': 'İspanya La Liga',
  'esp.2': 'İspanya La Liga 2',
  'esp.copa_del_rey': 'İspanya Kral Kupası',
  'esp.w.1': 'İspanya Liga F (Kadınlar)',
  'ger.1': 'Almanya Bundesliga',
  'ger.2': 'Almanya 2. Bundesliga',
  'ger.dfb_pokal': 'Almanya DFB Pokal',
  'ita.1': 'İtalya Serie A',
  'ita.2': 'İtalya Serie B',
  'ita.coppa_italia': 'İtalya Kupası',
  'fra.1': 'Fransa Ligue 1',
  'fra.2': 'Fransa Ligue 2',
  'tur.1': 'Türkiye Süper Lig',
  'tur.2': 'TFF 1. Lig',
  'tur.cup': 'Türkiye Kupası',
  'ned.1': 'Hollanda Eredivisie',
  'ned.2': 'Hollanda Eerste Divisie',
  'por.1': 'Portekiz Primeira Liga',
  'bel.1': 'Belçika Pro League',
  'sco.1': 'İskoçya Premiership',
  'ksa.1': 'Suudi Arabistan Pro Lig',
  'afc.champions': 'AFC Şampiyonlar Ligi',
  'afc.cup': 'AFC Kupası',
  'fifa.intercontinental_cup': 'FIFA Kıtalararası Kupa',
  'bol.1': 'Bolivya Liga Profesional',
  'col.1': 'Kolombiya Primera A',
  'per.1': 'Peru Liga 1',
  'arg.1': 'Arjantin Liga Profesional',
  'bra.1': 'Brezilya Serie A',
  'usa.1': 'ABD MLS',
  'rsa.1': 'Güney Afrika Premiership',
};

const TOP_PRIORITY_LEAGUES = [
  'uefa.champions',
  'uefa.europa',
  'uefa.europa.conf',
  'tur.1',
  'eng.1',
  'esp.1',
  'ger.1',
  'ita.1',
  'fra.1',
  'ned.1',
  'por.1',
  'eng.2',
];

function inferSlugFromSeasonSlug(seasonSlug: string): string {
  const s = seasonSlug.toLowerCase();
  if (!s) return '';
  if (s.includes('spanish-liga-f') || s.includes('liga-f')) return 'esp.w.1';
  if (s.includes('laliga-2') || s.includes('segunda')) return 'esp.2';
  if (s.includes('laliga')) return 'esp.1';
  if (s.includes('italian-serie-a')) return 'ita.1';
  if (s.includes('italian-serie-b')) return 'ita.2';
  if (s.includes('turkish-super-lig')) return 'tur.1';
  if (s.includes('tff-1-lig') || s.includes('turkish-1-lig')) return 'tur.2';
  if (s.includes('english-premier') || s.includes('premier-league')) return 'eng.1';
  if (s.includes('efl-championship')) return 'eng.2';
  if (s.includes('german-bundesliga') || s.includes('bundesliga')) return 'ger.1';
  if (s.includes('french-ligue-1')) return 'fra.1';
  if (s.includes('ligue-2')) return 'fra.2';
  if (s.includes('eredivisie')) return 'ned.1';
  if (s.includes('keuken-kampioen')) return 'ned.2';
  if (s.includes('portuguese-primeira')) return 'por.1';
  if (s.includes('saudi-pro-league')) return 'ksa.1';
  if (s.includes('bolivian-liga')) return 'bol.1';
  if (s.includes('south-african-premiership')) return 'rsa.1';
  return '';
}

function formatSeasonSlugLabel(seasonSlug: string): string {
  if (!seasonSlug) return '';
  const cleaned = seasonSlug.replace(/^\d{4}(?:-\d{2,4})?-/, '');
  const generic = new Set([
    'regular-season',
    'league-phase',
    'league-stage',
    'group-stage',
    'round-of-32',
    'quarterfinals',
    'semifinals',
    'first-phase',
    'second-round',
  ]);
  if (generic.has(cleaned.toLowerCase())) return '';
  return cleaned
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function isNonMenSeniorMatch(
  ev: any,
  leagueSlug: string,
  homeName: string,
  awayName: string,
  allowSpecial = false
): boolean {
  if (allowSpecial) return false;
  const seasonSlug = String(ev?.season?.slug || '');
  const combinedSlug = `${leagueSlug} ${seasonSlug}`.toLowerCase();
  const combinedTeams = `${homeName} ${awayName}`.toLowerCase();

  // Exclude Women's football
  if (
    /\b(esp\.w\.1|eng\.w\.1|ger\.w|fra\.w|ita\.w|usa\.nwsl|uefa\.wchampions|fifa\.wwc)\b/.test(combinedSlug) ||
    /(liga-f|womens|women|femenin|femminile|frauen|féminine|vrouwen|ladies|nwsl|\bwsl\b)/.test(combinedSlug) ||
    /(madrid cff|\bwomen\b|femenin|femminile|frauen|ladies|\(w\))/.test(combinedTeams)
  ) {
    return true;
  }

  // Exclude Youth (U17/U19/U21/U23), Reserve/B teams (Jong ...), EFL Trophy, and Friendlies
  if (
    combinedSlug.includes('eng.trophy') ||
    combinedSlug.includes('fifa.friendly') ||
    /\b(u17|u18|u19|u20|u21|u23)\b/.test(combinedTeams) ||
    /\bjong\s+[a-z]/i.test(combinedTeams) ||
    /(youth|academ|reserve|next gen|friendly|hazirlik)/.test(`${combinedSlug} ${combinedTeams} ${String(ev?._leagueName || '').toLowerCase()}`)
  ) {
    return true;
  }

  return false;
}

function queryAllowsSpecialLeagues(query: string): boolean {
  return /(kadin|kadın|women|wsl|nwsl|liga f|femenin|u21|u19|u17|u23|trophy|jong|rezerv|friendly|hazirlik|hazırlık)/i.test(query);
}

function solvePoissonTotalLambda(line: number, targetOverProb: number): number {
  const pTarget = clamp(targetOverProb, 0.04, 0.94);
  let lo = 0.4;
  let hi = 7.5;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (poissonOverProb(mid, line) < pTarget) lo = mid;
    else hi = mid;
  }
  return clamp((lo + hi) / 2, 0.9, 6.2);
}

interface ScanQueryIntent {
  isBroadScan: boolean;
  isSpecificLeague: boolean;
  espnSlugs: string[];
  customTokens: string[];
  matchesIddaa: (item: IddaaMatchOdds) => boolean;
  matchesItem: (m: { league?: string; espnLeagueSlug?: string; homeTeam?: string; awayTeam?: string }) => boolean;
}

const QUERY_STOP_WORDS = new Set([
  'bugunun',
  'bugun',
  'yarin',
  'tum',
  'aktif',
  'ligleri',
  'ligler',
  'ligi',
  'lig',
  'gollu',
  'avrupa',
  'maclari',
  'maclar',
  'mac',
  'yaklasan',
  've',
  'ile',
  'icin',
  'olan',
  'oran',
  'bandi',
]);

function resolveScanQueryIntent(query: string): ScanQueryIntent {
  const q = normalizeText(query);
  const isBroadPhrase =
    !q ||
    q.length < 3 ||
    q.includes('bugunun gollu') ||
    q.includes('tum aktif') ||
    q === 'bugun' ||
    q === 'avrupa' ||
    q === 'bugunun maclari';

  if (isBroadPhrase) {
    return {
      isBroadScan: true,
      isSpecificLeague: false,
      espnSlugs: [...TOP_PRIORITY_LEAGUES, 'all'],
      customTokens: [],
      matchesIddaa: () => true,
      matchesItem: () => true,
    };
  }

  const leagueRules: Array<{
    slugs: string[];
    iddaaMatch: (item: IddaaMatchOdds) => boolean;
    itemMatch: (m: { league?: string; espnLeagueSlug?: string }) => boolean;
  }> = [];

  if (
    (q.includes('super lig') || q.includes('turkiye') || q.includes('turk')) &&
    !q.includes('sirbistan') &&
    !q.includes('hindistan')
  ) {
    leagueRules.push({
      slugs: ['tur.1'],
      iddaaMatch: (it) =>
        it.countryCode === 'TR' && /super lig/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'tur.1' ||
        /turkiye super lig|trendyol super lig/i.test(normalizeText(m.league || '')),
    });
  }
  if (q.includes('tff') || q.includes('1. lig') || q.includes('1 lig')) {
    leagueRules.push({
      slugs: ['tur.2'],
      iddaaMatch: (it) =>
        it.countryCode === 'TR' || /tff 1\.?\s*lig|trendyol 1\.?\s*lig/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'tur.2' ||
        /tff 1\.?\s*lig|trendyol 1\.?\s*lig/i.test(normalizeText(m.league || '')),
    });
  }
  if (
    (q.includes('premier') || q.includes('ingiltere')) &&
    !q.includes('misir') &&
    !q.includes('uganda') &&
    !q.includes('iskoc')
  ) {
    leagueRules.push({
      slugs: ['eng.1'],
      iddaaMatch: (it) => /ingiltere premier/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'eng.1' || /ingiltere premier|premier league/i.test(normalizeText(m.league || '')),
    });
  }
  if (q.includes('championship')) {
    leagueRules.push({
      slugs: ['eng.2'],
      iddaaMatch: (it) => /ingiltere championship/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'eng.2' || /ingiltere championship|\bchampionship\b/i.test(normalizeText(m.league || '')),
    });
  }
  if (q.includes('bundesliga') || q.includes('almanya')) {
    leagueRules.push({
      slugs: ['ger.1'],
      iddaaMatch: (it) => /almanya bundesliga/i.test(normalizeText(it.leagueName)) && !/2\./.test(it.leagueName),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'ger.1' || (/bundesliga/i.test(normalizeText(m.league || '')) && !/2\./.test(m.league || '')),
    });
  }
  if (q.includes('eredivisie') || q.includes('hollanda')) {
    leagueRules.push({
      slugs: ['ned.1'],
      iddaaMatch: (it) => /hollanda eredivisie/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'ned.1' || /eredivisie/i.test(normalizeText(m.league || '')),
    });
  }
  if (q.includes('serie a') || q.includes('italya')) {
    leagueRules.push({
      slugs: ['ita.1'],
      iddaaMatch: (it) => /italya serie a/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'ita.1' || /italya serie a|\bserie a\b/i.test(normalizeText(m.league || '')),
    });
  }
  if (q.includes('la liga') || q.includes('ispanya')) {
    leagueRules.push({
      slugs: ['esp.1'],
      iddaaMatch: (it) =>
        /ispanya la liga/i.test(normalizeText(it.leagueName)) && !/la liga 2/i.test(it.leagueName),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'esp.1' || (/la liga/i.test(normalizeText(m.league || '')) && !/la liga 2/i.test(m.league || '')),
    });
  }
  if (q.includes('ligue 1') || q.includes('fransa')) {
    leagueRules.push({
      slugs: ['fra.1'],
      iddaaMatch: (it) => /fransa ligue 1/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'fra.1' || /ligue 1/i.test(normalizeText(m.league || '')),
    });
  }
  if (/\b(sampiyonlar|champions)\b/.test(q)) {
    leagueRules.push({
      slugs: ['uefa.champions'],
      iddaaMatch: (it) => /uefa sampiyonlar ligi/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'uefa.champions' || /uefa sampiyonlar ligi/i.test(normalizeText(m.league || '')),
    });
  }
  if (q.includes('avrupa ligi') || q.includes('europa')) {
    leagueRules.push({
      slugs: ['uefa.europa'],
      iddaaMatch: (it) => /uefa avrupa ligi/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'uefa.europa' || /uefa avrupa ligi/i.test(normalizeText(m.league || '')),
    });
  }
  if (q.includes('konferans') || q.includes('conference')) {
    leagueRules.push({
      slugs: ['uefa.europa.conf'],
      iddaaMatch: (it) => /uefa konferans ligi/i.test(normalizeText(it.leagueName)),
      itemMatch: (m) =>
        m.espnLeagueSlug === 'uefa.europa.conf' || /uefa konferans ligi/i.test(normalizeText(m.league || '')),
    });
  }

  if (leagueRules.length > 0) {
    const slugSet = new Set<string>();
    for (const r of leagueRules) {
      for (const s of r.slugs) slugSet.add(s);
    }
    return {
      isBroadScan: false,
      isSpecificLeague: true,
      espnSlugs: Array.from(slugSet),
      customTokens: [],
      matchesIddaa: (item) => leagueRules.some((r) => r.iddaaMatch(item)),
      matchesItem: (m) => leagueRules.some((r) => r.itemMatch(m)),
    };
  }

  const customTokens = q
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !QUERY_STOP_WORDS.has(w) && !/^\d+$/.test(w));

  return {
    isBroadScan: customTokens.length === 0,
    isSpecificLeague: false,
    espnSlugs: [...TOP_PRIORITY_LEAGUES, 'all'],
    customTokens,
    matchesIddaa: (item) => {
      if (customTokens.length === 0) return true;
      const hay = normalizeText(`${item.leagueName} ${item.homeTeam} ${item.awayTeam}`);
      return customTokens.every((tok) => hay.includes(tok));
    },
    matchesItem: (m) => {
      if (customTokens.length === 0) return true;
      const hay = normalizeText(`${m.league || ''} ${m.homeTeam || ''} ${m.awayTeam || ''}`);
      return customTokens.every((tok) => hay.includes(tok));
    },
  };
}

async function fetchEspnScoreboardEvents(leagueSlugs: string[], dateParams: string[] = []): Promise<any[]> {
  const urls: Array<{ slug: string; url: string }> = [];
  for (const slug of leagueSlugs) {
    if (dateParams.length === 0) {
      urls.push({ slug, url: `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard` });
    } else {
      for (const d of dateParams) {
        urls.push({ slug, url: `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${d}` });
      }
    }
  }

  const responses = await Promise.allSettled(urls.map((item) => fetchJsonSafe(item.url, 9000)));
  const seen = new Set<string>();
  const events: any[] = [];

  for (let idx = 0; idx < responses.length; idx++) {
    const res = responses[idx];
    const requestedSlug = urls[idx].slug;
    if (res.status !== 'fulfilled' || !res.value?.events) continue;
    const defaultLeagueName = res.value.leagues?.[0]?.name || res.value.leagues?.[0]?.shortName || '';
    const defaultSlug = res.value.leagues?.[0]?.slug || requestedSlug || 'all';
    for (const ev of res.value.events) {
      const id = String(ev.id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const odds0 = Array.isArray(ev.competitions?.[0]?.odds) ? ev.competitions[0].odds[0] : null;
      const tagLeague = String(
        odds0?.total?.over?.close?.link?.tracking?.tags?.league ||
          odds0?.moneyline?.home?.close?.link?.tracking?.tags?.league ||
          ''
      ).trim();
      const seasonSlug = String(ev.season?.slug || '').trim();
      const inferredFromSeason = inferSlugFromSeasonSlug(seasonSlug);

      const resolvedSlug =
        ev.league?.slug ||
        (defaultSlug !== 'all' ? defaultSlug : '') ||
        tagLeague ||
        inferredFromSeason ||
        'all';

      const resolvedName =
        ESPN_LEAGUE_LABELS[resolvedSlug] ||
        ev.league?.name ||
        ev.league?.shortName ||
        (defaultLeagueName && defaultLeagueName !== 'Soccer' ? defaultLeagueName : '') ||
        formatSeasonSlugLabel(seasonSlug) ||
        'Futbol Ligi';

      events.push({
        ...ev,
        _leagueName: resolvedName,
        _leagueSlug: resolvedSlug,
      });
    }
  }
  return events;
}

function buildMatchFromEspnEvent(
  ev: any,
  isLive: boolean,
  allowSpecialLeagues = false,
  iddaaMatch: IddaaMatchOdds | null = null
) {
  const comp = ev.competitions?.[0];
  if (!comp) return null;
  const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
  const home = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
  const away = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
  if (!home || !away) return null;

  const homeName = home.team?.displayName || home.team?.shortDisplayName || 'Ev Sahibi';
  const awayName = away.team?.displayName || away.team?.shortDisplayName || 'Deplasman';
  const leagueSlug = String(ev._leagueSlug || 'all');

  if (isNonMenSeniorMatch(ev, leagueSlug, homeName, awayName, allowSpecialLeagues)) {
    return null;
  }

  const homeId = String(home.team?.id || home.id || '');
  const awayId = String(away.team?.id || away.id || '');

  const homeScore = parseInt(String(home.score ?? '0'), 10) || 0;
  const awayScore = parseInt(String(away.score ?? '0'), 10) || 0;
  const totalGoals = homeScore + awayScore;

  const evDateObj = ev.date ? new Date(ev.date) : new Date();
  const dateStr = evDateObj.toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  const kickoff = isLive
    ? 'Canlı'
    : evDateObj.toLocaleTimeString('tr-TR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Istanbul',
      });

  const liveMinute = isLive
    ? String(ev.status?.displayClock || ev.status?.type?.shortDetail || "Canlı'")
    : undefined;

  const homeRec = home.records?.[0]?.summary;
  const awayRec = away.records?.[0]?.summary;
  let baseLambdaHome = estimateFromRecordSummary(homeRec);
  let baseLambdaAway = estimateFromRecordSummary(awayRec);
  let totalLambda = clamp(baseLambdaHome + baseLambdaAway, 1.85, 3.9);

  // ESPN fallback market odds
  const oddsObj = Array.isArray(comp.odds)
    ? comp.odds.find((o: any) => o && (o.overUnder || o.homeTeamOdds || o.moneyline || o.total))
    : null;
  const ouLine =
    typeof oddsObj?.overUnder === 'number' && oddsObj.overUnder > 0
      ? Number(oddsObj.overUnder)
      : null;
  const ouOverDec =
    parseMoneylineToDecimal(oddsObj?.total?.over?.close?.odds) ??
    parseMoneylineToDecimal(oddsObj?.total?.over?.open?.odds) ??
    parseMoneylineToDecimal(oddsObj?.overOdds) ??
    null;
  const ouUnderDec =
    parseMoneylineToDecimal(oddsObj?.total?.under?.close?.odds) ??
    parseMoneylineToDecimal(oddsObj?.total?.under?.open?.odds) ??
    parseMoneylineToDecimal(oddsObj?.underOdds) ??
    null;

  // Prefer Iddaa 2.5 O/U for totalLambda when available, then Iddaa 3.5, then ESPN line
  if (iddaaMatch?.over25Odd && iddaaMatch?.under25Odd) {
    const p25 = (1 / iddaaMatch.over25Odd) / (1 / iddaaMatch.over25Odd + 1 / iddaaMatch.under25Odd);
    totalLambda = solvePoissonTotalLambda(2.5, p25);
  } else if (iddaaMatch?.over35Odd && iddaaMatch?.under35Odd) {
    const p35 = (1 / iddaaMatch.over35Odd) / (1 / iddaaMatch.over35Odd + 1 / iddaaMatch.under35Odd);
    totalLambda = solvePoissonTotalLambda(3.5, p35);
  } else if (ouLine !== null && ouOverDec !== null && ouOverDec > 1.01) {
    const mktOverProb =
      ouUnderDec !== null && ouUnderDec > 1.01
        ? (1 / ouOverDec) / (1 / ouOverDec + 1 / ouUnderDec)
        : clamp(0.94 / ouOverDec, 0.08, 0.92);
    totalLambda = solvePoissonTotalLambda(ouLine, mktOverProb);
  } else if (ouLine !== null) {
    totalLambda = clamp(ouLine, 1.75, 4.4);
  }

  const espnFavHome =
    parseMoneylineToDecimal(oddsObj?.moneyline?.home?.close?.odds) ??
    parseMoneylineToDecimal(oddsObj?.moneyline?.home?.open?.odds) ??
    parseMoneylineToDecimal(oddsObj?.homeTeamOdds?.moneyLine);
  const espnFavAway =
    parseMoneylineToDecimal(oddsObj?.moneyline?.away?.close?.odds) ??
    parseMoneylineToDecimal(oddsObj?.moneyline?.away?.open?.odds) ??
    parseMoneylineToDecimal(oddsObj?.awayTeamOdds?.moneyLine);

  const favHome = iddaaMatch?.homeOdd ?? espnFavHome;
  const favAway = iddaaMatch?.awayOdd ?? espnFavAway;
  const favoriteOdds =
    favHome && favAway ? Math.min(favHome, favAway) : favHome ?? favAway ?? null;

  // Split totalLambda realistically using 1X2 market strength if available
  if (favHome && favAway && favHome > 1.01 && favAway > 1.01) {
    const pHStrength = 1 / favHome;
    const pAStrength = 1 / favAway;
    const hShare = clamp(0.5 + (pHStrength - pAStrength) * 0.45, 0.24, 0.78);
    baseLambdaHome = round2(totalLambda * hShare);
    baseLambdaAway = round2(totalLambda * (1 - hShare));
  } else {
    const recSum = Math.max(0.5, baseLambdaHome + baseLambdaAway);
    baseLambdaHome = round2(totalLambda * (baseLambdaHome / recSum));
    baseLambdaAway = round2(totalLambda * (baseLambdaAway / recSum));
  }

  const pOver15 = poissonOverProb(totalLambda, 1.5);
  const pOver25 = poissonOverProb(totalLambda, 2.5);
  const pBtts =
    iddaaMatch?.bttsYesOdd && iddaaMatch?.bttsNoOdd
      ? clamp((1 / iddaaMatch.bttsYesOdd) / (1 / iddaaMatch.bttsYesOdd + 1 / iddaaMatch.bttsNoOdd), 0.15, 0.85)
      : clamp((1 - Math.exp(-baseLambdaHome)) * (1 - Math.exp(-baseLambdaAway)) * 1.05, 0.24, 0.78);

  // Live stats directly from scoreboard competitors + details
  const homePoss = getStatNum(home.statistics, ['possessionPct', 'PP']);
  const awayPoss = getStatNum(away.statistics, ['possessionPct', 'PP']);
  const homeShots = getStatNum(home.statistics, ['totalShots', 'SHOT']);
  const awayShots = getStatNum(away.statistics, ['totalShots', 'SHOT']);
  const homeCorners = getStatNum(home.statistics, ['wonCorners', 'CW']);
  const awayCorners = getStatNum(away.statistics, ['wonCorners', 'CW']);
  let homeRedCards = getStatNum(home.statistics, ['redCards', 'RC']) ?? 0;
  let awayRedCards = getStatNum(away.statistics, ['redCards', 'RC']) ?? 0;
  let homeYellowCards = getStatNum(home.statistics, ['yellowCards', 'YC']) ?? 0;
  let awayYellowCards = getStatNum(away.statistics, ['yellowCards', 'YC']) ?? 0;

  const redCardNotes: string[] = [];
  const details = Array.isArray(comp.details) ? comp.details : [];
  let detailRedHome = 0;
  let detailRedAway = 0;
  let detailYellowHome = 0;
  let detailYellowAway = 0;

  for (const d of details) {
    const tid = String(d.team?.id || '');
    const isHome = tid === homeId;
    const isAway = tid === awayId;
    const rawType = String(d.type?.text || '');
    if (d.redCard || /red card/i.test(rawType)) {
      if (isHome) detailRedHome++;
      else if (isAway) detailRedAway++;
      const player = d.athletesInvolved?.[0]?.displayName || d.athletesInvolved?.[0]?.shortName || 'Oyuncu';
      const clock = d.clock?.displayValue || "--'";
      const teamLabel = isHome ? homeName : awayName;
      const note = `${teamLabel}: ${player} (${clock} KK)`;
      if (!redCardNotes.includes(note)) redCardNotes.push(note);
    } else if (d.yellowCard || /yellow card/i.test(rawType)) {
      if (isHome) detailYellowHome++;
      else if (isAway) detailYellowAway++;
    }
  }

  homeRedCards = Math.max(homeRedCards, detailRedHome);
  awayRedCards = Math.max(awayRedCards, detailRedAway);
  homeYellowCards = Math.max(homeYellowCards, detailYellowHome);
  awayYellowCards = Math.max(awayYellowCards, detailYellowAway);

  const minuteNum = parseInt(String(liveMinute || '45').replace(/[^0-9]/g, ''), 10) || 45;
  const remainingFraction = clamp((93 - minuteNum) / 90, 0.08, 0.95);
  const remLambda = clamp(totalLambda * remainingFraction * (homeShots || awayShots ? 1.05 : 1), 0.25, 2.4);

  const settledOver15 = isLive ? totalGoals >= 2 : false;
  const settledOver25 = isLive ? totalGoals >= 3 : false;
  const settledBtts = isLive ? homeScore > 0 && awayScore > 0 : false;

  const liveNextLine = isLive ? totalGoals + 0.5 : null;
  const liveNextOdds = isLive ? round2(clamp(0.92 / poissonOverProb(remLambda, 0.5), 1.08, 3.8)) : null;

  const hasIddaa = Boolean(iddaaMatch);
  const hasDirect15 = !isLive && ((hasIddaa && iddaaMatch?.over15Odd !== null) || (ouLine === 1.5 && ouOverDec !== null));
  const hasDirect25 = !isLive && ((hasIddaa && iddaaMatch?.over25Odd !== null) || (ouLine === 2.5 && ouOverDec !== null));

  const oddsOver15 = isLive
    ? settledOver15
      ? null
      : round2(clamp(0.92 / poissonOverProb(remLambda, Math.max(0, 1 - totalGoals) + 0.5), 1.06, 4.5))
    : hasIddaa
    ? iddaaMatch?.over15Odd ?? null
    : hasDirect15
    ? round2(ouOverDec as number)
    : round2(clamp(0.94 / pOver15, 1.04, 1.95));

  const oddsOver25 = isLive
    ? settledOver25
      ? null
      : round2(clamp(0.92 / poissonOverProb(remLambda, Math.max(0, 2 - totalGoals) + 0.5), 1.12, 6.0))
    : hasIddaa && iddaaMatch?.over25Odd !== null
    ? iddaaMatch!.over25Odd
    : hasDirect25
    ? round2(ouOverDec as number)
    : round2(clamp(0.94 / pOver25, 1.12, 3.4));

  const oddsBttsYes = isLive
    ? settledBtts
      ? null
      : round2(clamp(0.92 / pBtts, 1.25, 3.6))
    : hasIddaa && iddaaMatch?.bttsYesOdd !== null
    ? iddaaMatch!.bttsYesOdd
    : round2(clamp(0.94 / pBtts, 1.32, 2.65));

  const bttsRatePct = isLive
    ? settledBtts
      ? 100
      : Math.round(pBtts * 100)
    : Math.round(pBtts * 100);

  const avgGoalsHome = isLive
    ? round2(baseLambdaHome * (1 - remainingFraction * 0.45))
    : round2(baseLambdaHome);
  const avgGoalsAway = isLive
    ? round2(baseLambdaAway * (1 - remainingFraction * 0.45))
    : round2(baseLambdaAway);

  const iddaaNoteParts = iddaaMatch
    ? [
        iddaaMatch.over15Odd ? `1.5Ü: ${iddaaMatch.over15Odd.toFixed(2)}` : null,
        iddaaMatch.over25Odd ? `2.5Ü: ${iddaaMatch.over25Odd.toFixed(2)}` : null,
        iddaaMatch.bttsYesOdd ? `KG: ${iddaaMatch.bttsYesOdd.toFixed(2)}` : null,
      ].filter(Boolean)
    : [];

  const tempoNote = isLive
    ? [
        homeShots !== null && awayShots !== null ? `Şut: ${homeShots}-${awayShots}` : null,
        homeCorners !== null && awayCorners !== null ? `Korner: ${homeCorners}-${awayCorners}` : null,
        bttsRatePct >= 60 ? 'İki taraflı aktif hücum' : 'Canlı tempo takibi',
      ]
        .filter(Boolean)
        .join(' · ')
    : [
        iddaaNoteParts.length > 0
          ? `İddaa (${iddaaNoteParts.join(' · ')})`
          : ouLine !== null && ouOverDec !== null
          ? `Büro O/U ${ouLine}: ${ouOverDec.toFixed(2)}`
          : null,
        `Form (${homeRec || '-'} vs ${awayRec || '-'})`,
        `Beklenen gol ~${totalLambda.toFixed(2)}`,
      ]
        .filter(Boolean)
        .join(' · ');

  const rawEspnLeague = String(ev._leagueName || '').trim();
  const resolvedLeagueLabel =
    rawEspnLeague && rawEspnLeague !== 'Futbol Ligi' && rawEspnLeague !== 'Soccer'
      ? rawEspnLeague
      : iddaaMatch?.leagueName || rawEspnLeague || 'Futbol Ligi';

  return {
    id: `espn-${ev.id}`,
    league: resolvedLeagueLabel,
    date: dateStr,
    kickoff,
    homeTeam: homeName,
    awayTeam: awayName,
    oddsOver15,
    oddsOver25,
    oddsBttsYes,
    oddsOver15Estimated: !isLive && !hasIddaa && !hasDirect15,
    oddsOver25Estimated: !isLive && !(hasIddaa && iddaaMatch?.over25Odd !== null) && !hasDirect25,
    avgGoalsHome,
    avgGoalsAway,
    bttsRatePct,
    tempoNote,
    isLive,
    liveMinute,
    liveScore: isLive ? `${homeScore}-${awayScore}` : undefined,
    liveNextLine,
    liveNextOdds,
    settledOver15,
    settledOver25,
    settledBtts,
    homePossession: homePoss,
    awayPossession: awayPoss,
    homeShots,
    awayShots,
    homeCorners,
    awayCorners,
    homeRedCards,
    awayRedCards,
    homeYellowCards,
    awayYellowCards,
    redCardNotes,
    oddsCornerLine: iddaaMatch?.cornerLine ?? null,
    oddsCornerOver: iddaaMatch?.cornerOverOdd ?? null,
    favoriteOdds,
    homePreMatchOdds: iddaaMatch?.homeOdd ?? espnFavHome ?? undefined,
    drawPreMatchOdds: iddaaMatch?.drawOdd ?? undefined,
    awayPreMatchOdds: iddaaMatch?.awayOdd ?? espnFavAway ?? undefined,
    espnEventId: String(ev.id),
    espnLeagueSlug: leagueSlug,
    iddaaEventId: iddaaMatch?.eventId,
    oddsSourceLabel: iddaaMatch ? 'İddaa' : undefined,
    sourceUrl: iddaaMatch
      ? 'https://www.iddaa.com/program/futbol'
      : `https://www.espn.com/soccer/match/_/gameId/${ev.id}`,
    sourceTitle: iddaaMatch
      ? `${iddaaMatch.homeTeam} - ${iddaaMatch.awayTeam} (İddaa + ESPN Veri)`
      : `${homeName} - ${awayName} (ESPN Live Data)`,
  };
}

function buildStandaloneIddaaMatchItem(item: IddaaMatchOdds) {
  let totalLambda = 2.65;
  if (item.over25Odd && item.under25Odd) {
    const p25 = (1 / item.over25Odd) / (1 / item.over25Odd + 1 / item.under25Odd);
    totalLambda = solvePoissonTotalLambda(2.5, p25);
  } else if (item.over35Odd && item.under35Odd) {
    const p35 = (1 / item.over35Odd) / (1 / item.over35Odd + 1 / item.under35Odd);
    totalLambda = solvePoissonTotalLambda(3.5, p35);
  }

  let hShare = 0.54;
  if (item.homeOdd && item.awayOdd) {
    const pH = 1 / item.homeOdd;
    const pA = 1 / item.awayOdd;
    hShare = clamp(0.5 + (pH - pA) * 0.45, 0.24, 0.78);
  }
  const avgGoalsHome = round2(totalLambda * hShare);
  const avgGoalsAway = round2(totalLambda * (1 - hShare));
  const bttsRatePct =
    item.bttsYesOdd && item.bttsNoOdd
      ? Math.round(((1 / item.bttsYesOdd) / (1 / item.bttsYesOdd + 1 / item.bttsNoOdd)) * 100)
      : Math.round(clamp((1 - Math.exp(-avgGoalsHome)) * (1 - Math.exp(-avgGoalsAway)) * 1.05, 0.24, 0.78) * 100);

  const favoriteOdds =
    item.homeOdd && item.awayOdd ? Math.min(item.homeOdd, item.awayOdd) : item.homeOdd ?? item.awayOdd ?? null;

  const iddaaNoteParts = [
    item.over15Odd ? `1.5Ü: ${item.over15Odd.toFixed(2)}` : null,
    item.over25Odd ? `2.5Ü: ${item.over25Odd.toFixed(2)}` : null,
    item.bttsYesOdd ? `KG: ${item.bttsYesOdd.toFixed(2)}` : null,
  ].filter(Boolean);

  return {
    id: `iddaa-${item.eventId}`,
    league: item.leagueName || 'Futbol',
    date: item.dateStr,
    kickoff: item.kickoffTr,
    homeTeam: item.homeTeam,
    awayTeam: item.awayTeam,
    oddsOver15: item.over15Odd,
    oddsOver25: item.over25Odd,
    oddsBttsYes: item.bttsYesOdd,
    oddsOver15Estimated: false,
    oddsOver25Estimated: false,
    avgGoalsHome,
    avgGoalsAway,
    bttsRatePct,
    tempoNote: `İddaa (${iddaaNoteParts.join(' · ') || 'Resmi Oran'}) · Beklenen gol ~${totalLambda.toFixed(2)}`,
    isLive: false,
    oddsCornerLine: item.cornerLine,
    oddsCornerOver: item.cornerOverOdd,
    favoriteOdds,
    homePreMatchOdds: item.homeOdd ?? undefined,
    drawPreMatchOdds: item.drawOdd ?? undefined,
    awayPreMatchOdds: item.awayOdd ?? undefined,
    homeRedCards: 0,
    awayRedCards: 0,
    redCardNotes: [],
    iddaaEventId: item.eventId,
    oddsSourceLabel: 'İddaa',
    sourceUrl: 'https://www.iddaa.com/program/futbol',
    sourceTitle: `${item.homeTeam} - ${item.awayTeam} (İddaa Resmi Bülten)`,
  };
}

function extractGroundingSources(response: any): Array<{ uri: string; title: string }> {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const out: Array<{ uri: string; title: string }> = [];
  for (const c of chunks) {
    const uri = c?.web?.uri;
    const title = c?.web?.title || uri;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      out.push({ uri, title });
    }
  }
  return out;
}

function safeParseJsonArrayFromText(text: string | undefined): any[] {
  if (!text) return [];
  const trimmed = text.trim();
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : Array.isArray(parsed.matches) ? parsed.matches : [];
  } catch {
    const match = trimmed.match(/\[[\s\S]*\]/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }
}

// =========================================================================
// API 1: POST /api/scan-matches
// =========================================================================
app.post('/api/scan-matches', async (req, res) => {
  try {
    const query = String(req.body?.query || '').trim();
    const minOdds = Number(req.body?.minOdds) || 1.2;
    const maxOdds = Number(req.body?.maxOdds) || 1.42;
    const nowMs = Date.now();
    const todayTr = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
    const targetDate = String(req.body?.targetDate || todayTr);

    const intent = resolveScanQueryIntent(query);
    const allowSpecial = queryAllowsSpecialLeagues(query);

    // Specific league/team queries look 7 days ahead so midweek scans find weekend Süper Lig / Bundesliga fixtures
    const lookaheadDays = intent.isBroadScan ? 3 : 7;
    const baseDate = new Date(`${targetDate}T12:00:00Z`);
    const dateParams: string[] = [];
    for (let i = 0; i < lookaheadDays; i++) {
      const d = new Date(baseDate.getTime() + i * 86400000);
      dateParams.push(d.toISOString().slice(0, 10).replace(/-/g, ''));
    }

    const [events, iddaaBulletin] = await Promise.all([
      fetchEspnScoreboardEvents(intent.espnSlugs, dateParams),
      fetchIddaaBulletinCached().catch(() => [] as IddaaMatchOdds[]),
    ]);

    // Strict upcoming prematch filter: exclude finished ('post'), completed, live ('in'), and already-started past timestamps
    const upcomingEvents = events.filter((ev) => {
      const st = ev.status?.type;
      if (st?.state !== 'pre' || st?.completed === true) return false;
      const evMs = ev.date ? Date.parse(ev.date) : 0;
      if (Number.isFinite(evMs) && evMs > 0 && evMs < nowMs - 5 * 60 * 1000) return false;
      return true;
    });

    let matches: any[] = [];
    const matchedIddaaIds = new Set<number>();
    for (const ev of upcomingEvents) {
      const comp = ev.competitions?.[0];
      const comps = Array.isArray(comp?.competitors) ? comp.competitors : [];
      const hTeam = comps.find((c: any) => c.homeAway === 'home') || comps[0];
      const aTeam = comps.find((c: any) => c.homeAway === 'away') || comps[1];
      const hName = String(hTeam?.team?.displayName || hTeam?.team?.shortDisplayName || '');
      const aName = String(aTeam?.team?.displayName || aTeam?.team?.shortDisplayName || '');
      const iddaaMatch =
        iddaaBulletin.length > 0 && hName && aName
          ? await findIddaaOddsForMatch(hName, aName, ev.date, allowSpecial)
          : null;
      if (iddaaMatch) matchedIddaaIds.add(iddaaMatch.eventId);

      const m = buildMatchFromEspnEvent(ev, false, allowSpecial, iddaaMatch);
      if (!m) continue;
      // In broad scan, drop unlabelled minor-tier ESPN events without Iddaa backing
      if (intent.isBroadScan && m.league === 'Futbol Ligi' && !m.iddaaEventId) continue;
      matches.push(m);
    }

    // Supplement with unmatched upcoming Iddaa bulletin events matching intent
    const maxDateTr = new Date(nowMs + (lookaheadDays + 1) * 86400000).toLocaleDateString('en-CA', {
      timeZone: 'Europe/Istanbul',
    });
    for (const item of iddaaBulletin) {
      if (matchedIddaaIds.has(item.eventId)) continue;
      if (!allowSpecial && item.isWomenOrYouth) continue;
      if (item.kickoffSec > 0 && item.kickoffSec * 1000 < nowMs - 5 * 60 * 1000) continue;

      if (!intent.isBroadScan) {
        if (intent.matchesIddaa(item)) {
          matches.push(buildStandaloneIddaaMatchItem(item));
        }
      } else if (matches.length < 40 && item.dateStr >= todayTr && item.dateStr <= maxDateTr) {
        matches.push(buildStandaloneIddaaMatchItem(item));
      }
    }

    // Strictly enforce query intent filter (never fall back to returning unfiltered global matches)
    if (!intent.isBroadScan) {
      matches = matches.filter((m) => intent.matchesItem(m));
    }

    const sources: Array<{ uri: string; title: string }> = [
      { uri: 'https://www.iddaa.com/program/futbol', title: 'İddaa Resmi Spor Toto Oran Bülteni (sportsbookv2.iddaa.com)' },
      { uri: 'https://www.espn.com/soccer/scoreboard', title: 'ESPN Live Soccer Scoreboard & Stats' },
    ];

    // Use Gemini web supplementation ONLY when primary sources found too few matches for the requested scope
    const shouldSupplementWeb =
      Boolean(process.env.GEMINI_API_KEY) &&
      ((intent.isBroadScan && matches.length < 6) || (!intent.isBroadScan && matches.length === 0));

    if (shouldSupplementWeb) {
      try {
        const ai = getGeminiClient();
        const prompt = `Bugünün Türkiye tarihi: ${todayTr}. Kullanıcı araması: "${query || 'Bugünün gollü Avrupa ve Türkiye ligi maçları'}".
Hedef oran bandı: ${minOdds.toFixed(2)} - ${maxOdds.toFixed(2)}.
Web araması kullanarak bugün veya önümüzdeki 7 gün içinde oynanacak (HENÜZ BAŞLAMAMIŞ) ve SADECE kullanıcının istediği lige/takıma ait gerçek erkek A takım profesyonel futbol maçlarını bul. Başka liglerden kesinlikle maç ekleme.
Sadece JSON dizisi döndür (markdown veya ek açıklama olmadan). Her eleman şu alanlara sahip olsun:
[{"league":"...", "date":"YYYY-MM-DD", "kickoff":"HH:MM", "homeTeam":"...", "awayTeam":"...", "oddsOver15":1.28, "oddsOver25":1.65, "oddsBttsYes":1.60, "favoriteOdds":1.55, "avgGoalsHome":1.6, "avgGoalsAway":1.3, "bttsRatePct":62, "tempoNote":"..."}]`;

        const gRes = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            tools: [{ googleSearch: {} }],
          },
        });

        const webSources = extractGroundingSources(gRes);
        sources.push(...webSources);

        const webMatches = safeParseJsonArrayFromText(gRes.text);
        const existingKeys = new Set(
          matches.map((m) => `${normalizeText(m.homeTeam)}-${normalizeText(m.awayTeam)}`)
        );
        for (const wm of webMatches) {
          if (!wm?.homeTeam || !wm?.awayTeam) continue;
          if (
            isNonMenSeniorMatch(
              null,
              String(wm.league || ''),
              String(wm.homeTeam),
              String(wm.awayTeam),
              allowSpecial
            )
          ) {
            continue;
          }
          const wmDate = String(wm.date || todayTr);
          const wmKickoff = String(wm.kickoff || '20:00');
          if (wmDate < todayTr) continue;
          const candidate = {
            id: `web-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            league: String(wm.league || 'Futbol Ligi'),
            date: wmDate,
            kickoff: wmKickoff,
            homeTeam: String(wm.homeTeam),
            awayTeam: String(wm.awayTeam),
            oddsOver15: typeof wm.oddsOver15 === 'number' ? round2(wm.oddsOver15) : null,
            oddsOver25: typeof wm.oddsOver25 === 'number' ? round2(wm.oddsOver25) : null,
            oddsBttsYes: typeof wm.oddsBttsYes === 'number' ? round2(wm.oddsBttsYes) : null,
            avgGoalsHome: typeof wm.avgGoalsHome === 'number' ? round2(wm.avgGoalsHome) : null,
            avgGoalsAway: typeof wm.avgGoalsAway === 'number' ? round2(wm.avgGoalsAway) : null,
            bttsRatePct: typeof wm.bttsRatePct === 'number' ? Math.round(wm.bttsRatePct) : null,
            tempoNote: String(wm.tempoNote || 'Web oran ve tempo taramasından eklendi'),
            favoriteOdds: typeof wm.favoriteOdds === 'number' ? round2(wm.favoriteOdds) : null,
            homeRedCards: 0,
            awayRedCards: 0,
            redCardNotes: [],
            sourceUrl: webSources[0]?.uri,
            sourceTitle: webSources[0]?.title,
          };
          if (!intent.isBroadScan && !intent.matchesItem(candidate)) continue;
          const k = `${normalizeText(candidate.homeTeam)}-${normalizeText(candidate.awayTeam)}`;
          if (existingKeys.has(k)) continue;
          existingKeys.add(k);
          matches.push(candidate);
        }
      } catch (geminiErr) {
        if (matches.length === 0) throw geminiErr;
      }
    }

    matches.sort((a, b) => {
      const ka = `${a.date || ''} ${a.kickoff || ''}`;
      const kb = `${b.date || ''} ${b.kickoff || ''}`;
      return ka.localeCompare(kb);
    });

    res.json({ matches: matches.slice(0, 80), sources: sources.slice(0, 10) });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Maç taraması sırasında bir sunucu hatası oluştu.' });
  }
});

// =========================================================================
// API 2: POST /api/scan-live (+ shared WebSocket snapshot fetcher)
// =========================================================================
async function fetchLiveMatchesSnapshot(query = '') {
  const slugs = ['uefa.champions', 'uefa.europa', 'uefa.europa.conf', 'tur.1', 'eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1', 'ned.1', 'por.1', 'all'];
  const [events] = await Promise.all([
    fetchEspnScoreboardEvents(slugs),
    fetchIddaaBulletinCached().catch(() => [] as IddaaMatchOdds[]),
  ]);
  const nowMs = Date.now();
  const liveEvents = events.filter((ev) => {
    const st = ev.status?.type;
    if (st?.state !== 'in' || st?.completed === true) return false;
    const evMs = ev.date ? Date.parse(ev.date) : 0;
    if (Number.isFinite(evMs) && evMs > 0 && evMs < nowMs - 150 * 60 * 1000) return false;
    return true;
  });
  const allowSpecial = queryAllowsSpecialLeagues(query);

  let baseMatches = (
    await Promise.all(
      liveEvents.map(async (ev) => {
        const comp = ev.competitions?.[0];
        const comps = Array.isArray(comp?.competitors) ? comp.competitors : [];
        const hTeam = comps.find((c: any) => c.homeAway === 'home') || comps[0];
        const aTeam = comps.find((c: any) => c.homeAway === 'away') || comps[1];
        const hName = String(hTeam?.team?.displayName || hTeam?.team?.shortDisplayName || '');
        const aName = String(aTeam?.team?.displayName || aTeam?.team?.shortDisplayName || '');
        const iddaaMatch =
          hName && aName ? await findIddaaOddsForMatch(hName, aName, ev.date, allowSpecial) : null;
        return buildMatchFromEspnEvent(ev, true, allowSpecial, iddaaMatch);
      })
    )
  ).filter((m): m is NonNullable<typeof m> => Boolean(m));

  if (query.trim()) {
    const qNorm = normalizeText(query);
    baseMatches = baseMatches.filter((m) =>
      normalizeText(`${m.league} ${m.homeTeam} ${m.awayTeam}`).includes(qNorm)
    );
  }

  const lookupRosterPos = (rosterData: any, playerName: string): string | null => {
    const athletes: any[] = Array.isArray(rosterData?.athletes) ? rosterData.athletes : [];
    const target = playerName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!target) return null;
    const hit = athletes.find((a) => {
      const nm = String(a.displayName || a.fullName || a.shortName || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
      return nm === target || (nm && (nm.includes(target) || target.includes(nm)));
    });
    if (!hit) return null;
    const rawPos = String(hit.position?.displayName || hit.position?.abbreviation || '');
    const tr = translatePos(rawPos);
    return tr && tr !== 'Yedek' && tr !== '-' ? tr : null;
  };

  const enriched = await Promise.all(
    baseMatches.slice(0, 20).map(async (m) => {
      if (!m.espnEventId) return m;
      const summary = await fetchEspnSummary(m.espnEventId, m.espnLeagueSlug || 'all');
      if (!summary) return m;
      const parsed = parseSummaryData(
        summary,
        m.espnEventId,
        m.espnLeagueSlug || 'all',
        m.homeTeam,
        m.awayTeam
      );
      const resolvedLeagueName =
        String(summary?.header?.league?.name || summary?.header?.league?.shortName || '').trim() ||
        (m.league && m.league !== 'regular-season' ? m.league : 'Futbol Ligi');
      const resolvedLeagueSlug =
        String(summary?.header?.league?.slug || '').trim() || m.espnLeagueSlug || 'all';

      const [coreOdds, homeRoster, awayRoster] = await Promise.all([
        fetchEspnCoreOddsCached(m.espnEventId, resolvedLeagueSlug, true),
        parsed.substitutions.length > 0 ? fetchTeamRosterCached(parsed.homeTeamId, resolvedLeagueSlug) : Promise.resolve(null),
        parsed.substitutions.length > 0 ? fetchTeamRosterCached(parsed.awayTeamId, resolvedLeagueSlug) : Promise.resolve(null),
      ]);

      const homeRed = Math.max(m.homeRedCards ?? 0, parsed.homeRedCards);
      const awayRed = Math.max(m.awayRedCards ?? 0, parsed.awayRedCards);
      const mergedNotes = Array.from(new Set([...(m.redCardNotes || []), ...parsed.redCardNotes]));

      const hShots = parsed.homeShots ?? m.homeShots;
      const aShots = parsed.awayShots ?? m.awayShots;
      const hSot = parsed.homeShotsOnTarget;
      const aSot = parsed.awayShotsOnTarget;
      const hCorners = parsed.homeCorners ?? m.homeCorners;
      const aCorners = parsed.awayCorners ?? m.awayCorners;

      const shotMapSnap = buildShotMapAnalysis({
        summary,
        homeTeamId: parsed.homeTeamId,
        awayTeamId: parsed.awayTeamId,
        homeName: m.homeTeam,
        awayName: m.awayTeam,
        boxHomeShots: hShots,
        boxAwayShots: aShots,
        boxHomeSot: hSot,
        boxAwaySot: aSot,
        homeScore: parsed.homeScore,
        awayScore: parsed.awayScore,
        currentMinute: parsed.minuteNum,
      });

      const liveHomeXg = parsed.homeXg ?? shotMapSnap?.home.liveXg ?? null;
      const liveAwayXg = parsed.awayXg ?? shotMapSnap?.away.liveXg ?? null;
      const recent15HomeXg = shotMapSnap?.recent15HomeXg ?? null;
      const recent15AwayXg = shotMapSnap?.recent15AwayXg ?? null;

      let xgDivergenceNote = shotMapSnap?.xgDivergenceAlert ?? null;
      if (!xgDivergenceNote && liveHomeXg !== null && liveAwayXg !== null && Math.abs(parsed.homeScore - parsed.awayScore) <= 1) {
        if (liveHomeXg - liveAwayXg >= 0.55) {
          xgDivergenceNote = `Skor dengede (${parsed.homeScore}-${parsed.awayScore}) ama ${m.homeTeam} xG'si hızla açılıyor (${liveHomeXg.toFixed(2)} - ${liveAwayXg.toFixed(2)})`;
        } else if (liveAwayXg - liveHomeXg >= 0.55) {
          xgDivergenceNote = `Skor dengede (${parsed.homeScore}-${parsed.awayScore}) ama ${m.awayTeam} xG'si hızla açılıyor (${liveAwayXg.toFixed(2)} - ${liveHomeXg.toFixed(2)})`;
        }
      }

      const preBook = extractPreMatchBookmakerOdds(coreOdds, summary);
      const liveBook = extractLiveBookmakerOdds(coreOdds, summary);
      const homePreMatchOdds = preBook.homeOdd ?? m.homePreMatchOdds ?? null;
      const drawPreMatchOdds = preBook.drawOdd ?? m.drawPreMatchOdds ?? null;
      const awayPreMatchOdds = preBook.awayOdd ?? m.awayPreMatchOdds ?? null;
      const liveHomeOdds = liveBook.homeOdd;
      const liveDrawOdds = liveBook.drawOdd;
      const liveAwayOdds = liveBook.awayOdd;

      const homeFavorite =
        homePreMatchOdds !== null && awayPreMatchOdds !== null
          ? homePreMatchOdds < awayPreMatchOdds
          : liveHomeOdds !== null && liveAwayOdds !== null
          ? liveHomeOdds < liveAwayOdds
          : (m.avgGoalsHome ?? 0) > (m.avgGoalsAway ?? 0) + 0.15;

      const enrichedSubs = parsed.substitutions.map((sub) => {
        const roster = sub.teamSide === 'home' ? homeRoster : awayRoster;
        const inRole =
          !sub.playerInRole || sub.playerInRole === 'Yedek' || sub.playerInRole === '-'
            ? lookupRosterPos(roster, sub.playerIn) || sub.playerInRole || 'Yedek'
            : sub.playerInRole;
        const outRole =
          !sub.playerOutRole || sub.playerOutRole === 'Yedek' || sub.playerOutRole === '-'
            ? lookupRosterPos(roster, sub.playerOut) || sub.playerOutRole || 'Oyuncu'
            : sub.playerOutRole;
        const tac = classifyTacticalSubstitution(inRole, outRole, sub.teamName);
        return {
          ...sub,
          playerInRole: inRole,
          playerOutRole: outRole,
          tacticalShiftType: tac.tacticalShiftType,
          tacticalComment: tac.tacticalComment,
        };
      });
      const parseSubMin = (clk: string) => parseInt(String(clk || '').replace(/[^0-9].*$/, ''), 10) || 0;
      const latestTacticalSub =
        enrichedSubs.length > 0
          ? [...enrichedSubs].sort((a, b) => parseSubMin(b.clock) - parseSubMin(a.clock))[0]
          : null;

      const liveOddsAnomaly = detectLiveOddsAnomaly({
        homeName: m.homeTeam,
        awayName: m.awayTeam,
        minuteNum: parsed.minuteNum,
        homeScore: parsed.homeScore,
        awayScore: parsed.awayScore,
        homeRedCards: homeRed,
        awayRedCards: awayRed,
        homePreMatchOdds,
        drawPreMatchOdds,
        awayPreMatchOdds,
        liveHomeOdds,
        liveDrawOdds,
        liveAwayOdds,
        summary,
      });

      const shotTrapNote =
        (hShots ?? 0) >= 8 && (hSot ?? 0) <= 2
          ? `Dikkat: ${m.homeTeam} ${hShots} şut / ${hSot ?? 0} isabet (cılız şut)`
          : (aShots ?? 0) >= 8 && (aSot ?? 0) <= 2
          ? `Dikkat: ${m.awayTeam} ${aShots} şut / ${aSot ?? 0} isabet (cılız şut)`
          : null;

      const parts = [
        hShots !== null && aShots !== null
          ? `Şut: ${hShots}-${aShots}${hSot !== null && aSot !== null ? ` (İsabet: ${hSot}-${aSot})` : ''}`
          : null,
        hCorners !== null && aCorners !== null ? `Korner: ${hCorners}-${aCorners}` : null,
        shotTrapNote ||
          ((m.bttsRatePct ?? 0) >= 60 ? 'İki taraflı aktif hücum' : 'Canlı maç akışı'),
      ].filter(Boolean);

      return {
        ...m,
        league: resolvedLeagueName,
        espnLeagueSlug: resolvedLeagueSlug,
        liveNextLine:
          liveBook.ouLine && liveBook.ouLine > parsed.homeScore + parsed.awayScore
            ? liveBook.ouLine
            : m.liveNextLine,
        liveNextOdds:
          liveBook.ouLine && liveBook.ouLine > parsed.homeScore + parsed.awayScore && liveBook.overOdd
            ? liveBook.overOdd
            : m.liveNextOdds,
        homePossession: parsed.homePossession ?? m.homePossession,
        awayPossession: parsed.awayPossession ?? m.awayPossession,
        homeShots: hShots,
        awayShots: aShots,
        homeCorners: hCorners,
        awayCorners: aCorners,
        homeRedCards: homeRed,
        awayRedCards: awayRed,
        homeYellowCards: Math.max(m.homeYellowCards ?? 0, parsed.homeYellowCards),
        awayYellowCards: Math.max(m.awayYellowCards ?? 0, parsed.awayYellowCards),
        redCardNotes: mergedNotes,
        tempoNote: parts.join(' · ') || m.tempoNote,
        squadReport: parsed.squadReport,
        liveHomeXg,
        liveAwayXg,
        recent15HomeXg,
        recent15AwayXg,
        homePreMatchOdds,
        drawPreMatchOdds,
        awayPreMatchOdds,
        liveHomeOdds,
        liveDrawOdds,
        liveAwayOdds,
        homeFavorite,
        xgDivergenceNote,
        latestTacticalSub,
        liveOddsAnomaly,
      };
    })
  );

  return {
    matches: [...enriched, ...baseMatches.slice(20)],
    sources: [{ uri: 'https://www.espn.com/soccer/scoreboard', title: 'ESPN Live Soccer Feed' }],
    scannedAt: new Date().toISOString(),
  };
}

app.post('/api/scan-live', async (req, res) => {
  try {
    const query = String(req.body?.query || '').trim();
    const payload = await fetchLiveMatchesSnapshot(query);
    res.json(payload);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Canlı maç verileri alınırken hata oluştu.' });
  }
});

async function buildEspnMatchDetails(params: {
  espnEventId: string;
  espnLeagueSlug: string;
  homeTeam: string;
  awayTeam: string;
  matchMeta: any;
  geminiClient: GoogleGenAI | null;
}) {
  const { espnEventId, espnLeagueSlug, homeTeam, awayTeam, matchMeta, geminiClient } = params;
  const summary = await fetchEspnSummary(espnEventId, espnLeagueSlug);
  if (!summary) return null;

  const parsed = parseSummaryData(summary, espnEventId, espnLeagueSlug, homeTeam, awayTeam);
  const resolvedHomeName = parsed.squadReport.home.teamName || homeTeam;
  const resolvedAwayName = parsed.squadReport.away.teamName || awayTeam;
  const resolvedLeagueSlug = String(
    summary?.header?.league?.slug || (espnLeagueSlug !== 'all' ? espnLeagueSlug : '') || 'all'
  );

  const [advancedAnalytics, homeRoster, awayRoster] = await Promise.all([
    buildAdvancedMatchAnalytics(summary, resolvedLeagueSlug, parsed, homeTeam, awayTeam),
    fetchTeamRosterCached(parsed.homeTeamId, resolvedLeagueSlug),
    fetchTeamRosterCached(parsed.awayTeamId, resolvedLeagueSlug),
  ]);

  const headerComp = summary?.header?.competitions?.[0];
  const leagueName = String(
    summary?.header?.league?.name ||
      (matchMeta.league && matchMeta.league !== 'regular-season' ? matchMeta.league : '') ||
      resolvedLeagueSlug ||
      'Futbol'
  );
  const matchDateIso = String(
    headerComp?.date || matchMeta.date || new Date().toISOString()
  );

  const oddsValueContext = await buildOddsValueAndContext({
    eventId: espnEventId,
    leagueSlug: resolvedLeagueSlug,
    leagueName,
    homeName: resolvedHomeName,
    awayName: resolvedAwayName,
    matchDateIso,
    summary,
    homePlayers: parsed.homePlayers,
    awayPlayers: parsed.awayPlayers,
    advancedAnalytics,
    fallbackOdds: {
      oddsOver15: typeof matchMeta.oddsOver15 === 'number' ? matchMeta.oddsOver15 : null,
      oddsOver25: typeof matchMeta.oddsOver25 === 'number' ? matchMeta.oddsOver25 : null,
      favoriteOdds: typeof matchMeta.favoriteOdds === 'number' ? matchMeta.favoriteOdds : null,
      avgGoalsHome: typeof matchMeta.avgGoalsHome === 'number' ? matchMeta.avgGoalsHome : null,
      avgGoalsAway: typeof matchMeta.avgGoalsAway === 'number' ? matchMeta.avgGoalsAway : null,
      isLive: Boolean(matchMeta.isLive),
      liveMinute: typeof matchMeta.liveMinute === 'string' ? matchMeta.liveMinute : undefined,
      liveScore: typeof matchMeta.liveScore === 'string' ? matchMeta.liveScore : undefined,
      liveNextLine: typeof matchMeta.liveNextLine === 'number' ? matchMeta.liveNextLine : null,
      liveNextOdds: typeof matchMeta.liveNextOdds === 'number' ? matchMeta.liveNextOdds : null,
      homeRedCards: parsed.homeRedCards,
      awayRedCards: parsed.awayRedCards,
      homeShots: parsed.homeShots,
      awayShots: parsed.awayShots,
      homeCorners: parsed.homeCorners,
      awayCorners: parsed.awayCorners,
      iddaaEventId: typeof matchMeta.iddaaEventId === 'number' ? matchMeta.iddaaEventId : null,
    },
    geminiClient,
  });

  const seasonHomePlayers = extractSeasonPlayersFromRoster(
    resolvedHomeName,
    parsed.homeTeamId,
    homeRoster,
    summary,
    parsed.homePlayers
  );
  const seasonAwayPlayers = extractSeasonPlayersFromRoster(
    resolvedAwayName,
    parsed.awayTeamId,
    awayRoster,
    summary,
    parsed.awayPlayers
  );

  const lookupRosterPos = (rosterData: any, playerName: string): string | null => {
    const athletes: any[] = Array.isArray(rosterData?.athletes) ? rosterData.athletes : [];
    const target = playerName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!target) return null;
    const hit = athletes.find((a) => {
      const nm = String(a.displayName || a.fullName || a.shortName || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
      return nm === target || (nm && (nm.includes(target) || target.includes(nm)));
    });
    if (!hit) return null;
    const rawPos = String(hit.position?.displayName || hit.position?.abbreviation || '');
    const tr = translatePos(rawPos);
    return tr && tr !== 'Yedek' && tr !== '-' ? tr : null;
  };

  const enrichedSubstitutions = parsed.substitutions.map((sub) => {
    const roster = sub.teamSide === 'home' ? homeRoster : awayRoster;
    const inRole =
      !sub.playerInRole || sub.playerInRole === 'Yedek' || sub.playerInRole === '-'
        ? lookupRosterPos(roster, sub.playerIn) || sub.playerInRole || 'Yedek'
        : sub.playerInRole;
    const outRole =
      !sub.playerOutRole || sub.playerOutRole === 'Yedek' || sub.playerOutRole === '-'
        ? lookupRosterPos(roster, sub.playerOut) || sub.playerOutRole || 'Oyuncu'
        : sub.playerOutRole;
    const tac = classifyTacticalSubstitution(inRole, outRole, sub.teamName);
    return {
      ...sub,
      playerInRole: inRole,
      playerOutRole: outRole,
      tacticalShiftType: tac.tacticalShiftType,
      tacticalComment: tac.tacticalComment,
    };
  });

  const shotMap = buildShotMapAnalysis({
    summary,
    homeTeamId: parsed.homeTeamId,
    awayTeamId: parsed.awayTeamId,
    homeName: resolvedHomeName,
    awayName: resolvedAwayName,
    boxHomeShots: parsed.homeShots,
    boxAwayShots: parsed.awayShots,
    boxHomeSot: parsed.homeShotsOnTarget,
    boxAwaySot: parsed.awayShotsOnTarget,
    homeScore: parsed.homeScore,
    awayScore: parsed.awayScore,
    currentMinute: parsed.minuteNum,
  });

  const attackMomentum = buildAttackMomentumAnalysis({
    summary,
    homeTeamId: parsed.homeTeamId,
    awayTeamId: parsed.awayTeamId,
    homeName: resolvedHomeName,
    awayName: resolvedAwayName,
    minuteNum: parsed.minuteNum,
    homePoss: parsed.homePossession,
    awayPoss: parsed.awayPossession,
    homeShots: parsed.homeShots,
    awayShots: parsed.awayShots,
    homeCorners: parsed.homeCorners,
    awayCorners: parsed.awayCorners,
  });

  const tldrSummary = buildTldrSummary({
    homeName: resolvedHomeName,
    awayName: resolvedAwayName,
    isLive: parsed.isLiveMatch || Boolean(matchMeta.isLive && !parsed.isFinishedMatch),
    isFinished: parsed.isFinishedMatch,
    minuteNum: parsed.minuteNum,
    homeScore: parsed.homeScore,
    awayScore: parsed.awayScore,
    advanced: advancedAnalytics,
    ovc: oddsValueContext,
    shotMap,
    momentum: attackMomentum,
    substitutions: enrichedSubstitutions,
  });

  return {
    stats: parsed.stats,
    events: parsed.events,
    substitutions: enrichedSubstitutions,
    homeFormation: parsed.homeFormation,
    awayFormation: parsed.awayFormation,
    homePlayers: parsed.homePlayers,
    awayPlayers: parsed.awayPlayers,
    seasonHomePlayers,
    seasonAwayPlayers,
    shotMap,
    attackMomentum,
    tldrSummary,
    squadReport: parsed.squadReport,
    advancedAnalytics,
    oddsValueContext,
    fetchedAt: new Date().toISOString(),
  };
}

// =========================================================================
// API 3: POST /api/match-details
// =========================================================================
app.post('/api/match-details', async (req, res) => {
  try {
    let espnEventId = String(req.body?.espnEventId || '').trim();
    let espnLeagueSlug = String(req.body?.espnLeagueSlug || 'all').trim();
    const homeTeam = String(req.body?.homeTeam || 'Ev Sahibi').trim();
    const awayTeam = String(req.body?.awayTeam || 'Deplasman').trim();
    const matchMeta = (req.body?.matchMeta && typeof req.body.matchMeta === 'object') ? req.body.matchMeta : {};
    const geminiClient = process.env.GEMINI_API_KEY ? getGeminiClient() : null;

    // Try finding ESPN event by team names if ID was not provided
    if (!espnEventId && homeTeam && awayTeam) {
      const events = await fetchEspnScoreboardEvents(['all', 'tur.1', 'eng.1', 'ger.1', 'esp.1', 'ita.1']);
      const hNorm = normalizeText(homeTeam);
      const aNorm = normalizeText(awayTeam);
      const found = events.find((ev) => {
        const comps = ev.competitions?.[0]?.competitors || [];
        const names = comps.map((c: any) =>
          normalizeText(c.team?.displayName || c.team?.shortDisplayName || '')
        );
        return (
          names.some((n: string) => n.includes(hNorm) || hNorm.includes(n)) &&
          names.some((n: string) => n.includes(aNorm) || aNorm.includes(n))
        );
      });
      if (found) {
        espnEventId = String(found.id);
        espnLeagueSlug = found._leagueSlug || 'all';
      }
    }

    if (espnEventId) {
      const details = await buildEspnMatchDetails({
        espnEventId,
        espnLeagueSlug,
        homeTeam,
        awayTeam,
        matchMeta,
        geminiClient,
      });
      if (details) {
        return res.json({ details });
      }
    }

    // Web grounding fallback via Gemini for matches without an ESPN event ID (e.g., pasted/manual)
    if (process.env.GEMINI_API_KEY) {
      try {
        const ai = getGeminiClient();
        const prompt = `"${homeTeam} vs ${awayTeam}" futbol maçı için güncel maç istatistikleri, gol/kart/oyuncu değişikliği olayları (giren ve çıkan oyuncu), ilk 11 kadroları, xG/xGA beklentileri, iç saha/deplasman gol ve şut ortalamaları, dakika bazlı gol yüzdeleri (0-15, 16-45, 45+, 46-75, 76-90+) ile PPDA/korner/kart/topla oynama metriklerini web aramasıyla bul.
Sadece geçerli bir JSON nesnesi döndür:
{
  "stats": [{"label":"Topla Oynama (%)","homeValue":"%54","awayValue":"%46","homeNum":54,"awayNum":46}],
  "events": [{"clock":"23'","teamSide":"home","teamName":"${homeTeam}","type":"Gol","player":"...","isRedCard":false,"isYellowCard":false,"isGoal":true,"isSubstitution":false}],
  "substitutions": [{"clock":"62'","teamSide":"home","teamName":"${homeTeam}","playerIn":"...","playerOut":"..."}],
  "homeFormation": "4-2-3-1",
  "awayFormation": "4-3-3",
  "homePlayers": [{"name":"...","jersey":"1","position":"Kaleci","starter":true,"subbedIn":false,"subbedOut":false,"goals":0,"assists":0,"shots":0,"shotsOnTarget":0,"fouls":0,"yellowCards":0,"redCards":0,"saves":0}],
  "awayPlayers": [{"name":"...","jersey":"1","position":"Kaleci","starter":true,"subbedIn":false,"subbedOut":false,"goals":0,"assists":0,"shots":0,"shotsOnTarget":0,"fouls":0,"yellowCards":0,"redCards":0,"saves":0}],
  "webInjuryNote": "Kısa sakat, cezalı ve kırmızı kart özeti"
}`;

        const gRes = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: { tools: [{ googleSearch: {} }] },
        });

        const raw = (gRes.text || '').trim();
        let parsedJson: any = {};
        try {
          parsedJson = JSON.parse(raw);
        } catch {
          const objMatch = raw.match(/\{[\s\S]*\}/);
          if (objMatch) {
            try {
              parsedJson = JSON.parse(objMatch[0]);
            } catch {
              parsedJson = {};
            }
          }
        }

        const homePlayers = Array.isArray(parsedJson.homePlayers) ? parsedJson.homePlayers : [];
        const awayPlayers = Array.isArray(parsedJson.awayPlayers) ? parsedJson.awayPlayers : [];
        const homeRed = homePlayers.reduce((a: number, p: any) => a + (Number(p.redCards) || 0), 0);
        const awayRed = awayPlayers.reduce((a: number, p: any) => a + (Number(p.redCards) || 0), 0);

        const fallbackOddsObj = {
          oddsOver15: typeof matchMeta.oddsOver15 === 'number' ? matchMeta.oddsOver15 : null,
          oddsOver25: typeof matchMeta.oddsOver25 === 'number' ? matchMeta.oddsOver25 : null,
          favoriteOdds: typeof matchMeta.favoriteOdds === 'number' ? matchMeta.favoriteOdds : null,
          avgGoalsHome: typeof matchMeta.avgGoalsHome === 'number' ? matchMeta.avgGoalsHome : null,
          avgGoalsAway: typeof matchMeta.avgGoalsAway === 'number' ? matchMeta.avgGoalsAway : null,
          isLive: Boolean(matchMeta.isLive),
          liveMinute: typeof matchMeta.liveMinute === 'string' ? matchMeta.liveMinute : undefined,
          liveScore: typeof matchMeta.liveScore === 'string' ? matchMeta.liveScore : undefined,
          liveNextLine: typeof matchMeta.liveNextLine === 'number' ? matchMeta.liveNextLine : null,
          liveNextOdds: typeof matchMeta.liveNextOdds === 'number' ? matchMeta.liveNextOdds : null,
          homeRedCards: Math.max(homeRed, Number(matchMeta.homeRedCards) || 0),
          awayRedCards: Math.max(awayRed, Number(matchMeta.awayRedCards) || 0),
          homeShots: typeof matchMeta.homeShots === 'number' ? matchMeta.homeShots : null,
          awayShots: typeof matchMeta.awayShots === 'number' ? matchMeta.awayShots : null,
          homeCorners: typeof matchMeta.homeCorners === 'number' ? matchMeta.homeCorners : null,
          awayCorners: typeof matchMeta.awayCorners === 'number' ? matchMeta.awayCorners : null,
        };
        const oddsValueContext = await buildOddsValueAndContext({
          eventId: '',
          leagueSlug: espnLeagueSlug,
          leagueName: String(matchMeta.league || 'Futbol'),
          homeName: homeTeam,
          awayName: awayTeam,
          matchDateIso: String(matchMeta.date || new Date().toISOString()),
          summary: null,
          homePlayers,
          awayPlayers,
          advancedAnalytics: parsedJson.advancedAnalytics || undefined,
          fallbackOdds: fallbackOddsObj,
          geminiClient,
        });

        return res.json({
          details: {
            stats: Array.isArray(parsedJson.stats) ? parsedJson.stats : [],
            events: Array.isArray(parsedJson.events) ? parsedJson.events : [],
            substitutions: Array.isArray(parsedJson.substitutions) ? parsedJson.substitutions : [],
            homeFormation: String(parsedJson.homeFormation || ''),
            awayFormation: String(parsedJson.awayFormation || ''),
            homePlayers,
            awayPlayers,
            advancedAnalytics: parsedJson.advancedAnalytics || undefined,
            oddsValueContext,
            squadReport: {
              home: {
                teamName: homeTeam,
                startersReady: homePlayers.filter((p: any) => p.starter).length,
                attackingStarters: homePlayers.filter((p: any) => p.starter && /forvet|kanat|santrafor|ofansif/i.test(p.position || '')).map((p: any) => p.name).slice(0, 4),
                absentKeyPlayers: [],
                benchKeyPlayers: [],
                redCards: homeRed,
                status: homeRed > 0 ? 'kirmizi_kart' : homePlayers.length >= 11 ? 'tam' : 'bilinmiyor',
                note: `${homeTeam} web kadro ve form taraması`,
              },
              away: {
                teamName: awayTeam,
                startersReady: awayPlayers.filter((p: any) => p.starter).length,
                attackingStarters: awayPlayers.filter((p: any) => p.starter && /forvet|kanat|santrafor|ofansif/i.test(p.position || '')).map((p: any) => p.name).slice(0, 4),
                absentKeyPlayers: [],
                benchKeyPlayers: [],
                redCards: awayRed,
                status: awayRed > 0 ? 'kirmizi_kart' : awayPlayers.length >= 11 ? 'tam' : 'bilinmiyor',
                note: `${awayTeam} web kadro ve form taraması`,
              },
              webInjuryNote: parsedJson.webInjuryNote || undefined,
              checkedAt: new Date().toISOString(),
            },
            fetchedAt: new Date().toISOString(),
          },
        });
      } catch {
        // Fall back to deterministic odds-archive & value-bet computation below
      }
    }

    const oddsValueContext = await buildOddsValueAndContext({
      eventId: '',
      leagueSlug: espnLeagueSlug,
      leagueName: String(matchMeta.league || 'Futbol'),
      homeName: homeTeam,
      awayName: awayTeam,
      matchDateIso: String(matchMeta.date || new Date().toISOString()),
      summary: null,
      homePlayers: [],
      awayPlayers: [],
      fallbackOdds: {
        oddsOver15: typeof matchMeta.oddsOver15 === 'number' ? matchMeta.oddsOver15 : null,
        oddsOver25: typeof matchMeta.oddsOver25 === 'number' ? matchMeta.oddsOver25 : null,
        favoriteOdds: typeof matchMeta.favoriteOdds === 'number' ? matchMeta.favoriteOdds : null,
        avgGoalsHome: typeof matchMeta.avgGoalsHome === 'number' ? matchMeta.avgGoalsHome : null,
        avgGoalsAway: typeof matchMeta.avgGoalsAway === 'number' ? matchMeta.avgGoalsAway : null,
        isLive: Boolean(matchMeta.isLive),
        liveMinute: typeof matchMeta.liveMinute === 'string' ? matchMeta.liveMinute : undefined,
        liveScore: typeof matchMeta.liveScore === 'string' ? matchMeta.liveScore : undefined,
        liveNextLine: typeof matchMeta.liveNextLine === 'number' ? matchMeta.liveNextLine : null,
        liveNextOdds: typeof matchMeta.liveNextOdds === 'number' ? matchMeta.liveNextOdds : null,
        homeRedCards: Number(matchMeta.homeRedCards) || 0,
        awayRedCards: Number(matchMeta.awayRedCards) || 0,
        homeShots: typeof matchMeta.homeShots === 'number' ? matchMeta.homeShots : null,
        awayShots: typeof matchMeta.awayShots === 'number' ? matchMeta.awayShots : null,
        homeCorners: typeof matchMeta.homeCorners === 'number' ? matchMeta.homeCorners : null,
        awayCorners: typeof matchMeta.awayCorners === 'number' ? matchMeta.awayCorners : null,
      },
      geminiClient: null,
    });

    return res.json({
      details: {
        stats: [],
        events: [],
        substitutions: [],
        homeFormation: '',
        awayFormation: '',
        homePlayers: [],
        awayPlayers: [],
        oddsValueContext,
        fetchedAt: new Date().toISOString(),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Maç detayları alınamadı.' });
  }
});

// =========================================================================
// API 4: POST /api/analyze-squad
// =========================================================================
app.post('/api/analyze-squad', async (req, res) => {
  try {
    const espnEventId = String(req.body?.espnEventId || '').trim();
    const espnLeagueSlug = String(req.body?.espnLeagueSlug || 'all').trim();
    const homeTeam = String(req.body?.homeTeam || 'Ev Sahibi').trim();
    const awayTeam = String(req.body?.awayTeam || 'Deplasman').trim();
    const includeWebSearch = Boolean(req.body?.includeWebSearch);

    let report: ParsedSummaryData['squadReport'] = {
      eventId: espnEventId || undefined,
      leagueSlug: espnLeagueSlug || undefined,
      home: {
        teamName: homeTeam,
        startersReady: 0,
        attackingStarters: [],
        absentKeyPlayers: [],
        benchKeyPlayers: [],
        redCards: 0,
        status: 'bilinmiyor',
        note: `${homeTeam}: Kadro bilgisi taranıyor`,
      },
      away: {
        teamName: awayTeam,
        startersReady: 0,
        attackingStarters: [],
        absentKeyPlayers: [],
        benchKeyPlayers: [],
        redCards: 0,
        status: 'bilinmiyor',
        note: `${awayTeam}: Kadro bilgisi taranıyor`,
      },
      checkedAt: new Date().toISOString(),
    };

    if (espnEventId) {
      const summary = await fetchEspnSummary(espnEventId, espnLeagueSlug);
      if (summary) {
        const parsed = parseSummaryData(summary, espnEventId, espnLeagueSlug, homeTeam, awayTeam);
        report = parsed.squadReport;
      }
    }

    if (includeWebSearch && process.env.GEMINI_API_KEY) {
      const ai = getGeminiClient();
      const prompt = `"${homeTeam} vs ${awayTeam}" maçı öncesi/sırası sakat, cezalı, kırmızı kart cezalısı veya kadrodışı kilit hücum oyuncularını Türkçe olarak kısa ve net özetle (en fazla 2-3 cümle).`;
      const gRes = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: { tools: [{ googleSearch: {} }] },
      });
      if (gRes.text) {
        report = {
          ...report,
          webInjuryNote: gRes.text.trim(),
          checkedAt: new Date().toISOString(),
        };
      }
    }

    res.json({ report });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Kadro ve sakat/cezalı analizi yapılamadı.' });
  }
});

// =========================================================================
// API 5: POST /api/parse-bulten
// =========================================================================
app.post('/api/parse-bulten', async (req, res) => {
  try {
    const rawText = String(req.body?.rawText || '').trim();
    if (!rawText) {
      return res.status(400).json({ error: 'Lütfen ayrıştırılacak bülten metnini yapıştırın.' });
    }

    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Aşağıdaki futbol bülteni veya oran listesini ayrıştır ve her maçı yapılandırılmış JSON dizisine çevir.
Eğer metinde bazı oranlar eksikse null bırak; tahmin uydurma. "2.5 Üst" ~1.30 açılmış maçları kesinlikle elemeden dahil et.
Tarih yoksa bugünün tarihi (${new Date().toISOString().slice(0, 10)}) kullan.

Bülten metni:
${rawText}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              league: { type: Type.STRING },
              date: { type: Type.STRING },
              kickoff: { type: Type.STRING },
              homeTeam: { type: Type.STRING },
              awayTeam: { type: Type.STRING },
              oddsOver15: { type: Type.NUMBER, nullable: true },
              oddsOver25: { type: Type.NUMBER, nullable: true },
              oddsBttsYes: { type: Type.NUMBER, nullable: true },
              favoriteOdds: { type: Type.NUMBER, nullable: true },
              avgGoalsHome: { type: Type.NUMBER, nullable: true },
              avgGoalsAway: { type: Type.NUMBER, nullable: true },
              bttsRatePct: { type: Type.NUMBER, nullable: true },
              tempoNote: { type: Type.STRING },
              homeRedCards: { type: Type.NUMBER, nullable: true },
              awayRedCards: { type: Type.NUMBER, nullable: true },
            },
            required: ['homeTeam', 'awayTeam'],
          },
        },
      },
    });

    const parsed = safeParseJsonArrayFromText(response.text);
    const today = new Date().toISOString().slice(0, 10);
    const matches = parsed
      .filter((m) => m && m.homeTeam && m.awayTeam)
      .map((m, idx) => ({
        id: `paste-${Date.now()}-${idx}`,
        league: String(m.league || 'Bülten'),
        date: String(m.date || today),
        kickoff: String(m.kickoff || '--:--'),
        homeTeam: String(m.homeTeam).trim(),
        awayTeam: String(m.awayTeam).trim(),
        oddsOver15: typeof m.oddsOver15 === 'number' ? round2(m.oddsOver15) : null,
        oddsOver25: typeof m.oddsOver25 === 'number' ? round2(m.oddsOver25) : null,
        oddsBttsYes: typeof m.oddsBttsYes === 'number' ? round2(m.oddsBttsYes) : null,
        favoriteOdds: typeof m.favoriteOdds === 'number' ? round2(m.favoriteOdds) : null,
        avgGoalsHome: typeof m.avgGoalsHome === 'number' ? round2(m.avgGoalsHome) : null,
        avgGoalsAway: typeof m.avgGoalsAway === 'number' ? round2(m.avgGoalsAway) : null,
        bttsRatePct: typeof m.bttsRatePct === 'number' ? Math.round(m.bttsRatePct) : null,
        tempoNote: String(m.tempoNote || 'Bültenden aktarılan karşılaşma'),
        homeRedCards: typeof m.homeRedCards === 'number' ? m.homeRedCards : 0,
        awayRedCards: typeof m.awayRedCards === 'number' ? m.awayRedCards : 0,
        redCardNotes: [],
        isManual: true,
      }));

    res.json({ matches });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Bülten ayrıştırma sırasında hata oluştu.' });
  }
});

// =========================================================================
// API 6: POST /api/scan-prematch-golden
// =========================================================================
app.post('/api/scan-prematch-golden', async (req, res) => {
  try {
    const incoming: any[] = Array.isArray(req.body?.matches) ? req.body.matches : [];
    const limit = Math.min(18, Math.max(4, Number(req.body?.limit) || 14));
    const nowMs = Date.now();
    const todayIso = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });

    const isStillUpcoming = (dateStr?: string, kickoffStr?: string): boolean => {
      if (!dateStr) return true;
      if (dateStr < todayIso) return false;
      if (dateStr > todayIso) return true;
      if (kickoffStr && /^\d{2}:\d{2}$/.test(kickoffStr)) {
        const koMs = Date.parse(`${dateStr}T${kickoffStr}:00+03:00`);
        if (Number.isFinite(koMs) && koMs < nowMs - 5 * 60 * 1000) return false;
      }
      return true;
    };

    let candidates: any[] = incoming.filter(
      (m) =>
        m &&
        !m.isLive &&
        m.homeTeam &&
        m.awayTeam &&
        isStillUpcoming(m.date, m.kickoff) &&
        !isNonMenSeniorMatch(null, String(m.espnLeagueSlug || ''), String(m.homeTeam), String(m.awayTeam), false)
    );

    // Always supplement from ESPN upcoming ('pre') fixtures across today + next 2 days (top leagues first)
    if (candidates.length < limit) {
      const baseDate = new Date();
      const d1 = new Date(baseDate.getTime() + 86400000);
      const d2 = new Date(baseDate.getTime() + 2 * 86400000);
      const fmtD = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
      const slugs = [
        'uefa.champions',
        'uefa.europa',
        'uefa.europa.conf',
        'tur.1',
        'eng.1',
        'esp.1',
        'ger.1',
        'ita.1',
        'fra.1',
        'ned.1',
        'por.1',
        'eng.2',
      ];
      const [events, iddaaBulletin] = await Promise.all([
        fetchEspnScoreboardEvents(slugs, [fmtD(baseDate), fmtD(d1), fmtD(d2)]),
        fetchIddaaBulletinCached().catch(() => [] as IddaaMatchOdds[]),
      ]);
      const upcomingEvents = events.filter((ev) => {
        const st = ev.status?.type;
        if (st?.state !== 'pre' || st?.completed === true) return false;
        const evMs = ev.date ? Date.parse(ev.date) : 0;
        if (Number.isFinite(evMs) && evMs > 0 && evMs < nowMs - 5 * 60 * 1000) return false;
        return true;
      });
      const fetched = (
        await Promise.all(
          upcomingEvents.map(async (ev) => {
            const comp = ev.competitions?.[0];
            const comps = Array.isArray(comp?.competitors) ? comp.competitors : [];
            const hTeam = comps.find((c: any) => c.homeAway === 'home') || comps[0];
            const aTeam = comps.find((c: any) => c.homeAway === 'away') || comps[1];
            const hName = String(hTeam?.team?.displayName || hTeam?.team?.shortDisplayName || '');
            const aName = String(aTeam?.team?.displayName || aTeam?.team?.shortDisplayName || '');
            const iddaaMatch =
              iddaaBulletin.length > 0 && hName && aName
                ? await findIddaaOddsForMatch(hName, aName, ev.date, false)
                : null;
            return buildMatchFromEspnEvent(ev, false, false, iddaaMatch);
          })
        )
      ).filter((m): m is NonNullable<typeof m> => Boolean(m));
      const existingKeys = new Set(
        candidates.map((m) => `${normalizeText(m.homeTeam)}-${normalizeText(m.awayTeam)}`)
      );
      for (const fm of fetched) {
        const k = `${normalizeText(fm.homeTeam)}-${normalizeText(fm.awayTeam)}`;
        if (!existingKeys.has(k)) {
          existingKeys.add(k);
          candidates.push(fm);
        }
      }
    }

    const slice = candidates.slice(0, limit);
    const results: any[] = [];
    const concurrency = 6;

    const analyzeSinglePrematch = async (m: any) => {
      const leagueSlug = String(m.espnLeagueSlug || 'all');
      const eventId = String(m.espnEventId || '');
      const [summary, iddaaMatch] = await Promise.all([
        eventId ? fetchEspnSummary(eventId, leagueSlug) : Promise.resolve(null),
        findIddaaOddsForMatch(m.homeTeam, m.awayTeam, m.date, false),
      ]);
      const statusState = summary?.header?.competitions?.[0]?.status?.type?.state;
      if (statusState === 'in' || statusState === 'post') {
        return null;
      }

      // Ensure candidate carries live Iddaa prices even if passed from stale client list
      if (iddaaMatch) {
        m.oddsOver15 = iddaaMatch.over15Odd;
        m.oddsOver15Estimated = false;
        if (iddaaMatch.over25Odd !== null) {
          m.oddsOver25 = iddaaMatch.over25Odd;
          m.oddsOver25Estimated = false;
        }
        if (iddaaMatch.bttsYesOdd !== null) m.oddsBttsYes = iddaaMatch.bttsYesOdd;
        if (iddaaMatch.cornerLine !== null) m.oddsCornerLine = iddaaMatch.cornerLine;
        if (iddaaMatch.cornerOverOdd !== null) m.oddsCornerOver = iddaaMatch.cornerOverOdd;
        m.iddaaEventId = iddaaMatch.eventId;
        m.oddsSourceLabel = 'İddaa';
      }

      let advanced: any = undefined;
      let homePlayers: any[] = [];
      let awayPlayers: any[] = [];
      if (summary) {
        const parsed = parseSummaryData(summary, eventId, leagueSlug, m.homeTeam, m.awayTeam);
        homePlayers = parsed.homePlayers;
        awayPlayers = parsed.awayPlayers;
        advanced = await buildAdvancedMatchAnalytics(
          summary,
          leagueSlug,
          parsed,
          m.homeTeam,
          m.awayTeam
        );
      }

      const ovc = await buildOddsValueAndContext({
        eventId,
        leagueSlug,
        leagueName: String(m.league || leagueSlug || 'Futbol'),
        homeName: m.homeTeam,
        awayName: m.awayTeam,
        matchDateIso: String(summary?.header?.competitions?.[0]?.date || m.date || new Date().toISOString()),
        summary,
        homePlayers,
        awayPlayers,
        advancedAnalytics: advanced,
        fallbackOdds: {
          oddsOver15: typeof m.oddsOver15 === 'number' ? m.oddsOver15 : null,
          oddsOver25: typeof m.oddsOver25 === 'number' ? m.oddsOver25 : null,
          favoriteOdds: typeof m.favoriteOdds === 'number' ? m.favoriteOdds : null,
          avgGoalsHome: typeof m.avgGoalsHome === 'number' ? m.avgGoalsHome : null,
          avgGoalsAway: typeof m.avgGoalsAway === 'number' ? m.avgGoalsAway : null,
          isLive: false,
          iddaaOdds: iddaaMatch ?? undefined,
          iddaaEventId: iddaaMatch?.eventId ?? undefined,
        },
        geminiClient: null,
      });

      if (!ovc.goldenSignals || ovc.goldenSignals.length === 0) return null;

      return {
        match: m,
        signals: ovc.goldenSignals,
        bestValuePick:
          ovc.valueBet?.bestPick?.isValue && ovc.valueBet.bestPick.riskTier !== 'high_risk'
            ? ovc.valueBet.bestPick
            : null,
        xgHome: advanced?.xg.home.recentAvgXg ?? null,
        xgAway: advanced?.xg.away.recentAvgXg ?? null,
        ppdaHome: advanced?.styleMetrics.home.ppda ?? null,
        ppdaAway: advanced?.styleMetrics.away.ppda ?? null,
        specificPredictions: ovc.specificPredictions,
      };
    };

    for (let i = 0; i < slice.length; i += concurrency) {
      const batch = slice.slice(i, i + concurrency);
      const batchOut = await Promise.allSettled(
        batch.map((m) =>
          Promise.race([
            analyzeSinglePrematch(m),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 7500)),
          ])
        )
      );

      for (const item of batchOut) {
        if (item.status === 'fulfilled' && item.value) {
          results.push(item.value);
        }
      }
    }

    results.sort((a, b) => {
      const scoreItem = (x: any) =>
        x.signals.reduce(
          (acc: number, s: any) => acc + (s.badge === 'ALTIN FIRSAT' ? 10 : s.badge === 'AVANTAJLI' ? 4 : 1),
          0
        );
      return scoreItem(b) - scoreItem(a);
    });

    res.json({
      results,
      scannedCandidatesCount: slice.length,
      upcomingMatches: candidates,
      scannedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Maç öncesi altın fırsat taraması başarısız.' });
  }
});

function teamsMatchLoose(a: string, b: string): boolean {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const stop = new Set(['fc', 'sk', 'fk', 'ac', 'sc', 'as', 'cf', 'cd', 'rc', 'us', 'ss', 'sv', 'city', 'united', 'club', 'sport']);
  const tokA = na.split(/\s+/).filter((t) => t.length >= 3 && !stop.has(t));
  const tokB = nb.split(/\s+/).filter((t) => t.length >= 3 && !stop.has(t));
  return tokA.some((ta) => tokB.some((tb) => ta === tb || ta.includes(tb) || tb.includes(ta)));
}

function marketMentionsTeam(marketNorm: string, teamName: string): boolean {
  const nt = normalizeText(teamName);
  if (!nt) return false;
  if (marketNorm.includes(nt)) return true;
  const stop = new Set(['fc', 'sk', 'fk', 'ac', 'sc', 'as', 'cf', 'cd', 'rc', 'us', 'ss', 'sv', 'real', 'club', 'sport', 'al', 'el', 'la', 'le', 'de', 'ust', 'alt', 'gol', 'mac']);
  const tokens = nt.split(/\s+/).filter((t) => t.length >= 3 && !stop.has(t));
  return tokens.some((tok) => marketNorm.includes(tok));
}

function evaluatePredictionOutcome(params: {
  market: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number;
  awayScore: number;
  htHomeScore?: number | null;
  htAwayScore?: number | null;
  homeCorners: number | null;
  awayCorners: number | null;
  homeYellowCards?: number | null;
  awayYellowCards?: number | null;
  homeRedCards?: number | null;
  awayRedCards?: number | null;
  hasCardData?: boolean;
  isFinished?: boolean;
  minuteNum?: number;
}): { status: 'won' | 'lost' | 'unknown' | 'pending'; note: string } {
  const {
    market,
    homeTeam,
    awayTeam,
    homeScore,
    awayScore,
    htHomeScore = null,
    htAwayScore = null,
    homeCorners,
    awayCorners,
    homeYellowCards = null,
    awayYellowCards = null,
    homeRedCards = null,
    awayRedCards = null,
    hasCardData = false,
    isFinished = true,
    minuteNum = 90,
  } = params;
  const mRaw = String(market || '').trim();
  const mNorm = normalizeText(mRaw);
  const totalGoals = homeScore + awayScore;
  const totalCorners =
    homeCorners !== null && awayCorners !== null ? homeCorners + awayCorners : null;
  const liveTag = !isFinished ? `Canlı ${minuteNum}' · ` : '';

  // 0A. İY / MS (İlk Yarı / Maç Sonucu: ör. "İY/MS 1/1", "X/1", "İY/MS X/2")
  const htFtMatch = mRaw.match(/(?:^|[\s:(])([12x])\s*\/\s*([12x])(?=$|[\s:),])/i);
  if (htFtMatch && (mNorm.includes('iy') || mNorm.includes('ilk yari') || /^\s*[12x]\s*\/\s*[12x]/i.test(mRaw))) {
    if (!isFinished) {
      return { status: 'pending', note: '' };
    }
    if (htHomeScore === null || htAwayScore === null) {
      return {
        status: 'unknown',
        note: `Maç ${homeScore}-${awayScore} bitti; ESPN ilk yarı skoru yayınlanmadı`,
      };
    }
    const targetHt = htFtMatch[1].toUpperCase();
    const targetFt = htFtMatch[2].toUpperCase();
    const actualHt = htHomeScore > htAwayScore ? '1' : htHomeScore === htAwayScore ? 'X' : '2';
    const actualFt = homeScore > awayScore ? '1' : homeScore === awayScore ? 'X' : '2';
    const won = actualHt === targetHt && actualFt === targetFt;
    return {
      status: won ? 'won' : 'lost',
      note: `İY ${htHomeScore}-${htAwayScore} / MS ${homeScore}-${awayScore} (${actualHt}/${actualFt})`,
    };
  }

  // 0B. İY Toplam Gol (ör. "İY 0.5 Üst", "İlk Yarı 1.5 Alt")
  if (/\b(iy|ilk\s*yari)\b/i.test(mNorm) && /(\d+(?:[.,]\d+)?)\s*(ust|alt)/i.test(mNorm)) {
    const lm = mRaw.match(/(\d+(?:[.,]\d+)?)/);
    const line = lm ? parseFloat(lm[1].replace(',', '.')) : 0.5;
    const isUnder = /\balt\b/i.test(mNorm);
    const liveHtGoals =
      htHomeScore !== null && htAwayScore !== null
        ? htHomeScore + htAwayScore
        : !isFinished && minuteNum <= 45
        ? totalGoals
        : null;

    if (!isFinished) {
      if (!isUnder && liveHtGoals !== null && liveHtGoals > line) {
        return {
          status: 'won',
          note: `${liveTag}İlk yarı ${liveHtGoals} gol (${homeScore}-${awayScore})`,
        };
      }
      return { status: 'pending', note: '' };
    }
    if (htHomeScore === null || htAwayScore === null) {
      return {
        status: 'unknown',
        note: `Maç ${homeScore}-${awayScore} bitti; ESPN ilk yarı skoru doğrulanamadı`,
      };
    }
    const htTotal = htHomeScore + htAwayScore;
    const won = isUnder ? htTotal < line : htTotal > line;
    return {
      status: won ? 'won' : 'lost',
      note: `İlk yarı ${htTotal} gol (İY ${htHomeScore}-${htAwayScore} · MS ${homeScore}-${awayScore})`,
    };
  }

  // 0C. Kırmızı Kart tahminleri ("Kırmızı Kart Çıkmaz" / "Kırmızı Kart Çıkabilir" / "Kırmızı Kart Var")
  if (mNorm.includes('kirmizi kart') || mNorm.includes('kirmizi')) {
    const isNoRed = /\bcikmaz\b|\byok\b|\balt\b/i.test(mNorm);
    const totalRed = (homeRedCards ?? 0) + (awayRedCards ?? 0);
    if (!isFinished) {
      if (!isNoRed && hasCardData && totalRed >= 1) {
        return {
          status: 'won',
          note: `${liveTag}Kırmızı kart çıktı (${homeRedCards}-${awayRedCards})`,
        };
      }
      return { status: 'pending', note: '' };
    }
    if (!hasCardData || homeRedCards === null || awayRedCards === null) {
      return {
        status: 'unknown',
        note: `Maç ${homeScore}-${awayScore} bitti; ESPN kart verisi yayınlanmadı`,
      };
    }
    const won = isNoRed ? totalRed === 0 : totalRed >= 1;
    return {
      status: won ? 'won' : 'lost',
      note: `Toplam ${totalRed} kırmızı kart (${homeRedCards}-${awayRedCards}) · Skor ${homeScore}-${awayScore}`,
    };
  }

  // 0D. Sarı Kart tahminleri ("3.5 Sarı Kart Üst", "4.5 Sarı Kart Alt")
  if (mNorm.includes('sari kart') || (mNorm.includes('kart') && !mNorm.includes('kirmizi'))) {
    const lineMatch = mRaw.match(/(\d+(?:[.,]\d+)?)/);
    const line = lineMatch ? parseFloat(lineMatch[1].replace(',', '.')) : 3.5;
    const isUnder = /\balt\b/i.test(mNorm);
    const totalYellow = (homeYellowCards ?? 0) + (awayYellowCards ?? 0);
    if (!isFinished) {
      if (!isUnder && hasCardData && totalYellow > line) {
        return {
          status: 'won',
          note: `${liveTag}Toplam ${totalYellow} sarı kart (${homeYellowCards}-${awayYellowCards})`,
        };
      }
      return { status: 'pending', note: '' };
    }
    if (!hasCardData || homeYellowCards === null || awayYellowCards === null) {
      return {
        status: 'unknown',
        note: `Maç ${homeScore}-${awayScore} bitti; ESPN sarı kart verisi yayınlanmadı`,
      };
    }
    const won = isUnder ? totalYellow < line : totalYellow > line;
    return {
      status: won ? 'won' : 'lost',
      note: `Toplam ${totalYellow} sarı kart (${homeYellowCards}-${awayYellowCards})`,
    };
  }

  // 1. Korner tahminleri
  if (mNorm.includes('korner')) {
    const lineMatch = mRaw.match(/(\d+(?:[.,]\d+)?)/);
    const line = lineMatch ? parseFloat(lineMatch[1].replace(',', '.')) : null;
    const isUnder = /\balt\b/i.test(mNorm);
    const targetLine = line ?? 8.5;
    if (!isFinished) {
      if (!isUnder && totalCorners !== null && totalCorners > targetLine) {
        return {
          status: 'won',
          note: `${liveTag}Toplam ${totalCorners} korner (${homeCorners}-${awayCorners})`,
        };
      }
      return { status: 'pending', note: '' };
    }
    if (totalCorners === null) {
      return {
        status: 'unknown',
        note: `Maç ${homeScore}-${awayScore} bitti; ESPN korner verisi yayınlanmadı`,
      };
    }
    const won = isUnder ? totalCorners < targetLine : totalCorners > targetLine;
    return {
      status: won ? 'won' : 'lost',
      note: `Toplam ${totalCorners} korner (${homeCorners}-${awayCorners})`,
    };
  }

  // 2. Karşılıklı Gol Var / Yok
  if (/\bkg\s*var\b|karsilikli\s*gol\s*var/i.test(mNorm)) {
    const won = homeScore > 0 && awayScore > 0;
    if (!isFinished) {
      return won
        ? { status: 'won', note: `${liveTag}KG Var geldi (${homeScore}-${awayScore})` }
        : { status: 'pending', note: '' };
    }
    return {
      status: won ? 'won' : 'lost',
      note: `Maç skoru ${homeScore}-${awayScore} (${won ? 'iki takım da gol attı' : 'KG olmadı'})`,
    };
  }
  if (/\bkg\s*yok\b/i.test(mNorm)) {
    if (!isFinished) return { status: 'pending', note: '' };
    const won = homeScore === 0 || awayScore === 0;
    return {
      status: won ? 'won' : 'lost',
      note: `Maç skoru ${homeScore}-${awayScore}`,
    };
  }

  // 3. Taraf Golü (ör: "Galatasaray 0.5 Üst (Taraf Golü)", "Panetolikos 0.5 Üst (Taraf Golü)", "Al Ittihad 2.5 Üst (+1 Gol)")
  const mentionsHome = marketMentionsTeam(mNorm, homeTeam);
  const mentionsAway = marketMentionsTeam(mNorm, awayTeam);
  if ((mentionsHome !== mentionsAway) || mNorm.includes('taraf gol')) {
    const lineMatch = mRaw.match(/(\d+(?:[.,]\d+)?)/);
    const line = lineMatch ? parseFloat(lineMatch[1].replace(',', '.')) : 0.5;
    const isUnder = /\balt\b/i.test(mNorm);
    const targetGoals = mentionsHome ? homeScore : awayScore;
    const teamLabel = mentionsHome ? homeTeam : awayTeam;
    const won = isUnder ? targetGoals < line : targetGoals > line;
    if (!isFinished) {
      return !isUnder && won
        ? {
            status: 'won',
            note: `${liveTag}${teamLabel} ${targetGoals} gol attı (Skor ${homeScore}-${awayScore})`,
          }
        : { status: 'pending', note: '' };
    }
    return {
      status: won ? 'won' : 'lost',
      note: `${teamLabel} ${targetGoals} gol attı (Skor ${homeScore}-${awayScore})`,
    };
  }

  // 4. Maç Sonucu (1X2)
  if (/^\s*ms\s*1\b/i.test(mNorm)) {
    if (!isFinished) return { status: 'pending', note: '' };
    const won = homeScore > awayScore;
    return { status: won ? 'won' : 'lost', note: `Final skor ${homeScore}-${awayScore}` };
  }
  if (/^\s*ms\s*2\b/i.test(mNorm)) {
    if (!isFinished) return { status: 'pending', note: '' };
    const won = awayScore > homeScore;
    return { status: won ? 'won' : 'lost', note: `Final skor ${homeScore}-${awayScore}` };
  }
  if (/beraberlik|\(\s*x\s*\)/i.test(mNorm)) {
    if (!isFinished) return { status: 'pending', note: '' };
    const won = homeScore === awayScore;
    return { status: won ? 'won' : 'lost', note: `Final skor ${homeScore}-${awayScore}` };
  }

  // 5. Toplam Gol Üst / Alt (1.5 Üst, 2.5 Üst, 3.5 Üst (Canlı +1 Gol), 2.5 Alt...)
  const goalLineMatch = mRaw.match(/(\d+(?:[.,]\d+)?)/);
  if (goalLineMatch && (/\bust\b/i.test(mNorm) || /\balt\b/i.test(mNorm))) {
    const line = parseFloat(goalLineMatch[1].replace(',', '.'));
    if (Number.isFinite(line)) {
      const isUnder = /\balt\b/i.test(mNorm);
      const won = isUnder ? totalGoals < line : totalGoals > line;
      if (!isFinished) {
        return !isUnder && won
          ? {
              status: 'won',
              note: `${liveTag}Toplam ${totalGoals} gol (${homeScore}-${awayScore})`,
            }
          : { status: 'pending', note: '' };
      }
      return {
        status: won ? 'won' : 'lost',
        note: `Toplam ${totalGoals} gol (${homeScore}-${awayScore})`,
      };
    }
  }

  if (!isFinished) return { status: 'pending', note: '' };
  return {
    status: 'unknown',
    note: `Skor ${homeScore}-${awayScore} · Pazar otomatik eşleşmedi`,
  };
}

// =========================================================================
// API 7: POST /api/settle-history
// =========================================================================
app.post('/api/settle-history', async (req, res) => {
  try {
    const incoming: any[] = Array.isArray(req.body?.items) ? req.body.items.slice(0, 120) : [];
    if (incoming.length === 0) {
      return res.json({ settled: [] });
    }

    const withId = incoming.filter((it) => it && it.id && it.espnEventId);
    const withoutId = incoming.filter((it) => it && it.id && !it.espnEventId && it.homeTeam && it.awayTeam);

    const settled: Array<{
      id: string;
      status: 'won' | 'lost' | 'unknown';
      finalScore: string;
      finalCorners?: string;
      settledAt: string;
      settlementNote: string;
      espnEventId?: string;
      espnLeagueSlug?: string;
    }> = [];

    const settledAt = new Date().toISOString();

    // 1. Deduplicate summary fetches across entries sharing the same espnEventId
    const uniqueEventMap = new Map<string, { eventId: string; leagueSlug: string; homeTeam: string; awayTeam: string }>();
    for (const it of withId) {
      const eid = String(it.espnEventId);
      if (!uniqueEventMap.has(eid)) {
        uniqueEventMap.set(eid, {
          eventId: eid,
          leagueSlug: String(it.espnLeagueSlug || 'all'),
          homeTeam: String(it.homeTeam || ''),
          awayTeam: String(it.awayTeam || ''),
        });
      }
    }

    const parsedByEvent = new Map<string, ParsedSummaryData>();
    const uniqueEvents = Array.from(uniqueEventMap.values());
    const concurrency = 6;
    for (let i = 0; i < uniqueEvents.length; i += concurrency) {
      const batch = uniqueEvents.slice(i, i + concurrency);
      const batchRes = await Promise.allSettled(
        batch.map(async (ev) => {
          const summary = await fetchEspnSummaryCached(ev.eventId, ev.leagueSlug, 20000);
          if (!summary) return null;
          const parsed = parseSummaryData(summary, ev.eventId, ev.leagueSlug, ev.homeTeam, ev.awayTeam);
          return { eventId: ev.eventId, parsed };
        })
      );
      for (const r of batchRes) {
        if (r.status === 'fulfilled' && r.value) {
          parsedByEvent.set(r.value.eventId, r.value.parsed);
        }
      }
    }

    for (const it of withId) {
      const parsed = parsedByEvent.get(String(it.espnEventId));
      if (!parsed) continue;
      if (!parsed.isFinishedMatch && !parsed.isLiveMatch) continue;

      const hasCardData = parsed.stats.length > 0 || parsed.events.length > 0;
      const outcome = evaluatePredictionOutcome({
        market: String(it.recommendedMarket || ''),
        homeTeam: String(it.homeTeam || ''),
        awayTeam: String(it.awayTeam || ''),
        homeScore: parsed.homeScore,
        awayScore: parsed.awayScore,
        htHomeScore: parsed.htHomeScore,
        htAwayScore: parsed.htAwayScore,
        homeCorners: parsed.homeCorners,
        awayCorners: parsed.awayCorners,
        homeYellowCards: parsed.homeYellowCards,
        awayYellowCards: parsed.awayYellowCards,
        homeRedCards: parsed.homeRedCards,
        awayRedCards: parsed.awayRedCards,
        hasCardData,
        isFinished: parsed.isFinishedMatch,
        minuteNum: parsed.minuteNum,
      });

      if (outcome.status === 'pending') continue;

      const totalCorners =
        parsed.homeCorners !== null && parsed.awayCorners !== null
          ? `${parsed.homeCorners + parsed.awayCorners} (${parsed.homeCorners}-${parsed.awayCorners})`
          : undefined;

      settled.push({
        id: String(it.id),
        status: outcome.status,
        finalScore: parsed.isFinishedMatch
          ? `${parsed.homeScore}-${parsed.awayScore}`
          : `${parsed.homeScore}-${parsed.awayScore} (${parsed.minuteNum}')`,
        finalCorners: totalCorners,
        settledAt,
        settlementNote: outcome.note,
      });
    }

    // 2. Fallback lookup via ESPN scoreboard by date for manual/web matches without espnEventId
    if (withoutId.length > 0) {
      const dateSet = new Set<string>();
      for (const it of withoutId) {
        const rawDate = String(it.matchDate || '').slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
          dateSet.add(rawDate.replace(/-/g, ''));
          const nextD = new Date(`${rawDate}T12:00:00Z`);
          nextD.setUTCDate(nextD.getUTCDate() + 1);
          dateSet.add(nextD.toISOString().slice(0, 10).replace(/-/g, ''));
        }
      }
      const dateParams = Array.from(dateSet).slice(0, 4);
      const slugs = ['all', 'tur.1', 'eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1', 'ned.1', 'por.1', 'uefa.champions'];
      const sbEvents = await fetchEspnScoreboardEvents(slugs, dateParams);
      const activeOrFinishedEvents = sbEvents.filter(
        (ev) => ev.status?.type?.state === 'post' || ev.status?.type?.state === 'in'
      );

      for (const it of withoutId) {
        const matchedEv = activeOrFinishedEvents.find((ev) => {
          const comps = ev.competitions?.[0]?.competitors || [];
          const home = comps.find((c: any) => c.homeAway === 'home') || comps[0];
          const away = comps.find((c: any) => c.homeAway === 'away') || comps[1];
          const hName = String(home?.team?.displayName || home?.team?.shortDisplayName || '');
          const aName = String(away?.team?.displayName || away?.team?.shortDisplayName || '');
          return teamsMatchLoose(hName, String(it.homeTeam)) && teamsMatchLoose(aName, String(it.awayTeam));
        });

        if (!matchedEv) continue;
        const isFinished = matchedEv.status?.type?.state === 'post';
        const rawClk = String(matchedEv.status?.displayClock || matchedEv.status?.type?.shortDetail || '45');
        const minuteNum = clamp(parseInt(rawClk.replace(/[^0-9].*$/, ''), 10) || (isFinished ? 90 : 45), 1, 95);
        const comps = matchedEv.competitions?.[0]?.competitors || [];
        const home = comps.find((c: any) => c.homeAway === 'home') || comps[0];
        const away = comps.find((c: any) => c.homeAway === 'away') || comps[1];
        let homeScore = parseInt(String(home?.score ?? '0'), 10) || 0;
        let awayScore = parseInt(String(away?.score ?? '0'), 10) || 0;
        let htHomeScore: number | null = null;
        let htAwayScore: number | null = null;
        let homeCorners = getStatNum(home?.statistics, ['wonCorners', 'CW']);
        let awayCorners = getStatNum(away?.statistics, ['wonCorners', 'CW']);
        let homeYellowCards = getStatNum(home?.statistics, ['yellowCards', 'YC']);
        let awayYellowCards = getStatNum(away?.statistics, ['yellowCards', 'YC']);
        let homeRedCards = getStatNum(home?.statistics, ['redCards', 'RC']);
        let awayRedCards = getStatNum(away?.statistics, ['redCards', 'RC']);
        let hasCardData = homeYellowCards !== null || awayYellowCards !== null;

        const mText = String(it.recommendedMarket || '');
        const needsSummary =
          /korner|kart|kirmizi|sari|\biy\b|ilk\s*yari|[12x]\s*\/\s*[12x]/i.test(normalizeText(mText));

        if (needsSummary) {
          const sum = await fetchEspnSummaryCached(String(matchedEv.id), String(matchedEv._leagueSlug || 'all'), 20000);
          if (sum) {
            const p = parseSummaryData(sum, String(matchedEv.id), String(matchedEv._leagueSlug || 'all'), String(it.homeTeam), String(it.awayTeam));
            homeScore = p.homeScore;
            awayScore = p.awayScore;
            htHomeScore = p.htHomeScore;
            htAwayScore = p.htAwayScore;
            homeCorners = p.homeCorners;
            awayCorners = p.awayCorners;
            homeYellowCards = p.homeYellowCards;
            awayYellowCards = p.awayYellowCards;
            homeRedCards = p.homeRedCards;
            awayRedCards = p.awayRedCards;
            hasCardData = p.stats.length > 0 || p.events.length > 0;
          }
        }

        const outcome = evaluatePredictionOutcome({
          market: mText,
          homeTeam: String(it.homeTeam || ''),
          awayTeam: String(it.awayTeam || ''),
          homeScore,
          awayScore,
          htHomeScore,
          htAwayScore,
          homeCorners,
          awayCorners,
          homeYellowCards,
          awayYellowCards,
          homeRedCards,
          awayRedCards,
          hasCardData,
          isFinished,
          minuteNum,
        });

        if (outcome.status === 'pending') continue;

        const totalCorners =
          homeCorners !== null && awayCorners !== null
            ? `${homeCorners + awayCorners} (${homeCorners}-${awayCorners})`
            : undefined;

        settled.push({
          id: String(it.id),
          status: outcome.status,
          finalScore: isFinished
            ? `${homeScore}-${awayScore}`
            : `${homeScore}-${awayScore} (${minuteNum}')`,
          finalCorners: totalCorners,
          settledAt,
          settlementNote: outcome.note,
          espnEventId: String(matchedEv.id),
          espnLeagueSlug: String(matchedEv._leagueSlug || 'all'),
        });
      }
    }

    res.json({ settled });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Analiz geçmişi sonuçlandırılırken hata oluştu.' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, ts: Date.now() });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint bulunamadı.' });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/live' });

  interface ClientSub {
    liveSubscribed: boolean;
    liveQuery: string;
    matchSub: {
      espnEventId: string;
      espnLeagueSlug: string;
      homeTeam: string;
      awayTeam: string;
      matchMeta: any;
    } | null;
  }

  const clientSubs = new Map<WebSocket, ClientSub>();

  const sendSafe = (ws: WebSocket, payload: unknown) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  wss.on('connection', (ws) => {
    clientSubs.set(ws, { liveSubscribed: false, liveQuery: '', matchSub: null });
    sendSafe(ws, { type: 'ws:connected', ts: Date.now() });

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        const state = clientSubs.get(ws);
        if (!state) return;

        if (msg.type === 'subscribe:live') {
          state.liveSubscribed = true;
          state.liveQuery = String(msg.query || '').trim();
          const snap = await fetchLiveMatchesSnapshot(state.liveQuery);
          sendSafe(ws, { type: 'live:matches', ...snap });
        } else if (msg.type === 'unsubscribe:live') {
          state.liveSubscribed = false;
        } else if (msg.type === 'subscribe:match' && msg.espnEventId) {
          state.matchSub = {
            espnEventId: String(msg.espnEventId),
            espnLeagueSlug: String(msg.espnLeagueSlug || 'all'),
            homeTeam: String(msg.homeTeam || 'Ev Sahibi'),
            awayTeam: String(msg.awayTeam || 'Deplasman'),
            matchMeta: msg.matchMeta || {},
          };
          const details = await buildEspnMatchDetails({
            ...state.matchSub,
            geminiClient: null,
          });
          if (details) {
            sendSafe(ws, {
              type: 'match:update',
              espnEventId: state.matchSub.espnEventId,
              details,
            });
          }
        } else if (msg.type === 'unsubscribe:match') {
          state.matchSub = null;
        }
      } catch {
        // ignore malformed client messages
      }
    });

    ws.on('close', () => {
      clientSubs.delete(ws);
    });
  });

  // Low-latency 10-second live broadcaster when WebSocket subscribers exist
  let liveTickRunning = false;
  setInterval(async () => {
    if (liveTickRunning || wss.clients.size === 0) return;
    const activeSubs = Array.from(clientSubs.entries()).filter(
      ([ws, sub]) => ws.readyState === WebSocket.OPEN && (sub.liveSubscribed || sub.matchSub)
    );
    if (activeSubs.length === 0) return;

    liveTickRunning = true;
    try {
      const anyLiveList = activeSubs.some(([, sub]) => sub.liveSubscribed);
      if (anyLiveList) {
        const fullLive = await fetchLiveMatchesSnapshot('');
        for (const [ws, sub] of activeSubs) {
          if (!sub.liveSubscribed) continue;
          const q = sub.liveQuery;
          const filtered = q
            ? fullLive.matches.filter((m) =>
                normalizeText(`${m.league} ${m.homeTeam} ${m.awayTeam}`).includes(normalizeText(q))
              )
            : fullLive.matches;
          sendSafe(ws, {
            type: 'live:matches',
            matches: filtered,
            sources: fullLive.sources,
            scannedAt: fullLive.scannedAt,
          });
        }
      }

      const uniqueMatches = new Map<
        string,
        {
          sub: NonNullable<ClientSub['matchSub']>;
          sockets: WebSocket[];
        }
      >();
      for (const [ws, sub] of activeSubs) {
        if (!sub.matchSub) continue;
        const key = `${sub.matchSub.espnEventId}:${sub.matchSub.espnLeagueSlug}`;
        const existing = uniqueMatches.get(key);
        if (existing) existing.sockets.push(ws);
        else uniqueMatches.set(key, { sub: sub.matchSub, sockets: [ws] });
      }

      for (const entry of uniqueMatches.values()) {
        const details = await buildEspnMatchDetails({
          ...entry.sub,
          geminiClient: null,
        });
        if (details) {
          for (const ws of entry.sockets) {
            sendSafe(ws, {
              type: 'match:update',
              espnEventId: entry.sub.espnEventId,
              details,
            });
          }
        }
      }
    } catch {
      // keep server alive on transient feed errors
    } finally {
      liveTickRunning = false;
    }
  }, 10000);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Piramit 1.30 server (HTTP + WS) running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
