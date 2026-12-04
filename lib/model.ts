// Token launch radar model: one snapshot in, one ranked board out.
//
// The board always carries every watchlist slug (the floor) and adds early
// pre-token protocols below that floor. Protocols that already record a
// token are never ranked here; they surface separately as live rows carrying
// the market's own numbers.
//
// Value comes only from snapshot figures:
//   starting point = tvl_usd * base_multiple
//   weekly drift   = 1 + growth_weight * tanh(change_7d / 100)  (missing change: 0)
//   track record   = maturity_floor + clamp(age, 0, maturity_days) / maturity_days * maturity_range
//   chain reach    = 1 + chain_weight * log2(clamp(chains, 1, chain_cap))
//   implied value  = max(1, round(starting point * weekly drift * track record * chain reach))
//
// tanh keeps the drift bounded and smooth: extreme weeks still separate,
// yet the factor can never turn negative or explode. Category plays no part
// in the value; it groups rows and picks farm wording only.

/** One protocol record exactly as the sealed snapshot carries it. */
export interface SnapshotProtocol {
  slug: string; // unique key inside the snapshot
  name: string; // display name from the index
  category: string | null; // grouping label, absent when unclassified
  chains: string[]; // networks the protocol reports
  tvl_usd: number; // total value locked, whole dollars
  change_7d: number | null; // weekly TVL move in percent
  mcap_usd: number | null; // market cap when a token is recorded
  listed_at: string | null; // first tracked day, YYYY-MM-DD
  gecko_id: string | null; // price-index id when a token is recorded
  symbol: string | null; // ticker when a token is recorded
}

/** The snapshot document the model scores. */
export interface Snapshot {
  as_of: string; // fetch day, YYYY-MM-DD
  source: string; // where the figures came from
  floor_usd: number; // watchlist TVL floor
  protocols: SnapshotProtocol[]; // every tracked protocol
  watchlist: string[]; // slugs the house rule kept
}

/** Scoring constants, mirrored onto the page for its sandbox. */
export interface ModelConstants {
  base_multiple: number; // share of TVL taken as the starting point
  growth_weight: number; // how far the weekly drift may swing
  maturity_floor: number; // track-record factor for a brand-new protocol
  maturity_range: number; // extra track-record factor earned with age
  maturity_days: number; // age at which the track record tops out
  unknown_age_days: number; // stand-in age when no listing day is known
  chain_weight: number; // value of each doubling of chain reach
  chain_cap: number; // most chains the reach factor counts
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25, // a quarter of TVL before adjustments
  growth_weight: 0.8, // drift stays inside 0.2 to 1.8
  maturity_floor: 0.5, // newborn protocols start at half weight
  maturity_range: 0.6, // three more years of history add this much
  maturity_days: 1095, // three years to full maturity
  unknown_age_days: 365, // unknown age counts as one year
  chain_weight: 0.04, // four points per chain doubling
  chain_cap: 16, // reach stops growing at sixteen chains
};

/** Label the dashboard prints beside the formula. */
export const MODEL_VERSION: string = 'radar-3';

/** Early rows carried below the watchlist floor, strongest TVL first. */
export const EARLY_ROWS: number = 160;

/** Live-token rows the dashboard's market view carries. */
export const LIVE_ROWS: number = 24;

/** One farm instruction with its price tag and its duration. */
export interface FarmStep {
  text: string; // what to do
  cost: string; // what it costs
  time: string; // how long it takes
}

/** One ranked row of board.json. */
export interface BoardRow {
  rank: number; // 1 is the board's most valuable protocol
  slug: string; // snapshot key
  name: string; // display name
  category: string | null; // grouping label
  chains: string[]; // reported networks
  tvl_usd: number; // snapshot TVL
  change_7d: number | null; // snapshot weekly move
  mcap_usd: number | null; // recorded market cap, if any
  listed_at: string | null; // first tracked day
  gecko_id: string | null; // price-index id, if any
  symbol: string | null; // ticker, if any
  token_status: 'pre-token'; // board rows always record no token
  age_days: number | null; // days tracked at the snapshot date
  implied_value_usd: number; // the model's value claim
  model: {
    base_multiple: number; // constant used
    growth_pct: number; // weekly move fed to the drift
    growth_multiplier: number; // drift factor, four decimals
    maturity_multiplier: number; // track-record factor, four decimals
    chain_multiplier: number; // reach factor, four decimals
    age_days: number | null; // age fed to the track record
  };
  farm_steps: string[]; // rendered plan, one string per step
}

/** Compact row for data.js; the page rebuilds farm plans itself. */
export interface RadarRow {
  rank: number; // board position
  slug: string; // snapshot key
  name: string; // display name
  category: string | null; // grouping label
  chains: string[]; // reported networks
  tvl_usd: number; // snapshot TVL
  change_7d: number | null; // snapshot weekly move
  mcap_usd: number | null; // recorded market cap, if any
  listed_at: string | null; // first tracked day
  age_days: number | null; // days tracked
  implied_value_usd: number; // model value
  growth_multiplier: number; // drift factor
  maturity_multiplier: number; // track-record factor
  chain_multiplier: number; // reach factor
}

