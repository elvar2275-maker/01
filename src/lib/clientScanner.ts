import type {
  MatchItem,
  PrematchGoldenItem,
  WebSource,
} from '../types';

const GEMINI_API_KEY = import.meta.env.VITE_GEMINI_API_KEY as string | undefined;
const GEMINI_MODEL = 'gemini-2.5-flash';

async function callGeminiText(prompt: string): Promise<{ text: string; sources: WebSource[] }> {
  if (!GEMINI_API_KEY) {
    throw new Error('VITE_GEMINI_API_KEY tanımlı değil.');
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(
    GEMINI_API_KEY
  )}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API hatası (${res.status}): ${errText || res.statusText}`);
  }

  const data = await res.json();
  const text =
    data?.candidates?.[0]?.content?.parts
      ?.map((p: { text?: string }) => p?.text || '')
      .join('\n')
      .trim() || '';

  return { text, sources: [] };
}

function extractJsonArray<T>(raw: string): T[] {
  const cleaned = raw
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function scanPrematchMatchesClient(params: {
  query?: string;
  minOdds?: number;
  maxOdds?: number;
  targetDate?: string;
}): Promise<{ matches: MatchItem[]; sources: WebSource[] }> {
  const prompt = `Sadece geçerli bir JSON dizisi döndür. Tarih: ${
    params.targetDate || new Date().toISOString().slice(0, 10)
  }. Konu: ${params.query || 'günün futbol maçları'}. Oran aralığı: ${
    params.minOdds ?? 1.15
  } - ${params.maxOdds ?? 1.65}.
Her eleman şu alanlara sahip olsun:
{"id":"m-1","league":"Lig","date":"2026-12-08","kickoff":"20:00","homeTeam":"Ev","awayTeam":"Dep","odds15Over":1.28,"odds25Over":1.75,"oddsBttsYes":1.6,"homeAvgGoalsFor":1.5,"awayAvgGoalsFor":1.2,"homeBttsPct":60,"awayBttsPct":55,"isLive":false}`;

  const { text, sources } = await callGeminiText(prompt);
  const items = extractJsonArray<MatchItem>(text).map((m, idx) => ({
    ...m,
    id: m.id || `prematch-${Date.now()}-${idx}`,
    homeTeam: m.homeTeam || 'Ev Sahibi',
    awayTeam: m.awayTeam || 'Deplasman',
    league: m.league || 'Genel Lig',
    isLive: false,
  }));

  return { matches: items, sources };
}

export async function scanPrematchGoldenClient(
  candidates: MatchItem[]
): Promise<{ results: PrematchGoldenItem[]; scannedAt: string }> {
  const sampleText = JSON.stringify(candidates.slice(0, 15));
  const prompt = `Aşağıdaki maç öncesi adaylarından fırsatları JSON dizisi olarak döndür: ${sampleText}
Her eleman: {"id":"g-1","league":"Lig","date":"2026-12-08","kickoff":"20:00","homeTeam":"Ev","awayTeam":"Dep","signalType":"Value","score":82,"recommendedMarket":"1.5 Üst","recommendedOdds":1.32,"reason":"Kısa gerekçe"}`;

  const { text } = await callGeminiText(prompt);
  const results = extractJsonArray<PrematchGoldenItem>(text).map((item, idx) => ({
    ...item,
    id: item.id || `golden-${Date.now()}-${idx}`,
    homeTeam: item.homeTeam || 'Ev Sahibi',
    awayTeam: item.awayTeam || 'Deplasman',
    league: item.league || 'Genel Lig',
    score: typeof item.score === 'number' ? item.score : 75,
  }));

  return { results, scannedAt: new Date().toISOString() };
}

export async function scanLiveMatchesClient(
  query?: string
): Promise<{ matches: MatchItem[]; sources: WebSource[]; scannedAt: string }> {
  const prompt = `Canlı futbol maçları için sadece JSON dizisi döndür. Filtre: ${
    query || 'aktif canlı maçlar'
  }.
Her eleman: {"id":"live-1","league":"Lig","date":"2026-12-08","kickoff":"Canlı","minute":35,"score":"1-0","homeTeam":"Ev","awayTeam":"Dep","odds15Over":1.25,"isLive":true}`;

  const { text, sources } = await callGeminiText(prompt);
  const matches = extractJsonArray<MatchItem>(text).map((m, idx) => ({
    ...m,
    id: m.id || `live-${Date.now()}-${idx}`,
    homeTeam: m.homeTeam || 'Ev Sahibi',
    awayTeam: m.awayTeam || 'Deplasman',
    league: m.league || 'Canlı Lig',
    isLive: true,
  }));

  return { matches, sources, scannedAt: new Date().toISOString() };
}

export async function parseBulletinClient(rawText: string): Promise<MatchItem[]> {
  const prompt = `Şu bülten metnindeki maçları JSON dizisi olarak çıkar:
${rawText}
Her eleman: {"id":"p-1","league":"Bülten","date":"2026-12-08","kickoff":"20:00","homeTeam":"Ev","awayTeam":"Dep","odds15Over":1.3,"odds25Over":1.8,"oddsBttsYes":1.65,"isLive":false}`;

  const { text } = await callGeminiText(prompt);
  return extractJsonArray<MatchItem>(text).map((m, idx) => ({
    ...m,
    id: m.id || `parsed-${Date.now()}-${idx}`,
    homeTeam: m.homeTeam || `Takım A ${idx + 1}`,
    awayTeam: m.awayTeam || `Takım B ${idx + 1}`,
    league: m.league || 'Bülten',
    isLive: false,
  }));
}

export async function settleHistoryClient(
  items: Array<{
    id: string;
    espnEventId?: string;
    espnLeagueSlug?: string;
    homeTeam: string;
    awayTeam: string;
  }>
): Promise<
  Array<{
    id: string;
    status: 'won' | 'lost' | 'pending';
    finalScore?: string;
    settledAt?: string;
    settlementNote?: string;
  }>
> {
  if (!items.length) return [];
  const prompt = `Şu maçların sonuç durumunu JSON dizisi olarak döndür: ${JSON.stringify(items)}
Her eleman: {"id":"...","status":"pending","finalScore":"","settlementNote":"Beklemede"}`;

  const { text } = await callGeminiText(prompt);
  const parsed = extractJsonArray<{
    id: string;
    status?: 'won' | 'lost' | 'pending';
    finalScore?: string;
    settlementNote?: string;
  }>(text);

  return parsed.map((p) => ({
    id: p.id,
    status: p.status === 'won' || p.status === 'lost' ? p.status : 'pending',
    finalScore: p.finalScore,
    settledAt: p.status === 'won' || p.status === 'lost' ? new Date().toISOString() : undefined,
    settlementNote: p.settlementNote || 'Güncellendi',
  }));
}
