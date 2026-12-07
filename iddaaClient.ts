export interface IddaaMarketQuote {
  homeOdd: number | null;
  drawOdd: number | null;
  awayOdd: number | null;
  over15Odd: number | null;
  under15Odd: number | null;
  over25Odd: number | null;
  under25Odd: number | null;
  over35Odd: number | null;
  under35Odd: number | null;
  bttsYesOdd: number | null;
  bttsNoOdd: number | null;
  htOver05Odd: number | null;
  htOver15Odd: number | null;
  cornerLine: number | null;
  cornerOverOdd: number | null;
  cornerUnderOdd: number | null;
  cardLine: number | null;
  cardOverOdd: number | null;
  cardUnderOdd: number | null;
}

export interface IddaaMatchOdds extends IddaaMarketQuote {
  eventId: number;
  homeTeam: string;
  awayTeam: string;
  kickoffSec: number;
  dateStr: string;
  kickoffTr: string;
  competitionId: number;
  leagueName: string;
  countryCode: string;
  isLiveProgram: boolean;
  isWomenOrYouth: boolean;
}

interface IddaaCompetitionInfo {
  id: number;
  name: string;
  shortName: string;
  countryCode: string;
  sportId: string;
  isWomenOrYouth: boolean;
}

const iddaaCache = new Map<string, { data: any; ts: number }>();

const IDDAA_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