/** A protocol whose token already trades, shown at market value. */
export interface LiveRow {
  slug: string; // snapshot key
  name: string; // display name
  category: string | null; // grouping label
  chains: string[]; // reported networks
  tvl_usd: number; // snapshot TVL
  mcap_usd: number | null; // the market's own valuation
  change_7d: number | null; // snapshot weekly move
}

/** The whole dataset the dashboard renders. */
export interface RadarData {
  as_of: string; // snapshot day
  source: string; // snapshot provenance
  floor_usd: number; // watchlist floor
  model: ModelConstants; // constants behind the rows
  model_version: string; // formula label
  watchlist_size: number; // slugs the house rule kept
  board_size: number; // ranked rows in total
  early_size: number; // ranked rows below the floor
  live_size: number; // live-token rows shown
  rows: RadarRow[]; // ranked board, compact form
  live: LiveRow[]; // market-valued protocols
}

/** Raised when a snapshot is not shaped like one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const MS_PER_DAY = 86_400_000;

// A usable finite number, or the fallback for anything else.
function usableNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fallback;
}

// Milliseconds at UTC midnight for a YYYY-MM-DD day; NaN when unparsable.
function utcMidnight(day: string): number {
  return Date.parse(day + 'T00:00:00Z');
}

/** Whole days from listing to the snapshot day, never negative. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const listedMs = utcMidnight(listedAt);
  const asOfMs = utcMidnight(asOf);
  if (!Number.isFinite(listedMs) || !Number.isFinite(asOfMs)) return null;
  const wholeDays = Math.floor((asOfMs - listedMs) / MS_PER_DAY);
  return wholeDays < 0 ? 0 : wholeDays;
}

// Weekly drift: tanh bends the percent change into a bounded factor.
function weeklyDrift(changePct: number, weight: number): number {
  return 1 + weight * Math.tanh(changePct / 100);
}

// Track record: age earns weight linearly until the maturity horizon.
function trackRecord(age: number | null, model: ModelConstants): number {
  const countedDays = age === null ? model.unknown_age_days : age;
  const clampedDays = Math.min(Math.max(countedDays, 0), model.maturity_days);
  return model.maturity_floor + (clampedDays / model.maturity_days) * model.maturity_range;
}

// Chain reach: each doubling of the network count adds the same step.
function chainReach(chainNames: string[], model: ModelConstants): number {
  const countedChains = Math.min(Math.max(chainNames.length, 1), model.chain_cap);
  return 1 + model.chain_weight * Math.log2(countedChains);
}

/** The implied value of one protocol with the factors behind it. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; chainMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = usableNumber(protocol.change_7d, 0);
  const growthMult = weeklyDrift(growthPct, model.growth_weight);
  const maturityMult = trackRecord(age, model);
  const chainMult = chainReach(protocol.chains, model);
  let rawValue = protocol.tvl_usd * model.base_multiple;
  rawValue = rawValue * growthMult;
  rawValue = rawValue * maturityMult;
  rawValue = rawValue * chainMult;
  const implied = Math.max(1, Math.round(rawValue));
  return {
    implied,
    growthPct,
    growthMult,
    maturityMult,
    chainMult,
    age,
  };
}

// A trailing release marker marks a pool of some other protocol.
const RELEASE_SUFFIX = /\s(?:[Vv]\d+(?:\.\d+)?|\d+\.\d+)$/;

/** True when the record shows no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  const noMarketCap = p.mcap_usd === null;
  const noPriceId = p.gecko_id === null;
  const noTicker = p.symbol === null;
  return noMarketCap && noPriceId && noTicker;
}

/** True when the board may rank the protocol. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category === 'CEX') return false;
  return !RELEASE_SUFFIX.test(p.name);
}

// Code-unit slug order, the board's final tie-breaker everywhere.
function compareSlugs(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// Lookup table from slug to protocol record.
function indexBySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  const index = new Map<string, SnapshotProtocol>();
  for (const protocol of protocols) index.set(protocol.slug, protocol);
  return index;
}

/** Headline counts the dashboard's opening sentence quotes. */
export interface BoardSummary {
  watchlist_size: number; // slugs the house rule kept
  board_size: number; // ranked rows in total
  early_size: number; // ranked rows below the floor
  live_size: number; // live-token rows shown
}

