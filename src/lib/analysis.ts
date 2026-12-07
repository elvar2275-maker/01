import type { AnalyzedMatch, MatchItem, PyramidStep, ScanRules, StrategyBucket } from '../types';

export const DEFAULT_RULES: ScanRules = {
  minOdds: 1.2,
  maxOdds: 1.42,
  targetOdds: 1.3,
  includeOver25InBand: true,
  prioritizeTwoSidedActive: true,
  includeCornerPressure: true,
  marketFilter: 'ALL',
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function inBand(odds: number | null, rules: ScanRules): boolean {
  if (odds === null || Number.isNaN(odds)) return false;
  return odds >= rules.minOdds && odds <= rules.maxOdds;
}

function nbOverProb(mean: number, line: number, dispersion = 3.5): number {
  if (line < 0) return 0.99;
  const kMax = Math.floor(line);
  const p = dispersion / (dispersion + Math.max(0.08, mean));
  let pmf = p ** dispersion;
  let cdf = 0;
  for (let k = 0; k <= kMax; k++) {
    if (k > 0) {
      pmf = pmf * ((k + dispersion - 1) / k) * (1 - p);
    }
    cdf += pmf;
  }
  return Math.max(0.02, Math.min(0.985, 1 - cdf));
}

function solveNbLambda(line: number, odds: number, dispersion = 3.5): number {
  const targetProb = Math.max(0.05, Math.min(0.94, 0.92 / odds));
  let lo = 0.15;
  let hi = 18;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (nbOverProb(mid, line, dispersion) < targetProb) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

function parseLiveMinuteInfo(raw?: string): {
  baseMin: number;
  stoppageMin: number;
  isHalfTime: boolean;
  remMinutes: number;
  remFactor: number;
} {
  const s = String(raw || '').trim();
  const isHalfTime = /ht|devre/i.test(s);
  const baseMatch = s.match(/(\d+)/);
  const baseMin = isHalfTime ? 45 : baseMatch ? parseInt(baseMatch[1], 10) : 45;
  const plusMatch = s.match(/\+\s*(\d+)/);
  const stoppageMin = plusMatch ? parseInt(plusMatch[1], 10) : 0;
  const remMinutes = isHalfTime
    ? 46
    : baseMin >= 90
    ? Math.max(0.5, 4.5 - stoppageMin)
    : Math.max(2, 93 - baseMin);
  const remFactor = Math.max(0.02, Math.min(1, remMinutes / 90));
  return { baseMin, stoppageMin, isHalfTime, remMinutes, remFactor };
}

export function analyzeMatch(match: MatchItem, rules: ScanRules): AnalyzedMatch {
  const odds15 = match.settledOver15 ? null : match.oddsOver15;
  const odds25 = match.settledOver25 ? null : match.oddsOver25;
  const oddsBtts = match.settledBtts ? null : match.oddsBttsYes;

  const { avgGoalsHome, avgGoalsAway, bttsRatePct } = match;
  const combinedGoalAvg =
    avgGoalsHome !== null && avgGoalsAway !== null
      ? round2(avgGoalsHome + avgGoalsAway)
      : avgGoalsHome ?? avgGoalsAway ?? null;

  const over15BankoSignal = !match.settledOver25 && odds25 !== null && odds25 <= 1.48;
  const twoSidedActive =
    (bttsRatePct !== null && bttsRatePct >= 55) ||
    (oddsBtts !== null && oddsBtts <= 1.75) ||
    (combinedGoalAvg !== null && combinedGoalAvg >= 2.65) ||
    /iki taraflı|aktif|tempolu|hücum|golcü|açık oyun|karşılıklı/i.test(match.tempoNote);

  const hShots = match.homeShots ?? 0;
  const aShots = match.awayShots ?? 0;
  const hCorners = match.homeCorners ?? 0;
  const aCorners = match.awayCorners ?? 0;
  const totalCorners = hCorners + aCorners;
  const possGap =
    match.homePossession !== null &&
    match.homePossession !== undefined &&
    match.awayPossession !== null &&
    match.awayPossession !== undefined
      ? Math.abs(match.homePossession - match.awayPossession)
      : 0;
  const shotGap = Math.abs(hShots - aShots);

  const minInfo = parseLiveMinuteInfo(match.liveMinute);
  const liveMinNum = minInfo.baseMin;
  const scoreParts = String(match.liveScore || '0-0')
    .split(/[-:]/)
    .map((s) => parseInt(s.trim(), 10) || 0);
  const homeGoals = scoreParts[0] ?? 0;
  const awayGoals = scoreParts[1] ?? 0;
  const scoreGap = Math.abs(homeGoals - awayGoals);

  // Dead-game / endgame risk detection for live matches
  let liveNoBetReason: string | null = null;
  if (match.isLive) {
    if (minInfo.baseMin >= 85 || (minInfo.baseMin >= 80 && minInfo.stoppageMin > 0)) {
      liveNoBetReason = `${
        match.liveMinute || `${minInfo.baseMin}'`
      } itibarıyla maç sonu/uzatma dakikalarına girildiği ve tempo düştüğü için kalan sürede gol riski çok yüksek — temkinli ol, bahis alınmaz.`;
    } else if (scoreGap >= 3 && minInfo.baseMin >= 55) {
      liveNoBetReason = `Skor ${homeGoals}-${awayGoals} (${scoreGap} fark) koptuğu için takımlarda motivasyon/tempo düşer — kalan sürede gol riskli, bahis alınmaz.`;
    } else if (scoreGap >= 2 && minInfo.baseMin >= 74) {
      liveNoBetReason = `${minInfo.baseMin}' · Skor ${homeGoals}-${awayGoals} (2+ fark) ve maçın son bölümüne girildiği için yeni gol beklentisi riskli — temkinli ol, bahis alınmaz.`;
    }
  }

  const chaseAllowed = !match.isLive || (!liveNoBetReason && scoreGap <= 1 && minInfo.baseMin < 80);

  const homeBehindPress =
    Boolean(match.isLive) &&
    chaseAllowed &&
    homeGoals < awayGoals &&
    (hShots >= 4 || hCorners >= 3 || (match.homePossession ?? 50) >= 55);
  const awayBehindPress =
    Boolean(match.isLive) &&
    chaseAllowed &&
    awayGoals < homeGoals &&
    (aShots >= 4 || aCorners >= 3 || (match.awayPossession ?? 50) >= 55);

  const redCardDiff = (match.awayRedCards ?? 0) - (match.homeRedCards ?? 0);
  const hasRedCard = (match.homeRedCards ?? 0) > 0 || (match.awayRedCards ?? 0) > 0;

  const liveOneSidedCorner =
    Boolean(match.isLive) &&
    (shotGap >= 4 ||
      possGap >= 20 ||
      Math.abs(hCorners - aCorners) >= 3 ||
      (totalCorners >= 6 && Math.max(hCorners, aCorners) >= 4) ||
      homeBehindPress ||
      awayBehindPress ||
      redCardDiff !== 0);

  const preFavoriteCorner =
    !match.isLive &&
    match.favoriteOdds !== null &&
    match.favoriteOdds !== undefined &&
    match.favoriteOdds <= 1.55;

  const cornerSignal =
    liveOneSidedCorner ||
    preFavoriteCorner ||
    /korner baskısı|tek taraflı baskı|kapanan savunma|korner adayı|korner potansiyeli/i.test(
      match.tempoNote
    );

  let cornerProfileNote: string | null = null;
  let liveCornerTarget: number | null = null;
  let liveCornerOdds: number | null = null;
  let liveCornerOddsEstimated = true;
  let liveCornerAltTarget: number | null = null;
  let liveCornerAltOdds: number | null = null;
  let liveCornerPressingSide: string | null = null;

  const hasExplicitCornerOdds =
    match.oddsCornerLine !== null &&
    match.oddsCornerLine !== undefined &&
    match.oddsCornerOver !== null &&
    match.oddsCornerOver !== undefined &&
    match.oddsCornerOver > 1.01;

  if (match.isLive || hasExplicitCornerOdds) {
    let remCornersLambda = 3.2;
    if (
      hasExplicitCornerOdds &&
      (match.oddsCornerLine ?? 0) > totalCorners &&
      (match.oddsCornerOver ?? 0) > 1.03
    ) {
      remCornersLambda = solveNbLambda(
        (match.oddsCornerLine as number) - totalCorners,
        match.oddsCornerOver as number
      );
    } else if (match.isLive) {
      const elapsed = Math.max(12, liveMinNum);
      const remMins = Math.max(4, 93 - liveMinNum);
      const paceProj = (totalCorners / elapsed) * remMins;
      const totalShots = hShots + aShots;
      const shotProj = totalShots > 0 ? (totalShots / elapsed) * 0.33 * remMins : (remMins / 45) * 3.2;
      const baseProj = (remMins / 90) * 9.2;
      const blended = 0.45 * paceProj + 0.3 * shotProj + 0.25 * baseProj;
      remCornersLambda = Math.max(0.45, blended * (cornerSignal ? 1.06 : 0.96));
    } else {
      remCornersLambda = preFavoriteCorner ? 9.6 : 8.8;
    }

    const candidates = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5].map((inc) => {
      const line = totalCorners + inc;
      const isExact =
        hasExplicitCornerOdds && Math.abs(line - (match.oddsCornerLine as number)) < 0.05;
      return {
        line,
        odds: round2(
          isExact
            ? (match.oddsCornerOver as number)
            : Math.max(1.03, Math.min(6.5, 0.92 / nbOverProb(remCornersLambda, inc)))
        ),
        estimated: !isExact,
      };
    });

    const bandCand = candidates.filter((c) => inBand(c.odds, rules));
    const safeCand = candidates.filter((c) => c.odds >= 1.16);
    const picked = [...(bandCand.length > 0 ? bandCand : safeCand.length > 0 ? safeCand : candidates)].sort(
      (a, b) => Math.abs(a.odds - rules.targetOdds) - Math.abs(b.odds - rules.targetOdds)
    )[0];

    if (picked) {
      liveCornerTarget = picked.line;
      liveCornerOdds = picked.odds;
      liveCornerOddsEstimated = picked.estimated;
      const alt = candidates.find((c) => Math.abs(c.line - (picked.line + 1)) < 0.05);
      if (alt) {
        liveCornerAltTarget = alt.line;
        liveCornerAltOdds = alt.odds;
      }
    }
  }

  if (cornerSignal) {
    if (match.isLive) {
      liveCornerPressingSide =
        homeBehindPress && !awayBehindPress
          ? `${match.homeTeam} (Geride baskı)`
          : awayBehindPress && !homeBehindPress
          ? `${match.awayTeam} (Geride baskı)`
          : hShots > aShots || (match.homePossession ?? 50) > (match.awayPossession ?? 50)
          ? match.homeTeam
          : aShots > hShots || (match.awayPossession ?? 50) > (match.homePossession ?? 50)
          ? match.awayTeam
          : 'Baskı kuran taraf';

      const targetTxt = liveCornerTarget
        ? `${liveCornerTarget} Korner Üst (${liveCornerOddsEstimated ? '~' : ''}${liveCornerOdds?.toFixed(2) ?? ''})`
        : `${totalCorners + 1.5} Korner Üst`;
      const altTxt =
        liveCornerAltTarget && liveCornerAltOdds
          ? ` · Üst hat ${liveCornerAltTarget} (~${liveCornerAltOdds.toFixed(2)})`
          : '';
      cornerProfileNote = `Korner Baskısı: ${liveCornerPressingSide} · Mevcut ${hCorners}-${aCorners} · Güvenli: ${targetTxt}${altTxt}`;
    } else {
      const targetTxt =
        liveCornerTarget && liveCornerOdds
          ? `${liveCornerTarget} Korner Üst (${liveCornerOddsEstimated ? '~' : ''}${liveCornerOdds.toFixed(2)})`
          : '8.5/9.5 Korner Üst adayı';
      cornerProfileNote = match.favoriteOdds
        ? `Tek taraflı favori baskısı (${match.favoriteOdds.toFixed(2)}) · Kapanan savunmaya karşı ${targetTxt}`
        : `Tek taraflı baskı profili · ${targetTxt}`;
    }
  }

  const liveHomeChase =
    Boolean(match.isLive) &&
    chaseAllowed &&
    homeGoals < awayGoals &&
    (hShots >= 3 || hCorners >= 2 || (match.homePossession ?? 50) >= 48);
  const liveAwayChase =
    Boolean(match.isLive) &&
    chaseAllowed &&
    awayGoals < homeGoals &&
    (aShots >= 3 || aCorners >= 2 || (match.awayPossession ?? 50) >= 48);
  const liveHomeTieDom =
    Boolean(match.isLive) &&
    minInfo.baseMin < 82 &&
    homeGoals === awayGoals &&
    (hShots - aShots >= 4 || (hCorners - aCorners >= 3 && hShots >= 4) || (match.homePossession ?? 50) >= 62);
  const liveAwayTieDom =
    Boolean(match.isLive) &&
    minInfo.baseMin < 82 &&
    awayGoals === homeGoals &&
    (aShots - hShots >= 4 || (aCorners - hCorners >= 3 && aShots >= 4) || (match.awayPossession ?? 50) >= 62);

  const sideIsHome =
    liveHomeChase || liveHomeTieDom || (!liveNoBetReason && minInfo.baseMin < 82 && redCardDiff > 0)
      ? true
      : liveAwayChase || liveAwayTieDom || (!liveNoBetReason && minInfo.baseMin < 82 && redCardDiff < 0)
      ? false
      : !match.isLive && preFavoriteCorner
      ? true
      : null;

  const teamGoalSignal = sideIsHome !== null;
  let teamGoalTeam: string | null = null;
  let teamGoalMarket: string | null = null;
  let teamGoalOdds: number | null = null;
  let teamGoalSquadBlocked = false;
  let squadWarningNote: string | null = null;

  if (sideIsHome !== null) {
    teamGoalTeam = sideIsHome ? match.homeTeam : match.awayTeam;
    const currentTeamGoals = match.isLive ? (sideIsHome ? homeGoals : awayGoals) : 0;
    const nextTeamLine = currentTeamGoals + 0.5;
    teamGoalMarket =
      currentTeamGoals === 0
        ? `${teamGoalTeam} 0.5 Üst (Taraf Golü)`
        : `${teamGoalTeam} ${nextTeamLine} Üst (+1 Gol)`;

    const teamSnap = sideIsHome ? match.squadReport?.home : match.squadReport?.away;
    const oppSnap = sideIsHome ? match.squadReport?.away : match.squadReport?.home;
    const selfRed = sideIsHome
      ? match.homeRedCards ?? teamSnap?.redCards ?? 0
      : match.awayRedCards ?? teamSnap?.redCards ?? 0;
    const oppRed = sideIsHome
      ? match.awayRedCards ?? oppSnap?.redCards ?? 0
      : match.homeRedCards ?? oppSnap?.redCards ?? 0;
    const absentCount = teamSnap?.absentKeyPlayers?.length ?? 0;
    teamGoalSquadBlocked = selfRed > 0 || absentCount >= 2;

    const baseGoalsSum = avgGoalsHome !== null && avgGoalsAway !== null ? avgGoalsHome + avgGoalsAway : 2.1;
    let share = liveHomeChase || liveAwayChase ? 0.58 : 0.54;
    if (oppRed > 0) share += 0.1;
    if (teamGoalSquadBlocked) share *= 0.64;

    const paceMult = match.isLive
      ? hShots + aShots >= 16
        ? 1.15
        : hShots + aShots <= 5 && minInfo.baseMin >= 45
        ? 0.78
        : 1.0
      : 1.0;
    const timeScale = match.isLive ? minInfo.remFactor : 1.0;
    const teamLambda = Math.max(0.04, baseGoalsSum * share * timeScale * paceMult);
    const pTeamGoal = 1 - Math.exp(-teamLambda);
    teamGoalOdds = round2(Math.max(1.12, Math.min(9.5, 0.92 / Math.max(0.08, pTeamGoal))));

    if (selfRed > 0) {
      squadWarningNote = `Kadro Uyarısı: ${teamGoalTeam} kırmızı kart gördü — taraf golü riskli`;
    } else if (absentCount >= 2 && teamSnap) {
      squadWarningNote = `Kadro Eksiği: ${teamGoalTeam} (${teamSnap.absentKeyPlayers
        .slice(0, 2)
        .join(', ')}) yok — taraf golü riskli`;
    } else if (oppRed > 0) {
      squadWarningNote = `Kadro Avantajı: Rakip kırmızı kartla eksik — ${teamGoalTeam} golü destekli`;
    } else if (teamSnap?.attackingStarters?.length) {
      const absNote = teamSnap.absentKeyPlayers.length > 0 ? ` · Eksik: ${teamSnap.absentKeyPlayers[0]}` : '';
      squadWarningNote = `Kadro Hazır: ${teamSnap.attackingStarters.slice(0, 2).join(', ')} sahada${absNote}`;
    } else if (teamSnap?.note) {
      squadWarningNote = teamSnap.note;
    }
  } else if (hasRedCard) {
    squadWarningNote =
      (match.homeRedCards ?? 0) > 0 && (match.awayRedCards ?? 0) > 0
        ? 'Her iki takımda kırmızı kart var'
        : (match.homeRedCards ?? 0) > 0
        ? `Kırmızı Kart: ${match.homeTeam} 10 kişi`
        : `Kırmızı Kart: ${match.awayTeam} 10 kişi`;
  }

  const over25InBand = inBand(odds25, rules);
  const over15InBand = inBand(odds15, rules);
  const bttsInBand = inBand(oddsBtts, rules);
  const teamGoalInBand = teamGoalSignal && !teamGoalSquadBlocked && inBand(teamGoalOdds, rules);
  const preferTeamGoal = (liveHomeChase || liveAwayChase) && !(hShots >= 5 && aShots >= 5);
  const liveNextInBand =
    Boolean(match.isLive) &&
    match.liveNextLine !== null &&
    match.liveNextLine !== undefined &&
    inBand(match.liveNextOdds ?? null, rules);

  let recommendedMarket = '1.5 Üst';
  let recommendedOdds: number | null = odds15 ?? odds25 ?? match.liveNextOdds ?? oddsBtts;
  let strategyBucket: StrategyBucket = 'OUTSIDE_BAND';
  let rationale = '';
  const livePrefix = match.isLive
    ? `[Canlı ${match.liveMinute || "--'"} · Skor ${match.liveScore || '0-0'}] `
    : '';

  const twoSidedCandidates = [
    { label: '1.5 Üst', val: odds15 },
    { label: '2.5 Üst', val: odds25 },
    ...(match.isLive && match.liveNextLine
      ? [{ label: `${match.liveNextLine} Üst`, val: match.liveNextOdds ?? null }]
      : []),
    { label: 'KG Var', val: oddsBtts },
  ].filter((c): c is { label: string; val: number } => c.val !== null);

  const maxPlayableOdds = Math.max(rules.maxOdds + 0.35, 1.82);

  if (match.isLive && liveNoBetReason) {
    recommendedMarket = 'Temkinli Ol · Bahis Alınmaz';
    recommendedOdds = null;
    strategyBucket = 'OUTSIDE_BAND';
    rationale = `${livePrefix}${liveNoBetReason}`;
  } else if (rules.marketFilter === 'TEAM_GOAL' && teamGoalSignal && teamGoalMarket) {
    if (teamGoalSquadBlocked) {
      recommendedMarket =
        cornerSignal && liveCornerTarget
          ? `${liveCornerTarget} Korner Üst (Kadro Riskli)`
          : `${teamGoalMarket} [Kadro Riski]`;
      recommendedOdds = cornerSignal && liveCornerOdds ? liveCornerOdds : teamGoalOdds;
      strategyBucket = cornerSignal ? 'CORNER_PRESSURE' : 'OUTSIDE_BAND';
      rationale = `${livePrefix}${
        squadWarningNote ?? 'Önemli hücum eksikleri/kırmızı kart nedeniyle taraf golü riskli.'
      } ${cornerProfileNote ?? ''}`.trim();
    } else {
      recommendedMarket = teamGoalMarket;
      recommendedOdds = teamGoalOdds;
      strategyBucket = 'TEAM_GOAL';
      rationale = `${livePrefix}${teamGoalTeam} skora ve saha baskısına göre gol arayışında. ${
        squadWarningNote ?? 'Kadro analizinde kırmızı kart veya kritik hücum eksiği saptanmadı.'
      }`;
    }
  } else if (rules.marketFilter === 'CORNER_PRESSURE' && cornerSignal && rules.includeCornerPressure && minInfo.baseMin < 84) {
    const targetCorner = liveCornerTarget ?? totalCorners + (liveMinNum >= 75 ? 0.5 : 1.5);
    recommendedMarket = match.isLive
      ? `${targetCorner} Korner Üst (Canlı Baskı)`
      : `${liveCornerTarget ? `${liveCornerTarget} ` : ''}Korner Üst (Tek Taraflı Baskı)`;
    recommendedOdds =
      liveCornerOdds ?? match.oddsCornerOver ?? odds15 ?? odds25 ?? match.liveNextOdds ?? null;
    strategyBucket = 'CORNER_PRESSURE';
    rationale = `${livePrefix}${
      cornerProfileNote ?? 'Canlı skor ve şut/korner dengesizliği nedeniyle korner baskısı aktif.'
    }`;
  } else if (
    match.isLive &&
    minInfo.baseMin < 84 &&
    liveNextInBand &&
    match.liveNextLine &&
    match.liveNextOdds &&
    (match.settledOver25 || match.liveNextLine > 2.5)
  ) {
    recommendedMarket = `${match.liveNextLine} Üst (Canlı +1 Gol)`;
    recommendedOdds = match.liveNextOdds;
    strategyBucket = 'OVER_25_DIRECT';
    rationale = `${livePrefix}Önceki gol baremleri tamamlandığı için açık canlı hat ${match.liveNextLine} Üst (${match.liveNextOdds.toFixed(
      2
    )}) olarak değerlendirildi. Maçta 1 gol daha gelmesi halinde seçim kazanır.`;
  } else if (over25InBand && rules.includeOver25InBand && odds25 !== null && (!match.isLive || minInfo.baseMin < 84)) {
    recommendedMarket = match.settledOver15 ? '2.5 Üst (Canlı Açık)' : '2.5 Üst (Banko 1.5 Sinyali)';
    recommendedOdds = odds25;
    strategyBucket = 'OVER_25_DIRECT';
    rationale = match.settledOver15
      ? `${livePrefix}1.5 Üst zaten gelmiş durumda; 2.5 Üst için ${odds25.toFixed(
          2
        )} oranı açık ve hedef bantta.`
      : match.oddsOver25Estimated
      ? `${livePrefix}Piyasa gol hattı ve hücum temposuna göre 2.5 Üst ~${odds25.toFixed(
          2
        )} seviyesinde fiyatlanıyor; 1.5 Üst için güçlü gol desteği ve hedef bantta 2.5 Üst adayı olarak listelendi.`
      : `${livePrefix}Büro 2.5 Üst için doğrudan ${odds25.toFixed(
          2
        )} oran açmış. Bu fiyatlama maçta 1.5 Üst'ün piyasa tarafından banko beklendiğini ve oyunun tempolu/açık geçeceğini gösterir; otomatik elenmeden doğrudan 2.5 Üst adayı ve güvenli 1.5 Üst sinyali olarak listelendi.`;
  } else if (preferTeamGoal && teamGoalSignal && teamGoalMarket && !teamGoalSquadBlocked && (teamGoalOdds === null || teamGoalOdds <= maxPlayableOdds)) {
    recommendedMarket = teamGoalMarket;
    recommendedOdds = teamGoalOdds;
    strategyBucket = 'TEAM_GOAL';
    rationale = `${livePrefix}${teamGoalTeam} geride olduğu için baskı kuruyor; taraf golü öne çıktı. ${
      squadWarningNote ?? 'Kadroda kırmızı kart veya kritik hücum eksiği görünmüyor.'
    }`;
  } else if (over15InBand && odds15 !== null && (!match.isLive || minInfo.baseMin < 84)) {
    recommendedMarket = twoSidedActive ? '1.5 Üst (Aktif Maç)' : '1.5 Üst';
    recommendedOdds = odds15;
    strategyBucket = 'OVER_15_SAFE';
    rationale = twoSidedActive
      ? `${livePrefix}1.5 Üst oranı (${odds15.toFixed(
          2
        )}) hedef piramit bandında ve iki taraflı aktif gol profili bu seçimi destekliyor.`
      : `${livePrefix}1.5 Üst oranı (${odds15.toFixed(
          2
        )}) hedef ${rules.targetOdds.toFixed(2)} piramit bandı içinde, minimum riskli 2 gol eşiği sunuyor.`;
  } else if (teamGoalSignal && teamGoalMarket && !teamGoalSquadBlocked && (teamGoalInBand || (!twoSidedActive && (teamGoalOdds === null || teamGoalOdds <= maxPlayableOdds)))) {
    recommendedMarket = teamGoalMarket;
    recommendedOdds = teamGoalOdds;
    strategyBucket = 'TEAM_GOAL';
    rationale = `${livePrefix}${teamGoalTeam} baskılı oynadığı için taraf golü öne çıktı. ${
      squadWarningNote ?? 'Kadroda kırmızı kart veya kritik hücum eksiği görünmüyor.'
    }`;
  } else if (bttsInBand && rules.prioritizeTwoSidedActive && oddsBtts !== null && (!match.isLive || minInfo.baseMin < 82)) {
    recommendedMarket = 'KG Var (İki Taraflı)';
    recommendedOdds = oddsBtts;
    strategyBucket = 'TWO_SIDED_ACTIVE';
    rationale = `${livePrefix}KG Var oranı (${oddsBtts.toFixed(
      2
    )}) doğrudan hedef bantta. Skor henüz karşılıklı tamamlanmadığı için seçenek açık.`;
  } else if (over15BankoSignal && odds25 !== null && (!match.isLive || minInfo.baseMin < 82)) {
    recommendedMarket = match.settledOver15 ? '2.5 Üst (Canlı)' : '2.5 Üst / Banko 1.5';
    recommendedOdds = odds25;
    strategyBucket = rules.includeOver25InBand ? 'OVER_25_DIRECT' : 'OUTSIDE_BAND';
    rationale = `${livePrefix}2.5 Üst oranı (${odds25.toFixed(
      2
    )}) piyasanın yüksek skorlu maç beklediğini kanıtlıyor.`;
  } else if (
    twoSidedActive &&
    rules.prioritizeTwoSidedActive &&
    !teamGoalSquadBlocked &&
    (!match.isLive || minInfo.baseMin < 82) &&
    twoSidedCandidates.some((c) => c.val <= maxPlayableOdds)
  ) {
    const playableTwoSided = twoSidedCandidates
      .filter((c) => c.val <= maxPlayableOdds)
      .sort((a, b) => Math.abs(a.val - rules.targetOdds) - Math.abs(b.val - rules.targetOdds));
    recommendedMarket = `${playableTwoSided[0].label} (Aktif)`;
    recommendedOdds = playableTwoSided[0].val;
    strategyBucket = 'TWO_SIDED_ACTIVE';
    rationale = `${livePrefix}İki taraflı hücum aktifliği yüksek (${
      bttsRatePct ? `%${bttsRatePct} KG eğilimi` : 'tempolu profil'
    }).`;
  } else if (cornerSignal && rules.includeCornerPressure && (!match.isLive || minInfo.baseMin < 82)) {
    const targetCorner = liveCornerTarget ?? totalCorners + (liveMinNum >= 75 ? 0.5 : 1.5);
    recommendedMarket = match.isLive
      ? `${targetCorner} Korner Üst (Baskı)`
      : `${liveCornerTarget ? `${liveCornerTarget} ` : ''}Korner Üst (Tek Taraflı Baskı)`;
    recommendedOdds =
      liveCornerOdds ?? match.oddsCornerOver ?? odds15 ?? odds25 ?? match.liveNextOdds ?? null;
    strategyBucket = 'CORNER_PRESSURE';
    rationale = `${livePrefix}${squadWarningNote ? `${squadWarningNote}. ` : ''}${
      cornerProfileNote ?? 'Tek taraflı kapanan savunmaya karşı yoğun korner baskısı'
    }. Gol kilidi zor açılsa da bloklanan şutlar ve kenar ortalarıyla korner üretimi yükselir.`;
  } else {
    const candidates = [
      { label: '1.5 Üst', val: odds15 },
      { label: '2.5 Üst', val: odds25 },
      ...(match.isLive && match.liveNextLine
        ? [{ label: `${match.liveNextLine} Üst`, val: match.liveNextOdds ?? null }]
        : []),
      { label: 'KG Var', val: oddsBtts },
    ].filter((c): c is { label: string; val: number } => c.val !== null);

    const bestFallback = [...candidates].sort(
      (a, b) => Math.abs(a.val - rules.targetOdds) - Math.abs(b.val - rules.targetOdds)
    )[0];

    if (match.isLive && (minInfo.baseMin >= 82 || !bestFallback || bestFallback.val > maxPlayableOdds)) {
      recommendedMarket = 'Temkinli Ol · Bahis Alınmaz';
      recommendedOdds = null;
      strategyBucket = 'OUTSIDE_BAND';
      rationale = `${livePrefix}${
        bestFallback
          ? `En yakın açık hat (${bestFallback.label} @ ${bestFallback.val.toFixed(
              2
            )}) kalan süre/skor riskine göre fazla yüksek oran taşıyor — temkinli ol, bahis önerilmez.`
          : 'Kalan sürede güvenli oran/tempo oluşmadığı için bahis önerilmez.'
      }`;
    } else if (bestFallback) {
      recommendedMarket = bestFallback.label;
      recommendedOdds = bestFallback.val;
      strategyBucket = 'OUTSIDE_BAND';
      rationale = `${livePrefix}${squadWarningNote ? `${squadWarningNote} · ` : ''}Seçili oran bandı (${rules.minOdds.toFixed(
        2
      )}–${rules.maxOdds.toFixed(2)}) dışında kalıyor.`;
    } else {
      recommendedMarket = 'Açık Oran Yok';
      recommendedOdds = null;
      strategyBucket = 'OUTSIDE_BAND';
      rationale = `${livePrefix}${squadWarningNote ? `${squadWarningNote} · ` : ''}Seçili oran bandı (${rules.minOdds.toFixed(
        2
      )}–${rules.maxOdds.toFixed(2)}) dışında kalıyor.`;
    }
  }

  const inTargetBand =
    strategyBucket === 'OVER_25_DIRECT' ||
    strategyBucket === 'OVER_15_SAFE' ||
    (strategyBucket === 'TEAM_GOAL' && inBand(teamGoalOdds, rules)) ||
    (strategyBucket === 'CORNER_PRESSURE' && inBand(liveCornerOdds, rules)) ||
    (strategyBucket === 'TWO_SIDED_ACTIVE' &&
      (over15InBand || over25InBand || bttsInBand || liveNextInBand));

  const impliedProbPct =
    recommendedOdds && recommendedOdds > 1 ? Math.round((1 / recommendedOdds) * 1000) / 10 : null;
  const bandDelta =
    recommendedOdds === null ? 99 : Math.abs(recommendedOdds - rules.targetOdds);

  return {
    ...match,
    recommendedMarket,
    recommendedOdds,
    impliedProbPct,
    over15BankoSignal,
    twoSidedActive,
    teamGoalSignal,
    teamGoalTeam,
    teamGoalMarket,
    teamGoalOdds,
    teamGoalSquadBlocked,
    squadWarningNote,
    cornerSignal,
    cornerProfileNote,
    liveCornerTarget,
    liveCornerOdds,
    liveCornerOddsEstimated,
    liveCornerAltTarget,
    liveCornerAltOdds,
    liveCornerPressingSide,
    inTargetBand,
    strategyBucket,
    combinedGoalAvg,
    bandDelta,
    rationale,
  };
}

