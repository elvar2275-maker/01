export type StrategyBucket =
  | 'OVER_25_DIRECT'
  | 'OVER_15_SAFE'
  | 'TWO_SIDED_ACTIVE'
  | 'TEAM_GOAL'
  | 'CORNER_PRESSURE'
  | 'OUTSIDE_BAND';

export type MarketFilter =
  | 'ALL'
  | 'OVER_25'
  | 'OVER_15'
  | 'TWO_SIDED'
  | 'TEAM_GOAL'
  | 'CORNER_PRESSURE';

export type TabId = 'scanner' | 'golden' | 'live' | 'history' | 'paste' | 'pyramid' | 'logic';
export type ThemeMode = 'light' | 'dark';

export type AnalysisHistoryStatus = 'pending' | 'won' | 'lost' | 'unknown';

export interface AnalysisHistoryEntry {
  id: string;
  dedupKey: string;
  mode: 'live' | 'prematch';
  sourceTag?: 'scanner' | 'golden' | 'live' | 'paste';
  espnEventId?: string;
  espnLeagueSlug?: string;
  league: string;
  matchDate: string;
  kickoff: string;
  homeTeam: string;
  awayTeam: string;
  loggedAt: string;
  loggedMinute?: string;
  scoreAtLog?: string;
  liveXgAtLog?: string;
  recommendedMarket: string;
  recommendedOdds: number | null;
  strategyBucket?: StrategyBucket;
  rationale: string;
  status: AnalysisHistoryStatus;
  finalScore?: string;
  finalCorners?: string;
  settledAt?: string;
  settlementNote?: string;
  manualOverride?: boolean;
}

export interface TeamSquadSnap {
  teamName: string;
  startersReady: number;
  attackingStarters: string[];
  absentKeyPlayers: string[];
  benchKeyPlayers: string[];
  redCards: number;
  status: 'tam' | 'eksik' | 'kirmizi_kart' | 'bilinmiyor';
  note: string;
}

export interface SquadReport {
  eventId?: string;
  leagueSlug?: string;
  home: TeamSquadSnap;
  away: TeamSquadSnap;
  webInjuryNote?: string;
  checkedAt: string;
}

export interface MatchItem {
  id: string;
  league: string;
  date: string;
  kickoff: string;
  homeTeam: string;
  awayTeam: string;
  oddsOver15: number | null;
  oddsOver25: number | null;
  oddsBttsYes: number | null;
  oddsOver15Estimated?: boolean;
  oddsOver25Estimated?: boolean;
  avgGoalsHome: number | null;
  avgGoalsAway: number | null;
  bttsRatePct: number | null;
  tempoNote: string;
  isManual?: boolean;
  isLive?: boolean;
  liveMinute?: string;
  liveScore?: string;
  liveNextLine?: number | null;
  liveNextOdds?: number | null;
  settledOver15?: boolean;
  settledOver25?: boolean;
  settledBtts?: boolean;
  homePossession?: number | null;
  awayPossession?: number | null;
  homeShots?: number | null;
  awayShots?: number | null;
  homeCorners?: number | null;
  awayCorners?: number | null;
  homeRedCards?: number;
  awayRedCards?: number;
  homeYellowCards?: number;
  awayYellowCards?: number;
  redCardNotes?: string[];
  oddsCornerLine?: number | null;
  oddsCornerOver?: number | null;
  favoriteOdds?: number | null;
  espnEventId?: string;
  espnLeagueSlug?: string;
  iddaaEventId?: number;
  oddsSourceLabel?: string;
  sourceUrl?: string;
  sourceTitle?: string;
  squadReport?: SquadReport;
  liveHomeXg?: number | null;
  liveAwayXg?: number | null;
  recent15HomeXg?: number | null;
  recent15AwayXg?: number | null;
  homePreMatchOdds?: number | null;
  drawPreMatchOdds?: number | null;
  awayPreMatchOdds?: number | null;
  liveHomeOdds?: number | null;
  liveDrawOdds?: number | null;
  liveAwayOdds?: number | null;
  homeFavorite?: boolean;
  xgDivergenceNote?: string | null;
  latestTacticalSub?: SubstitutionRecord | null;
  liveOddsAnomaly?: {
    badge: string;
    severity: 'critical' | 'warning' | 'info';
    message: string;
    isRedCardLag?: boolean;
    eventTrigger?: string;
  } | null;
}