// Gather the board's protocols: the whole watchlist, then the strongest
// rankable protocols below the floor up to the early-row cap.
function collectBoardProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const index = indexBySlug(snapshot.protocols);
  const picked = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const found = index.get(slug);
    if (found !== undefined) picked.set(slug, found);
  }
  const earlyPool: SnapshotProtocol[] = [];
  for (const protocol of snapshot.protocols) {
    if (picked.has(protocol.slug)) continue;
    if (!isRankable(protocol)) continue;
    if (protocol.tvl_usd >= snapshot.floor_usd) continue;
    earlyPool.push(protocol);
  }
  earlyPool.sort((a, b) => b.tvl_usd - a.tvl_usd || compareSlugs(a.slug, b.slug));
  for (const protocol of earlyPool.slice(0, EARLY_ROWS)) {
    picked.set(protocol.slug, protocol);
  }
  return [...picked.values()];
}

// A protocol paired with everything its score produced.
interface ScoredProtocol {
  protocol: SnapshotProtocol;
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  chainMult: number;
  age: number | null;
}

// Score every gathered protocol and order strongest first.
function scoreProtocols(protocols: SnapshotProtocol[], asOf: string, model: ModelConstants): ScoredProtocol[] {
  const scored = protocols.map((protocol) => {
    const parts = impliedValue(protocol, asOf, model);
    return {
      protocol,
      implied: parts.implied,
      growthPct: parts.growthPct,
      growthMult: parts.growthMult,
      maturityMult: parts.maturityMult,
      chainMult: parts.chainMult,
      age: parts.age,
    };
  });
  scored.sort((a, b) => b.implied - a.implied || compareSlugs(a.protocol.slug, b.protocol.slug));
  return scored;
}

// Factors are published to four decimal places.
function trimToFour(value: number): number {
  return Math.round(value * 10000) / 10000;
}

// Turn one scored protocol into its board row at the given rank.
function toBoardRow(scored: ScoredProtocol, rank: number, model: ModelConstants): BoardRow {
  const p = scored.protocol;
  return {
    rank,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    age_days: scored.age,
    implied_value_usd: scored.implied,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: scored.growthPct,
      growth_multiplier: trimToFour(scored.growthMult),
      maturity_multiplier: trimToFour(scored.maturityMult),
      chain_multiplier: trimToFour(scored.chainMult),
      age_days: scored.age,
    },
    farm_steps: farmSteps(p, scored.age).map(stepText),
  };
}

/** The ranked board: watchlist floor plus early rows, ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const scored = scoreProtocols(collectBoardProtocols(snapshot), snapshot.as_of, model);
  return scored.map((entry, position) => toBoardRow(entry, position + 1, model));
}

/** Render one farm step as a single board string with cost and time. */
export function stepText(step: FarmStep): string {
  let line = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (line.length > 600) line = line.slice(0, 596) + '...';
  if (line.length < 20) line = line + " Hold the position and check the protocol's own page.";
  return line;
}

// The network a plan speaks about first, with a neutral stand-in.
function primaryChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? (p.chains[0] as string) : 'its main chain';
}

// Position size by TVL tier, anchored on the watchlist floor. Every tier
// is even so a two-legged basis position splits exactly in half.
const CAPITAL_TIERS: Array<[number, number]> = [
  [1_000_000_000, 250],
  [300_000_000, 200],
  [100_000_000, 150],
  [50_000_000, 100],
  [20_000_000, 80],
  [10_000_000, 60],
];

function capitalFor(p: SnapshotProtocol): number {
  for (const [floor, amount] of CAPITAL_TIERS) {
    if (p.tvl_usd >= floor) return amount;
  }
  return 50;
}

// Networks where one transaction costs about a dollar.
const DOLLAR_FEE_CHAINS = new Set<string>([
  'solana',
  'base',
  'arbitrum',
  'binance',
  'polygon',
  'avalanche',
  'optimism',
  'linea',
  'scroll',
  'zksync era',
  'mantle',
  'blast',
  'tron',
  'sui',
  'aptos',
  'near',
  'starknet',
  'berachain',
  'sonic',
  'unichain',
  'katana',
  'ink',
  'world chain',
  'plasma',
  'monad',
  'hyperliquid l1',
  'stellar',
  'flare',
  'celo',
  'sei',
  'fantom',
  'morph',
  'manta',
  'cronos',
  'kava',
  'klaytn',
  'ronin',
  'taiko',
  'metis',
  'mode',
  'soneium',
  'zircuit',
]);

// One transaction's fee in whole dollars, by network class. Plans quote
// these as estimates, never as prices.
function chainFeeFor(chain: string): number {
  const key = chain.toLowerCase();
  if (key === 'ethereum') return 4;
  if (key === 'bitcoin') return 3;
  if (DOLLAR_FEE_CHAINS.has(key)) return 1;
  return 2;
}

// Younger protocols ask for a longer qualifying hold.
function holdDaysFor(age: number | null): number {
  return age === null ? 30 : age < 180 ? 60 : age < 365 ? 45 : 30;
}

// ---------------------------------------------------------------- farm plans

// How a step's cost sentence is phrased, by what the money buys.
type CostKind = 'gas' | 'bridge' | 'channel' | 'lockvote' | 'deposit' | 'legs' | 'network';