export function analyzeMatches(
  matches: MatchItem[],
  rules: ScanRules,
  searchQuery = ''
): AnalyzedMatch[] {
  const analyzed = matches.map((m) => analyzeMatch(m, rules));
  const q = searchQuery.trim().toLocaleLowerCase('tr-TR');

  return analyzed
    .filter((m) => {
      if (
        q &&
        !`${m.homeTeam} ${m.awayTeam} ${m.league} ${m.tempoNote}`
          .toLocaleLowerCase('tr-TR')
          .includes(q)
      ) {
        return false;
      }
      if (rules.marketFilter === 'OVER_25') {
        return (
          m.strategyBucket === 'OVER_25_DIRECT' ||
          inBand(m.oddsOver25, rules) ||
          m.over15BankoSignal
        );
      }
      if (rules.marketFilter === 'OVER_15') {
        return (
          m.strategyBucket === 'OVER_15_SAFE' ||
          inBand(m.oddsOver15, rules) ||
          m.over15BankoSignal
        );
      }
      if (rules.marketFilter === 'TWO_SIDED') return m.twoSidedActive;
      if (rules.marketFilter === 'TEAM_GOAL') return m.teamGoalSignal;
      if (rules.marketFilter === 'CORNER_PRESSURE') return m.cornerSignal;
      if (q) return true;
      return (
        m.inTargetBand ||
        m.over15BankoSignal ||
        (rules.prioritizeTwoSidedActive && m.twoSidedActive) ||
        m.teamGoalSignal ||
        (rules.includeCornerPressure && m.cornerSignal)
      );
    })
    .sort((a, b) => {
      if (a.inTargetBand !== b.inTargetBand) return a.inTargetBand ? -1 : 1;
      if (a.over15BankoSignal !== b.over15BankoSignal) return a.over15BankoSignal ? -1 : 1;
      if (a.twoSidedActive !== b.twoSidedActive) return a.twoSidedActive ? -1 : 1;
      if (a.cornerSignal !== b.cornerSignal) return a.cornerSignal ? -1 : 1;
      return a.bandDelta - b.bandDelta;
    });
}

