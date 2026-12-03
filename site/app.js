import { rank, rateLabel, capLabel, periodLabel } from './engine.js';

const app = document.getElementById('app');
let DATA = null;
let byId = {};
let merchantById = {};
let categoryById = {};
let issuerById = {};

// Calculator state survives navigation between views.
const state = { amount: 5000, where: 'c:online_shopping', mode: 'online', includeVia: false, search: '', issuer: '', mine: loadMine() };

// The reader's own cards, remembered in this browser only.
function loadMine() {
  try {
    const v = JSON.parse(localStorage.getItem('my-cards') ?? '[]');
    return new Set(Array.isArray(v) ? v : []);
  } catch {
    return new Set();
  }
}
function saveMine() {
  try {
    localStorage.setItem('my-cards', JSON.stringify([...state.mine]));
  } catch {
    /* storage unavailable: the choice lasts for this visit */
  }
}

/* ---------- helpers ---------- */

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const inr = (n, digits = 0) =>
  '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const money = (n) => inr(n, Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2);
const num = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const unknown = '<span class="unknown">not verified</span>';
const orUnknown = (v, fmt = (x) => x) => (v == null ? unknown : fmt(v));
const issuerName = (id) => issuerById[id]?.name ?? id;
const unitName = (cur) => cur.name || (cur.type === 'miles' ? 'miles' : 'points');

function matchText(match) {
  const parts = [];
  if (match.merchants?.length) parts.push(match.merchants.map((m) => merchantById[m]?.name ?? m).join(', '));
  if (match.categories?.length) parts.push(match.categories.map((c) => categoryById[c]?.name ?? c).join(', '));
  if (match.all_spend && !parts.length) parts.push('All spend');
  let text = parts.join('; ');
  if (match.modes) text += ` (${match.modes.join(' / ')} only)`;
  if (match.via) text += `, bought through ${match.via.name}`;
  return text;
}

function feeText(fee) {
  if (!fee || fee.amount_inr == null) return unknown;
  if (fee.amount_inr === 0) return 'Nil';
  return `${inr(fee.amount_inr)}${fee.gst_extra ? ' <small>+ GST</small>' : ''}`;
}

function sourceLink(card, idx) {
  const s = card.sources[idx];
  return s ? ` <a class="small" href="${esc(s.url)}" target="_blank" rel="noopener">[source]</a>` : '';
}

/* ---------- compare a spend ---------- */

function whereGroups() {
  return [
    { label: 'Type of spend', options: DATA.vocab.categories.map((c) => [`c:${c.id}`, c.name]) },
    {
      label: 'Specific merchant or app',
      options: [...DATA.vocab.merchants].sort((a, b) => a.name.localeCompare(b.name)).map((m) => [`m:${m.id}`, m.name]),
    },
  ];
}

function fitBlank(el) {
  // Size the inline amount field to its current text so the sentence reads naturally.
  const probe = document.createElement('span');
  probe.textContent = el.value || el.placeholder || '0';
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font:inherit;letter-spacing:inherit';
  el.parentNode.appendChild(probe);
  const pad = parseFloat(getComputedStyle(el).fontSize) * 0.34;
  el.style.width = `${Math.ceil(probe.getBoundingClientRect().width + pad)}px`;
  probe.remove();
}

/*
  Inline picker. A native <select> inherits the sentence's display size for its menu and
  lists every category and merchant at once, so the choices open in a small panel instead,
  at body size, with a filter box when the list is long.
*/
function pickerHtml({ id, label, groups, value, search }) {
  const current = groups.flatMap((g) => g.options).find(([v]) => v === value);
  let n = 0;
  const list = groups
    .map(
      (g) =>
        `${g.label ? `<li class="pick-group" role="presentation">${esc(g.label)}</li>` : ''}` +
        g.options
          .map(([v, text]) => `<li role="option" id="${id}-opt-${n++}" data-value="${esc(v)}" aria-selected="${v === value}">${esc(text)}</li>`)
          .join(''),
    )
    .join('');
  return `<span class="pick" data-pick="${id}"><button type="button" class="blank" id="${id}" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(label)}: ${esc(current?.[1] ?? '')}">${esc(current?.[1] ?? '')}</button><span class="pick-pop" hidden>${
    search ? `<input type="search" class="pick-search" placeholder="Search" aria-label="Filter ${esc(label.toLowerCase())}" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="${id}-list" />` : ''
  }<ul role="listbox" id="${id}-list" tabindex="-1" aria-label="${esc(label)}">${list}</ul><span class="pick-none" hidden>Nothing matches.</span></span></span>`;
}