export interface AnalyzedMatch extends MatchItem {
  recommendedMarket: string;
  recommendedOdds: number | null;
  impliedProbPct: number | null;
  over15BankoSignal: boolean;
  twoSidedActive: boolean;
  teamGoalSignal: boolean;
  teamGoalTeam: string | null;
  teamGoalMarket: string | null;
  teamGoalOdds: number | null;
  teamGoalSquadBlocked: boolean;
  squadWarningNote: string | null;
  cornerSignal: boolean;
  cornerProfileNote: string | null;
  liveCornerTarget: number | null;
  liveCornerOdds: number | null;
  liveCornerOddsEstimated: boolean;
  liveCornerAltTarget: number | null;
  liveCornerAltOdds: number | null;
  liveCornerPressingSide: string | null;
  inTargetBand: boolean;
  strategyBucket: StrategyBucket;
  combinedGoalAvg: number | null;
  bandDelta: number;
  rationale: string;
}

export interface ScanRules {
  minOdds: number;
  maxOdds: number;
  targetOdds: number;
  includeOver25InBand: boolean;
  prioritizeTwoSidedActive: boolean;
  includeCornerPressure: boolean;
  marketFilter: MarketFilter;
}

export interface WebSource {
  uri: string;
  title: string;
}

export interface MatchDetailStat {
  label: string;
  homeValue: string;
  awayValue: string;
  homeNum: number;
  awayNum: number;
}

export interface MatchDetailEvent {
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
}

export interface SubstitutionRecord {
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
}

export interface ShotMapPoint {
  id: string;
  clock: string;
  teamSide: 'home' | 'away';
  teamName: string;
  player: string;
  outcome: 'goal' | 'saved' | 'missed' | 'blocked' | 'post';
  zone: 'six_yard' | 'box_center' | 'box_left' | 'box_right' | 'outside_box' | 'penalty';
  zoneLabel: string;
  xg: number;
  x: number; // 0..100 pitch length (Home attacks toward x=100, Away attacks toward x=0)
  y: number; // 0..100 pitch width
  description: string;
}

export interface TeamShotSummary {
  totalShots: number;
  shotsOnTarget: number;
  insideBoxShots: number;
  outsideBoxShots: number;
  bigChances: number;
  liveXg: number;
}

export interface XgTimelinePoint {
  minute: number;
  homeCumXg: number;
  awayCumXg: number;
  eventLabel?: string;
}

export interface ShotMapAnalysis {
  shots: ShotMapPoint[];
  home: TeamShotSummary;
  away: TeamShotSummary;
  qualityWarning: string | null;
  xgTimeline?: XgTimelinePoint[];
  recent15HomeXg?: number;
  recent15AwayXg?: number;
  xgDivergenceAlert?: string | null;
  source: 'commentary' | 'boxscore';
}

export interface MomentumInterval {
  label: string; // e.g. "1-5", "6-10"
  minuteStart: number;
  minuteEnd: number;
  homeScore: number; // raw positive pressure
  awayScore: number; // raw positive pressure
  netPressure: number; // -100 (away) to +100 (home)
}

export interface AttackMomentumAnalysis {
  intervals: MomentumInterval[];
  dominantSide: 'home' | 'away' | 'balanced';
  recentHomePct: number;
  recentAwayPct: number;
  summaryText: string;
  source: 'commentary' | 'stats';
}