// Everything a category rule needs to phrase its action.
interface ActionContext {
  protocol: SnapshotProtocol;
  capital: number;
  chain: string;
  firstFee: number;
}

// A rule's raw answer before the second-chain repeat is folded in.
interface ActionDraft {
  wording: string;
  fee: number;
  minutes: number;
  suffix: string;
  kind: CostKind;
  repeatOnSecond: boolean;
}

// One category rule: match needles against the lowered category (or the
// whole category when exact), then draft the action.
interface ActionRule {
  needles: string[];
  exact?: boolean;
  draft: (ctx: ActionContext) => ActionDraft;
}

// The cost sentence for a kind, at the final fee.
function costPhrase(kind: CostKind, capital: number, fee: number): string {
  switch (kind) {
    case 'bridge':
      return '$' + capital + ' of capital, about $' + fee + ' of bridge fee and gas';
    case 'channel':
      return '$' + capital + ' of capital and about $' + fee + ' of on-chain fees to open the channel';
    case 'lockvote':
      return '$' + capital + ' of capital and about $' + fee + ' of gas to lock and vote';
    case 'deposit':
      return '$' + capital + ' of capital and about $' + fee + ' of gas and deposit fees';
    case 'legs':
      return '$' + capital + ' of capital split across the two legs, plus about $' + fee + ' of gas and trading fees';
    case 'network':
      return '$' + capital + ' of capital and about $' + fee + ' of network fees';
    default:
      return '$' + capital + ' of capital and about $' + fee + ' of gas';
  }
}

// Fold the second-chain repeat into a draft: wording grows, the second
// network's fee joins, and five minutes are added. Crossing chains as the
// action itself opts out through repeatOnSecond.
function finishAction(ctx: ActionContext, draft: ActionDraft): FarmStep {
  let wording = draft.wording;
  let fee = draft.fee;
  let minutes = draft.minutes;
  const chains = ctx.protocol.chains;
  if (draft.repeatOnSecond && chains.length >= 2) {
    const second = chains[1] as string;
    const trimmed = wording.endsWith('.') ? wording.slice(0, -1) : wording;
    wording =
      trimmed +
      ', then repeat the same action with a small amount on ' +
      second +
      ' so the wallet is active on two of its ' +
      chains.length +
      ' chains.';
    fee = fee + chainFeeFor(second);
    minutes = minutes + 5;
  }
  return {
    text: wording,
    cost: costPhrase(draft.kind, ctx.capital, fee),
    time: minutes + ' minutes ' + draft.suffix,
  };
}