export function calculatePyramid(
  startBankroll: number,
  odds: number,
  stepsCount: number,
  takeProfitPct = 0
): PyramidStep[] {
  const initial = Math.max(10, startBankroll || 1000);
  const stepOdds = Math.max(1.01, odds || 1.3);
  const count = Math.min(20, Math.max(1, Math.floor(stepsCount || 10)));
  const lockPct = Math.min(50, Math.max(0, takeProfitPct || 0));

  const steps: PyramidStep[] = [];
  let stake = initial;
  let totalWithdrawn = 0;

  for (let i = 1; i <= count; i++) {
    const grossReturn = round2(stake * stepOdds);
    const withdrawnProfit = round2((grossReturn - stake) * (lockPct / 100));
    totalWithdrawn = round2(totalWithdrawn + withdrawnProfit);
    const nextStake = round2(grossReturn - withdrawnProfit);
    const netProfitCumulative = round2(nextStake + totalWithdrawn - initial);
    const roiPct = round2((netProfitCumulative / initial) * 100);

    steps.push({
      step: i,
      startStake: round2(stake),
      odds: round2(stepOdds),
      grossReturn,
      withdrawnProfit,
      nextStake,
      netProfitCumulative,
      roiPct,
    });
    stake = nextStake;
  }

  return steps;
}

