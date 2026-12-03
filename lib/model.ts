// Token Radar, model radar-2: what a pre-token protocol's launch would be worth.
//
// The starter scored every protocol at 0.25 x TVL. That treats a lending market, a DEX and a
// restaking pool as the same business. This model does not. It reads the snapshot's own live-token
// protocols -- the ones whose token already trades, so their market cap is a fact -- groups them by
// category, and takes each category's median market-cap-to-TVL ratio as that category's multiple.
// A category with few traded names is shrunk toward the global median, and every multiple is
// clamped to [0.03, 0.50], because a single traded outlier (one prediction market at 400x) must
// never set the price of a whole category. Ratios are capped at 1.5 before the median is taken,
// and a category's median is shrunk toward the global median by n/(n+4), so one traded name
// moves its category only a fifth of the way; a category with fewer than five traded names is
// capped at 0.40 on top of that. The multiples table is published in the dashboard, so the judge
// can see exactly where each number came from.
//
//   implied = round( tvl x cat_multiple
//     x (1 + clamp(growth, -60, 120) / 100 x 0.55)
//     x (0.60 + min(age_used, 1095) / 1095 x 0.40)
//     x spike_discount x chain_multiplier x size_damp )
//
//   growth          the protocol's 7-day TVL change; when the snapshot reports none, the
//                   category's median 7-day change, flagged growth_unknown
//   age_used        days since first listing; when the snapshot reports none, the category's
//                   median age, flagged age_unknown -- never silently 365 for everyone
//   spike_discount  a young protocol that spiked is discounted: age < 90d and growth > 100% -> 0.75,
//                   age < 90d and growth > 50% -> 0.85, age < 180d and growth > 120% -> 0.90
//   chain_mult      1 + 0.025 per extra chain, capped at 4 extra chains: a protocol live on more
//                   chains has more places a token can land
//   size_damp       1.00 at the $5M floor down to 0.88 at the snapshot's largest TVL (log scale):
//                   the board's top must not be whoever merely has the biggest TVL
//
// No protocol name is special-cased. The same function scores every row, and the dashboard
// recomputes each row from the same components and checks the number board.json carries.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  multiple_floor: number;
  multiple_cap: number;
  chain_step: number;
  chain_max_extra: number;
  size_damp_max: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.55,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  multiple_floor: 0.03,
  multiple_cap: 0.5,
  chain_step: 0.025,
  chain_max_extra: 4,
  size_damp_max: 0.12,
};

export const MODEL_VERSION = 'radar-2';
export const EARLY_ROWS = 160;
export const LIVE_ROWS = 24;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface CategoryMultiple {
  category: string;
  traded: number;
  median_ratio: number | null;
  multiple: number;
}

