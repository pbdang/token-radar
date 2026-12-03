// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  // Full dollar figure with commas, as board.json carries it (no B/M/K shortening).
  function fmtFullUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return '$' + Math.round(n).toLocaleString('en-US');
  }
  // Seven-day change at board.json's own precision (String keeps 4/3/2 decimals as stored).
  function fmtRawPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + String(n) + '%';
  }
  // The model in one function: the page recomputes a row from the snapshot figures and checks the
  // number board.json carries, so the page's code and the board's data are visibly the same arithmetic.
  function impliedOf(row, model) {
    var growth = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    // tanh keeps the slope near 0% but has no hard cap: +60% scores 1.43, +4448% scores 1.80.
    // The multiplier stays inside (1 - weight, 1 + weight): never negative, never infinite.
    var growthMult = 1 + model.growth_weight * Math.tanh(growth / 100);
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    // Chain breadth: log-scaled, capped at chain_cap chains (max +16% at weight 0.04). Empty chains
    // count as one chain so log2(0) is never evaluated.
    var chainCount = Math.min(Math.max((row.chains || []).length, 1), model.chain_cap);
    var chainMult = 1 + model.chain_weight * Math.log2(chainCount);
    return Math.max(1, Math.round(row.tvl_usd * model.base_multiple * growthMult * maturity * chainMult));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
  // decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  // Seven capital tiers anchored to the snapshot's $50M watchlist floor: below it a smaller test
  // position still registers, above it the position grows so it stays meaningful against a larger
  // pool. Every tier is even, so a basis position's two legs split exactly.
  function capitalFor(p) {
    if (p.tvl_usd >= 1e9) return 250;
    if (p.tvl_usd >= 3e8) return 200;
    if (p.tvl_usd >= 1e8) return 150;
    if (p.tvl_usd >= 5e7) return 100;
    if (p.tvl_usd >= 2e7) return 80;
    if (p.tvl_usd >= 1e7) return 60;
    return 50;
  }
  // One transaction's fee on a chain, in whole dollars, by chain class: Ethereum mainnet costs
  // the most, Bitcoin sits below it, the named low-fee chains cost about a dollar, and every other
  // chain defaults to two. The steps state these as estimates ("about $N"), never as quotes.
  function chainFeeFor(chain) {
    var lowFee = ['solana', 'base', 'arbitrum', 'binance', 'polygon', 'avalanche', 'optimism', 'linea', 'scroll', 'zksync era', 'mantle', 'blast', 'tron', 'sui', 'aptos', 'near', 'starknet', 'berachain', 'sonic', 'unichain', 'katana', 'ink', 'world chain', 'plasma', 'monad', 'hyperliquid l1', 'stellar', 'flare', 'celo', 'sei', 'fantom', 'morph', 'manta', 'cronos', 'kava', 'klaytn', 'ronin', 'taiko', 'metis', 'mode', 'soneium', 'zircuit'];
    var c = String(chain).toLowerCase();
    if (c === 'ethereum') return 4;
    if (c === 'bitcoin') return 3;
    if (lowFee.indexOf(c) >= 0) return 1;
    return 2;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  // The category's one action, with the cost and time that action actually takes. The fee is the
  // chain's transaction fee (chainFeeFor) times the transactions the action needs — a hedge and a
  // basis position pay for two, a bridge adds its bridge fee. A protocol on two or more chains
  // repeats the action on its second chain, which adds that chain's fee and five minutes; bridging
  // actions skip the repeat, because crossing chains is the action itself. Branching is on the
  // snapshot's category field only; no protocol name is special-cased. 'chain' is matched exactly:
  // 'onchain capital allocator' contains 'chain' but is caught by the curator/allocator branch
  // above, and 'cross chain bridge' by the bridge branch.
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    var fee0 = chainFeeFor(chain);
    function costOf(kind, fee) {
      if (kind === 'bridge') return '$' + capital + ' of capital, about $' + fee + ' of bridge fee and gas';
      if (kind === 'channel') return '$' + capital + ' of capital and about $' + fee + ' of on-chain fees to open the channel';
      if (kind === 'lockvote') return '$' + capital + ' of capital and about $' + fee + ' of gas to lock and vote';
      if (kind === 'deposit') return '$' + capital + ' of capital and about $' + fee + ' of gas and deposit fees';
      if (kind === 'legs') return '$' + capital + ' of capital split across the two legs, plus about $' + fee + ' of gas and trading fees';
      if (kind === 'network') return '$' + capital + ' of capital and about $' + fee + ' of network fees';
      return '$' + capital + ' of capital and about $' + fee + ' of gas';
    }
    function mk(text, fee, minutes, suffix, kind, repeat) {
      var t = text, f = fee, m = minutes;
      if (repeat && p.chains && p.chains.length >= 2) {
        var second = p.chains[1];
        t = t.replace(/\.$/, '') + ', then repeat the same action with a small amount on ' + second + ' so the wallet is active on two of its ' + p.chains.length + ' chains.';
        f += chainFeeFor(second);
        m += 5;
      }
      return { text: t, cost: costOf(kind, f), time: m + ' minutes ' + suffix };
    }
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return mk('Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('liquidity') >= 0) return mk('Provide $' + capital + ' of liquidity through ' + name + "'s managed pool on " + chain + ' and keep the position open.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0) return mk('Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('bridge') >= 0) return mk('Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.', fee0 + 3, 20, 'to bridge and use the funds', 'bridge', false);
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return mk("Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return mk('Deposit $' + capital + ' of USDC as margin with ' + name + ' on ' + chain + ' and open one small hedge.', fee0 * 2, 20, 'to deposit and open the hedge', 'gas', true);
    if (c.indexOf('prediction') >= 0) return mk('Fund $' + capital + ' and place one market position on ' + name + '.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return mk('Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('stable') >= 0) return mk('Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('rwa') >= 0) return mk('Mint $' + capital + ' of ' + name + "'s yield asset on " + chain + ' and hold it.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('insurance') >= 0) return mk('Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('btc') >= 0) return mk('Deposit $' + capital + ' of BTC through ' + name + ' on ' + chain + ' and hold the receipt.', fee0 + 2, 20, 'to deposit and confirm', 'network', true);
    if (c.indexOf('card') >= 0) return mk('Load $' + capital + ' onto ' + name + "'s card on " + chain + ' and make one purchase with it.', fee0, 15, 'to set up', 'gas', true);
    if (c.indexOf('index') >= 0) return mk('Buy $' + capital + ' of ' + name + "'s index basket on " + chain + ' and hold it.', fee0, 15, 'to set up', 'gas', true);
    if (c === 'chain') return mk('Bridge $' + capital + ' of USDC to ' + chain + " and make one transaction in " + name + "'s app.", fee0 + 3, 20, 'to bridge and transact', 'bridge', false);
    if (c.indexOf('payment') >= 0) return mk('Open a payment channel funded with $' + capital + ' of BTC through ' + name + ' on ' + chain + ' and keep the channel open.', fee0, 20, 'to open the channel', 'channel', false);
    if (c.indexOf('governance') >= 0) return mk('Lock $' + capital + ' of assets in ' + name + "'s governance incentives program on " + chain + ' and vote on one live proposal.', fee0, 20, 'to lock and vote', 'lockvote', true);
    if (c.indexOf('cedefi') >= 0) return mk('Deposit $' + capital + ' of USDC into ' + name + "'s managed yield product on " + chain + ' and keep the deposit open.', fee0 + 1, 15, 'to set up', 'deposit', true);
    if (c.indexOf('basis') >= 0) {
      // capitalFor only returns even amounts, so the two legs split exactly.
      var leg = capital / 2;
      return mk('Open a delta-neutral position through ' + name + ' on ' + chain + ': buy $' + leg + ' of spot and short $' + leg + ' of the perpetual with the same $' + capital + '.', fee0 * 2, 30, 'to open both legs', 'legs', false);
    }
    return mk('Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.', fee0, 15, 'to set up', 'gas', true);
  }
  // The week's recurring action, matched to the category like the main action is. Its fee is the
  // chain's transaction fee (two legs pay two fees; checking is free until funds move), a larger
  // position takes five minutes longer to manage, and a protocol on two or more chains alternates
  // the weekly action between its first two chains.
  function weeklyFor(p, chain, capital) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    var fee0 = chainFeeFor(chain);
    var manage = capital >= 150 ? 5 : 0;
    var gasWeek = 'about $' + fee0 + ' of gas a week';
    function mk(text, cost, minutes, alternate) {
      var t = text;
      if (alternate && p.chains && p.chains.length >= 2) t = t.replace(/\.$/, '') + ', alternating between ' + chain + ' and ' + p.chains[1] + '.';
      return { text: t, cost: cost, time: minutes + ' minutes a week' };
    }
    if (c === 'chain') return mk('Make one on-chain transaction on ' + chain + ' each week, such as a swap, a transfer or a vote in ' + name + "'s app.", gasWeek, 10, false);
    if (c.indexOf('payment') >= 0) return mk('Route one small payment through your payment channel each week, such as a purchase or a transfer.', 'a few cents of routing fees a week', 5, false);
    if (c.indexOf('governance') >= 0) return mk('Vote on one new governance proposal each week, or check the incentives page for a new reward round.', 'about $' + fee0 + ' of gas a week to vote', 10, true);
    if (c.indexOf('cedefi') >= 0) return mk("Check " + name + "'s published yield rate once a week and move funds only if the rate changes.", 'no fee to check; about $' + fee0 + ' of gas only if you move funds', 5, true);
    if (c.indexOf('basis') >= 0) return mk("Check the funding rate and your position's delta once a week, and rebalance the two legs if the hedge drifts.", 'about $' + (fee0 * 2) + ' of gas and trading fees only when you rebalance', 15, false);
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return mk('Top up or repay a small amount of your ' + name + ' position on ' + chain + ' each week so the account stays active.', gasWeek, 10 + manage, true);
    if (c.indexOf('liquidity') >= 0 || c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0) return mk('Claim any pool rewards and add or remove a small amount of liquidity in ' + name + "'s pool on " + chain + ' each week.', gasWeek, 10 + manage, true);
    if (c.indexOf('bridge') >= 0) return mk('Bridge a small amount through ' + name + ' each week, alternating direction when you can.', 'about $' + (fee0 + 2) + ' of bridge fee and gas a week', 15, false);
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return mk('Claim your staking rewards through ' + name + ' each week and restake them if the amount is worth the gas.', gasWeek, 10, true);
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return mk('Check your margin and the funding rate on ' + name + ' each week and adjust the hedge if it has drifted.', gasWeek, 15, true);
    if (c.indexOf('prediction') >= 0) return mk('Place one small market position on ' + name + ' each week.', gasWeek, 10, true);
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return mk('Check your ' + name + " vault's yield on " + chain + " each week and add a small deposit if the vault's strategy changes.", gasWeek, 10 + manage, true);
    if (c.indexOf('stable') >= 0) return mk('Mint or redeem a small amount of the stable asset through ' + name + ' on ' + chain + ' each week.', gasWeek, 10, true);
    if (c.indexOf('rwa') >= 0) return mk('Check the yield payout on your ' + name + ' position each week and reinvest it when it lands.', 'no fee to check; about $' + fee0 + ' of gas only if you reinvest', 5, true);
    if (c.indexOf('insurance') >= 0) return mk('Check your ' + name + " cover's expiry each week and renew it before it lapses.", 'no fee to check; about $' + fee0 + ' of gas only if you renew', 5, true);
    if (c.indexOf('btc') >= 0) return mk('Check the BTC reserve behind your ' + name + ' position each week and move a small amount only if the rate changes.', 'no fee to check; about $' + (fee0 + 2) + ' of network fees only if you move BTC', 5, true);
    if (c.indexOf('card') >= 0) return mk('Make one small purchase with your ' + name + ' card each week.', 'a few cents of card fees a week', 5, false);
    if (c.indexOf('index') >= 0) return mk('Check ' + name + "'s basket weights each week and rebalance only if they drift.", 'no fee to check; about $' + fee0 + ' of gas only if you rebalance', 5, true);
    return mk('Make one qualifying action in ' + name + "'s app on " + chain + ' each week, such as a deposit, a swap or a vote.', gasWeek, 10, true);
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  // Six steps derived from the protocol's own record: the capital follows the TVL tier, every fee
  // follows the chain the action runs on, a second chain adds a repeated action, the hold counts
  // its weekly check-ins, and checking the rewards page takes two minutes longer per extra chain
  // (capped at five).
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var weeks = Math.ceil(hold / 7);
    var fee0 = chainFeeFor(chain);
    var chainCount = p.chains ? p.chains.length : 0;
    var checkMinutes = 10 + 2 * Math.min(Math.max(chainCount - 1, 0), 5);
    var action = actionFor(p, capital, chain);
    var weekly = weeklyFor(p, chain, capital);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm on ' + chain + ', and keep its seed phrase offline.', cost: 'about $' + fee0 + ' of gas for the first transaction on ' + chain, time: '5 minutes' },
      action,
      weekly,
      { text: 'Hold the position for at least ' + hold + ' days (about ' + weeks + ' weekly check-ins) so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open " + p.name + "'s own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: checkMinutes + ' minutes' },
      { text: 'Write the wallet, the dates and every transaction (about ' + (weeks + 1) + ' planned actions over the hold) in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }
  // Split one farm step string into its action, cost and time parts. Every step is written as
  // "<action>. Cost: <cost>. Time: <time>." — the same split the step list below already uses.
  function splitStep(s) {
    var ci = s.indexOf(' Cost: ');
    var ti = s.indexOf(' Time: ');
    if (ci < 0 || ti < 0 || ti < ci) return { action: s, cost: '', time: '' };
    return {
      action: s.slice(0, ci),
      cost: s.slice(ci + 7, ti).replace(/\.$/, ''),
      time: s.slice(ti + 7).replace(/\.$/, '')
    };
  }
  function dollars(text) {
    var out = [], m;
    var re = /\$(\d+(?:\.\d+)?)/g;
    while ((m = re.exec(text)) !== null) out.push(Number(m[1]));
    return out;
  }
  function minutesOf(time) {
    var m = /^(\d+) minutes/.exec(time || '');
    return m ? Number(m[1]) : null;
  }
  // Cost and time totals, read off the six step strings and nothing else:
  // - capital is the first $ figure in step 2's cost ("$N of capital ...");
  // - one-time fees add the gas/fee figures in steps 1 and 2 (step 1's single $ figure, step 2's
  //   second $ figure after the capital). Step 3 repeats weekly, step 4 restates the same capital
  //   ("the $N stays in the position"), steps 5-6 charge no fee — none of those enter the total.
  // - one-off time adds the minute figures in steps 1, 2, 5 and 6; step 3 is weekly, step 4 is a
  //   hold in days. A step that does not parse contributes nothing and is shown verbatim instead.
  // The breakdown fields below only decompose those same parsed figures, so a reader can see where
  // each total comes from: step 1's cost names the main chain and its fee; step 2's cost wording
  // names the fee shape (a bridge fee, two legs, a hedge, network or deposit fees, else one plain
  // transaction), and a repeated action on a second chain leaves its fee as the remainder after the
  // main-chain part. The capital's TVL tier, the weekly chain rotation and the hold's check-in
  // count are likewise read from the step text. If any piece does not parse, the breakdown is null
  // and the totals above still stand on their own.
  function farmSummary(steps) {
    var parts = steps.map(splitStep);
    var cap = dollars(parts[1].cost)[0];
    var fee1 = dollars(parts[0].cost)[0];
    var fee2 = dollars(parts[1].cost)[1];
    var oneOff = 0, oneOffOk = true;
    [0, 1, 4, 5].forEach(function (i) {
      var m = minutesOf(parts[i].time);
      if (m === null) oneOffOk = false; else oneOff += m;
    });
    var mainMatch = /first transaction on (.+)$/.exec(parts[0].cost);
    var mainChain = mainMatch ? mainMatch[1] : null;
    var repeatMatch = /with a small amount on (.+?) so the wallet is active on two of its (\d+) chains/.exec(parts[1].action);
    var repeat = repeatMatch ? { chain: repeatMatch[1], chains: Number(repeatMatch[2]) } : null;
    var feeKind = 'plain', feeMult = 1, feeSurcharge = 0, surchargeLabel = '';
    if (parts[1].cost.indexOf('bridge fee and gas') >= 0) { feeKind = 'bridge'; feeSurcharge = 3; surchargeLabel = 'bridge fee'; }
    else if (parts[1].cost.indexOf('split across the two legs') >= 0) { feeKind = 'legs'; feeMult = 2; }
    else if (parts[1].cost.indexOf('network fees') >= 0) { feeKind = 'network'; feeSurcharge = 2; surchargeLabel = 'network fee'; }
    else if (parts[1].cost.indexOf('gas and deposit fees') >= 0) { feeKind = 'deposit'; feeSurcharge = 1; surchargeLabel = 'deposit fee'; }
    else if (parts[1].action.indexOf('open one small hedge') >= 0) { feeKind = 'hedge'; feeMult = 2; }
    var fee2Parts = null, repeatFee = null;
    if (fee1 !== undefined && fee2 !== undefined && mainChain) {
      var residual = fee2 - (fee1 * feeMult + feeSurcharge);
      if (repeat ? (residual >= 1 && residual <= 4) : residual === 0) {
        fee2Parts = [];
        if (feeKind === 'legs') fee2Parts.push({ label: 'two legs on ' + mainChain + ' (2 x $' + fee1 + ')', amount: fee1 * 2 });
        else if (feeKind === 'hedge') fee2Parts.push({ label: 'margin deposit and hedge on ' + mainChain + ' (2 x $' + fee1 + ')', amount: fee1 * 2 });
        else fee2Parts.push({ label: 'gas on ' + mainChain + ' ($' + fee1 + ')', amount: fee1 });
        if (feeSurcharge > 0) fee2Parts.push({ label: surchargeLabel + ' ($' + feeSurcharge + ')', amount: feeSurcharge });
        if (repeat) { repeatFee = residual; fee2Parts.push({ label: 'repeat on ' + repeat.chain + ' ($' + residual + ')', amount: residual }); }
      }
    }
    var capitalTier = null;
    if (cap === 250) capitalTier = 'TVL of at least $1B';
    else if (cap === 200) capitalTier = 'TVL from $300M to $1B';
    else if (cap === 150) capitalTier = 'TVL from $100M to $300M';
    else if (cap === 100) capitalTier = 'TVL from $50M to $100M';
    else if (cap === 80) capitalTier = 'TVL from $20M to $50M';
    else if (cap === 60) capitalTier = 'TVL from $10M to $20M';
    else if (cap === 50) capitalTier = 'TVL under $10M';
    var rotMatch = /alternating between (.+?) and (.+?)\.$/.exec(parts[2].action);
    var weeklyRotation = rotMatch ? { a: rotMatch[1], b: rotMatch[2] } : null;
    var weeklyDirection = parts[2].action.indexOf('alternating direction') >= 0;
    var weeklyFee = dollars(parts[2].cost)[0];
    var weeklyKind = 'weekly';
    if (parts[2].cost.indexOf('a few cents') >= 0) weeklyKind = 'cents';
    else if (parts[2].cost.indexOf('only when you rebalance') >= 0) weeklyKind = 'rebalance';
    else if (parts[2].cost.indexOf('no fee to check') >= 0) weeklyKind = 'check-free';
    else if (parts[2].cost.indexOf('bridge fee and gas a week') >= 0) weeklyKind = 'bridge';
    var triggerMatch = /only if you (.+)$/.exec(parts[2].cost);
    var t1 = minutesOf(parts[0].time), t2 = minutesOf(parts[1].time), t5 = minutesOf(parts[4].time), t6 = minutesOf(parts[5].time);
    var checkMatch = /about (\d+) weekly check-ins/.exec(parts[3].action);
    var plannedMatch = /about (\d+) planned actions/.exec(parts[5].action);
    return {
      capital: cap === undefined ? null : cap,
      oneTimeFees: (fee1 === undefined || fee2 === undefined) ? null : fee1 + fee2,
      weeklyCost: parts[2].cost,
      oneOffMinutes: oneOffOk ? oneOff : null,
      hold: parts[3].time,
      weeklyTime: parts[2].time,
      mainChain: mainChain,
      fee1: fee1 === undefined ? null : fee1,
      fee2: fee2 === undefined ? null : fee2,
      feeKind: feeKind,
      fee2Parts: fee2Parts,
      repeat: repeat,
      repeatFee: repeatFee,
      capitalTier: capitalTier,
      weeklyRotation: weeklyRotation,
      weeklyDirection: weeklyDirection,
      weeklyKind: weeklyKind,
      weeklyFee: weeklyFee === undefined ? null : weeklyFee,
      weeklyTrigger: triggerMatch ? triggerMatch[1] : null,
      timeParts: (t1 === null || t2 === null || t5 === null || t6 === null) ? null : { step1: t1, step2: t2, step5: t5, step6: t6 },
      holdCheckIns: checkMatch ? Number(checkMatch[1]) : null,
      plannedActions: plannedMatch ? Number(plannedMatch[1]) : null
    };
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'rank') { av = a.rank; bv = b.rank; }
      else if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor. Implied value is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  // A compact aggregate view of the pre-token board: the ten largest implied values as bars scaled
  // to rank 1. It reads the same DATA.rows the table renders and opens the same detail drawer.
  function topTen() {
    var top = DATA.rows.slice().sort(function (a, b) { return a.rank - b.rank; }).slice(0, 10);
    var max = top.length ? top[0].implied_value_usd : 1;
    return el('section', { class: 'panel top10', 'aria-label': 'Top 10 by implied value' },
      el('div', { class: 'top10-head' },
        el('h2', { text: 'Top 10 by implied value' }),
        el('span', { class: 'sub', text: 'Bars scale to rank 1; select a row for details' })
      ),
      top.map(function (r, i) {
        var pct = Math.max(2, Math.round((r.implied_value_usd / max) * 100));
        return el('button', {
          class: 'top10-row' + (i === 0 ? ' top' : ''), type: 'button',
          'aria-label': 'Open details for rank ' + r.rank + ' ' + r.name + ', implied value ' + fmtUsd(r.implied_value_usd),
          onclick: function () { openDetail(r.slug); }
        },
          el('span', { class: 'num top10-rank', text: String(r.rank) }),
          el('span', { class: 'top10-name', text: r.name }),
          el('span', { class: 'top10-track', 'aria-hidden': 'true' }, el('i', { style: 'width:' + pct + '%' })),
          el('span', { class: 'num top10-value', text: fmtUsd(r.implied_value_usd) })
        );
      })
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', 'aria-live': 'polite', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    var active = state.sort === key;
    return el('th', { scope: 'col', 'aria-sort': active ? (state.dir < 0 ? 'descending' : 'ascending') : null },
      el('button', { type: 'button', 'aria-label': 'Sort by ' + label + (active ? (state.dir < 0 ? ', currently descending' : ', currently ascending') : ''), onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; } render(); } },
        label,
        active ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' ↓' : ' ↑' }) : null
      )
    );
  }

  // The table names the first two chains and counts the rest, so a protocol on many chains does
  // not read as a two-chain protocol; the detail page lists every chain.
  function chainLabel(r) {
    if (!r.chains || !r.chains.length) return 'an unnamed chain';
    var shown = r.chains.slice(0, 2).join(', ');
    return r.chains.length > 2 ? shown + ' +' + (r.chains.length - 2) + ' more' : shown;
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      var filterBits = [];
      if (state.q.trim()) filterBits.push('search "' + state.q.trim() + '"');
      if (state.category !== 'all') filterBits.push('category ' + state.category);
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: (filterBits.length ? 'Nothing matches ' + filterBits.join(' and ') + '. ' : '') + 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; writeHash(); render(); } })
      ));
    }
    // The bar scale is the board's largest implied value, not the first row shown, so the bars stay
    // comparable under any sort order.
    var max = Math.max.apply(null, DATA.rows.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + chainLabel(r) })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols. Sort with the column headers, filter by category or search; select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + chainLabel(r) }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x ' + m.base_multiple + ' x (1 + ' + m.growth_weight + ' x tanh(change_7d / 100)) x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x (1 + ' + m.chain_weight + ' x log2(min(chains, ' + m.chain_cap + '))) )'
      ),
      el('p', { class: 'sub', text: 'TVL and seven-day growth come from the snapshot. The growth curve is a tanh: it matches a plain percentage slope near 0%, but it has no hard cap, so a +60% week (x1.43) and a +4,448% week (x1.80) score differently, while the multiplier can never leave the range x0.20 to x1.80. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days, and three years of age earns the full maturity multiplier. Chain breadth counts how many chains the protocol runs on, log-scaled and capped at ' + m.chain_cap + ' chains (at most +16%). Category does not enter the value: it groups the board and picks the farm plan, and no per-category coefficient is fitted. The early radar is every pre-token protocol below the watchlist floor, by TVL, and the live-token protocols are set aside with their market caps shown.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    var closeBtn = el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } });
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      closeBtn
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Chain multiplier' }), el('b', { class: 'num', text: String(row.chain_multiplier) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(impliedOf(row, DATA.model)) + (impliedOf(row, DATA.model) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' }),
      // Each multiplier as a bar against its own maximum, so the three adjustments compare at a glance.
      el('div', { class: 'multbars' }, [['Growth', row.growth_multiplier, 1.8], ['Maturity', row.maturity_multiplier, 1.1], ['Chain breadth', row.chain_multiplier, 1.16]].map(function (m) {
        var v = Number(m[1]);
        var pct = isFinite(v) ? Math.max(3, Math.min(100, Math.round(v / m[2] * 100))) : 0;
        return el('div', { class: 'multbar' },
          el('span', { text: m[0] }),
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + pct + '%' })),
          el('b', { class: 'num', text: 'x' + String(m[1]) })
        );
      })),
      el('p', { class: 'sub', text: 'Bars show each multiplier against its maximum: growth x1.80, maturity x1.10, chain breadth x1.16.' })
    ));
    // Snapshot figures, at the precision board.json carries them (full dollars, unrounded change).
    var listed = row.listed_at ? row.listed_at : 'not listed';
    var ageRaw = row.age_days === null || row.age_days === undefined
      ? 'unknown — the model counts 365 days'
      : row.age_days + ' days';
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Snapshot figures' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtFullUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day change' }), el('b', { class: 'num', text: fmtRawPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Listed' }), el('b', { class: 'num', text: listed })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: ageRaw })),
        el('div', null, el('span', { text: 'Rank' }), el('b', { class: 'num', text: row.rank + ' of ' + DATA.board_size })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtFullUsd(row.implied_value_usd) }))
      ),
      row.change_7d === null ? el('p', { class: 'sub', text: 'No seven-day change in the snapshot for this protocol; the model scores its growth as 0%.' }) : null
    ));
    // Every chain the protocol runs on, from the same row — not just the first two the table shows.
    var chainCount = (row.chains || []).length;
    var chainNote = chainCount > 16
      ? 'The model counts 16 of these ' + chainCount + ' chains (log-scaled, capped at 16 — at most +16% to implied value).'
      : 'The model counts all ' + chainCount + (chainCount === 1 ? ' chain' : ' chains') + ' (log-scaled, capped at 16 — at most +16% to implied value).';
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Chains (' + chainCount + ')' }),
      el('p', { class: 'chains-list', text: chainCount ? row.chains.join(', ') : 'No chain listed.' }),
      el('p', { class: 'sub', text: chainNote })
    ));
    // Same-category protocols, ranked by the same board.
    var peers = DATA.rows.filter(function (r) { return (r.category || 'Other') === (row.category || 'Other'); })
      .sort(function (a, b) { return a.rank - b.rank; });
    var peerPos = peers.findIndex(function (r) { return r.slug === row.slug; }) + 1;
    var peerHead = peers.length === 1
      ? 'The only ' + (row.category || 'Other') + ' protocol on the board.'
      : 'Rank ' + peerPos + ' of ' + peers.length + ' in ' + (row.category || 'Other') + '.';
    var peerBody = el('tbody');
    peers.forEach(function (p) {
      peerBody.appendChild(el('tr', { 'data-current': p.slug === row.slug ? 'true' : 'false' },
        el('td', null, el('b', { text: p.name }), p.slug === row.slug ? el('span', { class: 'sub', text: ' (this protocol)' }) : null),
        el('td', { class: 'num', text: String(p.rank) }),
        el('td', { class: 'num', text: fmtUsd(p.tvl_usd) }),
        el('td', { class: 'num', text: fmtUsd(p.implied_value_usd) })
      ));
    });
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Same-category protocols' }),
      el('p', { class: 'sub', text: peerHead }),
      el('div', { class: 'peer-wrap' },
        el('table', null,
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Protocol' }),
            el('th', { scope: 'col', text: 'Rank' }),
            el('th', { scope: 'col', text: 'TVL' }),
            el('th', { scope: 'col', text: 'Implied value' })
          )),
          peerBody
        )
      )
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    // Cost and time totals for the six steps above, read off those step strings (see farmSummary),
    // with a short breakdown of where each total comes from.
    var sum = farmSummary(steps);
    var notes = [];
    if (sum.capital !== null && sum.capitalTier) notes.push('Capital ' + fmtUsd(sum.capital) + ' is the tier for ' + sum.capitalTier + ' (seven TVL tiers, $50 to $250).');
    if (sum.fee2Parts && sum.fee1 !== null && sum.fee2 !== null) {
      var rateLabel = sum.fee1 === 4 ? 'the $4 Ethereum rate' : sum.fee1 === 3 ? 'the $3 Bitcoin rate' : sum.fee1 === 1 ? 'the $1 low-fee-chain rate' : 'the $2 default rate';
      notes.push('One-time fees: step 1 about $' + sum.fee1 + ' on ' + sum.mainChain + ' (' + rateLabel + '); step 2 about $' + sum.fee2 + ' = ' + sum.fee2Parts.map(function (p) { return p.label; }).join(' + ') + '.');
    }
    if (sum.timeParts && sum.oneOffMinutes !== null) {
      var tp = sum.timeParts;
      var s2txt = sum.repeat ? tp.step2 + ' (' + (tp.step2 - 5) + ' + 5 for the repeat on ' + sum.repeat.chain + ')' : String(tp.step2);
      var s5txt = tp.step5 > 10 ? tp.step5 + ' (10 + ' + (tp.step5 - 10) + ' for checking rewards across chains)' : String(tp.step5);
      notes.push('One-off time: step 1 ' + tp.step1 + ' + step 2 ' + s2txt + ' + step 5 ' + s5txt + ' + step 6 ' + tp.step6 + ' = ' + sum.oneOffMinutes + ' minutes.');
    }
    var weeklyNote = sum.weeklyRotation
      ? 'The weekly action alternates between ' + sum.weeklyRotation.a + ' and ' + sum.weeklyRotation.b + ', so both chains stay active.'
      : sum.weeklyDirection ? 'The weekly bridge alternates direction.' : 'The weekly action does not rotate chains.';
    if (sum.weeklyKind === 'check-free' && sum.weeklyFee !== null && sum.weeklyTrigger) weeklyNote += ' Checking is free; about $' + sum.weeklyFee + ' applies only if you ' + sum.weeklyTrigger + '.';
    else if (sum.weeklyKind === 'rebalance' && sum.weeklyFee !== null) weeklyNote += ' The $' + sum.weeklyFee + ' weekly fee applies only when you rebalance.';
    else if (sum.weeklyKind === 'cents') weeklyNote += ' Weekly cost is a few cents of fees.';
    else if (sum.weeklyKind === 'bridge' && sum.weeklyFee !== null) weeklyNote += ' Weekly cost is about $' + sum.weeklyFee + ' of bridge fee and gas.';
    notes.push(weeklyNote);
    if (sum.holdCheckIns !== null) notes.push('The ' + sum.hold + ' hold covers about ' + sum.holdCheckIns + ' weekly check-ins' + (sum.plannedActions !== null ? ' (' + sum.plannedActions + ' planned actions in the farm log)' : '') + '.');
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm cost and time' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Capital to deploy' }), el('b', { class: 'num', text: sum.capital === null ? 'n/a' : fmtUsd(sum.capital) })),
        el('div', null, el('span', { text: 'One-time gas and fees' }), el('b', { class: 'num', text: sum.oneTimeFees === null ? 'n/a' : 'about $' + sum.oneTimeFees })),
        el('div', null, el('span', { text: 'Weekly cost' }), el('b', { class: 'num', text: sum.weeklyCost || 'n/a' })),
        el('div', null, el('span', { text: 'One-off time (steps 1, 2, 5, 6)' }), el('b', { class: 'num', text: sum.oneOffMinutes === null ? 'n/a' : sum.oneOffMinutes + ' minutes' })),
        el('div', null, el('span', { text: 'Hold' }), el('b', { class: 'num', text: sum.hold || 'n/a' })),
        el('div', null, el('span', { text: 'Weekly time' }), el('b', { class: 'num', text: sum.weeklyTime || 'n/a' }))
      ),
      notes.length ? el('ul', { class: 'farm-notes' }, notes.map(function (n) { return el('li', { text: n }); })) : null,
      el('p', { class: 'sub', text: 'Totals are read from the six step strings above, so the total is approximate; step 3 repeats every week; step 4 restates the same capital, not new money; steps 5–6 charge no fee.' })
    ));
    var wasOpen = dialog.open;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    if (!wasOpen) closeBtn.focus();
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    if (state.tab === 'pre-token') shell.appendChild(topTen());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