async function fetchIddaaJsonSafe(url: string, timeoutMs = 8000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: IDDAA_HEADERS });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeIddaaText(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`.]/g, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const TEAM_ALIASES: Record<string, string[]> = {
  'bayern munih': ['bayern munich', 'fc bayern', 'fc bayern munchen'],
  'bayern munich': ['bayern munih', 'fc bayern', 'fc bayern munchen'],
  'slavia prag': ['slavia prague', 'sk slavia praha'],
  'slavia prague': ['slavia prag', 'sk slavia praha'],
  'sparta prag': ['sparta prague', 'ac sparta praha'],
  'sparta prague': ['sparta prag', 'ac sparta praha'],
  'atletico madrid': ['atletico de madrid', 'atl madrid'],
  'paris saint germain': ['psg', 'paris sg'],
  'psg': ['paris saint germain', 'paris sg'],
  'paris sg': ['paris saint germain', 'psg'],
  'kizilyildiz': ['crvena zvezda', 'red star belgrade', 'fk crvena zvezda'],
  'crvena zvezda': ['kizilyildiz', 'red star belgrade'],
  'red star belgrade': ['kizilyildiz', 'crvena zvezda'],
  'kopenhag': ['fc copenhagen', 'kobenhavn', 'fc kobenhavn'],
  'fc copenhagen': ['kopenhag', 'kobenhavn'],
  'inter': ['inter milan', 'internazionale', 'fc internazionale'],
  'inter milan': ['inter', 'internazionale'],
  'milan': ['ac milan'],
  'ac milan': ['milan'],
  'roma': ['as roma'],
  'as roma': ['roma'],
  'marsilya': ['marseille', 'olympique marseille', 'olympique de marseille'],
  'olympique marseille': ['marsilya', 'marseille'],
  'monako': ['monaco', 'as monaco'],
  'lyon': ['olympique lyon', 'olympique lyonnais'],
  'olympique lyonnais': ['lyon', 'olympique lyon'],
  'niz': ['nice', 'ogc nice'],
  'lizbon': ['sporting cp', 'sporting lisbon'],
  'sporting cp': ['sporting lisbon', 'sporting lizbon', 'sporting'],
  'sporting lizbon': ['sporting cp', 'sporting lisbon'],
  'fenerbahce': ['fenerbahce sk'],
  'galatasaray': ['galatasaray sk'],
  'besiktas': ['besiktas jk'],
  'basaksehir': ['istanbul basaksehir', 'rams basaksehir'],
  'trabzonspor': ['trabzonspor as'],
  'gaziantep fk': ['gaziantep', 'gaziantep buyuksehir'],
  'karagumruk': ['fatih karagumruk'],
  'eyupspor': ['ikas eyupspor'],
  'goztepe': ['goztepe sk'],
  'manchester utd': ['manchester united'],
  'manchester united': ['manchester utd'],
  'man utd': ['manchester united'],
  'man city': ['manchester city'],
  'manchester city': ['man city'],
  'nottingham': ['nottingham forest'],
  'nottingham forest': ['nottingham'],
  'wolverhampton': ['wolves', 'wolverhampton wanderers'],
  'wolves': ['wolverhampton', 'wolverhampton wanderers'],
  'newcastle': ['newcastle united'],
  'tottenham': ['tottenham hotspur', 'spurs'],
  'brighton': ['brighton & hove albion', 'brighton and hove albion'],
  'west ham': ['west ham united'],
  'west bromwich': ['west bromwich albion', 'west brom'],
  'sheffield wed': ['sheffield wednesday'],
  'sheffield utd': ['sheffield united'],
  'leverkusen': ['bayer leverkusen', 'bayer 04 leverkusen'],
  'dortmund': ['borussia dortmund', 'bvb'],
  'monchengladbach': ['borussia monchengladbach', 'gladbach'],
  'frankfurt': ['eintracht frankfurt'],
  'stuttgart': ['vfb stuttgart'],
  'leipzig': ['rb leipzig'],
  'psv': ['psv eindhoven'],
  'psv eindhoven': ['psv'],
  'feyenoord': ['feyenoord rotterdam'],
  'feyenoord rotterdam': ['feyenoord'],
  'az alkmaar': ['alkmaar'],
  'club brugge': ['brugge', 'cl brugge'],
  'union sg': ['union saint gilloise', 'royale union saint gilloise'],
  'sturm graz': ['sk sturm graz'],
  'salzburg': ['rb salzburg', 'red bull salzburg'],
  'young boys': ['bsc young boys'],
  'dinamo zagreb': ['gnk dinamo zagreb'],
  'sahtar donetsk': ['shakhtar donetsk', 'fc shakhtar donetsk'],
  'shakhtar donetsk': ['sahtar donetsk'],
  'bodo glimt': ['fk bodo glimt', 'bodo/glimt'],
  'olimpiakos': ['olympiacos', 'olympiacos piraeus'],
  'olympiacos': ['olimpiakos'],
  'panathinaikos': ['pao'],
  'aek atina': ['aek athens'],
  'aek athens': ['aek atina'],
  'paok': ['paok thessaloniki'],
  'al hilal': ['al hilal riyadh'],
  'al ittihad': ['al ittihad jeddah'],
  'al nassr': ['al nassr riyadh'],
};

const STOP_WORDS = new Set([
  'fc',
  'fk',
  'sk',
  'jk',
  'as',
  'ac',
  'sc',
  'cf',
  'cd',
  'rc',
  'us',
  'ss',
  'sv',
  'kv',
  'bv',
  'nk',
  'hnk',
  'gnk',
  'ogc',
  'ssc',
  'afc',
  'rb',
  'vfb',
  'vfl',
  'tsv',
  'fsv',
  'tsg',
  'bsc',
  'bvb',
  'real',
  'club',
  'sport',
  'sporting',
  'deportivo',
  'athletic',
  'atletico',
  'rotterdam',
  'eindhoven',
  'lisbon',
  'lizbon',
  'de',
  'la',
  'el',
  'al',
  'if',
  'ik',
  'bk',
  'ff',
  'ifk',
  'ec',
  'ca',
  'cs',
  'sd',
  'ud',
  'rcd',
  'k',
  'w',
]);

function expandTeamVariants(rawName: string): string[] {
  const norm = normalizeIddaaText(rawName)
    .replace(/\((k|w|u\d+)\)/g, ' ')
    .replace(/\b(18|19|20)\d{2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const variants = new Set<string>([norm]);
  const directAliases = TEAM_ALIASES[norm];
  if (directAliases) {
    for (const a of directAliases) variants.add(normalizeIddaaText(a));
  }
  for (const [k, list] of Object.entries(TEAM_ALIASES)) {
    if (norm === k || norm.includes(k)) {
      variants.add(k);
      for (const a of list) variants.add(normalizeIddaaText(a));
    }
  }
  return Array.from(variants);
}

function teamMatchScore(nameA: string, nameB: string): number {
  const varsA = expandTeamVariants(nameA);
  const varsB = expandTeamVariants(nameB);

  let best = 0;
  for (const a of varsA) {
    for (const b of varsB) {
      if (!a || !b) continue;
      if (a === b) return 1.0;

      // Guard Manchester United vs Manchester City, Real Madrid vs Real Betis, etc.
      const guardConflicts: Array<[RegExp, RegExp]> = [
        [/\bunited\b|\butd\b/, /\bcity\b/],
        [/\bcity\b/, /\bunited\b|\butd\b/],
        [/\bwednesday\b/, /\bunited\b|\butd\b/],
        [/\bmadrid\b/, /\bbetis\b|\bsociedad\b|\bvalladolid\b/],
        [/\binter\b/, /\bac milan\b|\bmilan\b/],
        [/\beverton\b/, /\bliverpool\b/],
        [/\bespanyol\b/, /\bbarcelona\b/],
      ];
      let conflicted = false;
      for (const [r1, r2] of guardConflicts) {
        if ((r1.test(a) && r2.test(b)) || (r2.test(a) && r1.test(b))) {
          conflicted = true;
          break;
        }
      }
      if (conflicted) continue;

      if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) {
        best = Math.max(best, 0.9);
      }

      const tokA = a.split(/\s+/).filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
      const tokB = b.split(/\s+/).filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
      if (tokA.length === 0 || tokB.length === 0) continue;

      let hits = 0;
      for (const ta of tokA) {
        if (tokB.some((tb) => tb === ta || (ta.length >= 5 && tb.length >= 5 && (ta.includes(tb) || tb.includes(ta))))) {
          hits++;
        }
      }
      if (hits > 0) {
        const minLen = Math.min(tokA.length, tokB.length);
        const maxLen = Math.max(tokA.length, tokB.length);
        const jaccard = hits / maxLen;
        const score =
          hits >= 2
            ? Math.max(0.86, jaccard)
            : hits === minLen && hits === 1
            ? maxLen === 1
              ? 0.95
              : 0.8
            : jaccard * 0.85;
        best = Math.max(best, score);
      }
    }
  }
  return best;
}

function isWomenOrYouthText(text: string): boolean {
  const norm = normalizeIddaaText(text);
  return /(\(k\)|\(w\)|kadinlar|\bkadin\b|women|womens|liga f|femenin|femminile|frauen|\bu17\b|\bu18\b|\bu19\b|\bu20\b|\bu21\b|\bu23\b|\bjong\b|\s(?:b|c|ii)(?:\s|$)|gencler|genclik|youth|next gen|rezerv|reserve|futbol lig kupasi.*eleme|efl trophy)/i.test(
    norm
  );
}

export async function fetchIddaaCompetitionsCached(): Promise<Map<number, IddaaCompetitionInfo>> {
  const key = 'iddaa:competitions';
  const cached = iddaaCache.get(key);
  if (cached && Date.now() - cached.ts < 6 * 3600 * 1000) {
    return cached.data;
  }

  const res = await fetchIddaaJsonSafe('https://sportsbookv2.iddaa.com/sportsbook/competitions', 8000);
  const map = new Map<number, IddaaCompetitionInfo>();
  const rows: any[] = Array.isArray(res?.data) ? res.data : [];
  for (const c of rows) {
    if (!c?.i) continue;
    const name = String(c.n || c.sn || '').trim();
    map.set(Number(c.i), {
      id: Number(c.i),
      name,
      shortName: String(c.sn || name).trim(),
      countryCode: String(c.cid || '').trim(),
      sportId: String(c.si || ''),
      isWomenOrYouth: isWomenOrYouthText(name),
    });
  }
  if (map.size > 0) iddaaCache.set(key, { data: map, ts: Date.now() });
  return map;
}

function parseOddNum(val: unknown): number | null {
  const n = typeof val === 'number' ? val : parseFloat(String(val ?? ''));
  return Number.isFinite(n) && n >= 1.01 ? Math.round(n * 100) / 100 : null;
}

export function extractIddaaMarkets(markets: any[]): IddaaMarketQuote {
  const out: IddaaMarketQuote = {
    homeOdd: null,
    drawOdd: null,
    awayOdd: null,
    over15Odd: null,
    under15Odd: null,
    over25Odd: null,
    under25Odd: null,
    over35Odd: null,
    under35Odd: null,
    bttsYesOdd: null,
    bttsNoOdd: null,
    htOver05Odd: null,
    htOver15Odd: null,
    cornerLine: null,
    cornerOverOdd: null,
    cornerUnderOdd: null,
    cardLine: null,
    cardOverOdd: null,
    cardUnderOdd: null,
  };

  if (!Array.isArray(markets)) return out;

  for (const m of markets) {
    if (!m || !Array.isArray(m.o)) continue;
    const t = Number(m.t);
    const st = Number(m.st);
    const sov = m.sov !== undefined && m.sov !== null ? String(m.sov).trim() : '';

    const findOut = (names: string[]): number | null => {
      for (const o of m.o) {
        const nm = String(o?.n || '').trim().toLowerCase();
        if (names.includes(nm)) return parseOddNum(o.odd);
      }
      return null;
    };

    // Maç Sonucu (1X2): t=1, st=1
    if (t === 1 && st === 1) {
      out.homeOdd = findOut(['1']);
      out.drawOdd = findOut(['0', 'x']);
      out.awayOdd = findOut(['2']);
      continue;
    }

    // Toplam Gol Alt/Üst: t=2, st=101
    if (t === 2 && st === 101) {
      const alt = findOut(['alt']);
      const ust = findOut(['üst', 'ust']);
      if (sov === '1.5') {
        out.under15Odd = alt;
        out.over15Odd = ust;
      } else if (sov === '2.5') {
        out.under25Odd = alt;
        out.over25Odd = ust;
      } else if (sov === '3.5') {
        out.under35Odd = alt;
        out.over35Odd = ust;
      }
      continue;
    }

    // Karşılıklı Gol Var/Yok: t=2, st=89
    if (t === 2 && st === 89) {
      out.bttsYesOdd = findOut(['var']);
      out.bttsNoOdd = findOut(['yok']);
      continue;
    }

    // İlk Yarı Gol Alt/Üst: t=2, st=60
    if (t === 2 && st === 60) {
      const ust = findOut(['üst', 'ust']);
      if (sov === '0.5') out.htOver05Odd = ust;
      else if (sov === '1.5') out.htOver15Odd = ust;
      continue;
    }

    // Toplam Korner Alt/Üst: t=2, st=48
    if (t === 2 && st === 48 && sov) {
      const line = parseFloat(sov);
      if (Number.isFinite(line) && (out.cornerLine === null || Math.abs(line - 9.5) < Math.abs(out.cornerLine - 9.5))) {
        out.cornerLine = line;
        out.cornerUnderOdd = findOut(['alt']);
        out.cornerOverOdd = findOut(['üst', 'ust']);
      }
      continue;
    }

    // Toplam Kart Alt/Üst: t=2, st=49
    if (t === 2 && st === 49 && sov) {
      const line = parseFloat(sov);
      if (Number.isFinite(line) && out.cardLine === null) {
        out.cardLine = line;
        out.cardUnderOdd = findOut(['alt']);
        out.cardOverOdd = findOut(['üst', 'ust']);
      }
    }
  }

  return out;
}

export async function fetchIddaaBulletinCached(): Promise<IddaaMatchOdds[]> {
  const key = 'iddaa:prematch:v2';
  const cached = iddaaCache.get(key);
  if (cached && Date.now() - cached.ts < 45000) {
    return cached.data;
  }

  const [compMap, res] = await Promise.all([
    fetchIddaaCompetitionsCached(),
    fetchIddaaJsonSafe('https://sportsbookv2.iddaa.com/sportsbook/events?st=1&type=0&version=0', 9000),
  ]);

  const rawEvents: any[] = Array.isArray(res?.data?.events) ? res.data.events : [];
  const list: IddaaMatchOdds[] = [];
  const nowMs = Date.now();

  for (const ev of rawEvents) {
    if (!ev?.i || !ev?.hn || !ev?.an) continue;
    const compId = Number(ev.ci || 0);
    const comp = compMap.get(compId);
    const leagueName = comp?.name || 'Futbol';
    const homeTeam = String(ev.hn).trim();
    const awayTeam = String(ev.an).trim();
    const kickoffSec = Number(ev.d || 0);
    if (kickoffSec > 0 && kickoffSec * 1000 < nowMs - 5 * 60 * 1000) {
      continue;
    }
    const dt = kickoffSec > 0 ? new Date(kickoffSec * 1000) : new Date();
    const dateStr = dt.toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
    const kickoffTr = dt.toLocaleTimeString('tr-TR', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Istanbul',
    });

    const isWomenOrYouth =
      Boolean(comp?.isWomenOrYouth) || isWomenOrYouthText(`${homeTeam} ${awayTeam} ${leagueName}`);
    const quote = extractIddaaMarkets(ev.m || []);

    list.push({
      ...quote,
      eventId: Number(ev.i),
      homeTeam,
      awayTeam,
      kickoffSec,
      dateStr,
      kickoffTr,
      competitionId: compId,
      leagueName,
      countryCode: comp?.countryCode || '',
      isLiveProgram: Boolean(ev.il),
      isWomenOrYouth,
    });
  }

  if (list.length > 0) iddaaCache.set(key, { data: list, ts: Date.now() });
  return list;
}

export async function fetchIddaaEventDetailCached(eventId: number | string): Promise<IddaaMarketQuote | null> {
  const idNum = Number(eventId);
  if (!Number.isFinite(idNum) || idNum <= 0) return null;

  const key = `iddaa:detail:${idNum}`;
  const cached = iddaaCache.get(key);
  if (cached && Date.now() - cached.ts < 30000) {
    return cached.data;
  }

  const res = await fetchIddaaJsonSafe(`https://sportsbookv2.iddaa.com/sportsbook/event/${idNum}`, 6500);
  const markets = res?.data?.m;
  if (!Array.isArray(markets) || markets.length === 0) return null;

  const quote = extractIddaaMarkets(markets);
  iddaaCache.set(key, { data: quote, ts: Date.now() });
  return quote;
}