function wirePicker(root, label, onChange) {
  const button = root.querySelector('button');
  const pop = root.querySelector('.pick-pop');
  const search = root.querySelector('.pick-search');
  const list = root.querySelector('ul');
  const none = root.querySelector('.pick-none');
  const options = [...list.querySelectorAll('[role=option]')];
  const keyTarget = search ?? list;
  let active = null;

  const visible = () => options.filter((o) => !o.hidden);
  const setActive = (o, scroll = true) => {
    active?.classList.remove('active');
    active = o ?? null;
    if (active) {
      active.classList.add('active');
      keyTarget.setAttribute('aria-activedescendant', active.id);
      if (scroll) active.scrollIntoView({ block: 'nearest' });
    } else keyTarget.removeAttribute('aria-activedescendant');
  };
  const filter = () => {
    const q = (search?.value ?? '').trim().toLowerCase();
    for (const o of options) o.hidden = q !== '' && !o.textContent.toLowerCase().includes(q);
    for (const g of list.querySelectorAll('.pick-group')) {
      let el = g.nextElementSibling;
      let any = false;
      while (el && !el.classList.contains('pick-group')) {
        if (!el.hidden) any = true;
        el = el.nextElementSibling;
      }
      g.hidden = !any;
    }
    const vis = visible();
    none.hidden = vis.length > 0;
    setActive(q ? vis[0] : vis.find((o) => o.getAttribute('aria-selected') === 'true') ?? vis[0]);
  };
  const close = (refocus) => {
    if (pop.hidden) return;
    pop.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    if (refocus) button.focus();
  };
  const outside = (e) => {
    if (!root.contains(e.target)) close(false);
  };
  const open = () => {
    pop.hidden = false;
    pop.style.left = '0px';
    button.setAttribute('aria-expanded', 'true');
    if (search) search.value = '';
    filter();
    // Keep the panel inside the viewport when the field sits near the right edge.
    const over = pop.getBoundingClientRect().right - (document.documentElement.clientWidth - 12);
    if (over > 0) pop.style.left = `${-over}px`;
    keyTarget.focus();
    document.addEventListener('pointerdown', outside, true);
  };
  const choose = (o) => {
    for (const x of options) x.setAttribute('aria-selected', String(x === o));
    button.textContent = o.textContent;
    button.setAttribute('aria-label', `${label}: ${o.textContent}`);
    close(true);
    onChange(o.dataset.value);
  };

  button.addEventListener('click', () => (pop.hidden ? open() : close(true)));
  button.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && pop.hidden) {
      e.preventDefault();
      open();
    }
  });
  search?.addEventListener('input', filter);
  list.addEventListener('click', (e) => {
    const o = e.target.closest('[role=option]');
    if (o) choose(o);
  });
  list.addEventListener('pointermove', (e) => {
    const o = e.target.closest('[role=option]');
    if (o && o !== active) setActive(o, false);
  });
  pop.addEventListener('keydown', (e) => {
    const vis = visible();
    const i = vis.indexOf(active);
    if (e.key === 'ArrowDown') setActive(vis[Math.min(i + 1, vis.length - 1)]);
    else if (e.key === 'ArrowUp') setActive(vis[Math.max(i - 1, 0)]);
    else if (e.key === 'Home' && !search) setActive(vis[0]);
    else if (e.key === 'End' && !search) setActive(vis[vis.length - 1]);
    else if (e.key === 'Enter') active && choose(active);
    else if (e.key === 'Escape') close(true);
    else if (e.key === 'Tab') return close(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
}

function renderSpend() {
  const modes = [
    ['online', 'online'],
    ['offline', 'in a store'],
    ['upi', 'by UPI on the card'],
    ['international', 'abroad'],
  ];
  app.innerHTML = `
    <form class="purchase" id="spend-form">
      <h1 class="sr-only">Compare what a purchase earns on each card</h1>
      <div class="sentence">
        I’m spending <span class="rupee">₹</span><label class="sr-only" for="amount">Amount in rupees</label><input class="blank" id="amount" name="amount" type="number" inputmode="numeric" min="1" step="1" value="${state.amount}" placeholder="0" />
        on ${pickerHtml({ id: 'where', label: 'Where the money is spent', groups: whereGroups(), value: state.where, search: true })},
        paying ${pickerHtml({ id: 'mode', label: 'How you pay', groups: [{ options: modes }], value: state.mode })}.
      </div>
      <label class="option">
        <input type="checkbox" id="via" name="via" ${state.includeVia ? 'checked' : ''} />
        Count the higher rates from bank portals and voucher stores when ranking
      </label>
    </form>
    ${mineHtml()}
    <div id="results" aria-live="polite"></div>`;
  wireMine();

  const form = document.getElementById('spend-form');
  const amount = form.amount;
  fitBlank(amount);
  document.fonts?.ready.then(() => fitBlank(amount));
  wirePicker(form.querySelector('[data-pick=where]'), 'Where the money is spent', (v) => {
    state.where = v;
    renderResults();
  });
  wirePicker(form.querySelector('[data-pick=mode]'), 'How you pay', (v) => {
    state.mode = v;
    renderResults();
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('input', (e) => {
    if (e.target.classList.contains('pick-search')) return;
    state.amount = Number(amount.value);
    state.includeVia = form.via.checked;
    fitBlank(amount);
    renderResults();
  });
  renderResults();
}

function currentQuery() {
  const [kind, id] = state.where.split(':');
  const merchant = kind === 'm' ? id : null;
  const category = merchant ? merchantById[merchant].category : id;
  // Fuel, tolls and cash are paid in person, so an "online" query for them uses in-store rates.
  const inPerson = categoryById[category]?.in_person && state.mode === 'online';
  return { amount: state.amount, merchant, category, mode: inPerson ? 'offline' : state.mode, inPerson };
}

function shown(r) {
  const useVia = state.includeVia && r.bestVia && r.bestVia.value - r.feeTotal > r.net;
  return { useVia, net: useVia ? r.bestVia.value - r.feeTotal : r.net };
}

function mineSummary() {
  const n = DATA.cards.filter((c) => state.mine.has(c.id)).length;
  return n ? `Comparing only your ${n} card${n === 1 ? '' : 's'}` : 'Compare only the cards I have';
}

function mineHtml() {
  const groups = DATA.vocab.issuers
    .map((iss) => [iss, DATA.cards.filter((c) => c.issuer === iss.id).sort((a, b) => a.name.localeCompare(b.name))])
    .filter(([, cards]) => cards.length)
    .map(
      ([iss, cards]) => `<fieldset class="mine-group"><legend>${esc(iss.name)}</legend>${cards
        .map((c) => `<label><input type="checkbox" value="${esc(c.id)}" ${state.mine.has(c.id) ? 'checked' : ''} /> <span>${esc(c.name)}</span></label>`)
        .join('')}</fieldset>`,
    )
    .join('');
  return `<details class="mine" id="mine">
    <summary><span id="mine-summary">${mineSummary()}</span></summary>
    <div class="mine-body">
      <div class="mine-tools">
        <input type="search" id="mine-search" placeholder="Find a card" aria-label="Find a card" autocomplete="off" />
        <button type="button" id="mine-clear">Show all cards</button>
      </div>
      <div class="mine-list">${groups}</div>
      <p class="muted small" id="mine-none" hidden>No card matches.</p>
      <p class="muted small">Tick the cards you hold. Your choice is kept in this browser only.</p>
    </div>
  </details>`;
}

function wireMine() {
  const root = document.getElementById('mine');
  const search = root.querySelector('#mine-search');
  const clear = root.querySelector('#mine-clear');
  const refresh = () => {
    root.querySelector('#mine-summary').textContent = mineSummary();
    root.classList.toggle('on', state.mine.size > 0);
    clear.hidden = state.mine.size === 0;
    saveMine();
    renderResults();
  };
  root.classList.toggle('on', state.mine.size > 0);
  clear.hidden = state.mine.size === 0;
  root.querySelector('.mine-list').addEventListener('change', (e) => {
    if (e.target.checked) state.mine.add(e.target.value);
    else state.mine.delete(e.target.value);
    refresh();
  });
  clear.addEventListener('click', () => {
    state.mine.clear();
    for (const box of root.querySelectorAll('.mine-list input')) box.checked = false;
    refresh();
  });
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    let any = false;
    for (const group of root.querySelectorAll('.mine-group')) {
      const issuer = group.querySelector('legend').textContent.toLowerCase();
      let shownInGroup = false;
      for (const label of group.querySelectorAll('label')) {
        label.hidden = q !== '' && !`${issuer} ${label.textContent.toLowerCase()}`.includes(q);
        if (!label.hidden) shownInGroup = true;
      }
      group.hidden = !shownInGroup;
      any ||= shownInGroup;
    }
    root.querySelector('#mine-none').hidden = any;
  });
}

function renderResults() {
  const box = document.getElementById('results');
  if (!(state.amount > 0)) {
    box.innerHTML = '<p class="empty">Enter an amount above to see what each card gives back.</p>';
    return;
  }
  const q = currentQuery();
  const mine = DATA.cards.filter((c) => state.mine.has(c.id));
  const results = rank(mine.length ? mine : DATA.cards, q, { includeVia: state.includeVia, merchants: DATA.vocab.merchants });
  const scale = Math.max(...results.map((r) => Math.abs(shown(r.merchantBest ? r.merchantBest.result : r).net)), 1);

  box.innerHTML = `
    <div class="ledger-head">
      <h2>${mine.length ? 'What your cards give back' : 'What each card gives back'}</h2>
      <span class="muted small">${mine.length ? `${results.length} of your cards compared` : `${results.length} cards compared`}. Open a row for the rule, caps and fees.</span>
    </div>
    <ol class="ledger">${results.map((r, i) => resultRow(r, i, scale)).join('')}</ol>
    <p class="muted small" style="margin-top:14px">Monthly and yearly caps are applied as if this were your only spend in that period.${q.inPerson ? ` ${esc(categoryById[q.category].name)} is paid in person, so in-store rates are used.` : ''}${state.includeVia && q.mode !== 'online' ? ' Portal and voucher routes apply only to online purchases.' : ''}</p>`;
}

function resultRow(general, i, scale) {
  // If the card pays more at particular merchants in the chosen category, lead with that
  // and say so; the general-category outcome is shown underneath.
  const mb = general.merchantBest;
  const r = mb ? mb.result : general;
  const { card } = r;
  const cur = card.reward_currency;
  const { useVia, net: shownNet } = shown(r);
  const shownPct = (shownNet / r.amount) * 100;
  const shownUnits = useVia ? r.bestVia.units : r.units;
  const activeRule = useVia ? r.bestVia.rule : r.rule;

  const tags = [];
  let why;
  if (r.unusable) {
    why = esc(r.unusable);
  } else if (useVia) {
    why = esc(activeRule.label);
    tags.push(`<span class="tag earn">through ${esc(r.bestVia.via.name)}</span>`);
    if (r.bestVia.capsHit.length) tags.push('<span class="tag cap">cap reached</span>');
  } else if (r.exclusion) {
    why = `Earns nothing: ${esc(r.exclusion.label.charAt(0).toLowerCase() + r.exclusion.label.slice(1))} excluded`;
    tags.push('<span class="tag fee">excluded</span>');
  } else if (r.rule) {
    why = esc(r.rule.label);
    if (r.capsHit.length || r.overallCapHit) tags.push('<span class="tag cap">cap reached</span>');
  } else {
    why = 'No earn rate recorded for this purchase';
  }
  if (mb) {
    why += ` <span class="muted">(${general.exclusion ? 'nothing' : money(general.net)} elsewhere in this category)</span>`;
    const names = mb.merchants.map((m) => m.name);
    tags.unshift(`<span class="tag earn">only at ${esc(names.slice(0, 3).join(', '))}${names.length > 3 ? ` and ${names.length - 3} more` : ''}</span>`);
  }
  if (!mb && general.merchantWorse?.length) {
    const names = general.merchantWorse.map((w) => w.merchant.name);
    tags.push(`<span class="tag cap">less at ${esc(names.slice(0, 2).join(', '))}${names.length > 2 ? ` and ${names.length - 2} more` : ''}</span>`);
  }
  if (useVia ? r.bestVia.capUnmodelled : r.capUnmodelled) tags.push('<span class="tag cap">has a limit not calculated here</span>');
  if (r.upiUnverified) tags.push('<span class="tag cap">UPI support not verified</span>');
  if (card.status === 'closed_to_new') tags.push('<span class="tag">not open to new applicants</span>');
  else if (card.status === 'phasing_out') tags.push('<span class="tag">being replaced</span>');
  else if (card.status === 'discontinued') tags.push('<span class="tag">discontinued</span>');
  if (r.feeTotal > 0) tags.push(`<span class="tag fee">${state.mode === 'international' && r.charges.length === 1 ? 'forex markup' : 'fees'} ${money(r.feeTotal)}</span>`);
  else if (r.charges.some((c) => c.conditional)) tags.push('<span class="tag cap">a fee can apply</span>');
  if (!r.valued && shownUnits > 0) tags.push('<span class="tag cap">point value not verified</span>');
  if (!useVia && r.bestVia && r.bestVia.value > r.value) {
    tags.push(`<span class="tag">${money(r.bestVia.value)} through ${esc(r.bestVia.via.name)}</span>`);
  }

  let amountHtml;
  if (!r.valued && shownUnits > 0) {
    amountHtml = `<div class="amount">${num(shownUnits)} ${esc(unitName(cur))}</div><div class="pct">value not verified</div>`;
  } else {
    amountHtml = `<div class="amount">${shownNet < 0 ? '−' : ''}${money(Math.abs(shownNet))}</div><div class="pct">${shownPct.toFixed(2)}% ${r.feeTotal > 0 ? 'after fees' : 'back'}</div>${activeRule && activeRule.rate.type === 'per_spend' && r.valued ? `<div class="pct">at ${money(r.unitValue)} a ${cur.type === 'miles' ? 'mile' : 'point'}</div>` : ''}`;
  }
  const cls = shownNet < 0 ? 'neg' : shownNet === 0 ? 'zero' : '';
  const width = Math.round((Math.abs(shownNet) / scale) * 100);

  return `
    <li>
      <details class="entry">
        <summary>
          <span class="rank">${i + 1}</span>
          <div>
            <div class="entry-name">${esc(card.name)}</div>
            <div class="entry-why">${why}</div>
            ${tags.length ? `<div class="tags">${tags.join('')}</div>` : ''}
          </div>
          <div class="entry-value ${cls}">${amountHtml}</div>
          <div class="bar ${cls}" aria-hidden="true"><i style="width:${width}%"></i></div>
        </summary>
        <div class="entry-body">${mb ? `<p><strong>At ${esc(mb.merchants.map((m) => m.name).join(', '))}:</strong></p>` : ''}${resultDetail(r)}${mb ? elsewhere(general) : worseList(general)}</div>
      </details>
    </li>`;
}

function ruleExplain(card, rule, units, capsHit, notes, valued, unitValue) {
  const cur = card.reward_currency;
  const items = [];
  items.push(`Rule: <strong>${esc(rule.label)}</strong> (${rateLabel(rule.rate, cur)}), applies to ${esc(matchText(rule.match))}.${rule.source != null ? sourceLink(card, rule.source) : ''}`);
  if (cur.type === 'cashback' || rule.rate.type === 'percent') {
    items.push(`Earns ${money(units)} cashback.`);
  } else if (valued) {
    items.push(`Earns ${num(units)} ${esc(unitName(cur))}, valued at ${money(unitValue)} each${cur.default_value_basis ? ` (${esc(cur.default_value_basis)})` : ''} = ${money(units * unitValue)}.`);
  } else {
    items.push(`Earns ${num(units)} ${esc(unitName(cur))}. No verified rupee value is recorded for these, so the card is ranked as zero.`);
  }
  for (const cap of rule.caps ?? []) {
    const hit = capsHit.includes(cap);
    const shared = cap.shared_with?.length ? ', shared with other accelerated rules' : '';
    items.push(`${hit ? '<strong>Cap reached:</strong>' : 'Cap:'} ${esc(capLabel(cap, cur))}${shared}.${cap.note ? ' ' + esc(cap.note) : ''}`);
  }
  if (rule.min_transaction_inr != null) items.push(`Minimum transaction ${inr(rule.min_transaction_inr)}.`);
  for (const c of rule.conditions ?? []) items.push(esc(c));
  if (rule.cap_unmodelled) items.push('<strong>This rate has a limit that is not calculated here</strong> (see the conditions above), so a large purchase will earn less than shown.');
  if (rule.renewed_periodically && rule.effective_to) items.push(`This is an offer the issuer publishes in windows; the current one runs to ${esc(rule.effective_to)}. Check it has been extended.`);
  for (const n of notes) items.push(esc(n.charAt(0).toUpperCase() + n.slice(1)) + '.');
  return items;
}

function elsewhere(r) {
  const what = r.exclusion ? `earns nothing (${esc(r.exclusion.label)})` : r.rule ? `earns ${r.valued || r.units === 0 ? money(r.value) : `${num(r.units)} ${esc(unitName(r.card.reward_currency))}`} under “${esc(r.rule.label)}”` : 'has no earn rate recorded';
  return `<p><strong>Elsewhere in this category</strong> the same purchase ${what}.</p>`;
}

function worseList(r) {
  if (!r.merchantWorse?.length) return '';
  const rows = r.merchantWorse.map((w) => {
    const x = w.result;
    const why = x.exclusion ? `earns nothing (${esc(x.exclusion.label)})` : x.feeTotal > r.feeTotal ? `nets ${money(x.net)} after a ${money(x.feeTotal)} fee` : `earns ${money(x.net)}${x.rule ? ` under “${esc(x.rule.label)}”` : ''}`;
    return `<li>${esc(w.merchant.name)}: ${why}</li>`;
  });
  return `<p><strong>Lower at some merchants in this category</strong></p><ul>${rows.join('')}</ul>`;
}

function resultDetail(r) {
  const { card } = r;
  const items = [];
  if (r.unusable) items.push(`${esc(r.unusable)}.`);
  if (r.exclusion) {
    const ex = r.exclusion;
    items.push(`<strong>Excluded from rewards:</strong> ${esc(ex.label)}.${ex.note ? ' ' + esc(ex.note) : ''}${ex.source != null ? sourceLink(card, ex.source) : ''}`);
    if (ex.counts_towards_fee_waiver != null) {
      items.push(`This spend ${ex.counts_towards_fee_waiver ? 'still counts' : 'does not count'} towards the annual fee waiver.`);
    }
    if (ex.counts_towards_milestones != null) {
      items.push(`This spend ${ex.counts_towards_milestones ? 'still counts' : 'does not count'} towards milestone benefits.`);
    }
  } else if (r.rule && !r.unusable) {
    items.push(...ruleExplain(card, r.rule, r.units, r.capsHit, r.notes, r.valued, r.unitValue));
    if (r.overallCapHit) items.push(`<strong>Card-wide ceiling reached:</strong> ${esc(capLabel(r.overallCapHit, card.reward_currency))} across all spend.`);
  }
  if (r.alternates?.length) {
    items.push(`More than one rate can apply here and the highest is shown. Otherwise: ${r.alternates.map((x) => `${esc(x.label)} (${rateLabel(x.rate, card.reward_currency)})`).join('; ')}.`);
  }
  for (const ex of r.viaExclusions ?? []) {
    items.push(`No reward if paid through ${esc(ex.match.via.name)}: ${esc(ex.label)}.`);
  }
  for (const c of r.charges) {
    const ch = c.charge;
    const rate = [ch.fee_pct != null ? `${ch.fee_pct}%` : '', ch.fee_fixed_inr != null ? inr(ch.fee_fixed_inr) : ''].filter(Boolean).join(' + ');
    if (ch.label === 'Foreign currency markup') {
      items.push(`<strong>Foreign currency markup:</strong> ${ch.fee_pct}% plus 18% GST = ${money(c.fee)}, deducted from the figure shown. Does not apply if the purchase is billed in rupees.`);
      continue;
    }
    const tail = c.conditional ? `Not charged on this amount alone; ${esc(c.conditional)}.` : `Charged here: ${money(c.fee)}${ch.gst_extra ? ' including 18% GST' : ''}.`;
    items.push(`<strong>Issuer fee:</strong> ${esc(ch.label)}${rate ? ` (${rate})` : ''}. ${tail}${ch.note ? ' ' + esc(ch.note) : ''}${ch.source != null ? sourceLink(card, ch.source) : ''}`);
  }
  let html = `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
  for (const o of r.viaOptions) {
    const sub = ruleExplain(card, o.rule, o.units, o.capsHit, o.notes, r.valued, r.unitValue);
    html += `<p><strong>Alternative: buy through ${esc(o.via.name)}</strong></p><ul>${sub.map((i) => `<li>${i}</li>`).join('')}</ul>`;
  }
  html += `<p><a href="#/card/${card.id}">All terms for ${esc(card.name)}</a> <span class="muted">(checked ${esc(card.last_verified)})</span></p>`;
  return html;
}

/* ---------- all cards ---------- */

function renderCards() {
  const issuers = [...new Set(DATA.cards.map((c) => c.issuer))].sort((a, b) => issuerName(a).localeCompare(issuerName(b)));
  app.innerHTML = `
    <h1>All cards</h1>
    <p class="lede">${DATA.cards.length} cards so far, grouped by issuer. Search by card, merchant or benefit.</p>
    <div class="filters">
      <div class="field">
        <label for="search">Search</label>
        <input id="search" type="search" placeholder="Swiggy, lounge, no annual fee" value="${esc(state.search)}" />
      </div>
      <div class="field">
        <label for="issuer">Issuer</label>
        <select id="issuer">
          <option value="">All issuers</option>
          ${issuers.map((i) => `<option value="${i}" ${state.issuer === i ? 'selected' : ''}>${esc(issuerName(i))}</option>`).join('')}
        </select>
      </div>
    </div>
    <div id="card-grid" aria-live="polite"></div>`;
  const search = document.getElementById('search');
  const issuer = document.getElementById('issuer');
  const update = () => {
    state.search = search.value;
    state.issuer = issuer.value;
    renderCardGrid();
  };
  search.addEventListener('input', update);
  issuer.addEventListener('change', update);
  renderCardGrid();
}

function searchText(card) {
  const bits = [card.name, issuerName(card.issuer), card.summary, card.tier, card.networks.join(' ')];
  if (card.fees.annual.amount_inr === 0) bits.push('lifetime free no annual fee');
  if (card.lounge_access?.length) bits.push('lounge');
  for (const r of card.earn_rules) bits.push(r.label, matchText(r.match));
  for (const x of card.exclusions) bits.push(x.label);
  for (const x of card.milestones ?? []) bits.push(x.benefit);
  for (const x of card.welcome_benefits ?? []) bits.push(x.benefit);
  for (const x of card.other_benefits ?? []) bits.push(x.description);
  for (const x of card.community_notes ?? []) bits.push(x.note);
  if (card.lounge_access?.length) bits.push('lounge access');
  return bits.filter(Boolean).join(' ').toLowerCase();
}

function renderCardGrid() {
  const terms = state.search.toLowerCase().split(/\s+/).filter(Boolean);
  const list = DATA.cards
    .filter((c) => !state.issuer || c.issuer === state.issuer)
    .filter((c) => {
      const text = (c._search ??= searchText(c));
      return terms.every((t) => text.includes(t));
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const grid = document.getElementById('card-grid');
  if (!list.length) {
    grid.innerHTML = '<p class="empty">No card matches that search. Try a merchant, an issuer or a benefit such as “lounge”.</p>';
    return;
  }
  const groups = {};
  for (const c of list) (groups[c.issuer] ??= []).push(c);
  grid.innerHTML = Object.keys(groups)
    .sort((a, b) => issuerName(a).localeCompare(issuerName(b)))
    .map((issuer) => {
      const rows = groups[issuer]
        .map((c) => {
          const base = c.earn_rules.find((r) => r.match.all_spend && !r.match.modes && !r.match.via);
          const fee = c.fees.annual.amount_inr;
          return `<a class="index-row" href="#/card/${c.id}">
            <div class="main"><h3>${esc(c.name)}</h3>${c.summary ? `<p>${esc(c.summary)}</p>` : ''}</div>
            <div class="cell">${fee == null ? unknown : fee === 0 ? 'No annual fee' : inr(fee)}${fee ? '<small>annual fee</small>' : ''}</div>
            <div class="cell">${base ? rateLabel(base.rate, c.reward_currency) : unknown}<small>on everyday spend</small></div>
          </a>`;
        })
        .join('');
      return `<section class="issuer-group"><h2>${esc(issuerName(issuer))} <span>${groups[issuer].length} ${groups[issuer].length === 1 ? 'card' : 'cards'}</span></h2>${rows}</section>`;
    })
    .join('');
}

/* ---------- card detail ---------- */

function table(headers, rows) {
  return `<div class="table-scroll"><table><thead><tr>${headers.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}

function renderCard(id) {
  const card = byId[id];
  if (!card) {
    app.innerHTML = '<h1>Card not found</h1><p><a href="#/cards">Back to all cards</a></p>';
    return;
  }
  const f = card.fees;
  const cur = card.reward_currency;
  const waiver = f.annual_waiver
    ? `Waived on ${inr(f.annual_waiver.spend_inr)} spend in a ${f.annual_waiver.period === 'calendar_year' ? 'calendar year' : 'card year'}`
    : '';

  const facts = [
    ['Joining fee', feeText(f.joining)],
    ['Annual fee', feeText(f.annual) + (waiver ? `<small>${waiver}</small>` : '')],
    ['Forex markup', orUnknown(f.forex_markup_pct, (v) => `${v}%`)],
    ['Interest', f.interest_monthly_pct != null ? `${f.interest_monthly_pct}% a month${f.interest_annual_pct != null ? `<small>${f.interest_annual_pct}% a year</small>` : ''}` : unknown],
    ['Network', card.networks.length ? esc(card.networks.map((n) => n[0].toUpperCase() + n.slice(1)).join(', ')) : unknown],
  ];

  let html = `
    <a class="back" href="#/cards">← All cards</a>
    <div class="card-issuer">${esc(issuerName(card.issuer))}</div>
    <h1>${esc(card.name)}</h1>
    ${card.summary ? `<p class="lede">${esc(card.summary)}</p>` : ''}
    ${card.status === 'phasing_out' ? `<p class="notice">This card is being replaced.${card.successor_cards?.length ? ` Holders are being moved to ${esc(card.successor_cards.join(' or '))}.` : ''}</p>` : card.status !== 'active' ? `<p class="notice">${card.status === 'closed_to_new' ? 'Closed to new applicants.' : 'Discontinued.'}</p>` : ''}
    <dl class="facts">${facts.map(([k, v]) => `<div class="fact"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

  // Rewards
  html += '<h2>How spend earns rewards</h2>';
  if (cur.type === 'none') {
    html += '<p>This card has no rewards programme.</p>';
  } else {
    const value =
      cur.type === 'cashback'
        ? 'Rewards are cashback.'
        : `Rewards are ${esc(unitName(cur))}. The calculator values one at ${orUnknown(cur.default_value_inr, money)}${cur.default_value_basis ? ` (${esc(cur.default_value_basis)})` : ''}.`;
    html += `<p>${value}${cur.note ? ' ' + esc(cur.note) : ''}</p>`;
    html += table(
      ['Applies to', 'Rate', 'Caps and conditions'],
      card.earn_rules.map((r) => {
        const conds = [
          ...(r.caps ?? []).map((c) => `Capped at ${esc(capLabel(c, cur))}${c.beyond_cap === 'base_rate' ? ', base rate after that' : c.beyond_cap === 'no_reward' ? ', nothing after that' : ''}${c.note ? ` (${esc(c.note)})` : ''}`),
          r.min_transaction_inr != null ? `Minimum transaction ${inr(r.min_transaction_inr)}` : '',
          r.includes_base === false ? 'Bonus on top of the base rate' : '',
          r.effective_to ? (r.renewed_periodically ? `Offer window to ${esc(r.effective_to)}; check it has been extended` : `Until ${esc(r.effective_to)}`) : '',
          r.cap_unmodelled ? 'Has a limit that the comparison does not calculate' : '',
          ...(r.conditions ?? []).map(esc),
        ].filter(Boolean);
        return [
          `<strong>${esc(r.label)}</strong><span class="sub">${esc(matchText(r.match))}${r.match.detail ? ` (${esc(r.match.detail)})` : ''}</span>`,
          `<span class="num">${rateLabel(r.rate, cur)}</span>${r.source != null ? sourceLink(card, r.source) : ''}`,
          conds.length ? conds.join('<br />') : '<span class="muted">None recorded</span>',
        ];
      }),
    );
    if (card.overall_earn_caps?.length) {
      html += `<p>Total rewards across all spend are limited to ${card.overall_earn_caps.map((c) => esc(capLabel(c, cur))).join(' and ')}.</p>`;
    }
    if (cur.redemption_options?.length) {
      html += '<h2>What a point is worth</h2>';
      html += table(
        ['Redemption route', `Value per ${cur.type === 'miles' ? 'mile' : 'point'}`, 'Notes'],
        cur.redemption_options.map((o) => [esc(o.route), `<span class="num">${o.value_is_max && o.value_inr != null ? 'up to ' : ''}${orUnknown(o.value_inr, money)}</span>`, esc(o.note ?? '')]),
      );
    }
  }

  // Exclusions
  html += '<h2>Spend that earns nothing</h2>';
  if (card.exclusions.length) {
    const yn = (v) => (v == null ? unknown : v ? 'Yes' : 'No');
    html += table(
      ['Excluded', 'Counts for fee waiver', 'Counts for milestones'],
      card.exclusions.map((x) => [
        `<strong>${esc(x.label)}</strong><span class="sub">${esc(matchText(x.match))}${x.note ? ` (${esc(x.note)})` : ''}</span>${x.source != null ? sourceLink(card, x.source) : ''}`,
        yn(x.counts_towards_fee_waiver),
        yn(x.counts_towards_milestones),
      ]),
    );
  } else {
    html += '<p class="muted">No exclusions recorded yet. That does not mean there are none.</p>';
  }

  // Spend charges
  if (card.spend_charges?.length) {
    html += '<h2>Fees on particular spends</h2>';
    html += table(
      ['Spend', 'Fee', 'When'],
      card.spend_charges.map((x) => [
        `<strong>${esc(x.label)}</strong><span class="sub">${esc(matchText(x.match))}</span>${x.source != null ? sourceLink(card, x.source) : ''}`,
        `<span class="num">${[x.fee_pct != null ? `${x.fee_pct}%` : '', x.fee_fixed_inr != null ? inr(x.fee_fixed_inr) : ''].filter(Boolean).join(' + ') || unknown}${x.gst_extra ? ' + GST' : ''}</span>${x.max_fee_inr != null ? `<span class="sub">up to ${inr(x.max_fee_inr)} per transaction</span>` : ''}`,
        [
          x.threshold_inr != null ? `Above ${inr(x.threshold_inr)} ${periodLabel((x.threshold_basis ?? 'per_transaction').replace('per_', ''))}${x.fee_on === 'amount_above_threshold' ? ', on the excess only' : x.fee_on === 'full_amount' ? ', on the full amount' : ''}` : 'Every such transaction',
          esc(x.note ?? ''),
        ].filter(Boolean).join('<br />'),
      ]),
    );
  }

  const fsw = card.fuel_surcharge_waiver;
  if (fsw) {
    html += '<h2>Fuel surcharge waiver</h2>';
    html += `<p>${orUnknown(fsw.pct, (v) => `${v}%`)} waiver${fsw.min_txn_inr != null ? ` on fuel transactions from ${inr(fsw.min_txn_inr)}` : ''}${fsw.max_txn_inr != null ? ` to ${inr(fsw.max_txn_inr)}` : ''}${fsw.cap_inr != null ? `, up to ${inr(fsw.cap_inr)} ${periodLabel(fsw.cap_period)}` : ''}.${fsw.note ? ' ' + esc(fsw.note) : ''}</p>`;
  }

  const list = (title, items) => (items?.length ? `<h2>${title}</h2><ul class="plain-list">${items.map((i) => `<li>${i}</li>`).join('')}</ul>` : '');

  html += list(
    'Milestone benefits',
    card.milestones?.map((m) => `Spend ${inr(m.spend_inr)} ${periodLabel(m.period)}: ${esc(m.benefit)}${m.source != null ? sourceLink(card, m.source) : ''}`),
  );
  html += list(
    'Welcome benefits',
    card.welcome_benefits?.map((w) => `${esc(w.benefit)}${w.condition ? ` <span class="muted">(${esc(w.condition)})</span>` : ''}${w.source != null ? sourceLink(card, w.source) : ''}`),
  );
  html += list(
    'Renewal benefits',
    card.renewal_benefits?.map((w) => `${esc(w.benefit)}${w.condition ? ` <span class="muted">(${esc(w.condition)})</span>` : ''}${w.source != null ? sourceLink(card, w.source) : ''}`),
  );
  html += list(
    'Lounge access',
    card.lounge_access?.map((l) => {
      const kind = { domestic_airport: 'Domestic airport lounges', international_airport: 'International airport lounges', railway: 'Railway lounges' }[l.type];
      const visits = l.unlimited ? 'unlimited visits' : l.visits != null ? `${l.visits} visits ${periodLabel(l.period)}` : 'visit count not verified';
      const cond = l.spend_condition_inr != null ? `, after spending ${inr(l.spend_condition_inr)} ${periodLabel(l.spend_condition_period)}` : '';
      return `${kind}: ${visits}${cond}${l.program ? ` via ${esc(l.program)}` : ''}.${l.note ? ' ' + esc(l.note) : ''}${l.source != null ? sourceLink(card, l.source) : ''}`;
    }),
  );
  html += list('Other benefits', card.other_benefits?.map((b) => `${esc(b.description)}${b.source != null ? sourceLink(card, b.source) : ''}`));

  if (card.community_notes?.length) {
    const kinds = { gotcha: 'Watch out', tip: 'Tip', hidden_benefit: 'Lesser-known benefit', devaluation: 'Devaluation', service_issue: 'Service issue' };
    const cls = { gotcha: 'cap', devaluation: 'fee', service_issue: 'cap', tip: 'earn', hidden_benefit: 'earn' };
    html += `<h2>Reported by cardholders</h2>
      <p class="muted small">Paraphrased from public forum threads and reader comments. These are individual experiences, not issuer terms, and are not used in the comparison.</p>
      <ul class="plain-list">${card.community_notes
        .map((n) => `<li><span class="tag ${cls[n.type]}">${kinds[n.type]}</span> ${esc(n.note)}${n.issuer_confirmed === true ? ' <span class="muted small">(matches issuer terms)</span>' : n.issuer_confirmed === false ? ' <span class="muted small">(differs from issuer terms)</span>' : ''}${n.reported ? ` <span class="muted small">${esc(n.reported.slice(0, 7))}</span>` : ''}${sourceLink(card, n.source)}</li>`)
        .join('')}</ul>`;
  }

  // Other fees
  const more = [];
  if (f.cash_advance) more.push(`Cash advance fee: ${orUnknown(f.cash_advance.pct, (v) => `${v}%`)}${f.cash_advance.min_inr != null ? `, minimum ${inr(f.cash_advance.min_inr)}` : ''}`);
  if (f.reward_redemption_fee_inr != null) more.push(`Reward redemption fee: ${f.reward_redemption_fee_inr === 0 ? 'nil' : inr(f.reward_redemption_fee_inr)}`);
  if (f.late_payment?.length) {
    more.push(
      'Late payment fee: ' +
        f.late_payment
          .map((s) => {
            const range = s.due_to_inr == null ? `above ${inr(s.due_from_inr ?? 0)}` : s.due_from_inr == null || s.due_from_inr === 0 ? `up to ${inr(s.due_to_inr)}` : `${inr(s.due_from_inr)} to ${inr(s.due_to_inr)}`;
            return `${range} due: ${s.fee_inr === 0 ? 'nil' : inr(s.fee_inr)}`;
          })
          .join('; '),
    );
  }
  if (f.note) more.push(esc(f.note));
  html += list('Other fees', more);

  if (card.notes) html += `<h2>Notes</h2><p>${esc(card.notes)}</p>`;

  html += `<h2>Sources</h2><p class="muted small">Last verified ${esc(card.last_verified)}. Fields marked “not verified” could not be confirmed from these pages.</p>
    <ul class="plain-list">${card.sources
      .map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>${s.kind === 'third_party' ? ' <span class="tag">third party</span>' : s.kind === 'community' ? ' <span class="tag">community</span>' : ''}</li>`)
      .join('')}</ul>`;

  app.innerHTML = html;
}

/* ---------- about ---------- */

function renderAbout() {
  const issuers = new Set(DATA.cards.map((c) => c.issuer));
  app.innerHTML = `
    <h1>About the data</h1>
    <p class="lede">An open, structured record of what credit cards issued in India charge, what they give back, and where the limits are.</p>
    <h2>Coverage</h2>
    <p>${DATA.cards.length} cards from ${issuers.size} issuers so far. This is a starting set from the larger issuers, not every card in India. The data was last built on ${esc(DATA.generated)}.</p>
    <h2>How figures are recorded</h2>
    <ul class="plain-list">
      <li>Each card lists the pages its figures were read from and the date they were last checked.</li>
      <li>Anything that could not be confirmed is shown as “not verified” rather than guessed.</li>
      <li>Reports from cardholders on forums are shown separately on each card page, paraphrased, and never change the figures.</li>
      <li>Points and miles are converted to rupees using one stated redemption route per card. Other routes can be worth more or less; the card page lists them.</li>
    </ul>
    <h2>How the comparison works</h2>
    <ul class="plain-list">
      <li>The most specific rule wins: a merchant rule over a category rule over an online or in-store rule over the base rate.</li>
      <li>Monthly, quarterly and yearly caps are applied as if the purchase were your only spend in that period. If you have already used part of a cap, you will earn less than shown.</li>
      <li>Issuers decide which category a merchant falls under using its merchant category code, and that can differ from what you expect.</li>
      <li>For purchases abroad, the card’s foreign currency markup and the GST on it are deducted. For UPI, cards that cannot be linked to UPI are marked as unusable.</li>
      <li>Rates that depend on your running total, such as yearly spend slabs, are described on the card page but not calculated.</li>
      <li>Annual fees, milestone benefits and welcome benefits are not included in the per-spend figure.</li>
    </ul>
    <h2>Contributing</h2>
    <p>The data lives as one JSON file per card. Corrections and new cards are welcome through pull requests; see CONTRIBUTING.md in the repository.</p>`;
}

/* ---------- routing ---------- */

function route() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [view, arg] = hash.split('/');
  let nav = 'spend';
  if (view === 'cards') {
    nav = 'cards';
    renderCards();
  } else if (view === 'card') {
    nav = 'cards';
    renderCard(arg);
  } else if (view === 'about') {
    nav = 'about';
    renderAbout();
  } else {
    renderSpend();
  }
  for (const a of document.querySelectorAll('nav a')) {
    if (a.dataset.nav === nav) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
}

async function init() {
  try {
    const res = await fetch('data/cards.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    DATA = await res.json();
  } catch (e) {
    app.innerHTML = `<h1>Could not load card data</h1><p class="muted">Run <code>npm run build</code> to generate site/data/cards.json, then reload. (${esc(e.message)})</p>`;
    return;
  }
  byId = Object.fromEntries(DATA.cards.map((c) => [c.id, c]));
  merchantById = Object.fromEntries(DATA.vocab.merchants.map((m) => [m.id, m]));
  categoryById = Object.fromEntries(DATA.vocab.categories.map((c) => [c.id, c]));
  issuerById = Object.fromEntries(DATA.vocab.issuers.map((i) => [i.id, i]));
  document.getElementById('footer-meta').textContent = `${DATA.cards.length} cards on record. Data last built ${DATA.generated}.`;
  window.addEventListener('hashchange', route);
  route();
}

init();
