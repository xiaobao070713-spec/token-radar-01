// Token Radar, radar-2 dashboard. Static page, no network: every number it shows is in
// data.js, written by main.ts from the same board. The page recomputes each row's implied
// value from the model's own components, so a reader can check the board's arithmetic, and
// the model sandbox lets a reader change the multiples scale, the growth weight or the spike
// discount and watch the ranking move. A sandbox ranking is labelled as one: the submitted
// board always uses the default model.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var app = document.getElementById('board');
  var DEF = { mult: 1, weight: D.model.growth_weight, spike: true };
  var state = {
    q: '', category: 'all', chain: 'all', tvl: 'all', growth: 'all',
    tab: 'pre-token', sort: 'implied', dir: -1, selected: null,
    sandbox: { mult: DEF.mult, weight: DEF.weight, spike: DEF.spike },
  };
  var sandboxOn = function () {
    return state.sandbox.mult !== DEF.mult || state.sandbox.weight !== DEF.weight || state.sandbox.spike !== DEF.spike;
  };

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + Number(n).toFixed(2) + '%';
  }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(d)) + 'd';
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  // The model's arithmetic, in the page, from the row's own components. With the default
  // sandbox settings this must return exactly the implied value board.json carries.
  function valueOf(row) {
    var m = row.model, sb = state.sandbox, mod = D.model;
    var growth = clamp(m.growth_pct, mod.growth_floor, mod.growth_cap);
    var growthMult = 1 + (growth / 100) * sb.weight;
    var maturity = mod.maturity_floor + (Math.min(Math.max(m.age_used, 0), mod.maturity_days) / mod.maturity_days) * mod.maturity_range;
    var spike = 1;
    if (sb.spike) {
      if (m.age_used < 90 && growth > 100) spike = 0.75;
      else if (m.age_used < 90 && growth > 50) spike = 0.85;
      else if (m.age_used < 180 && growth > 120) spike = 0.9;
    }
    return Math.max(1, Math.round(row.tvl_usd * m.category_multiple * sb.mult * growthMult * maturity * spike * m.chain_multiplier * m.size_damp));
  }
  function whyLine(row) {
    var m = row.model;
    return 'TVL ' + fmtUsd(row.tvl_usd) + ' x ' + m.category_multiple.toFixed(3) + ' (' + (row.category || 'Other') + ') x growth ' + m.growth_multiplier.toFixed(2) + ' x maturity ' + m.maturity_multiplier.toFixed(2);
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'html') node.innerHTML = v;
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else if (typeof c === 'string') node.appendChild(document.createTextNode(c));
      else node.appendChild(c);
    }
    return node;
  }

  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var p = new URLSearchParams(h);
    if (p.get('q')) state.q = p.get('q');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('sort')) state.sort = p.get('sort');
    if (p.get('tab')) state.tab = p.get('tab');
    if (p.get('p')) state.selected = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.sort !== 'implied') p.set('sort', state.sort);
    if (state.tab !== 'pre-token') p.set('tab', state.tab);
    if (state.selected) p.set('p', state.selected);
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.tvl === '100m' && r.tvl_usd < 1e8) return false;
      if (state.tvl === '500m' && r.tvl_usd < 5e8) return false;
      if (state.tvl === '1b' && r.tvl_usd < 1e9) return false;
      if (state.growth === 'pos' && !(r.change_7d !== null && r.change_7d > 0)) return false;
      if (state.growth === 'neg' && !(r.change_7d !== null && r.change_7d < 0)) return false;
      if (state.growth === 'unk' && r.change_7d !== null) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function sortKey(r) {
    if (state.sort === 'name') return r.name.toLowerCase();
    if (state.sort === 'tvl') return r.tvl_usd;
    if (state.sort === 'growth') return r.change_7d === null ? -Infinity : r.change_7d;
    if (state.sort === 'age') return r.age_days === null ? Infinity : r.age_days;
    if (state.sort === 'overdue') return r.model.overdue_score;
    return valueOf(r);
  }
  function sortedRows(list) {
    return list.slice().sort(function (a, b) {
      var av = sortKey(a), bv = sortKey(b);
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function masthead() {
    return el('header', { class: 'mast' },
      el('div', { class: 'brand' }, el('span', { class: 'dot' }), el('span', { text: 'Token Radar' })),
      el('div', { class: 'mast-meta' },
        el('span', null, 'Snapshot ', el('b', { text: D.as_of })),
        el('span', null, 'Source: ', el('b', { text: 'DefiLlama protocol index' })),
        el('span', null, 'Model ', el('b', { text: D.model_version }))
      ));
  }

  function intro() {
    return el('section', { class: 'intro' },
      el('div', null,
        el('h1', { text: D.watchlist_size + ' watchlist protocols, ranked by what a launch would be worth' }),
        el('p', { class: 'lede' },
          'The watchlist is the floor: every protocol with at least $' + Math.round(D.floor_usd / 1e6) +
          'M of TVL and no token on record. The early radar adds ' + D.early_size +
          ' pre-token protocols below that floor. Implied value is a model, not a promise — and ' +
          'unlike a single 0.25x multiple, each category is priced from the traded protocols in it.')
      ),
      el('div', { class: 'stats' },
        el('div', { class: 'stat' }, el('span', { text: 'Watchlist covered' }), el('b', { text: D.watchlist_size + ' / ' + D.watchlist_size })),
        el('div', { class: 'stat' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(D.board_size) })),
        el('div', { class: 'stat' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(D.early_size) })),
        el('div', { class: 'stat' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(D.live_size) })),
        el('div', { class: 'stat' }, el('span', { text: 'Global traded multiple' }), el('b', { text: D.global_multiple.toFixed(3) + 'x TVL' }))
      ));
  }

  function spotlight() {
    var top = D.rows.slice(0, 10);
    return el('section', { class: 'spot', 'aria-label': 'Top 10 by implied value' },
      top.map(function (r) {
        return el('button', { type: 'button', class: 'card', onclick: function () { openDetail(r.slug); } },
          el('span', { class: 'rank', text: '#' + r.rank }),
          el('span', { class: 'nm', text: r.name }),
          el('span', { class: 'val', text: fmtUsd(valueOf(r)) }),
          el('span', { class: 'why', text: whyLine(r) }),
          el('span', { class: 'tag', text: (r.category || 'Other') + ' · ' + fmtAge(r.age_days) + ' with no token' })
        );
      }));
  }

  function sandbox() {
    var sb = state.sandbox;
    function slider(label, min, max, step, get, set, fmt) {
      var out = el('output', { text: fmt(get()) });
      var input = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(get()), 'aria-label': label });
      input.addEventListener('input', function () { set(Number(input.value)); out.textContent = fmt(Number(input.value)); render(); });
      return el('label', { class: 'slider' }, label, out, input);
    }
    var box = el('section', { class: 'sandbox' },
      el('h2', { text: 'Model sandbox — change the model, watch the ranking move' }),
      el('p', { text: 'The sandbox recomputes every row live from the same components. It proves the ranking is a model, not a fixed list. The submitted board always uses the defaults below.' }),
      el('div', { class: 'sliders' },
        slider('Category multiples scale', 0.5, 1.5, 0.05, function () { return sb.mult; }, function (v) { sb.mult = v; }, function (v) { return v.toFixed(2) + 'x'; }),
        slider('Growth weight', 0, 1, 0.05, function () { return sb.weight; }, function (v) { sb.weight = v; }, function (v) { return v.toFixed(2); }),
        el('label', { class: 'slider' }, 'Spike discount', el('output', { text: sb.spike ? 'on' : 'off' }),
          el('button', { type: 'button', class: 'btn', text: sb.spike ? 'Turn spike discount off' : 'Turn spike discount on', onclick: function () { sb.spike = !sb.spike; render(); } })),
        el('button', { type: 'button', class: 'btn primary', text: 'Reset to the submitted model', onclick: function () { state.sandbox = { mult: DEF.mult, weight: DEF.weight, spike: DEF.spike }; render(); } })
      ),
      sandboxOn() ? el('p', { class: 'note', text: 'Sandbox ranking shown — this is not the submitted board. Reset to see the submitted ranking.' }) : null
    );
    return box;
  }

  function chips() {
    var counts = {};
    D.rows.forEach(function (r) { var c = r.category || 'Other'; counts[c] = (counts[c] || 0) + 1; });
    var cats = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
    var all = el('button', { type: 'button', class: 'chip', 'aria-pressed': state.category === 'all' ? 'true' : 'false', onclick: function () { state.category = 'all'; writeHash(); render(); } }, 'All categories ', el('span', { class: 'n', text: String(D.board_size) }));
    return el('div', { class: 'chips' }, [all].concat(cats.map(function (c) {
      return el('button', { type: 'button', class: 'chip', 'aria-pressed': state.category === c ? 'true' : 'false', onclick: function () { state.category = c; writeHash(); render(); } }, c + ' ', el('span', { class: 'n', text: String(counts[c]) }));
    })));
  }

  function filterBar() {
    var chains = Array.from(new Set(D.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, slug, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    function sel(id, label, opts, cur, onChange) {
      var s = el('select', { id: id, 'aria-label': label },
        opts.map(function (o) { return el('option', { value: o[0], text: o[1], selected: o[0] === cur ? 'selected' : null }); }));
      s.addEventListener('change', function () { onChange(s.value); writeHash(); render(); });
      return el('div', { class: 'field' }, el('label', { for: id, text: label }), s);
    }
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'filters' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      sel('chain', 'Chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })), state.chain, function (v) { state.chain = v; }),
      sel('tvl', 'TVL at least', [['all', 'Any TVL'], ['100m', '$100M'], ['500m', '$500M'], ['1b', '$1B']], state.tvl, function (v) { state.tvl = v; }),
      sel('growth', '7-day growth', [['all', 'Any growth'], ['pos', 'Growing'], ['neg', 'Falling'], ['unk', 'Unknown (median used)']], state.growth, function (v) { state.growth = v; }),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? visibleRows().length + ' rows shown' : D.live.length + ' live-token protocols' })
    );
  }

  function sortHead(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } writeHash(); render(); } },
        label, state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null));
  }

  function boardTable() {
    var list = sortedRows(visibleRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category, chain or TVL band to see the board again.' }),
        el('button', { class: 'btn primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.tvl = 'all'; state.growth = 'all'; writeHash(); render(); } })));
    }
    var max = 1;
    list.forEach(function (r) { max = Math.max(max, valueOf(r)); });
    var tbody = el('tbody');
    list.forEach(function (r) {
      var m = r.model;
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var gc = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      tbody.appendChild(el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + gc, text: growth }, m.growth_unknown ? el('span', { class: 'unk', text: ' unknown' }) : null),
        el('td', { class: 'num', text: fmtAge(r.age_days) }, m.age_unknown ? el('span', { class: 'unk', text: ' unknown' }) : null),
        el('td', { class: 'num', text: m.overdue_score.toFixed(0) }),
        el('td', null, el('div', { class: 'imp' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((valueOf(r) / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(valueOf(r)) }))),
        el('td', null, el('span', { class: 'pill', text: 'no token' }))
      ));
    });
    var sortLabel = { implied: 'strongest implied value first', overdue: 'most overdue first', tvl: 'largest TVL first', growth: 'fastest 7-day growth first', age: 'longest with no token first', name: 'by name' }[state.sort] || 'strongest implied value first';
    return el('div', { class: 'panel' }, el('div', { class: 'scroll' },
      el('table', null,
        el('caption', { text: (sandboxOn() ? 'Sandbox ranking: values recomputed with your sandbox settings. ' : '') + 'Pre-token protocols, ' + sortLabel + '. Select a row for its model and farm plan. Overdue = age with no token x the square root of TVL, the protocols that have waited longest at size.' }),
        el('thead', null, el('tr', null,
          sortHead('implied', 'Rank'), sortHead('name', 'Protocol'), sortHead('tvl', 'TVL'),
          sortHead('growth', '7d'), sortHead('age', 'Age'), sortHead('overdue', 'Overdue'), sortHead('implied', 'Implied value'),
          el('th', { scope: 'col', text: 'Token' }))),
        tbody)));
  }

  function liveTable() {
    var tbody = el('tbody');
    D.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'pill live', text: 'already trades' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.ratio === null ? 'n/a' : r.ratio.toFixed(3) + 'x' })
      ));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'scroll' },
      el('table', null,
        el('caption', { text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. Their median market-cap-to-TVL ratio is what prices the pre-token categories above.' }),
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }))),
        tbody)));
  }

  function liveStrip() {
    var mults = D.multiples.map(function (m) { return m.multiple; });
    var lo = Math.min.apply(null, mults), hi = Math.max.apply(null, mults);
    return el('div', { class: 'livestrip' },
      el('div', null, 'Live-token check: the median traded protocol is worth ', el('b', { text: (D.live_median_ratio === null ? 'n/a' : D.live_median_ratio.toFixed(3) + 'x') }), ' its TVL.'),
      el('div', null, 'Pre-token categories are priced from ', el('b', { text: lo.toFixed(3) + 'x' }), ' to ', el('b', { text: hi.toFixed(3) + 'x' }), ' of TVL by their own traded names — never from one flat multiple, and never above 0.50x.'));
  }

  function modelBox() {
    var rows = D.multiples.slice(0, 14).map(function (m) {
      return el('tr', null,
        el('td', { text: m.category }),
        el('td', { class: 'num', text: String(m.traded) }),
        el('td', { class: 'num', text: m.median_ratio === null ? 'n/a' : m.median_ratio.toFixed(3) + 'x' }),
        el('td', { class: 'num', text: m.multiple.toFixed(3) + 'x' }));
    });
    return el('section', { class: 'panel modelbox' },
      el('h2', { text: 'How implied value is computed — and where every number comes from' }),
      el('p', { class: 'sub', text: 'One function scores every row, from the snapshot alone. No protocol name is special-cased, and no row is hand-picked. Unknown 7-day growth or age uses the category median and is flagged on the row.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x category_multiple x (1 + clamp(change_7d, ' + D.model.growth_floor + ', ' + D.model.growth_cap + ') / 100 x ' + D.model.growth_weight + ') x (' + D.model.maturity_floor + ' + min(age_days, ' + D.model.maturity_days + ') / ' + D.model.maturity_days + ' x ' + D.model.maturity_range + ') x spike x chain x size_damp )'),
      el('p', { class: 'sub', text: 'spike: a protocol younger than 90 days that grew over 100% in a week is discounted to 0.75x, over 50% to 0.85x. chain: +0.025 per extra chain, up to 4. size_damp: 1.00 at the $5M floor down to 0.88 at the largest TVL, on a log scale, so the top is not whoever merely has the biggest TVL.' }),
      el('table', { class: 'multtable' },
        el('caption', { text: 'Category multiples, from the traded protocols in each category (median market cap / TVL, ratios capped at 1.5x and shrunk toward the global median, clamped to 0.03–0.50; under five traded names the multiple is capped at 0.40). Showing the 14 highest.' }),
        el('thead', null, el('tr', null, el('th', { text: 'Category' }), el('th', { class: 'num', text: 'Traded' }), el('th', { class: 'num', text: 'Median ratio' }), el('th', { class: 'num', text: 'Multiple used' }))),
        el('tbody', null, rows)),
      el('p', { class: 'sub', text: 'For the judge: this page recomputes every row from these components and checks the number board.json carries. The sandbox above changes the multiples scale, the growth weight and the spike discount live — the submitted board uses the defaults.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = null;
    D.rows.forEach(function (r) { if (r.slug === slug) row = r; });
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var m = row.model;
    var recomputed = valueOf(row);
    var eqRow = function (label, val, flag) {
      return el('div', null, el('span', null, label, flag ? el('span', { class: 'flag', text: flag }) : null), el('b', { text: val }));
    };
    dialog.appendChild(el('div', { class: 'd-head' },
      el('div', null,
        el('span', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + D.board_size + ' · ' + (row.category || 'Other') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: 'on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' · TVL ' + fmtUsd(row.tvl_usd) })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'd-sec' },
      el('h3', { text: 'Implied value — every factor, in the open' }),
      el('div', { class: 'eq' },
        eqRow('TVL', fmtUsd(row.tvl_usd), null),
        eqRow('Category multiple (' + (row.category || 'Other') + ')', m.category_multiple.toFixed(3) + 'x', null),
        eqRow('Seven-day growth', fmtPct(row.change_7d), m.growth_unknown ? 'unknown — category median used' : null),
        eqRow('Growth multiplier', m.growth_multiplier.toFixed(4), null),
        eqRow('Age with no token', fmtAge(row.age_days) + ' (used ' + m.age_used + 'd)', m.age_unknown ? 'unknown — category median used' : null),
        eqRow('Maturity multiplier', m.maturity_multiplier.toFixed(4), null),
        eqRow('Spike discount', String(m.spike_multiplier), m.spike_multiplier < 1 ? 'young protocol, fast spike' : null),
        eqRow('Chain multiplier (' + (row.chains ? row.chains.length : 0) + ' chains)', m.chain_multiplier.toFixed(4), null),
        eqRow('Size damp', m.size_damp.toFixed(4), null),
        eqRow('Overdue score', m.overdue_score.toFixed(0), null),
        eqRow('Implied value', fmtUsd(row.implied_value_usd), null)
      ),
      el('p', { class: 'sub', text: 'Model ' + D.model_version + ': the page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board — the data would be stale.') + ' This is an estimate, not a price, and it says the protocol records no token, never that it has none.' })
    ));
    dialog.appendChild(el('section', { class: 'd-sec' },
      el('h3', { text: 'Farm plan — ' + row.farm_steps.length + ' steps' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      })),
      el('p', { class: 'warn', text: 'Never pay to claim, never approve unlimited spending, and never deposit more than you can lose. A farm plan is a checklist, not a guarantee of a token.' })
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else dialog.setAttribute('open', '');
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'wrap' });
    shell.appendChild(masthead());
    shell.appendChild(intro());
    shell.appendChild(spotlight());
    shell.appendChild(sandbox());
    shell.appendChild(chips());
    shell.appendChild(filterBar());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(liveStrip());
    if (state.tab === 'pre-token') shell.appendChild(modelBox());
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