export async function findIddaaOddsForMatch(
  homeName: string,
  awayName: string,
  matchDateIso?: string,
  allowSpecial = false
): Promise<IddaaMatchOdds | null> {
  const list = await fetchIddaaBulletinCached();
  if (list.length === 0) return null;

  const queryIsSpecial = isWomenOrYouthText(`${homeName} ${awayName}`);
  const targetMs = matchDateIso ? new Date(matchDateIso).getTime() : 0;
  let bestMatch: IddaaMatchOdds | null = null;
  let bestCombined = 0;

  for (const item of list) {
    if (item.isWomenOrYouth !== queryIsSpecial) {
      if (!allowSpecial || !queryIsSpecial) continue;
    }

    let diffHours = 0;
    if (targetMs > 0 && item.kickoffSec > 0) {
      diffHours = Math.abs(item.kickoffSec * 1000 - targetMs) / 3600000;
      if (diffHours > 40) continue;
    }

    const hScore = teamMatchScore(homeName, item.homeTeam);
    if (hScore < 0.72) continue;
    const aScore = teamMatchScore(awayName, item.awayTeam);
    if (aScore < 0.72) continue;

    const timePenalty = Math.min(0.06, diffHours * 0.0015);
    const combined = (hScore + aScore) / 2 - timePenalty;
    if (combined > bestCombined) {
      bestCombined = combined;
      bestMatch = item;
    }
  }

  return bestMatch;
}