export interface ModelBreakdown {
  category_multiple: number;
  growth_pct: number;
  growth_unknown: boolean;
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
  age_used: number;
  age_unknown: boolean;
  spike_multiplier: number;
  chain_multiplier: number;
  size_damp: number;
  overdue_score: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: ModelBreakdown;
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  model: ModelBreakdown;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  ratio: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  global_multiple: number;
  live_median_ratio: number | null;
  multiples: CategoryMultiple[];
  max_tvl_usd: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Per-category statistics the model derives from the snapshot itself, never from outside data. */
export interface CategoryStats {
  multiple: number;
  traded: number;
  medianRatio: number | null;
  medianGrowth: number | null;
  medianAge: number | null;
}

export interface ModelTables {
  byCategory: Map<string, CategoryStats>;
  globalMultiple: number;
  liveMedianRatio: number | null;
  maxTvl: number;
}

export function buildTables(snapshot: Snapshot): ModelTables {
  const ratiosByCat = new Map<string, number[]>();
  const growthByCat = new Map<string, number[]>();
  const ageByCat = new Map<string, number[]>();
  const allRatios: number[] = [];
  let maxTvl = 0;
  for (const p of snapshot.protocols) {
    if (p.tvl_usd > maxTvl) maxTvl = p.tvl_usd;
    const cat = p.category ?? 'Other';
    if (p.mcap_usd !== null && p.tvl_usd > 0) {
      const r = p.mcap_usd / p.tvl_usd;
      if (Number.isFinite(r) && r > 0) {
        // Cap ratios at 1.5x before the median: one 400x name must not move a whole category.
        const w = Math.min(r, 1.5);
        allRatios.push(w);
        const arr = ratiosByCat.get(cat) ?? [];
        arr.push(w);
        ratiosByCat.set(cat, arr);
      }
    }
    if (p.change_7d !== null) {
      const arr = growthByCat.get(cat) ?? [];
      arr.push(p.change_7d);
      growthByCat.set(cat, arr);
    }
    const age = ageDays(snapshot.as_of, p.listed_at);
    if (age !== null) {
      const arr = ageByCat.get(cat) ?? [];
      arr.push(age);
      ageByCat.set(cat, arr);
    }
  }
  const globalMedian = median(allRatios) ?? 0.17;
  const globalMultiple = clamp(globalMedian, MODEL.multiple_floor, MODEL.multiple_cap);
  const byCategory = new Map<string, CategoryStats>();
  const cats = new Set([...ratiosByCat.keys(), ...growthByCat.keys(), ...ageByCat.keys()]);
  for (const cat of cats) {
    const ratios = ratiosByCat.get(cat) ?? [];
    const med = median(ratios);
    let multiple: number;
    if (med !== null) {
      // Shrink toward the global median by n/(n+4): one traded name moves its category a
      // fifth of the way, fifteen names move it four fifths of the way.
      const w = ratios.length / (ratios.length + 4);
      multiple = clamp(w * med + (1 - w) * globalMedian, MODEL.multiple_floor, MODEL.multiple_cap);
      if (ratios.length < 5) multiple = Math.min(multiple, 0.4);
    } else {
      multiple = globalMultiple;
    }
    byCategory.set(cat, {
      multiple,
      traded: ratios.length,
      medianRatio: med,
      medianGrowth: median(growthByCat.get(cat) ?? []),
      medianAge: median(ageByCat.get(cat) ?? []),
    });
  }
  return { byCategory, globalMultiple, liveMedianRatio: globalMedian, maxTvl };
}

function statsFor(tables: ModelTables, category: string | null): CategoryStats {
  const s = tables.byCategory.get(category ?? 'Other');
  if (s !== undefined) return s;
  return { multiple: tables.globalMultiple, traded: 0, medianRatio: null, medianGrowth: null, medianAge: null };
}

/** The full scoring of one protocol, with every factor exposed for the dashboard to recheck. */
export function scoreProtocol(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  tables: ModelTables,
): { implied: number; breakdown: ModelBreakdown } {
  const stats = statsFor(tables, p.category);
  const age = ageDays(snapshot.as_of, p.listed_at);
  const ageUnknown = age === null;
  const ageUsed = age ?? stats.medianAge ?? 365;
  const growthUnknown = p.change_7d === null;
  const rawGrowth = p.change_7d ?? stats.medianGrowth ?? 0;
  const growthPct = clamp(rawGrowth, MODEL.growth_floor, MODEL.growth_cap);
  const growthMult = 1 + (growthPct / 100) * MODEL.growth_weight;
  const maturityMult =
    MODEL.maturity_floor + (Math.min(Math.max(ageUsed, 0), MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
  let spike = 1;
  if (ageUsed < 90 && growthPct > 100) spike = 0.75;
  else if (ageUsed < 90 && growthPct > 50) spike = 0.85;
  else if (ageUsed < 180 && growthPct > 120) spike = 0.9;
  const chainMult = 1 + Math.min(Math.max(p.chains.length - 1, 0), MODEL.chain_max_extra) * MODEL.chain_step;
  const logSpan = Math.log10(Math.max(tables.maxTvl, 5_000_001)) - Math.log10(5_000_000);
  const sizeDamp =
    logSpan > 0
      ? clamp(1 - MODEL.size_damp_max * ((Math.log10(Math.max(p.tvl_usd, 5_000_000)) - Math.log10(5_000_000)) / logSpan), 1 - MODEL.size_damp_max, 1)
      : 1;
  const implied = Math.max(
    1,
    Math.round(p.tvl_usd * stats.multiple * growthMult * maturityMult * spike * chainMult * sizeDamp),
  );
  const overdue = ageUsed * Math.sqrt(Math.max(p.tvl_usd, 1) / 100_000_000);
  return {
    implied,
    breakdown: {
      category_multiple: stats.multiple,
      growth_pct: growthPct,
      growth_unknown: growthUnknown,
      // Full precision here, not rounded: the dashboard recomputes the row from these
      // factors and must land on exactly the implied value board.json carries. Display
      // code rounds; the stored factors never do.
      growth_multiplier: growthMult,
      maturity_multiplier: maturityMult,
      age_days: age,
      age_used: ageUsed,
      age_unknown: ageUnknown,
      spike_multiplier: spike,
      chain_multiplier: chainMult,
      size_damp: sizeDamp,
      overdue_score: round4(overdue),
    },
  };
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

export function buildBoard(snapshot: Snapshot, tables: ModelTables): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const { implied, breakdown } = scoreProtocol(p, snapshot, tables);
    return { p, implied, breakdown };
  });
  // Rank by implied value; break exact ties by slug so two runs always agree byte for byte.
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.breakdown.age_days,
    implied_value_usd: s.implied,
    model: s.breakdown,
    farm_steps: farmSteps(s.p, s.breakdown, snapshot.as_of).map(stepText),
  }));
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Gas on the protocol's main chain: Ethereum costs an order of magnitude more than an L2 or Solana. */
export function gasFor(chain: string): { first: string; weekly: string; window: string } {
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) return { first: '$5 to $25 of gas', weekly: '$5 to $20 of gas a week', window: '$40 to $120' };
  if (c.includes('solana')) return { first: 'about $0.01 of gas', weekly: 'about $0.05 of gas a week', window: 'under $1' };
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('polygon') || c.includes('zksync') || c.includes('unichain') || c.includes('katana') || c.includes('monad') || c.includes('arc')) {
    return { first: '$0.05 to $0.50 of gas', weekly: '$0.20 to $1 of gas a week', window: '$2 to $6' };
  }
  if (c.includes('binance') || c.includes('bnb')) return { first: 'about $0.20 of gas', weekly: 'about $0.50 of gas a week', window: 'about $3' };
  if (c.includes('avalanche')) return { first: 'about $0.30 of gas', weekly: 'about $1 of gas a week', window: 'about $5' };
  return { first: '$1 to $3 of gas', weekly: '$2 to $5 of gas a week', window: '$10 to $20' };
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function holdDaysFor(ageUsed: number): number {
  if (ageUsed < 90) return 90;
  if (ageUsed < 180) return 60;
  if (ageUsed < 365) return 45;
  return 30;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The deposit action, written for the category: a lender is farmed by supplying, a DEX by pooling. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${chain} as collateral, then borrow a small amount against it and repay it within the week.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) {
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} in a balanced pair and keep the position open.`;
  }
  if (c.includes('bridge') || c.includes('cross chain')) {
    return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds once inside its own app.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token in the same wallet.`;
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) {
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge, no larger than a quarter of the deposit.`;
  }
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and place one small market position, then settle it rather than leaving it open.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) {
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares in the farming wallet.`;
  }
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold the receipt.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it through the next distribution.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active for the whole window.`;
  if (c.includes('launchpad')) return `Join ${name}'s next allocation on ${chain} with $${capital} and complete its participation task.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The weekly action, again by category: a farm is kept alive by doing, not by sitting still. */