const POSITION_TR_MAP: Record<string, string> = {
  G: 'Kaleci',
  GK: 'Kaleci',
  GOALKEEPER: 'Kaleci',
  SW: 'Stoper',
  SWEEPER: 'Stoper',
  CD: 'Stoper',
  CB: 'Stoper',
  'CENTER DEFENDER': 'Stoper',
  'CD-L': 'Sol Stoper',
  LCB: 'Sol Stoper',
  'CENTER LEFT DEFENDER': 'Sol Stoper',
  'CD-R': 'Sağ Stoper',
  RCB: 'Sağ Stoper',
  'CENTER RIGHT DEFENDER': 'Sağ Stoper',
  LB: 'Sol Bek',
  LWB: 'Sol Kanat Bek',
  'LEFT BACK': 'Sol Bek',
  'LEFT WING BACK': 'Sol Kanat Bek',
  RB: 'Sağ Bek',
  RWB: 'Sağ Kanat Bek',
  'RIGHT BACK': 'Sağ Bek',
  'RIGHT WING BACK': 'Sağ Kanat Bek',
  D: 'Defans',
  DF: 'Defans',
  DEFENDER: 'Defans',
  DM: 'Ön Libero',
  'DM-L': 'Ön Libero',
  'DM-R': 'Ön Libero',
  CDM: 'Ön Libero',
  'DEFENSIVE MIDFIELDER': 'Ön Libero',
  CM: 'Orta Saha',
  'CM-L': 'Sol Orta Saha',
  'CM-R': 'Sağ Orta Saha',
  LCM: 'Sol Orta Saha',
  RCM: 'Sağ Orta Saha',
  'CENTER MIDFIELDER': 'Orta Saha',
  'CENTER LEFT MIDFIELDER': 'Sol Orta Saha',
  'CENTER RIGHT MIDFIELDER': 'Sağ Orta Saha',
  LM: 'Sol Orta',
  'LEFT MIDFIELDER': 'Sol Orta',
  RM: 'Sağ Orta',
  'RIGHT MIDFIELDER': 'Sağ Orta',
  AM: 'Ofansif Orta Saha',
  CAM: 'Ofansif Orta Saha',
  'ATTACKING MIDFIELDER': 'Ofansif Orta Saha',
  'AM-L': 'Sol Ofansif Orta',
  LAM: 'Sol Ofansif Orta',
  'ATTACKING MIDFIELDER LEFT': 'Sol Ofansif Orta',
  'AM-R': 'Sağ Ofansif Orta',
  RAM: 'Sağ Ofansif Orta',
  'ATTACKING MIDFIELDER RIGHT': 'Sağ Ofansif Orta',
  M: 'Orta Saha',
  MF: 'Orta Saha',
  MIDFIELDER: 'Orta Saha',
  LW: 'Sol Kanat',
  LF: 'Sol Kanat',
  'LEFT WINGER': 'Sol Kanat',
  'LEFT FORWARD': 'Sol Kanat',
  RW: 'Sağ Kanat',
  RF: 'Sağ Kanat',
  'RIGHT WINGER': 'Sağ Kanat',
  'RIGHT FORWARD': 'Sağ Kanat',
  W: 'Kanat',
  WINGER: 'Kanat',
  CF: 'Santrafor',
  'CF-L': 'Santrafor',
  'CF-R': 'Santrafor',
  ST: 'Santrafor',
  STRIKER: 'Santrafor',
  'CENTER FORWARD': 'Santrafor',
  'CENTER LEFT FORWARD': 'Santrafor',
  'CENTER RIGHT FORWARD': 'Santrafor',
  F: 'Forvet',
  FW: 'Forvet',
  FORWARD: 'Forvet',
  SUB: 'Yedek',
  SUBSTITUTE: 'Yedek',
  BENCH: 'Yedek',
};