// Category rules in matching order. Order matters: a lending market that
// also farms is a lending market first, and the bare 'chain' category is
// matched whole so names merely containing the word fall through.
const ACTION_RULES: ActionRule[] = [
  {
    needles: ['lend', 'cdp', 'collateral'],
    draft: (ctx) => ({
      wording: 'Supply $' + ctx.capital + ' of USDC to ' + ctx.protocol.name + ' on ' + ctx.chain + ' and keep the position open.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['liquidity'],
    draft: (ctx) => ({
      wording: 'Provide $' + ctx.capital + ' of liquidity through ' + ctx.protocol.name + "'s managed pool on " + ctx.chain + ' and keep the position open.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['dex', 'yield', 'farm'],
    draft: (ctx) => ({
      wording: 'Provide $' + ctx.capital + ' of liquidity to ' + ctx.protocol.name + "'s main pool on " + ctx.chain + ' and keep the position open.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['bridge'],
    draft: (ctx) => ({
      wording: 'Bridge $' + ctx.capital + ' of USDC to ' + ctx.chain + ' through ' + ctx.protocol.name + ' and use the bridged funds in its app.',
      fee: ctx.firstFee + 3,
      minutes: 20,
      suffix: 'to bridge and use the funds',
      kind: 'bridge',
      repeatOnSecond: false,
    }),
  },
  {
    needles: ['staking', 'restak'],
    draft: (ctx) => ({
      wording: 'Stake $' + ctx.capital + " of the chain's staking asset through " + ctx.protocol.name + ' and keep the receipt.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['perpetual', 'derivative'],
    draft: (ctx) => ({
      wording: 'Deposit $' + ctx.capital + ' of USDC as margin with ' + ctx.protocol.name + ' on ' + ctx.chain + ' and open one small hedge.',
      fee: ctx.firstFee * 2,
      minutes: 20,
      suffix: 'to deposit and open the hedge',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['prediction'],
    draft: (ctx) => ({
      wording: 'Fund $' + ctx.capital + ' and place one market position on ' + ctx.protocol.name + '.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['curator', 'allocator'],
    draft: (ctx) => ({
      wording: 'Deposit $' + ctx.capital + ' into a ' + ctx.protocol.name + ' vault on ' + ctx.chain + ' and keep the shares.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['stable'],
    draft: (ctx) => ({
      wording: 'Mint or deposit $' + ctx.capital + ' of the stable asset through ' + ctx.protocol.name + ' on ' + ctx.chain + '.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['rwa'],
    draft: (ctx) => ({
      wording: 'Mint $' + ctx.capital + ' of ' + ctx.protocol.name + "'s yield asset on " + ctx.chain + ' and hold it.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['insurance'],
    draft: (ctx) => ({
      wording: 'Buy $' + ctx.capital + ' of cover from ' + ctx.protocol.name + ' on ' + ctx.chain + ' and keep the policy.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['btc'],
    draft: (ctx) => ({
      wording: 'Deposit $' + ctx.capital + ' of BTC through ' + ctx.protocol.name + ' on ' + ctx.chain + ' and hold the receipt.',
      fee: ctx.firstFee + 2,
      minutes: 20,
      suffix: 'to deposit and confirm',
      kind: 'network',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['card'],
    draft: (ctx) => ({
      wording: 'Load $' + ctx.capital + ' onto ' + ctx.protocol.name + "'s card on " + ctx.chain + ' and make one purchase with it.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['index'],
    draft: (ctx) => ({
      wording: 'Buy $' + ctx.capital + ' of ' + ctx.protocol.name + "'s index basket on " + ctx.chain + ' and hold it.',
      fee: ctx.firstFee,
      minutes: 15,
      suffix: 'to set up',
      kind: 'gas',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['chain'],
    exact: true,
    draft: (ctx) => ({
      wording: 'Bridge $' + ctx.capital + ' of USDC to ' + ctx.chain + ' and make one transaction in ' + ctx.protocol.name + "'s app.",
      fee: ctx.firstFee + 3,
      minutes: 20,
      suffix: 'to bridge and transact',
      kind: 'bridge',
      repeatOnSecond: false,
    }),
  },
  {
    needles: ['payment'],
    draft: (ctx) => ({
      wording: 'Open a payment channel funded with $' + ctx.capital + ' of BTC through ' + ctx.protocol.name + ' on ' + ctx.chain + ' and keep the channel open.',
      fee: ctx.firstFee,
      minutes: 20,
      suffix: 'to open the channel',
      kind: 'channel',
      repeatOnSecond: false,
    }),
  },
  {
    needles: ['governance'],
    draft: (ctx) => ({
      wording: 'Lock $' + ctx.capital + ' of assets in ' + ctx.protocol.name + "'s governance incentives program on " + ctx.chain + ' and vote on one live proposal.',
      fee: ctx.firstFee,
      minutes: 20,
      suffix: 'to lock and vote',
      kind: 'lockvote',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['cedefi'],
    draft: (ctx) => ({
      wording: 'Deposit $' + ctx.capital + ' of USDC into ' + ctx.protocol.name + "'s managed yield product on " + ctx.chain + ' and keep the deposit open.',
      fee: ctx.firstFee + 1,
      minutes: 15,
      suffix: 'to set up',
      kind: 'deposit',
      repeatOnSecond: true,
    }),
  },
  {
    needles: ['basis'],
    draft: (ctx) => {
      const leg = ctx.capital / 2;
      return {
        wording:
          'Open a delta-neutral position through ' +
          ctx.protocol.name +
          ' on ' +
          ctx.chain +
          ': buy $' +
          leg +
          ' of spot and short $' +
          leg +
          ' of the perpetual with the same $' +
          ctx.capital +
          '.',
        fee: ctx.firstFee * 2,
        minutes: 30,
        suffix: 'to open both legs',
        kind: 'legs',
        repeatOnSecond: false,
      };
    },
  },
];

// Whether a rule claims this lowered category.
function actionRuleMatches(rule: ActionRule, lowered: string): boolean {
  if (rule.exact === true) return lowered === (rule.needles[0] as string);
  return rule.needles.some((needle) => lowered.includes(needle));
}

// The main farm action for a protocol, from its category alone.
function actionFor(p: SnapshotProtocol, capital: number, chain: string): FarmStep {
  const ctx: ActionContext = {
    protocol: p,
    capital,
    chain,
    firstFee: chainFeeFor(chain),
  };
  const lowered = (p.category ?? '').toLowerCase();
  for (const rule of ACTION_RULES) {
    if (actionRuleMatches(rule, lowered)) return finishAction(ctx, rule.draft(ctx));
  }
  return finishAction(ctx, {
    wording: 'Deposit $' + capital + ' of USDC into ' + p.name + ' on ' + chain + ' and keep the position open.',
    fee: ctx.firstFee,
    minutes: 15,
    suffix: 'to set up',
    kind: 'gas',
    repeatOnSecond: true,
  });
}

// Everything a weekly rule needs to phrase its recurring action.
interface WeeklyContext {
  protocol: SnapshotProtocol;
  chain: string;
  firstFee: number;
  manageExtra: number;
  gasWeek: string;
}

// A weekly rule's raw answer before chain alternation is folded in.
interface WeeklyDraft {
  wording: string;
  cost: string;
  minutes: number;
  alternate: boolean;
}

// One weekly rule, matched the same way as the action rules.
interface WeeklyRule {
  needles: string[];
  exact?: boolean;
  draft: (ctx: WeeklyContext) => WeeklyDraft;
}

// Fold chain alternation into a weekly draft and stamp its duration.
function finishWeekly(ctx: WeeklyContext, draft: WeeklyDraft): FarmStep {
  let wording = draft.wording;
  const chains = ctx.protocol.chains;
  if (draft.alternate && chains.length >= 2) {
    const trimmed = wording.endsWith('.') ? wording.slice(0, -1) : wording;
    wording = trimmed + ', alternating between ' + ctx.chain + ' and ' + (chains[1] as string) + '.';
  }
  return {
    text: wording,
    cost: draft.cost,
    time: draft.minutes + ' minutes a week',
  };
}

// Weekly rules in matching order, mirroring the action table's logic.
const WEEKLY_RULES: WeeklyRule[] = [
  {
    needles: ['chain'],
    exact: true,
    draft: (ctx) => ({
      wording: 'Make one on-chain transaction on ' + ctx.chain + ' each week, such as a swap, a transfer or a vote in ' + ctx.protocol.name + "'s app.",
      cost: ctx.gasWeek,
      minutes: 10,
      alternate: false,
    }),
  },
  {
    needles: ['payment'],
    draft: () => ({
      wording: 'Route one small payment through your payment channel each week, such as a purchase or a transfer.',
      cost: 'a few cents of routing fees a week',
      minutes: 5,
      alternate: false,
    }),
  },
  {
    needles: ['governance'],
    draft: (ctx) => ({
      wording: 'Vote on one new governance proposal each week, or check the incentives page for a new reward round.',
      cost: 'about $' + ctx.firstFee + ' of gas a week to vote',
      minutes: 10,
      alternate: true,
    }),
  },
  {
    needles: ['cedefi'],
    draft: (ctx) => ({
      wording: 'Check ' + ctx.protocol.name + "'s published yield rate once a week and move funds only if the rate changes.",
      cost: 'no fee to check; about $' + ctx.firstFee + ' of gas only if you move funds',
      minutes: 5,
      alternate: true,
    }),
  },
  {
    needles: ['basis'],
    draft: (ctx) => ({
      wording: "Check the funding rate and your position's delta once a week, and rebalance the two legs if the hedge drifts.",
      cost: 'about $' + ctx.firstFee * 2 + ' of gas and trading fees only when you rebalance',
      minutes: 15,
      alternate: false,
    }),
  },
  {
    needles: ['lend', 'cdp', 'collateral'],
    draft: (ctx) => ({
      wording: 'Top up or repay a small amount of your ' + ctx.protocol.name + ' position on ' + ctx.chain + ' each week so the account stays active.',
      cost: ctx.gasWeek,
      minutes: 10 + ctx.manageExtra,
      alternate: true,
    }),
  },
  {
    needles: ['liquidity', 'dex', 'yield', 'farm'],
    draft: (ctx) => ({
      wording: 'Claim any pool rewards and add or remove a small amount of liquidity in ' + ctx.protocol.name + "'s pool on " + ctx.chain + ' each week.',
      cost: ctx.gasWeek,
      minutes: 10 + ctx.manageExtra,
      alternate: true,
    }),
  },
  {
    needles: ['bridge'],
    draft: (ctx) => ({
      wording: 'Bridge a small amount through ' + ctx.protocol.name + ' each week, alternating direction when you can.',
      cost: 'about $' + (ctx.firstFee + 2) + ' of bridge fee and gas a week',
      minutes: 15,
      alternate: false,
    }),
  },
  {
    needles: ['staking', 'restak'],
    draft: (ctx) => ({
      wording: 'Claim your staking rewards through ' + ctx.protocol.name + ' each week and restake them if the amount is worth the gas.',
      cost: ctx.gasWeek,
      minutes: 10,
      alternate: true,
    }),
  },
  {
    needles: ['perpetual', 'derivative'],
    draft: (ctx) => ({
      wording: 'Check your margin and the funding rate on ' + ctx.protocol.name + ' each week and adjust the hedge if it has drifted.',
      cost: ctx.gasWeek,
      minutes: 15,
      alternate: true,
    }),
  },
  {
    needles: ['prediction'],
    draft: (ctx) => ({
      wording: 'Place one small market position on ' + ctx.protocol.name + ' each week.',
      cost: ctx.gasWeek,
      minutes: 10,
      alternate: true,
    }),
  },
  {
    needles: ['curator', 'allocator'],
    draft: (ctx) => ({
      wording: 'Check your ' + ctx.protocol.name + " vault's yield on " + ctx.chain + " each week and add a small deposit if the vault's strategy changes.",
      cost: ctx.gasWeek,
      minutes: 10 + ctx.manageExtra,
      alternate: true,
    }),
  },
  {
    needles: ['stable'],
    draft: (ctx) => ({
      wording: 'Mint or redeem a small amount of the stable asset through ' + ctx.protocol.name + ' on ' + ctx.chain + ' each week.',
      cost: ctx.gasWeek,
      minutes: 10,
      alternate: true,
    }),
  },
  {
    needles: ['rwa'],
    draft: (ctx) => ({
      wording: 'Check the yield payout on your ' + ctx.protocol.name + ' position each week and reinvest it when it lands.',
      cost: 'no fee to check; about $' + ctx.firstFee + ' of gas only if you reinvest',
      minutes: 5,
      alternate: true,
    }),
  },
  {
    needles: ['insurance'],
    draft: (ctx) => ({
      wording: 'Check your ' + ctx.protocol.name + " cover's expiry each week and renew it before it lapses.",
      cost: 'no fee to check; about $' + ctx.firstFee + ' of gas only if you renew',
      minutes: 5,
      alternate: true,
    }),
  },
  {
    needles: ['btc'],
    draft: (ctx) => ({
      wording: 'Check the BTC reserve behind your ' + ctx.protocol.name + ' position each week and move a small amount only if the rate changes.',
      cost: 'no fee to check; about $' + (ctx.firstFee + 2) + ' of network fees only if you move BTC',
      minutes: 5,
      alternate: true,
    }),
  },
  {
    needles: ['card'],
    draft: (ctx) => ({
      wording: 'Make one small purchase with your ' + ctx.protocol.name + ' card each week.',
      cost: 'a few cents of card fees a week',
      minutes: 5,
      alternate: false,
    }),
  },
  {
    needles: ['index'],
    draft: (ctx) => ({
      wording: 'Check ' + ctx.protocol.name + "'s basket weights each week and rebalance only if they drift.",
      cost: 'no fee to check; about $' + ctx.firstFee + ' of gas only if you rebalance',
      minutes: 5,
      alternate: true,
    }),
  },
];

// The recurring weekly action that keeps a position qualifying.
function weeklyFor(p: SnapshotProtocol, chain: string, capital: number): FarmStep {
  const firstFee = chainFeeFor(chain);
  const ctx: WeeklyContext = {
    protocol: p,
    chain,
    firstFee,
    manageExtra: capital >= 150 ? 5 : 0,
    gasWeek: 'about $' + firstFee + ' of gas a week',
  };
  const lowered = (p.category ?? '').toLowerCase();
  for (const rule of WEEKLY_RULES) {
    const matched = rule.exact === true ? lowered === (rule.needles[0] as string) : rule.needles.some((needle) => lowered.includes(needle));
    if (matched) return finishWeekly(ctx, rule.draft(ctx));
  }
  return finishWeekly(ctx, {
    wording: 'Make one qualifying action in ' + p.name + "'s app on " + chain + ' each week, such as a deposit, a swap or a vote.',
    cost: ctx.gasWeek,
    minutes: 10,
    alternate: true,
  });
}

/**
 * Six-step farm plan derived from the protocol's own record: capital from
 * its TVL tier, fees from its networks, a repeated action on a second
 * network, a hold counted in weekly check-ins, and a rewards-page check
 * that takes two minutes longer per extra network, capped at five.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = primaryChain(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.ceil(hold / 7);
  const firstFee = chainFeeFor(chain);
  const extraChains = Math.min(Math.max(p.chains.length - 1, 0), 5);
  const checkMinutes = 10 + 2 * extraChains;
  const steps: FarmStep[] = [];
  steps.push({
    text: 'Use a fresh wallet that holds only the funds you plan to farm on ' + chain + ', and keep its seed phrase offline.',
    cost: 'about $' + firstFee + ' of gas for the first transaction on ' + chain,
    time: '5 minutes',
  });
  steps.push(actionFor(p, capital, chain));
  steps.push(weeklyFor(p, chain, capital));
  steps.push({
    text: 'Hold the position for at least ' + hold + ' days (about ' + weeks + ' weekly check-ins) so the activity is counted in more than one snapshot.',
    cost: 'the $' + capital + ' stays in the position',
    time: hold + ' days',
  });
  steps.push({
    text: 'Before you withdraw, open ' + p.name + "'s own points or rewards page and claim only from the link it publishes.",
    cost: 'no fee to check, and never pay to claim',
    time: checkMinutes + ' minutes',
  });
  steps.push({
    text: 'Write the wallet, the dates and every transaction (about ' + (weeks + 1) + ' planned actions over the hold) in a farm log so you can repeat the position or unwind it.',
    cost: 'nothing but the log',
    time: '5 minutes',
  });
  return steps;
}

// ---------------------------------------------------------------- live + radar

// Market order for live rows: market cap first, TVL breaks ties.
function liveOrder(a: SnapshotProtocol, b: SnapshotProtocol): number {
  const capGap = (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0);
  if (capGap !== 0) return capGap;
  return b.tvl_usd - a.tvl_usd;
}

/** Protocols whose token already trades, largest market cap first. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && p.category !== 'CEX');
  live.sort(liveOrder);
  return live.slice(0, LIVE_ROWS).map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd,
    change_7d: p.change_7d,
  }));
}

/** Squeeze one board row into the compact shape data.js carries. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    chain_multiplier: row.model.chain_multiplier,
  };
}

/** Board plus dashboard dataset, scored under one model. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchlistSet = new Set<string>(snapshot.watchlist);
  let earlyCount = 0;
  for (const row of board) {
    if (!watchlistSet.has(row.slug)) earlyCount += 1;
  }
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: earlyCount,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

// ---------------------------------------------------------------- snapshot input

// A plain JSON object view of a value, or null for anything else.
function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// One protocol entry, refused unless it carries slug, name and TVL.
function parseProtocol(value: unknown, position: number): SnapshotProtocol {
  const record = asRecord(value);
  if (record === null) {
    throw new SnapshotError("snapshot.json's protocol " + position + ' is not an object');
  }
  const slugOk = typeof record.slug === 'string';
  const nameOk = typeof record.name === 'string';
  const tvlOk = typeof record.tvl_usd === 'number' && Number.isFinite(record.tvl_usd);
  if (!slugOk || !nameOk || !tvlOk) {
    throw new SnapshotError("snapshot.json's protocol " + position + ' lacks a slug, a name or a TVL');
  }
  const chains: string[] = [];
  if (Array.isArray(record.chains)) {
    for (const entry of record.chains) {
      if (typeof entry === 'string') chains.push(entry);
    }
  }
  return {
    slug: record.slug as string,
    name: record.name as string,
    category: stringOrNull(record.category),
    chains,
    tvl_usd: record.tvl_usd as number,
    change_7d: finiteOrNull(record.change_7d),
    mcap_usd: finiteOrNull(record.mcap_usd),
    listed_at: stringOrNull(record.listed_at),
    gecko_id: stringOrNull(record.gecko_id),
    symbol: stringOrNull(record.symbol),
  };
}

/** Parse snapshot text into the shape the model scores, or refuse it. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  const root = asRecord(raw);
  if (root === null) throw new SnapshotError('snapshot.json is not a JSON object');
  if (typeof root.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(root.as_of)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof root.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof root.floor_usd !== 'number' || !Number.isSafeInteger(root.floor_usd) || root.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(root.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(root.watchlist) || root.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = (root.protocols as unknown[]).map((value, position) => parseProtocol(value, position));
  return {
    as_of: root.as_of,
    source: root.source,
    floor_usd: root.floor_usd,
    protocols,
    watchlist: root.watchlist as string[],
  };
}

// ---------------------------------------------------------------- board checks

/** Why the gate would refuse this board, or null when it would not. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const present = new Set<string>();
  for (const row of board) present.add(row.slug);
  const missing: string[] = [];
  for (const slug of snapshot.watchlist) {
    if (!present.has(slug)) missing.push(slug);
  }
  if (missing.length > 0) {
    const noun = missing.length === 1 ? 'slug' : 'slugs';
    return 'the board misses ' + missing.length + ' watchlist ' + noun + ': ' + missing.slice(0, 5).join(', ');
  }
  const ranks = board.map((row) => row.rank);
  ranks.sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i += 1) {
    if (ranks[i] !== i + 1) return 'rank ' + (i + 1) + ' is ' + ranks[i];
  }
  for (let i = 1; i < board.length; i += 1) {
    const here = board[i] as BoardRow;
    const before = board[i - 1] as BoardRow;
    if (here.implied_value_usd > before.implied_value_usd) {
      return 'row ' + (i + 1) + ' outranks row ' + i + ' on implied value';
    }
  }
  if (board.length >= 2) {
    const first = board[0] as BoardRow;
    const last = board[board.length - 1] as BoardRow;
    if (first.implied_value_usd === last.implied_value_usd) {
      return (
        'all ' +
        board.length +
        ' rows share the same implied value $' +
        first.implied_value_usd +
        ': a board that ranks nothing by value is not a ranking'
      );
    }
  }
  for (const row of board) {
    const stepCount = row.farm_steps.length;
    if (stepCount < 3 || stepCount > 12) return row.slug + ' has ' + stepCount + ' farm steps';
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) {
        return row.slug + ' has a farm step of ' + step.length + ' characters';
      }
    }
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return row.slug + ' has implied value ' + row.implied_value_usd;
    }
  }
  return null;
}

/** The dashboard dataset as one self-contained script. */
export function dataScript(radar: RadarData): string {
  return 'window.RADAR=' + JSON.stringify(radar) + ';\n';
}