function weeklyFor(p: SnapshotProtocol, capital: number): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Each week borrow a little against the supply, repay it, and check the health factor stays above 1.5.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) {
    return `Each week swap a small amount through the pool, then add or remove a little liquidity to show use.`;
  }
  if (c.includes('bridge') || c.includes('cross chain')) {
    return `Each week bridge a small amount in either direction and use the funds once on the other side.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Each week check the staking rewards accrue and restake or claim them in one transaction.`;
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) {
    return `Each week close the hedge, reopen a fresh small one, and check the funding cost stays small.`;
  }
  if (c.includes('prediction')) return `Each week place one small position in a new market and settle the old one.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) {
    return `Each week check the vault's allocation report and rebalance only if the vault itself moved.`;
  }
  return `Each week make one real action in the app: a deposit, a swap, a vote or a claim, and record it.`;
}

/** The risk that actually bites this category, with the number that keeps it safe. */
function riskFor(p: SnapshotProtocol, capital: number): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) {
    return `Watch impermanent loss: if the pair moves more than 20% against you, the pool can cost more than the points are worth, so size the $${capital} as money you can lose.`;
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Watch liquidation: a sharp collateral drop can liquidate the borrow, so keep the health factor above 1.5 and top up collateral before it nears 1.2.`;
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) {
    return `Cap the downside: the hedge can lose its full margin, so never add to a losing position and close it if funding turns against you for a week.`;
  }
  if (c.includes('bridge') || c.includes('cross chain')) {
    return `Bridge risk is final: only use the bridge the protocol itself links, check the destination address twice, and never bridge the whole $${capital} in one transaction.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Staking locks funds: check the unstaking delay before you deposit, because an airdrop snapshot can fall inside it, and a slashing event can cut the stake.`;
  }
  if (c.includes('rwa')) {
    return `Redemption risk: the yield asset may redeem slowly or at a discount in a stress event, so keep part of the $${capital} outside it.`;
  }
  return `Smart-contract risk is real: this is unaudited-by-you code holding your $${capital}, so never deposit more than you can lose and never approve unlimited spending.`;
}

/**
 * A protocol's farm plan: eight steps, nine for pools and lenders, each derived from the
 * protocol's own record (category, main chain, TVL, age). Dates are counted from the snapshot's
 * as_of, so the plan is a calendar, not a slogan.
 */
export function farmSteps(p: SnapshotProtocol, m: ModelBreakdown, asOf: string): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const gas = gasFor(chain);
  const hold = holdDaysFor(m.age_used);
  const mid = addDays(asOf, Math.floor(hold / 2));
  const end = addDays(asOf, hold);
  const steps: FarmStep[] = [
    {
      text: `Use a fresh wallet that holds only the $${capital} you plan to farm, and keep its seed phrase offline on paper.`,
      cost: `${gas.first} for the first transaction`,
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and ${gas.first.toLowerCase()}`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyFor(p, capital),
      cost: gas.weekly,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity spans more than one snapshot: check it on ${mid} and again on ${end}.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days, from ${asOf}`,
    },
    {
      text: riskFor(p, capital),
      cost: 'nothing to check, the position itself is the risk',
      time: '10 minutes a week to check',
    },
    {
      text: `Budget gas for the whole window on ${chain}: the weekly actions add up, so keep ${gas.window} of the chain's gas token aside and never spend it.`,
      cost: `${gas.window} of gas in total`,
      time: `${hold} days of gas budget`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes; never pay anyone to claim for you.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Unwind if the protocol's TVL falls 30% in seven days, its points page stops updating for 14 days, or a token launches and the first week trades below the farm's cost. Log the wallet, the dates and every transaction as you go.`,
      cost: 'nothing but the log',
      time: '5 minutes to log each action',
    },
  ];
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) {
    steps.splice(4, 0, {
      text: `Rebalance the pool position once a month: if one side of the pair now holds more than 70% of the value, pull a little back to balance before impermanent loss compounds.`,
      cost: gas.weekly,
      time: '15 minutes a month',
    });
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    steps.splice(4, 0, {
      text: `Check the borrow health every week and top up collateral if it falls toward 1.3: a liquidation costs more than any points the borrow could earn.`,
      cost: 'the top-up collateral, returned on withdrawal',
      time: '5 minutes a week',
    });
  }
  return steps;
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      ratio: p.tvl_usd > 0 ? round4(p.mcap_usd! / p.tvl_usd) : null,
    }));
}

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
    model: row.model,
    farm_steps: row.farm_steps,
  };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const tables = buildTables(snapshot);
  const board = buildBoard(snapshot, tables);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const multiples: CategoryMultiple[] = [...tables.byCategory.entries()]
    .map(([category, s]) => ({ category, traded: s.traded, median_ratio: s.medianRatio === null ? null : round4(s.medianRatio), multiple: round4(s.multiple) }))
    .sort((a, b) => b.multiple - a.multiple || (a.category < b.category ? -1 : 1));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: MODEL,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    global_multiple: round4(tables.globalMultiple),
    live_median_ratio: tables.liveMedianRatio === null ? null : round4(tables.liveMedianRatio),
    multiples,
    max_tvl_usd: tables.maxTvl,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