export function translatePosition(pos: string, starter?: boolean): string {
  const raw = (pos || '').trim();
  if (!raw || raw === '-') return starter === false ? 'Yedek' : '-';
  const up = raw.toUpperCase();
  if (POSITION_TR_MAP[up]) return POSITION_TR_MAP[up];
  if (/GOALKEEPER|^GK$|^G$/i.test(raw)) return 'Kaleci';
  if (/CENTER.*LEFT.*DEF/i.test(raw)) return 'Sol Stoper';
  if (/CENTER.*RIGHT.*DEF/i.test(raw)) return 'Sağ Stoper';
  if (/LEFT.*BACK/i.test(raw)) return 'Sol Bek';
  if (/RIGHT.*BACK/i.test(raw)) return 'Sağ Bek';
  if (/DEFENSIVE.*MID/i.test(raw)) return 'Ön Libero';
  if (/ATTACKING.*MID.*LEFT/i.test(raw)) return 'Sol Ofansif Orta';
  if (/ATTACKING.*MID.*RIGHT/i.test(raw)) return 'Sağ Ofansif Orta';
  if (/ATTACKING.*MID/i.test(raw)) return 'Ofansif Orta Saha';
  if (/LEFT.*MID/i.test(raw)) return 'Sol Orta';
  if (/RIGHT.*MID/i.test(raw)) return 'Sağ Orta';
  if (/LEFT.*(WING|FORW)/i.test(raw)) return 'Sol Kanat';
  if (/RIGHT.*(WING|FORW)/i.test(raw)) return 'Sağ Kanat';
  if (/MIDFIELDER/i.test(raw)) return 'Orta Saha';
  if (/DEFENDER/i.test(raw)) return 'Defans';
  if (/FORWARD|STRIKER/i.test(raw)) return 'Forvet';
  if (/SUB/i.test(raw)) return 'Yedek';
  return raw;
}