export interface SeasonPlayerStat {
  name: string;
  jersey: string;
  position: string;
  appearances: number;
  goals: number;
  assists: number;
  goalContrib: number;
  shots: number;
  shotsOnTarget: number;
  yellowCards: number;
  redCards: number;
  saves: number;
  teamGoalSharePct: number;
  squadStatus: 'İlk 11' | 'Yedek' | 'Sakat / Cezalı' | 'Kadrodışı' | 'Kadroda';
}

export interface MatchDetailPlayer {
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
}

export interface TeamXgProfile {
  teamName: string;
  matchXg: number | null;
  matchXga: number | null;
  recentAvgXg: number | null;
  recentAvgXga: number | null;
  recentAvgGoalsFor: number | null;
  recentAvgGoalsAgainst: number | null;
  xgDiff: number | null;
  recentForm: string;
  explosionSignal: boolean;
  signalLabel: string;
}

export interface TeamVenueSplit {
  teamName: string;
  sampleSizeHome: number;
  sampleSizeAway: number;
  homeAvgScored: number | null;
  homeAvgConceded: number | null;
  homeAvgShots: number | null;
  homeAvgXg: number | null;
  awayAvgScored: number | null;
  awayAvgConceded: number | null;
  awayAvgShots: number | null;
  awayAvgXg: number | null;
  homeOver25Pct: number | null;
  awayOver25Pct: number | null;
  homeBttsPct: number | null;
  awayBttsPct: number | null;
}

export interface GoalMinuteBucket {
  key: '0-15' | '16-45' | '45+' | '46-75' | '76-90+';
  title: string;
  scoredCount: number;
  scoredPct: number;
  concededCount: number;
  concededPct: number;
}

export interface TeamMinuteDistribution {
  teamName: string;
  matchesAnalyzed: number;
  totalScored: number;
  totalConceded: number;
  buckets: GoalMinuteBucket[];
  earlyGoalPct: number;
  stoppageTimeCount: number;
  lateGoalPct: number;
}

export interface TeamStyleMetrics {
  teamName: string;
  ppda: number | null;
  ppdaLabel: string;
  avgCornersFor: number | null;
  avgCornersAgainst: number | null;
  avgYellowCards: number | null;
  totalRedCardsRecent: number;
  avgFouls: number | null;
  avgPossessionPct: number | null;
  avgShots: number | null;
  avgShotsOnTarget: number | null;
}

export interface AdvancedMatchAnalytics {
  sampleMatchesCount: number;
  xg: {
    home: TeamXgProfile;
    away: TeamXgProfile;
  };
  venueSplits: {
    home: TeamVenueSplit;
    away: TeamVenueSplit;
  };
  minuteDistribution: {
    home: TeamMinuteDistribution;
    away: TeamMinuteDistribution;
  };
  styleMetrics: {
    home: TeamStyleMetrics;
    away: TeamStyleMetrics;
  };
}

export interface DroppingOddItem {
  market: string;
  selection: string;
  openOdds: number | null;
  currentOdds: number | null;
  impliedOpenPct?: number | null;
  impliedCurrentPct?: number | null;
  changePct: number | null;
  direction: 'drop' | 'rise' | 'stable';
  signalLabel: string;
  movementTimeLabel?: string | null;
  isSharpMove?: boolean;
  sharpProvider?: string | null;
}

export interface DroppingOddsAnalysis {
  providerName: string;
  hasMovement: boolean;
  sharpMarketBadge?: string | null;
  providerComparisons?: Array<{
    provider: string;
    isSharp: boolean;
    homeOdd: number | null;
    drawOdd: number | null;
    awayOdd: number | null;
    ouLine: number | null;
    overOdd: number | null;
  }>;
  items: DroppingOddItem[];
  summaryNote: string;
}

export interface HistoricalMatchedGame {
  date: string;
  leagueCode: string;
  homeTeam: string;
  awayTeam: string;
  score: string;
  result: 'H' | 'D' | 'A';
  openHome: number | null;
  openDraw: number | null;
  openAway: number | null;
}

export interface OddsArchiveMatchResult {
  archiveSource: string;
  seasonsCovered: string[];
  matchedCount: number;
  targetOpenHome: number | null;
  targetOpenDraw: number | null;
  targetOpenAway: number | null;
  tolerancePct: number;
  homeWinPct: number;
  drawPct: number;
  awayWinPct: number;
  over15Pct: number;
  over25Pct: number;
  bttsPct: number;
  sampleMatches: HistoricalMatchedGame[];
  note: string;
}

export interface ValueBetOption {
  market: string;
  modelProbPct: number;
  marketImpliedPct?: number | null;
  bookmakerOdds: number | null;
  oddsSource: 'Büro' | 'Tahmini';
  valueMultiplier: number | null;
  edgePct: number | null;
  evPct?: number | null;
  isValue: boolean;
  isSettled?: boolean;
  fairOdds: number;
  rationale: string;
  riskTier?: 'ideal' | 'moderate' | 'high_risk';
  warningNote?: string | null;
}

export interface ValueBetAnalysis {
  bestPick: ValueBetOption | null;
  options: ValueBetOption[];
  methodologyNote: string;
  isLiveAdjusted?: boolean;
  liveContextLabel?: string;
}

export interface GoldenSignal {
  id: string;
  title: string;
  badge: 'AVANTAJLI' | 'ALTIN FIRSAT' | 'DİKKAT';
  category: 'Value' | 'PPDA' | 'xG' | 'Oran' | 'Kadro' | 'Dakika' | 'Arşiv' | 'Özel';
  plainSummary: string;
  bettingTip: string;
  targetTab: 'stats' | 'lineups' | 'players' | 'analytics' | 'valueContext';
}

export interface HtFtOutcomeItem {
  code: string;
  label: string;
  probPct: number;
  fairOdds: number;
  rationale: string;
}

export interface CornerPredictionSummary {
  expectedTotal: number;
  expectedHome: number;
  expectedAway: number;
  recommendedPick: string;
  recommendedProbPct: number;
  fairOdds: number;
  cornerDominantSide: string;
  lines: Array<{ label: string; probPct: number; fairOdds: number }>;
  rationale: string;
}

export interface YellowCardPredictionSummary {
  expectedTotal: number;
  expectedHome: number;
  expectedAway: number;
  recommendedPick: string;
  recommendedProbPct: number;
  fairOdds: number;
  refereeInfluenceNote: string;
  lines: Array<{ label: string; probPct: number; fairOdds: number }>;
  rationale: string;
}

export interface RedCardPredictionSummary {
  probPct: number;
  fairOdds: number;
  riskLevel: 'Düşük' | 'Orta' | 'Yüksek' | 'Kritik';
  recommendedPick: string;
  recentRedSum: number;
  refereeRedAvg: number | null;
  rationale: string;
}

export interface SpecificPrematchPredictions {
  htFt: {
    topPicks: HtFtOutcomeItem[];
    htOver05Pct: number;
    htOver05FairOdds: number;
    htDrawPct: number;
    htHomeSharePct: number;
    htAwaySharePct: number;
    archiveSampleCount: number;
    summaryNote: string;
  };
  corners: CornerPredictionSummary;
  yellowCards: YellowCardPredictionSummary;
  redCard: RedCardPredictionSummary;
  dataSourcesNote: string;
}

export interface PrematchGoldenItem {
  match: MatchItem;
  signals: GoldenSignal[];
  bestValuePick: ValueBetOption | null;
  xgHome: number | null;
  xgAway: number | null;
  ppdaHome: number | null;
  ppdaAway: number | null;
  specificPredictions?: SpecificPrematchPredictions;
}

export interface PlayerImpactItem {
  name: string;
  position: string;
  goals: number;
  assists: number;
  goalInvolvementPct: number;
  status: 'Sahada' | 'Yedek' | 'Sakat / Cezalı' | 'Kadrodışı';
  reason?: string;
}

export interface TeamSquadImpact {
  teamName: string;
  totalTeamGoalContributions: number;
  missingImpactPct: number;
  baselineXg?: number | null;
  adjustedXgAfterAbsences?: number | null;
  xgDropDelta?: number | null;
  xgDropNarrative?: string;
  missingPlayers: PlayerImpactItem[];
  topContributors: PlayerImpactItem[];
  impactSummary: string;
}

export interface TeamFatigueInfo {
  teamName: string;
  lastMatchDate: string | null;
  lastMatchLabel: string | null;
  restDays: number | null;
  playedEuropeanMidweek: boolean;
  consecutiveAwayCount: number;
  travelNote: string;
  rotationRisk: 'Yüksek' | 'Orta' | 'Düşük' | 'Bilinmiyor';
  fatigueScore: number;
  fatigueSummary: string;
}

export interface TeamMotivationInfo {
  teamName: string;
  rank: number | null;
  totalTeams: number | null;
  points: number | null;
  goalDiff: number | null;
  zoneLabel: string;
  motivationLevel: 'Kritik' | 'Yüksek' | 'Orta' | 'Düşük';
  note: string;
}

export interface RefereeProfile {
  name: string | null;
  matchesSampled: number;
  avgYellowCards: number | null;
  avgRedCards: number | null;
  avgPenalties: number | null;
  styleNote: string;
  source: 'Arşiv + Web' | 'ESPN' | 'Web Araması' | 'Bilinmiyor';
}

export interface WeatherInfo {
  city: string | null;
  stadium: string | null;
  temperatureC: number | null;
  windKmh: number | null;
  rainMm: number | null;
  conditionLabel: string;
  tempoImpactNote: string;
  isAdverse: boolean;
}

export interface ContextualSquadAnalysis {
  squadImpact: {
    home: TeamSquadImpact;
    away: TeamSquadImpact;
  };
  fatigue: {
    home: TeamFatigueInfo;
    away: TeamFatigueInfo;
  };
  motivation: {
    home: TeamMotivationInfo;
    away: TeamMotivationInfo;
  };
  referee: RefereeProfile;
  weather?: WeatherInfo;
}

export interface OddsValueContextAnalysis {
  droppingOdds: DroppingOddsAnalysis;
  oddsArchive: OddsArchiveMatchResult;
  valueBet: ValueBetAnalysis;
  contextFilters: ContextualSquadAnalysis;
  goldenSignals: GoldenSignal[];
  specificPredictions?: SpecificPrematchPredictions;
  signalMode?: 'live' | 'prematch' | 'finished';
  liveSummaryLabel?: string;
  liveOddsAnomaly?: {
    badge: string;
    severity: 'critical' | 'warning' | 'info';
    message: string;
    isRedCardLag?: boolean;
    eventTrigger?: string;
  } | null;
}

export interface MatchDetails {
  stats: MatchDetailStat[];
  events: MatchDetailEvent[];
  substitutions: SubstitutionRecord[];
  homeFormation: string;
  awayFormation: string;
  homePlayers: MatchDetailPlayer[];
  awayPlayers: MatchDetailPlayer[];
  seasonHomePlayers?: SeasonPlayerStat[];
  seasonAwayPlayers?: SeasonPlayerStat[];
  shotMap?: ShotMapAnalysis;
  attackMomentum?: AttackMomentumAnalysis;
  tldrSummary?: string[];
  squadReport?: SquadReport;
  advancedAnalytics?: AdvancedMatchAnalytics;
  oddsValueContext?: OddsValueContextAnalysis;
  fetchedAt: string;
}

export interface PyramidStep {
  step: number;
  startStake: number;
  odds: number;
  grossReturn: number;
  withdrawnProfit: number;
  nextStake: number;
  netProfitCumulative: number;
  roiPct: number;
}
