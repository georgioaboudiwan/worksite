import { t, setLang, getLang } from './i18n.js';
import { createStore } from './store.js';
import { renderDoc, printDoc } from './docs.js';
import { h, today, toDate, addDays, range, shift, daysIn, round2, csv } from './util.js';

const root = document.getElementById('app');
const S = { store: null, data: null, role: 'owner', changelog: [], members: null, view: 'dashboard', scope: 'all', sel: null, logs: null, period: 'week', anchor: today(), workerId: null, siteId: null, brush: '', q: '', docDraft: null, docPreview: false };

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const usd = n => (n < 0 ? '-$' : '$') + nf.format(Math.abs(round2(n)));
const lbp = n => nf0.format(Math.round(n * S.data.biz.lbp_rate)) + ' LBP';
const lbpRaw = n => nf0.format(Math.round(n)) + ' LBP';
const daysTxt = n => nf.format(round2(n));
const round3 = n => Math.round(n * 1000) / 1000;
const SITE_COLORS = ['#e8890c', '#1f6fd1', '#1f8a57', '#b43ca6', '#c6382a', '#0f8b8d', '#7a5af5', '#8a6d1f'];

const isForeman = () => S.role === 'foreman';
const workerById = id => S.data.workers.find(w => w.id === id);
const siteById = id => S.data.sites.find(s => s.id === id);
const siteColor = id => { const i = S.data.sites.findIndex(s => s.id === id); return i < 0 ? 'var(--line)' : SITE_COLORS[i % SITE_COLORS.length]; };
const activeWorkers = () => S.data.workers.filter(w => w.active).sort((a, b) => a.name.localeCompare(b.name));
const activeSites = () => S.data.sites.filter(s => s.active);
const inRange = (d, r) => d >= r.start && d <= r.end;
const curRange = () => range(S.period, S.anchor, S.data.biz.week_start);
const worked = e => e.status === 'worked';
const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
const adjSigned = a => a.kind === 'deduction' ? -a.amount : a.amount;
const hueOf = str => { let x = 0; for (const c of String(str || '')) x = (x * 31 + c.codePointAt(0)) % 360; return x; };
function avatar(name, cls = '') {
  const el = h('span', { class: ('av ' + cls).trim() }, String(name || '?').slice(0, 1).toUpperCase());
  el.style.setProperty('--h', hueOf(name));
  return el;
}
const locked = x => !!(x && (x.paid_by || x.until)) && !S.data.admin;
const memberName = id => { const m = (S.data.team || []).find(x => x.id === id); return m ? m.email.split('@')[0] : ''; };
const allData = () => S.full || S.data;
const hasScopes = () => !isForeman() && allData().workers.some(w => w.assigned_to);
const inScope = w => !hasScopes() || S.scope === 'all' || (S.scope === 'mine' ? !w.assigned_to || w.assigned_to === S.data.me : w.assigned_to === S.scope);
const planWorkers = () => activeWorkers().filter(inScope);
const selKey = (wid, day) => `${wid}|${day}`;
const entryAt = k => { const [wid, day] = k.split('|'); return S.data.entries.find(e => e.worker_id === wid && e.day === day); };
const dayLabel = d => { const dt = toDate(d); return `${t('weekdays')[dt.getDay()]} ${dt.getDate()} ${t('months')[dt.getMonth()]}`; };

function stats(workerId, r) {
  const own = x => (!workerId || x.worker_id === workerId);
  const es = S.data.entries.filter(e => own(e) && (!r || inRange(e.day, r)));
  const ps = S.data.payments.filter(p => own(p) && (!r || inRange(p.paid_on, r)));
  const as = S.data.adjustments.filter(a => own(a) && (!r || inRange(a.day, r)));
  const earned = sum(es, e => e.amount) + sum(as, adjSigned);
  const paid = sum(ps, p => p.amount);
  const advances = sum(ps.filter(p => p.kind === 'advance'), p => p.amount);
  return { days: sum(es.filter(worked), e => e.days), earned, paid, advances, left: earned - paid, entries: es, payments: ps, adjustments: as };
}
const balance = id => stats(id).left;

function payInfo(wid, until = today()) {
  const es = S.data.entries.filter(e => e.worker_id === wid && worked(e));
  const paidDays = sum(es.filter(e => e.paid_by), e => e.days);
  const unpaidDays = sum(es.filter(e => !e.paid_by && !e.del_by && e.day <= until), e => e.days);
  const paidUntil = S.data.payments.filter(p => p.worker_id === wid && p.until).map(p => p.until).sort().pop() || null;
  const earned = sum(S.data.entries.filter(e => e.worker_id === wid && e.day <= until && !e.del_by), e => e.amount)
    + sum(S.data.adjustments.filter(a => a.worker_id === wid && a.day <= until), adjSigned);
  const given = sum(S.data.payments.filter(p => p.worker_id === wid), p => p.amount);
  const due = round2(earned - given);
  const open = round2(sum(S.data.entries.filter(e => e.worker_id === wid && !e.paid_by && !e.del_by && e.day <= until), e => e.amount)
    + sum(S.data.adjustments.filter(a => a.worker_id === wid && !a.paid_by && a.day <= until), adjSigned));
  const credit = round2(given - sum(S.data.entries.filter(e => e.worker_id === wid && e.paid_by), e => e.amount)
    - sum(S.data.adjustments.filter(a => a.worker_id === wid && a.paid_by), adjSigned));
  const hasLoose = S.data.payments.some(p => p.worker_id === wid && !p.until);
  const lastDay = [...S.data.entries.filter(e => e.worker_id === wid && worked(e) && !e.paid_by && !e.del_by && e.day <= until), ...S.data.adjustments.filter(x => x.worker_id === wid && !x.paid_by && x.day <= until)].map(x => x.day).sort().pop() || null;
  return { paidDays, unpaidDays, paidUntil, due, open, adv: Math.max(credit, 0), prev: Math.max(-credit, 0), hasLoose, lastDay };
}

async function refreshData() {
  const d = await S.store.load();
  if (d.offline) return;
  S.data = d;
  S.role = d.role === 'foreman' ? 'foreman' : 'owner';
  normalize();
}

function infoSheet(title, lines) {
  const form = h('form', { class: 'form' }, lines.filter(Boolean).map(l => h('p', null, l)));
  sheet(title, form, async () => {}, null, { saveLabel: t('done') });
}

const SCOPED_VIEWS = new Set(['dashboard', 'planner', 'workers', 'payments', 'sites', 'site']);
const scopeKey = () => `worksite_scope_${S.data?.me || ''}`;
function setScope(k) {
  S.scope = k;
  try { localStorage.setItem(scopeKey(), k); } catch {}
}
function scopedData(d) {
  if (!hasScopes() || S.scope === 'all') return d;
  const workers = d.workers.filter(inScope);
  const ids = new Set(workers.map(w => w.id));
  const keep = x => ids.has(x.worker_id);
  return { ...d, workers, entries: d.entries.filter(keep), payments: d.payments.filter(keep), adjustments: (d.adjustments || []).filter(keep) };
}

function scopeBar() {
  if (!hasScopes()) return null;
  const owners = [...new Set(allData().workers.filter(w => w.active && w.assigned_to && w.assigned_to !== S.data.me).map(w => w.assigned_to))];
  const opts = [['mine', t('myWorkers')], ['all', t('allWorkers')], ...owners.map(id => [id, memberName(id) || '?'])];
  return h('div', { class: 'brushes scope' }, opts.map(([k, label]) => h('button', { class: 'brush' + (S.scope === k ? ' on' : ''), onclick: () => { setScope(k); S.sel = null; render(); } }, label)));
}

function settleSheet(pre = {}) {
  const until = h('input', { type: 'date', required: true, value: pre.until || today(), max: addDays(today(), 31) });
  let cur = 'USD';
  const rate = h('input', { type: 'number', inputmode: 'numeric', min: '1', step: '1', value: S.data.biz.lbp_rate });
  const rateF = field(t('lbpRate'), rate);
  const method = h('select', null, ['cash', 'transfer', 'whish', 'omt', 'other'].map(m => h('option', { value: m }, t(m))));
  const note = h('input', { maxlength: '500' });
  const list = h('ul', { class: 'settle-list' });
  const totalEl = h('p', { class: 'preview' });
  const curSeg = h('div', { class: 'seg' });
  const rows = new Map();
  const total = () => {
    const v = sum([...rows.values()].filter(r => r.cb.checked), r => Number(r.amt.value) || 0);
    totalEl.textContent = `${t('total')}: ${usd(v)}` + (cur === 'LBP' ? ` = ${lbpRaw(v * (Number(rate.value) || 0))}` : '');
  };
  const draw = () => {
    const u = until.value || today();
    const keepRows = new Map([...rows].map(([k, r]) => [k, { on: r.cb.checked, val: r.edited ? r.amt.value : null, deduct: r.deduct() }]));
    rows.clear();
    const ws = S.data.workers.filter(w => pre.only ? w.id === pre.worker_id : inScope(w) && (w.active || payInfo(w.id, u).due > 0.009 || payInfo(w.id, u).unpaidDays > 0)).sort((a, b) => a.name.localeCompare(b.name));
    list.replaceChildren(...ws.map(w => {
      const info = payInfo(w.id, u);
      const prevRow = keepRows.get(w.id);
      let deduct = prevRow ? prevRow.deduct : !!pre.deduct;
      const calc = () => round2(Math.max(info.open + info.prev - (deduct ? info.adv : 0), 0));
      const on = prevRow ? prevRow.on : pre.worker_id ? pre.worker_id === w.id : info.due > 0.009 || info.unpaidDays > 0;
      const cb = h('input', { type: 'checkbox', checked: on, onchange: total });
      const amt = h('input', { type: 'number', class: 'amt', inputmode: 'decimal', min: '0', step: 'any', value: prevRow?.val != null ? prevRow.val : calc() || '', placeholder: '0', 'aria-label': t('amount'), oninput: () => { row.edited = true; total(); } });
      const row = { cb, amt, info, deduct: () => deduct, edited: prevRow?.val != null };
      rows.set(w.id, row);
      const iso = v => `\u2066${usd(v)}\u2069`;
      const facts = [`${t('unpaidDays')}: ${daysTxt(info.unpaidDays)}`, info.lastDay && info.lastDay < u && `${t('lastWorked')} ${dayLabel(info.lastDay)}`, info.unpaidDays > 0 && `${t('earnedForDays')} ${iso(info.open)}`, info.prev > 0.009 && `${t('prevBalance')} ${iso(info.prev)}`, info.paidUntil && `${t('paidUntil')} ${dayLabel(info.paidUntil)}`].filter(Boolean).join(' · ');
      const advBtn = info.adv > 0.009 && h('button', { type: 'button', class: 'adv-tog' + (deduct ? ' on' : ''), 'aria-pressed': String(deduct), onclick: () => {
        deduct = !deduct;
        advBtn.classList.toggle('on', deduct);
        advBtn.setAttribute('aria-pressed', String(deduct));
        advBtn.textContent = `${t(deduct ? 'advDeducted' : 'advKept')} ${iso(info.adv)}`;
        amt.value = calc() || '';
        row.edited = false;
        cb.checked = true;
        total();
      } }, `${t(deduct ? 'advDeducted' : 'advKept')} ${iso(info.adv)}`);
      return h('li', null,
        h('label', { class: 'check' }, cb, h('span', null, h('b', null, w.name), h('small', { class: 'muted block' }, facts))),
        h('div', { class: 'settle-r' }, amt, advBtn));
    }));
    if (!ws.length) list.append(h('li', { class: 'muted' }, t('nothingDue')));
    total();
  };
  const drawCur = () => {
    curSeg.replaceChildren(...['USD', 'LBP'].map(c => h('button', { type: 'button', class: cur === c ? 'on' : '', onclick: () => { cur = c; drawCur(); } }, c)));
    rateF.hidden = cur !== 'LBP';
    total();
  };
  until.addEventListener('change', draw);
  rate.addEventListener('input', total);
  draw(); drawCur();
  const form = h('form', { class: 'form' }, h('p', { class: 'muted' }, t('payUntilHint')), field(t('untilDate'), until), list, totalEl,
    h('div', { class: 'row2' }, field(t('method'), method), field(t('currency'), curSeg)), rateF, field(t('note'), note));
  sheet(pre.only ? t('closeAccount') : t('payUntil'), form, async () => {
    const picked = [...rows].filter(([, r]) => r.cb.checked);
    const bad = picked.find(([, r]) => !(Number(r.amt.value) > 0) && !(r.info.hasLoose && r.info.unpaidDays > 0));
    if (bad) throw new Error(t('needAmount', { name: workerById(bad[0])?.name || '' }));
    const items = picked.map(([worker_id, r]) => ({ worker_id, amount: Math.max(round2(Number(r.amt.value) || 0), 0) }));
    if (!items.length) throw new Error(t('chooseWorkers'));
    const lastOf = id => rows.get(id).info.lastDay || until.value;
    const msg = items.length === 1 ? t('confirmSettleOne', { amount: usd(items[0].amount), name: workerById(items[0].worker_id)?.name || '', date: dayLabel(lastOf(items[0].worker_id)) }) : t('confirmSettle', { amount: usd(sum(items, i => i.amount)), n: items.length, date: dayLabel(until.value) });
    if (!confirm(msg)) throw Object.assign(new Error(''), { silent: true });
    await S.store.settle({ until: until.value, paid_on: today(), currency: cur, lbp_rate: Math.round(Number(rate.value)), method: method.value, note: note.value.trim() || null, items });
    await refreshData();
    toast(t('settled'));
  }, null, { saveLabel: pre.only ? t('closeAccount') : t('payUntil') });
}

function approvalsCard() {
  if (isForeman()) return null;
  const list = S.data.entries.filter(e => e.del_by).sort((a, b) => a.day.localeCompare(b.day));
  if (!list.length) return null;
  const act = async (ids, approve) => {
    try {
      const r = await S.store.review(ids, approve);
      const done = new Set(r.ids);
      if (approve) S.data.entries = S.data.entries.filter(e => !done.has(e.id));
      else S.data.entries.forEach(e => { if (done.has(e.id)) { e.del_by = null; e.del_at = null; } });
      S.store.snapshot(S.data);
      toast(approve ? t('approved') : t('rejected'));
      render();
    } catch (err) { fail(err); }
  };
  return h('div', { class: 'card approvals' },
    h('div', { class: 'card-h' }, h('h3', null, t('pendingApprovals')), h('b', { class: 'hot-t' }, String(list.length))),
    h('ul', { class: 'plist' }, list.slice(0, 50).map(e => h('li', null,
      h('span', { class: 'pl-main' }, h('b', null, `${workerById(e.worker_id)?.name || '?'} · ${dayLabel(e.day)}`),
        h('small', { class: 'muted' }, [entryLabel(e), siteById(e.site_id)?.name, t('requestedBy', { who: memberName(e.del_by) || '?' })].filter(Boolean).join(' · '))),
      h('button', { class: 'btn danger sm', onclick: () => act([e.id], true) }, t('approve')),
      h('button', { class: 'btn ghost sm', onclick: () => act([e.id], false) }, t('reject'))))),
    list.length > 1 && h('div', { class: 'actionrow' },
      h('button', { class: 'btn danger ghost sm', onclick: () => confirm(t('confirmDeleteN', { n: list.length })) && act(list.map(e => e.id), true) }, t('approveAll')),
      h('button', { class: 'btn ghost sm', onclick: () => act(list.map(e => e.id), false) }, t('rejectAll'))));
}

function toggleKeys(keys) {
  if (!S.sel) return;
  const all = keys.every(k => S.sel.has(k));
  keys.forEach(k => all ? S.sel.delete(k) : S.sel.add(k));
  render();
}

async function applySel(kind, only, extra = {}) {
  const keys = only || [...S.sel];
  if (!keys.length) return;
  try {
    if (kind === 'delete') {
      const ids = keys.map(entryAt).filter(e => e && !locked(e) && !e.del_by).map(e => e.id);
      if (!ids.length) return toast(t('nothingToDelete'), true);
      if (!confirm(t('confirmDeleteN', { n: ids.length }))) return;
      const r = await S.store.removeMany(ids);
      const del = new Set(r.deleted);
      S.data.entries = S.data.entries.filter(e => !del.has(e.id));
      merge('entries', r.pending || []);
      toast(r.pending?.length ? t('sentForApproval', { n: r.pending.length }) : t('deletedN', { n: del.size }));
    } else {
      const hpd = Number(S.data.biz.hours_per_day) || 8;
      const map = { full: { status: 'worked', days: 1, hours: null }, half: { status: 'worked', days: 0.5, hours: null }, planned: { status: 'planned', days: 0, hours: null }, absent: { status: 'absent', days: 0, hours: null },
        hours: { status: 'worked', days: round3(Number(extra.hours) / hpd), hours: Number(extra.hours) } };
      const rows = keys.map(k => {
        const [wid, day] = k.split('|');
        const w = workerById(wid), ex = entryAt(k);
        if (!w || locked(ex) || (ex?.del_by && isForeman())) return null;
        const row = { id: ex?.id, worker_id: wid, day, site_id: ex ? ex.site_id : (S.brush || lastSite(wid, day)), note: ex?.note ?? null, ...map[kind] };
        if (!isForeman()) row.rate = ex?.rate ?? w.daily_rate;
        return row;
      }).filter(Boolean);
      const saved = await S.store.saveMany('entries', rows);
      merge('entries', saved);
      toast(t('marked', { n: saved.length }));
    }
    S.store.snapshot(S.data);
    S.sel = null;
    render();
  } catch (err) { fail(err); }
}

function askBulkHours() {
  const n = S.sel?.size || 0;
  if (!n) return;
  const input = h('input', { type: 'number', inputmode: 'decimal', min: '0.25', max: '24', step: 'any', required: true });
  const quick = h('div', { class: 'qhours' }, [2, 3, 4, 5, 6, 7].map(v => h('button', { type: 'button', class: 'chip', onclick: () => { input.value = v; input.focus(); } }, `${v} ${t('hoursShort')}`)));
  const form = h('form', { class: 'form' }, h('p', { class: 'muted' }, t('bulkHoursHint', { n })), field(t('hours'), input), quick,
    h('p', { class: 'muted' }, `${t('hoursPerDay')}: ${S.data.biz.hours_per_day}`));
  sheet(t('hoursFor', { n }), form, async () => {
    const hrs = Number(input.value);
    if (!(hrs > 0 && hrs <= 24)) throw new Error(t('hours'));
    await applySel('hours', null, { hours: hrs });
  }, null, { saveLabel: t('save') });
  setTimeout(() => input.focus(), 50);
}

function selBar(allKeys) {
  const n = S.sel.size;
  const keys = [...S.sel];
  const wn = new Set(keys.map(k => k.split('|')[0])).size;
  const dn = new Set(keys.map(k => k.split('|')[1])).size;
  return h('div', { class: 'selbar' },
    h('div', { class: 'sb-top' }, h('div', { class: 'sb-count' }, h('b', null, t('selected', { n })), n > 0 && h('small', null, t('selSummary', { w: wn, d: dn }))),
      h('button', { class: 'btn ghost sm', onclick: () => toggleKeys(allKeys) }, t('selectAll')),
      h('button', { class: 'btn ghost sm', onclick: () => { S.sel = null; render(); } }, t('cancel'))),
    h('div', { class: 'sb-acts' },
      [['full', t('full')], ['half', t('half')], ['hours', t('hours')], ['absent', t('absent')], ['planned', t('planned')]].map(([k, l]) => h('button', { class: 'btn sm ' + k, disabled: !n, onclick: () => k === 'hours' ? askBulkHours() : applySel(k) }, l)),
      h('button', { class: 'btn danger ghost sm', disabled: !n, onclick: () => applySel('delete') }, icon('trash'), ' ', t('delete'))));
}

function siteStats(siteId, r) {
  const es = S.data.entries.filter(e => e.site_id === siteId && (!r || inRange(e.day, r)));
  const tx = S.data.site_txns.filter(x => x.site_id === siteId && (!r || inRange(x.day, r)));
  const labor = sum(es, e => e.amount);
  const expenses = sum(tx.filter(x => x.kind === 'expense'), x => x.amount);
  const income = sum(tx.filter(x => x.kind === 'income'), x => x.amount);
  return { labor, expenses, income, profit: income - labor - expenses, entries: es, txns: tx };
}

function toast(msg, bad) {
  const el = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, msg);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 3500);
}

function fail(err) {
  console.error(err);
  const msg = err?.message && err.message.length < 140 ? err.message : t('error');
  toast(msg, true);
}

function icon(name) {
  const paths = {
    dashboard: 'M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z',
    planner: 'M7 2v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2zm-2 8h14v10H5zm2 2v2h2v-2zm4 0v2h2v-2zm4 0v2h2v-2z',
    workers: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-4 0-8 2-8 5v1h16v-1c0-3-4-5-8-5z',
    sites: 'M12 3 2 9v2h20V9zm-8 10v6H2v2h20v-2h-2v-6h-2v6h-3v-6h-2v6H9v-6H7v6H6v-6z',
    payments: 'M2 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zm2 2v2h16V8zm0 6v4h16v-4zm2 1h5v2H6z',
    settings: 'M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3h-4l-.3 2.9a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.6 7.6 0 0 0 1.7 1L11 21h4l.3-2.9a7.6 7.6 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z',
    plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
    left: 'M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z',
    right: 'M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z',
    back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z',
    edit: 'M3 17.2V21h3.8L17.8 9.9l-3.7-3.7zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.7 3.7z',
    phone: 'M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.2 11.4 11.4 0 0 0 3.6.6 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.2.2 2.4.6 3.6a1 1 0 0 1-.3 1z',
    copy: 'M16 1H4a2 2 0 0 0-2 2v14h2V3h12zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11z',
    check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
    close: 'M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z',
    chat: 'M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm-4 7h8v2H8zm0 4h5v2H8z',
    money: 'M3 6h18v12H3zm2 2v8h14V8zm7 1a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
    docs: 'M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm8 1.5V8h4.5zM8 12v2h8v-2zm0 4v2h8v-2z',
    report: 'M4 3h16v18H4zm2 2v14h12V5zm2 9h2v3H8zm3-4h2v7h-2zm3 2h2v5h-2z',
    bell: 'M12 22a2.5 2.5 0 0 0 2.4-2h-4.8a2.5 2.5 0 0 0 2.4 2zm7-6V11a7 7 0 0 0-5-6.7V3.5a2 2 0 0 0-4 0v.8A7 7 0 0 0 5 11v5l-2 2v1h18v-1z',
    cloud: 'M19.4 10A7.5 7.5 0 0 0 5.1 8.2 6 6 0 0 0 6 20h13a5 5 0 0 0 .4-10zM3 3l18 18-1.4 1.4L1.6 4.4z',
    up: 'M7.4 15.4 12 10.8l4.6 4.6L18 14l-6-6-6 6z',
    down: 'M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6z',
    trash: 'M6 7h12l-1 14H7zm3-4h6l1 2h4v2H4V5h4z',
    eye: 'M12 5c-5 0-9 4.5-10 7 1 2.5 5 7 10 7s9-4.5 10-7c-1-2.5-5-7-10-7zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm0-2a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    pdf: 'M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm5 9v5.2l-2-2-1.4 1.4L12 20l4.4-4.4L15 14.2l-2 2V11z',
    helmet: 'M12 3a8 8 0 0 0-8 8v3H2v3h20v-3h-2v-3a8 8 0 0 0-6-7.7V7h-2V3.1A8 8 0 0 0 12 3zm-2 .3V7H8V4.4a8 8 0 0 1 2-1.1z'
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ico');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', paths[name]);
  svg.append(p);
  return svg;
}

function periodLabel() {
  const r = curRange();
  const M = t('months');
  const s = toDate(r.start), e = toDate(r.end);
  if (S.period === 'day') return dayLabel(r.start);
  if (S.period === 'month') return `${M[s.getMonth()]} ${s.getFullYear()}`;
  return s.getMonth() === e.getMonth()
    ? `${s.getDate()}–${e.getDate()} ${M[s.getMonth()]}`
    : `${s.getDate()} ${M[s.getMonth()]} – ${e.getDate()} ${M[e.getMonth()]}`;
}

function periodBar() {
  const seg = h('div', { class: 'seg', role: 'tablist' },
    ['day', 'week', 'month'].map(p => h('button', {
      class: S.period === p ? 'on' : '', role: 'tab', 'aria-selected': String(S.period === p),
      onclick: () => { S.period = p; S.scrollToday = true; render(); }
    }, t(p))));
  const r = curRange();
  const isNow = inRange(today(), r);
  return h('div', { class: 'periodbar' }, seg,
    h('div', { class: 'pnav' },
      h('button', { class: 'icon-btn flip', 'aria-label': 'previous', onclick: () => { S.anchor = shift(S.period, S.anchor, -1); render(); } }, icon('left')),
      h('span', { class: 'plabel' }, periodLabel()),
      h('button', { class: 'icon-btn flip', 'aria-label': 'next', onclick: () => { S.anchor = shift(S.period, S.anchor, 1); render(); } }, icon('right')),
      !isNow && h('button', { class: 'chip', onclick: () => { S.anchor = today(); S.scrollToday = true; render(); } }, t('today'))));
}

function kpi(label, value, sub, tone) {
  return h('div', { class: 'kpi ' + (tone || '') }, h('span', { class: 'kl' }, label), h('strong', { class: 'kv' }, value), sub && h('span', { class: 'ks' }, sub));
}

function empty(msg, action) {
  return h('div', { class: 'empty' }, icon('helmet'), h('p', null, msg), action);
}

function dot(color) {
  return h('i', { class: 'sdot', style: { background: color } });
}

function fab(label, fn) {
  return h('button', { class: 'fab', 'aria-label': label, title: label, onclick: fn }, icon('plus'));
}

function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', null, label), input, hint && h('small', { class: 'muted' }, hint));
}

function segPick(options, value, onPick) {
  const seg = h('div', { class: 'seg wrap' });
  const draw = v => seg.replaceChildren(...options.map(([k, l]) => h('button', { type: 'button', class: v === k ? 'on' : '', onclick: () => { draw(k); onPick(k); } }, l)));
  draw(value);
  return seg;
}

function paydayCard() {
  if (toDate(today()).getDay() !== Number(S.data.biz.payday)) return null;
  const due = activeWorkers().map(w => ({ w, bal: balance(w.id) })).filter(x => x.bal > 0.009).sort((a, b) => b.bal - a.bal);
  if (!due.length) return null;
  const total = sum(due, x => x.bal);
  return h('div', { class: 'card payday' },
    h('div', { class: 'card-h' }, h('h3', null, t('paydayToday')), h('b', null, usd(total))),
    h('button', { class: 'btn', onclick: () => settleSheet() }, icon('money'), ' ', t('payUntil')),
    h('p', { class: 'muted' }, t('paydayOwe', { amount: usd(total), n: due.length })),
    h('ul', { class: 'plist' }, due.map(({ w, bal }) => h('li', null,
      h('span', { class: 'pl-main', onclick: () => openWorker(w.id) }, h('b', null, w.name), h('small', { class: 'muted' }, lbp(bal))),
      h('b', { class: 'hot-t' }, usd(bal)),
      h('button', { class: 'btn sm', onclick: () => editPayment({ worker_id: w.id, amount: round2(bal) }) }, t('pay'))))));
}

function viewDashboard() {
  const r = curRange();
  const st = stats(null, r);
  const owed = sum(S.data.workers, w => Math.max(0, balance(w.id)));
  const td = S.data.entries.filter(e => e.day === today());
  const onSite = td.filter(e => e.status !== 'absent').length;
  const workedToday = td.filter(worked).length;

  const kpis = h('div', { class: 'hero' },
    h('div', { class: 'hero-top' },
      h('div', null, h('span', { class: 'hero-l' }, t('owed')), h('strong', { class: 'hero-v' }, usd(owed)), h('span', { class: 'hero-s' }, `${lbp(owed)} · ${t('owedHint')}`)),
      h('span', { class: 'hero-ico' }, icon('money'))),
    h('div', { class: 'hero-grid' },
      [[t('earned'), st.earned, ''], [t('paid'), st.paid, 'good'], [st.left >= 0 ? t('left') : t('advance'), Math.abs(st.left), st.left > 0 ? 'warn' : 'good']]
        .map(([l, v, tone]) => h('div', { class: 'hero-c ' + tone }, h('span', null, l), h('b', null, usd(v))))));

  const strip = h('div', { class: 'card today' },
    h('div', null, h('span', { class: 'kl' }, t('onSite')), h('strong', { class: 'big' }, `${onSite}`, h('small', null, ` / ${activeWorkers().length}`))),
    h('div', { class: 'dots' }, activeWorkers().map(w => {
      const e = td.find(x => x.worker_id === w.id);
      const el = h('span', { class: 'dot ' + (!e ? 'none' : e.status), title: [w.name, siteById(e?.site_id)?.name].filter(Boolean).join(' · ') }, w.name.slice(0, 1));
      if (e?.site_id && e.status !== 'absent') el.style.boxShadow = `0 0 0 3px ${siteColor(e.site_id)}`;
      return el;
    })),
    h('button', { class: 'btn ghost sm', onclick: () => { S.view = 'planner'; S.period = 'day'; S.anchor = today(); render(); } }, `${workedToday} ${t('worked')}`));

  let bars;
  if (S.period === 'day') {
    bars = st.entries.filter(worked).map(e => ({ label: workerById(e.worker_id)?.name || '?', v: e.amount }));
  } else {
    bars = daysIn(r.start, r.end).map(d => {
      const dt = toDate(d);
      return { label: S.period === 'week' ? t('weekdays')[dt.getDay()] : String(dt.getDate()), v: sum(st.entries.filter(e => e.day === d), e => e.amount), today: d === today() };
    });
  }
  const max = Math.max(1, ...bars.map(b => b.v));
  const chart = h('div', { class: 'card' },
    h('div', { class: 'card-h' }, h('h3', null, t('laborCost')), h('span', { class: 'muted' }, usd(sum(st.entries, e => e.amount)))),
    bars.length ? h('div', { class: 'chart ' + S.period },
      bars.map(b => h('div', { class: 'bar' + (b.today ? ' now' : ''), title: `${b.label}: ${usd(b.v)}` },
        h('span', { class: 'bv' }, b.v ? nf0.format(b.v) : ''),
        h('span', { class: 'track' }, h('span', { class: 'bf', style: { height: `${(b.v / max) * 100}%` } })),
        h('span', { class: 'bl' }, b.label)))) : empty(t('noData')));

  const rows = activeWorkers().map(w => ({ w, s: stats(w.id, r), bal: balance(w.id) }))
    .filter(x => x.s.entries.length || x.s.payments.length || x.s.adjustments.length || Math.abs(x.bal) > 0.009);
  const table = h('div', { class: 'card' },
    h('div', { class: 'card-h' }, h('h3', null, t('byWorker'))),
    rows.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, t('worker')), h('th', { class: 'n' }, t('days')), h('th', { class: 'n' }, t('earned')),
        h('th', { class: 'n' }, t('paid')), h('th', { class: 'n' }, t('left')), h('th', { class: 'n' }, t('balance')))),
      h('tbody', null, rows.map(({ w, s, bal }) => h('tr', { class: 'link', tabindex: '0', onclick: () => openWorker(w.id), onkeydown: ev => ev.key === 'Enter' && openWorker(w.id) },
        h('td', null, h('b', null, w.name), h('small', { class: 'muted block' }, w.trade || '')),
        h('td', { class: 'n' }, daysTxt(s.days)),
        h('td', { class: 'n' }, usd(s.earned)),
        h('td', { class: 'n good-t' }, usd(s.paid)),
        h('td', { class: 'n ' + (s.left > 0 ? 'warn-t' : '') }, usd(s.left)),
        h('td', { class: 'n ' + (bal > 0 ? 'hot-t' : bal < 0 ? 'good-t' : '') }, usd(bal))))),
      h('tfoot', null, h('tr', null, h('td', null, t('total')), h('td', { class: 'n' }, daysTxt(st.days)), h('td', { class: 'n' }, usd(st.earned)),
        h('td', { class: 'n' }, usd(st.paid)), h('td', { class: 'n' }, usd(st.left)), h('td', { class: 'n' }, usd(owed))))))
      : empty(S.data.workers.length ? t('noData') : t('noWorkers'), !S.data.workers.length && h('button', { class: 'btn', onclick: () => editWorker() }, t('addWorker'))));

  const bySite = new Map();
  st.entries.filter(worked).forEach(e => bySite.set(e.site_id || '', (bySite.get(e.site_id || '') || 0) + e.amount));
  const siteRows = [...bySite.entries()].sort((a, b) => b[1] - a[1]);
  const smax = Math.max(1, ...siteRows.map(x => x[1]));
  const sites = h('div', { class: 'card' },
    h('div', { class: 'card-h' }, h('h3', null, t('bySite'))),
    siteRows.length ? h('ul', { class: 'hbars' }, siteRows.map(([id, v]) => h('li', { class: id ? 'link' : '', onclick: () => id && openSite(id) },
      h('div', { class: 'hb-t' }, h('span', null, id && dot(siteColor(id)), siteById(id)?.name || t('noSite')), h('b', null, usd(v))),
      h('div', { class: 'hb' }, h('span', { style: { width: `${(v / smax) * 100}%`, background: id ? siteColor(id) : 'var(--muted)' } }))))) : empty(t('noData')));

  return h('div', { class: 'view' }, approvalsCard(), scopeBar(), paydayCard(), periodBar(), kpis, strip, h('div', { class: 'grid2' }, chart, sites), table,
    fab(t('addPayment'), () => editPayment()));
}

function cellCode(e) {
  if (!e) return { txt: '', cls: '' };
  if (e.status === 'planned') return { txt: '•', cls: 'planned' };
  if (e.status === 'absent') return { txt: '✕', cls: 'absent' };
  if (e.hours != null) return { txt: nf.format(e.hours) + t('hoursShort'), cls: 'worked part' };
  if (Number(e.days) === 1) return { txt: '✓', cls: 'worked' };
  if (Number(e.days) === 0.5) return { txt: '½', cls: 'worked part' };
  return { txt: nf.format(e.days), cls: 'worked part' };
}

function entryLabel(e) {
  if (e.status !== 'worked') return t(e.status);
  if (e.hours != null) return `${nf.format(e.hours)} ${t('hours').toLowerCase()}`;
  if (Number(e.days) === 1) return t('full');
  if (Number(e.days) === 0.5) return t('half');
  return `${nf.format(e.days)} ${t('days').toLowerCase()}`;
}

function lastSite(workerId, before) {
  const e = S.data.entries.filter(x => x.worker_id === workerId && x.site_id && x.day <= before).sort((a, b) => b.day.localeCompare(a.day))[0];
  return e?.site_id || activeSites()[0]?.id || null;
}

async function quickSet(w, day, kind, extra = {}) {
  const ex = S.data.entries.find(e => e.worker_id === w.id && e.day === day);
  if (locked(ex)) throw new Error(t('lockedPaid'));
  if (ex?.del_by && isForeman()) throw new Error(t('pendingDelete'));
  if (kind === 'clear') { if (ex) await removeRow('entries', ex.id); return; }
  const hpd = Number(S.data.biz.hours_per_day);
  const map = {
    full: { status: 'worked', days: 1, hours: null },
    half: { status: 'worked', days: 0.5, hours: null },
    hours: { status: 'worked', days: round3(extra.hours / hpd), hours: extra.hours },
    planned: { status: 'planned', days: 0, hours: null },
    absent: { status: 'absent', days: 0, hours: null }
  };
  const row = { id: ex?.id, worker_id: w.id, day, site_id: extra.site_id !== undefined ? extra.site_id : ex?.site_id ?? lastSite(w.id, day), note: ex?.note ?? null, ...map[kind] };
  if (!isForeman()) row.rate = ex?.rate ?? w.daily_rate;
  await saveRow('entries', row, true);
}

function viewPlanner() {
  const ws = planWorkers();
  if (!ws.length) return h('div', { class: 'view planner' }, scopeBar(), planHead(), empty(t('noWorkers'), !isForeman() && h('button', { class: 'btn', onclick: () => editWorker() }, t('addWorker'))));
  const r = curRange();
  const allKeys = (S.period === 'day' ? [S.anchor] : daysIn(r.start, r.end)).flatMap(d => ws.map(w => selKey(w.id, d)));
  return h('div', { class: 'view planner' }, approvalsBanner(), scopeBar(), planHead(), planTools(r, ws),
    S.siteMode && !S.sel && S.period !== 'day' && siteLegend(),
    S.sel && h('p', { class: 'muted sel-hint' }, t('selectHint')),
    S.period === 'day' ? plannerDay(ws) : plannerGrid(ws), S.sel && selBar(allKeys));
}

function planHead() {
  const r = curRange();
  const isNow = inRange(today(), r);
  const move = n => { S.anchor = shift(S.period, S.anchor, n); render(); };
  return h('div', { class: 'phead' },
    h('div', { class: 'ph-nav' },
      h('button', { class: 'ph-arrow flip', 'aria-label': 'previous', onclick: () => move(-1) }, icon('left')),
      h('div', { class: 'ph-t' }, h('b', null, periodLabel()),
        isNow ? h('small', null, t(S.period === 'day' ? 'today' : S.period === 'week' ? 'thisWeek' : 'thisMonth'))
          : h('button', { class: 'ph-today', onclick: () => { S.anchor = today(); S.scrollToday = true; render(); } }, t('backToToday'))),
      h('button', { class: 'ph-arrow flip', 'aria-label': 'next', onclick: () => move(1) }, icon('right'))),
    h('div', { class: 'seg ph-seg', role: 'tablist' }, ['day', 'week', 'month'].map(p => h('button', {
      class: S.period === p ? 'on' : '', role: 'tab', 'aria-selected': String(S.period === p),
      onclick: () => { S.period = p; S.scrollToday = true; S.sel = null; render(); }
    }, t(p)))));
}

function planTools(r, ws) {
  const fm = isForeman();
  const ids = new Set(ws.map(w => w.id));
  const planned = S.data.entries.filter(e => inRange(e.day, r) && ids.has(e.worker_id) && e.status === 'planned' && e.day <= today() && !locked(e) && !(fm && e.del_by));
  const tool = (ic, label, on, fn, cls = '') => h('button', { class: 'ptool ' + cls + (on ? ' on' : ''), onclick: fn }, icon(ic), h('span', null, label));
  return h('div', { class: 'ptools' },
    tool('check', t('select'), !!S.sel, () => { S.sel = S.sel ? null : new Set(); S.brush = ''; S.siteMode = false; render(); }),
    activeSites().length > 0 && S.period !== 'day' && tool('sites', t('assignSite'), !!S.siteMode, () => { S.siteMode = !S.siteMode; S.brush = ''; S.sel = null; render(); }),
    S.period === 'week' && !S.sel && tool('copy', t('copyLastWeek'), false, () => copyLastWeek(r)),
    S.period !== 'day' && planned.length > 0 && !S.sel && tool('check', `${t('markWorked')} (${planned.length})`, false, () => bulkMark(planned), 'primary'));
}

function approvalsBanner() {
  if (isForeman()) return null;
  const n = S.data.entries.filter(e => e.del_by).length;
  if (!n) return null;
  return h('button', { class: 'pbanner', onclick: () => go('dashboard') }, h('b', null, String(n)), h('span', null, t('pendingApprovals')), icon('left'));
}

async function paintMany(keys) {
  const fm = isForeman();
  const rows = [];
  for (const k of keys) {
    const [wid, day] = k.split('|');
    const w = workerById(wid), e = entryAt(k);
    if (!w || locked(e) || (fm && e?.del_by)) continue;
    if (e) { if (e.site_id !== S.brush) rows.push({ ...e, site_id: S.brush || null }); }
    else rows.push({ worker_id: wid, day, site_id: S.brush || null, status: 'planned', days: 0, hours: null, note: null, ...(fm ? {} : { rate: w.daily_rate }) });
  }
  if (!rows.length) return;
  if (fm) rows.forEach(x => delete x.rate);
  const saved = await S.store.saveMany('entries', rows);
  merge('entries', saved);
  S.store.snapshot(S.data);
}

function attachDrag(wrap) {
  let st = null;
  const cellAt = (x, y) => document.elementFromPoint(x, y)?.closest('.cb[data-k]');
  const hit = cb => {
    if (!cb || !st || st.keys.has(cb.dataset.k)) return;
    st.keys.add(cb.dataset.k);
    if (S.sel) { st.add ? S.sel.add(cb.dataset.k) : S.sel.delete(cb.dataset.k); cb.classList.toggle('sel', st.add); }
    else cb.classList.add('sel');
  };
  wrap.addEventListener('pointerdown', ev => {
    const cb = ev.target.closest('.cb[data-k]');
    if (!cb) return;
    ev.preventDefault();
    st = { add: S.sel ? !S.sel.has(cb.dataset.k) : true, keys: new Set() };
    hit(cb);
    try { wrap.setPointerCapture(ev.pointerId); } catch {}
  });
  wrap.addEventListener('pointermove', ev => { if (st) hit(cellAt(ev.clientX, ev.clientY)); });
  const end = async () => {
    if (!st) return;
    const keys = [...st.keys];
    st = null;
    if (S.sel) return render();
    try {
      if (keys.length === 1) {
        const e = entryAt(keys[0]);
        if (e && e.site_id === S.brush) { render(); return editEntry(workerById(e.worker_id), e.day); }
      }
      await paintMany(keys);
    } catch (err) { fail(err); }
    render();
  };
  wrap.addEventListener('pointerup', end);
  wrap.addEventListener('pointercancel', end);
}

function siteLegend() {
  const sites = activeSites();
  if (!sites.length) return null;
  return h('div', { class: 'brushbar' },
    h('span', { class: 'muted' }, t('assignSite')),
    h('div', { class: 'brushes' },
      h('button', { class: 'brush' + (!S.brush ? ' on' : ''), onclick: () => { S.brush = ''; render(); } }, t('none')),
      sites.map(s => {
        const b = h('button', { class: 'brush' + (S.brush === s.id ? ' on' : ''), onclick: () => { S.brush = S.brush === s.id ? '' : s.id; render(); } }, dot(siteColor(s.id)), s.name);
        if (S.brush === s.id) b.style.borderColor = siteColor(s.id);
        return b;
      })),
    h('small', { class: 'muted block' }, S.brush ? t('dragHint') : t('assignHint')));
}

async function paint(w, day) {
  const e = S.data.entries.find(x => x.worker_id === w.id && x.day === day);
  try {
    if (!e) await quickSet(w, day, 'planned', { site_id: S.brush });
    else if (e.site_id !== S.brush) await saveRow('entries', { ...e, site_id: S.brush }, true);
    else return editEntry(w, day);
    render();
  } catch (err) { fail(err); }
}

function weekStrip(ws) {
  const r = range('week', S.anchor, S.data.biz.week_start);
  const ids = new Set(ws.map(w => w.id));
  return h('div', { class: 'wstrip' }, daysIn(r.start, r.end).map(d => {
    const n = S.data.entries.filter(e => e.day === d && worked(e) && ids.has(e.worker_id)).length;
    const dt = toDate(d);
    return h('button', { class: 'ws-d' + (d === S.anchor ? ' on' : '') + (d === today() ? ' now' : ''), onclick: () => { S.anchor = d; render(); } },
      h('small', null, t('weekdays')[dt.getDay()]), h('b', null, String(dt.getDate())),
      h('i', { class: 'ws-bar' }, h('i', { style: { width: ws.length ? `${Math.round(Math.min(1, n / ws.length) * 100)}%` : '0' } })));
  }));
}

function plannerDay(ws) {
  const day = S.anchor;
  const fm = isForeman();
  const des = S.data.entries.filter(e => e.day === day);
  const byW = new Map(des.map(e => [e.worker_id, e]));
  const cnt = { worked: 0, planned: 0, absent: 0, none: 0 };
  ws.forEach(w => { const e = byW.get(w.id); if (!e) cnt.none++; else if (worked(e)) cnt.worked++; else cnt[e.status]++; });
  const todo = ws.filter(w => { const e = byW.get(w.id); return (!e || e.status === 'planned') && !locked(e) && !(fm && e?.del_by); });
  const pill = (cls, label, n) => h('span', { class: 'dpill ' + cls }, h('b', null, String(n)), label);
  return h('div', { class: 'dayview' },
    weekStrip(ws),
    h('div', { class: 'dpills' }, pill('good', t('worked'), cnt.worked), pill('plan', t('planned'), cnt.planned), pill('hot', t('absent'), cnt.absent), pill('', t('notMarked'), cnt.none)),
    !S.sel && todo.length > 0 && h('button', { class: 'btn wide allp', onclick: () => applySel('full', todo.map(w => selKey(w.id, day))) }, icon('check'), t('allPresent', { n: todo.length })),
    h('div', { class: 'drows' }, ws.map(w => {
      const e = byW.get(w.id);
      const key = selKey(w.id, day);
      if (S.sel) {
        return h('button', { class: 'drow selrow' + (S.sel.has(key) ? ' sel' : ''), onclick: () => toggleKeys([key]) },
          h('span', { class: 'selbox' }, S.sel.has(key) ? icon('check') : ''),
          avatar(w.name),
          h('span', { class: 'dr-main' }, h('b', null, w.name), h('small', { class: 'muted' }, [e ? entryLabel(e) : t('notMarked'), e?.paid_by && t('paidTag'), e?.del_by && t('pendingDelete')].filter(Boolean).join(' · '))));
      }
      const lockedRow = locked(e) || (e?.del_by && fm);
      const cur = !e ? 'none' : e.status === 'worked' ? (e.hours != null ? 'hours' : Number(e.days) === 1 ? 'full' : Number(e.days) === 0.5 ? 'half' : 'hours') : e.status;
      const opts = [['full', t('full')], ['half', t('half')], ['hours', cur === 'hours' && e ? `${nf.format(e.hours ?? e.days * S.data.biz.hours_per_day)} ${t('hoursShort')}` : t('hours')], ['absent', t('absent')]];
      const siteId = e?.site_id ?? null;
      const siteSel = siteSelect(siteId ?? lastSite(w.id, day));
      siteSel.classList.add('dr-site');
      siteSel.addEventListener('change', async () => {
        try {
          if (e) await saveRow('entries', { ...e, site_id: siteSel.value || null }, true);
          else await quickSet(w, day, 'planned', { site_id: siteSel.value || null });
          render();
        } catch (err) { fail(err); }
      });
      if (lockedRow) siteSel.disabled = true;
      const right = e?.del_by ? h('span', { class: 'stag hot' }, t('pendingDelete'))
        : e?.paid_by ? h('span', { class: 'stag' }, `🔒 ${t('paidTag')}`)
        : cur === 'planned' ? h('span', { class: 'stag plan' }, t('planned'))
        : !fm && e?.amount ? h('b', { class: 'dc-amt' }, usd(e.amount)) : null;
      const row = h('div', { class: 'drow st-' + cur + (e?.paid_by ? ' paid' : '') + (e?.del_by ? ' pend' : '') },
        h('div', { class: 'dr-top' },
          h('button', { class: 'dr-who', onclick: () => editEntry(w, day) }, avatar(w.name),
            h('span', { class: 'dr-main' }, h('b', null, w.name), h('small', { class: 'muted' }, w.trade || (cur === 'none' ? t('notMarked') : entryLabel(e))))),
          right),
        h('div', { class: 'dr-ctl' },
          h('div', { class: 'dseg' }, opts.map(([k, label]) => h('button', {
            class: k + (cur === k ? ' on' : ''), disabled: lockedRow, 'aria-pressed': String(cur === k), onclick: async () => {
              try {
                if (k === 'hours') return askHours(w, day, e);
                await quickSet(w, day, cur === k ? 'planned' : k);
                render();
              } catch (err) { fail(err); }
            }
          }, label))),
          activeSites().length > 0 && siteSel));
      if (siteId) row.style.setProperty('--site', siteColor(siteId));
      return row;
    })));
}

function siteSelect(value) {
  const s = h('select', { class: 'site-sel', 'aria-label': t('site') },
    h('option', { value: '' }, `— ${t('noSite')}`),
    S.data.sites.filter(x => x.active || x.id === value).map(x => h('option', { value: x.id }, x.name)));
  s.value = value || '';
  return s;
}

function askHours(w, day, e) {
  const input = h('input', { type: 'number', name: 'hours', inputmode: 'decimal', min: '0.25', max: '24', step: 'any', required: true, value: e?.hours ?? '' });
  const form = h('form', { class: 'form' }, field(t('hours'), input), h('p', { class: 'muted' }, `${t('hoursPerDay')}: ${S.data.biz.hours_per_day}`));
  sheet(`${w.name} · ${t('hours')}`, form, async () => {
    const hrs = Number(input.value);
    if (!(hrs > 0 && hrs <= 24)) throw new Error(t('hours'));
    await quickSet(w, day, 'hours', { hours: hrs });
  });
  setTimeout(() => input.focus(), 50);
}

async function bulkMark(list) {
  try {
    const rows = list.map(e => ({ ...e, status: 'worked', days: 1, hours: null }));
    if (isForeman()) rows.forEach(r => delete r.rate);
    const saved = await S.store.saveMany('entries', rows);
    merge('entries', saved);
    toast(t('marked', { n: saved.length }));
    render();
  } catch (err) { fail(err); }
}

function plannerGrid(ws) {
  const r = curRange();
  const days = daysIn(r.start, r.end);
  const fm = isForeman();
  const painting = !!(S.sel || S.brush);
  const byKey = new Map(S.data.entries.filter(e => inRange(e.day, r)).map(e => [e.worker_id + e.day, e]));
  const head = h('tr', null, h('th', { class: 'sticky' }),
    days.map(d => {
      const dt = toDate(d);
      return h('th', { class: 'dh' + (d === today() ? ' now' : '') + (dt.getDay() === 0 ? ' sun' : '') + (S.sel && ws.some(w => S.sel.has(selKey(w.id, d))) ? ' hassel' : '') },
        h('button', { class: 'dh-btn', onclick: () => { if (S.sel) return toggleKeys(ws.map(w => selKey(w.id, d))); S.period = 'day'; S.anchor = d; render(); } },
          h('small', null, t('weekdays')[dt.getDay()]), h('span', null, dt.getDate())));
    }));
  const body = ws.map(w => {
    let dsum = 0, asum = 0;
    const cells = days.map(d => {
      const e = byKey.get(w.id + d);
      if (e && worked(e)) { dsum += Number(e.days); asum += Number(e.amount || 0); }
      const c = cellCode(e);
      const site = e?.site_id ? siteById(e.site_id) : null;
      const k = selKey(w.id, d);
      const btn = h('button', { class: 'cb ' + c.cls + (site ? ' has-site' : '') + (e?.paid_by ? ' paid' : '') + (e?.del_by ? ' pend' : '') + (S.sel?.has(k) ? ' sel' : ''), 'data-k': k, title: site?.name || '', 'aria-label': `${w.name} ${d}`, ...(painting ? {} : { onclick: () => editEntry(w, d) }) },
        c.txt, site && S.period === 'week' && h('i', { class: 'sd' }, site.name));
      if (site) btn.style.setProperty('--site', siteColor(site.id));
      return h('td', { class: 'cell ' + (d === today() ? 'now' : '') }, btn);
    });
    return h('tr', null, h('th', { class: 'sticky wname' + (S.sel && days.some(d => S.sel.has(selKey(w.id, d))) ? ' hassel' : ''), onclick: () => S.sel ? toggleKeys(days.map(d => selKey(w.id, d))) : !fm && openWorker(w.id) },
      h('span', { class: 'wn', title: w.name }, avatar(w.name, 'xs'), h('span', { class: 'wn-t' }, h('b', null, w.name),
        h('small', null, dsum ? (fm ? `${daysTxt(dsum)} ${t('days')}` : `${daysTxt(dsum)} ${t('days')} · ${usd(asum)}`) : '—')))),
      cells);
  });
  const all = [...byKey.values()].filter(e => ws.some(w => w.id === e.worker_id));
  const totals = h('tr', { class: 'tot' }, h('th', { class: 'sticky' },
    h('b', null, t('total')), h('small', null, fm ? `${daysTxt(sum(all.filter(worked), e => e.days))} ${t('days')}` : usd(sum(all, e => e.amount)))),
    days.map(d => {
      const n = all.filter(e => e.day === d && worked(e)).length;
      return h('td', { class: 'tiny' + (d === today() ? ' now' : '') }, n ? String(n) : '');
    }));
  const wrap = h('div', { class: 'grid-wrap ' + S.period + (painting ? ' painting' : '') + (S.sel ? ' selecting' : '') }, h('table', { class: 'plan' }, h('thead', null, head), h('tbody', null, body, totals)));
  if (painting) attachDrag(wrap);
  return h('div', { class: 'gridbox' }, wrap,
    h('div', { class: 'legend' },
      h('span', null, h('i', { class: 'lg worked' }), t('full')), h('span', null, h('i', { class: 'lg part' }), `${t('half')} / ${t('hours')}`),
      h('span', null, h('i', { class: 'lg planned' }), t('planned')), h('span', null, h('i', { class: 'lg absent' }), t('absent'))));
}

async function copyLastWeek(r) {
  try {
    const prev = { start: addDays(r.start, -7), end: addDays(r.end, -7) };
    const exist = new Set(S.data.entries.filter(e => inRange(e.day, r)).map(e => e.worker_id + e.day));
    const rows = S.data.entries.filter(e => inRange(e.day, prev) && e.status !== 'absent')
      .map(e => ({ worker_id: e.worker_id, site_id: e.site_id, day: addDays(e.day, 7), status: 'planned', days: 0, hours: null, note: null }))
      .filter(e => workerById(e.worker_id)?.active && inScope(workerById(e.worker_id)) && !exist.has(e.worker_id + e.day));
    const saved = await S.store.saveMany('entries', rows);
    merge('entries', saved);
    toast(t('copied', { n: saved.length }));
    render();
  } catch (err) { fail(err); }
}

function editEntry(w, day) {
  const e = S.data.entries.find(x => x.worker_id === w.id && x.day === day);
  const fm = isForeman();
  if (e && (locked(e) || (e.del_by && fm))) return infoSheet(`${w.name} · ${dayLabel(day)}`, [entryLabel(e), siteById(e.site_id)?.name, e.del_by ? t('pendingDelete') : t('lockedPaid')]);
  const hpd = Number(S.data.biz.hours_per_day);
  let mode = !e ? 'full' : e.status !== 'worked' ? e.status : e.hours != null ? 'hours' : Number(e.days) === 1 ? 'full' : Number(e.days) === 0.5 ? 'half' : 'custom';
  const hoursIn = h('input', { type: 'number', name: 'hours', inputmode: 'decimal', min: '0.25', max: '24', step: 'any', value: e?.hours ?? '' });
  const fracIn = h('input', { type: 'number', name: 'days', inputmode: 'decimal', min: '0.05', max: '2', step: 'any', value: mode === 'custom' ? e.days : '' });
  const rateIn = h('input', { type: 'number', name: 'rate', inputmode: 'decimal', min: '0', step: 'any', required: !fm, value: e?.rate ?? w.daily_rate ?? '' });
  const noteIn = h('input', { type: 'text', name: 'note', maxlength: '500', value: e?.note ?? '' });
  const site = siteSelect(e?.site_id ?? lastSite(w.id, day));
  const preview = h('p', { class: 'preview' });
  const hoursF = field(t('hours'), hoursIn), fracF = field(t('fraction'), fracIn);
  const modes = [['full', t('full')], ['half', t('half')], ['hours', t('hours')], ['custom', t('custom')], ['planned', t('planned')], ['absent', t('absent')]];
  const seg = h('div', { class: 'seg wrap' });
  const calc = () => round3(mode === 'full' ? 1 : mode === 'half' ? 0.5 : mode === 'hours' ? (Number(hoursIn.value) || 0) / hpd : mode === 'custom' ? Number(fracIn.value) || 0 : 0);
  const refresh = () => {
    seg.replaceChildren(...modes.map(([k, l]) => h('button', { type: 'button', class: mode === k ? 'on ' + k : '', onclick: () => { mode = k; refresh(); } }, l)));
    hoursF.hidden = mode !== 'hours';
    fracF.hidden = mode !== 'custom';
    const d = calc();
    preview.textContent = fm || ['planned', 'absent'].includes(mode) ? '' : `${daysTxt(d)} × ${usd(Number(rateIn.value) || 0)} = ${usd(d * (Number(rateIn.value) || 0))}`;
  };
  [hoursIn, fracIn, rateIn].forEach(i => i.addEventListener('input', refresh));
  refresh();
  const review = async approve => {
    try {
      const r = await S.store.review([e.id], approve);
      if (approve && r.ids.length) S.data.entries = S.data.entries.filter(x => x.id !== e.id);
      else if (r.ids.length) { e.del_by = null; e.del_at = null; }
      S.store.snapshot(S.data);
      toast(approve ? t('approved') : t('rejected'));
      document.querySelector('.overlay')?.remove();
      render();
    } catch (err) { fail(err); }
  };
  const banner = e?.del_by && !fm && h('div', { class: 'banner warn' }, h('p', null, `${t('pendingDelete')} · ${t('requestedBy', { who: memberName(e.del_by) || '?' })}`),
    h('div', { class: 'actionrow' }, h('button', { type: 'button', class: 'btn danger sm', onclick: () => review(true) }, t('approve')), h('button', { type: 'button', class: 'btn ghost sm', onclick: () => review(false) }, t('reject'))));
  const paidNote = e?.paid_by && h('p', { class: 'banner' }, `🔒 ${t('lockedPaid')}`);
  const form = h('form', { class: 'form' }, banner, paidNote, seg, hoursF, fracF, field(t('site'), site), !fm && field(t('rate'), rateIn), field(t('note'), noteIn), preview);
  sheet(`${w.name} · ${dayLabel(day)}`, form, async () => {
    const d = calc();
    const work = !['planned', 'absent'].includes(mode);
    if (work && !(d > 0 && d <= 2)) throw new Error(t('fraction'));
    const row = {
      id: e?.id, worker_id: w.id, day, site_id: site.value || null,
      status: work ? 'worked' : mode, days: work ? d : 0, hours: mode === 'hours' ? Number(hoursIn.value) : null, note: noteIn.value.trim() || null
    };
    if (!fm) row.rate = Number(rateIn.value);
    await saveRow('entries', row);
  }, e && (async () => { const r = await removeRow('entries', e.id); return fm ? t('sentForApproval', { n: 1 }) : r?.queued ? t('savedOffline') : undefined; }));
}

function viewWorkers() {
  const fm = isForeman();
  const q = S.q.trim().toLowerCase();
  const list = [...S.data.workers].filter(inScope).sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name))
    .filter(w => !q || w.name.toLowerCase().includes(q) || (w.trade || '').toLowerCase().includes(q));
  const search = h('input', { type: 'search', class: 'search', placeholder: t('search'), value: S.q, 'aria-label': t('search') });
  search.addEventListener('input', () => { S.q = search.value; const pos = search.selectionStart; render(); const n = root.querySelector('.search'); n.focus(); n.setSelectionRange(pos, pos); });
  return h('div', { class: 'view' }, scopeBar(),
    S.data.workers.length > 5 && search,
    list.length ? h('div', { class: 'wlist' }, list.map(w => {
      if (fm) {
        const tel = (w.phone || '').replace(/[^\d+]/g, '');
        return h(tel ? 'a' : 'div', { class: 'wcard' + (w.active ? '' : ' off'), href: tel ? 'tel:' + tel : null },
          avatar(w.name), h('span', { class: 'wc-main' }, h('b', null, w.name), h('small', { class: 'muted' }, w.trade || '')), tel && icon('phone'));
      }
      const bal = balance(w.id);
      return h('button', { class: 'wcard' + (w.active ? '' : ' off'), onclick: () => openWorker(w.id) },
        avatar(w.name),
        h('span', { class: 'wc-main' }, h('b', null, w.name), h('small', { class: 'muted' }, [w.trade, `${usd(w.daily_rate)}${t('perDay')}`, hasScopes() && w.assigned_to && memberName(w.assigned_to), !w.active && t('inactive')].filter(Boolean).join(' · '))),
        h('span', { class: 'wc-bal ' + (bal > 0.009 ? 'hot-t' : bal < -0.009 ? 'good-t' : 'muted') }, h('small', null, bal < -0.009 ? t('credit') : t('balance')), usd(Math.abs(bal))));
    })) : empty(t('noWorkers')),
    !fm && fab(t('addWorker'), () => editWorker()));
}

function openWorker(id) { S.view = 'worker'; S.workerId = id; render(); window.scrollTo(0, 0); }

function waPhone(raw) {
  let d = String(raw || '').replace(/[^\d]/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('961')) return d;
  if (d.startsWith('0')) d = d.slice(1);
  return d.length >= 7 && d.length <= 8 ? '961' + d : d;
}

function openWhatsApp(phone, text) {
  const q = [phone && `phone=${phone}`, `text=${encodeURIComponent(text)}`].filter(Boolean).join('&');
  const mobile = /Android|iP(hone|ad|od)/i.test(navigator.userAgent) || isIos();
  if (!mobile) { window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); return; }
  let left = false;
  const onHide = () => { if (document.visibilityState === 'hidden') left = true; };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onHide);
  location.href = `whatsapp://send?${q}`;
  setTimeout(() => {
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', onHide);
    if (!left) toast(t('noWhatsapp'), true);
  }, 2000);
}

function sendStatement(w) {
  const r = curRange();
  const st = stats(w.id, r);
  const bal = balance(w.id);
  const lines = [
    t('stmtHi', { name: w.name }),
    t('stmtFor', { period: periodLabel() }),
    `${t('stmtDays')}: ${daysTxt(st.days)}`,
    `${t('stmtEarned')}: ${usd(st.earned)}`,
    `${t('stmtPaid')}: ${usd(st.paid)}`,
    `${t('stmtLeft')}: ${usd(st.left)}`,
    '',
    `${t('stmtTotal')}: ${usd(bal)} (${lbp(bal)})`,
    S.data.biz.name ? `— ${S.data.biz.name}` : ''
  ].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n').trim();
  const phone = waPhone(w.phone);
  openWhatsApp(phone, lines);
}

function viewWorker() {
  const w = workerById(S.workerId);
  if (!w) { S.view = 'workers'; return viewWorkers(); }
  const r = curRange();
  const st = stats(w.id, r);
  const bal = balance(w.id);
  const all = stats(w.id);
  const hist = [
    ...all.entries.filter(e => e.status !== 'planned').map(e => ({ d: e.day, kind: 'e', e })),
    ...all.payments.map(p => ({ d: p.paid_on, kind: 'p', p })),
    ...all.adjustments.map(a => ({ d: a.day, kind: 'a', a }))
  ].sort((a, b) => b.d.localeCompare(a.d) || (a.kind === 'p' ? -1 : 1)).slice(0, 100);
  const tel = (w.phone || '').replace(/[^\d+]/g, '');
  return h('div', { class: 'view' },
    h('div', { class: 'whead' },
      h('button', { class: 'icon-btn flip', 'aria-label': 'back', onclick: () => { S.view = 'workers'; render(); } }, icon('back')),
      avatar(w.name, 'lg'),
      h('div', { class: 'wh-main' }, h('h2', null, w.name), h('small', { class: 'muted' }, [w.trade, `${usd(w.daily_rate)}${t('perDay')}`].filter(Boolean).join(' · '))),
      tel && h('a', { class: 'icon-btn', href: 'tel:' + tel, 'aria-label': t('phone') }, icon('phone')),
      h('button', { class: 'icon-btn', 'aria-label': t('editWorker'), onclick: () => editWorker(w) }, icon('edit'))),
    h('div', { class: 'card balcard ' + (bal > 0.009 ? 'hot' : 'good') },
      h('div', null, h('span', { class: 'kl' }, bal < -0.009 ? t('advance') : t('balance')), h('strong', { class: 'big' }, usd(Math.abs(bal))), h('small', { class: 'muted block' }, lbp(Math.abs(bal)))),
      h('div', { class: 'balbtns' }, h('button', { class: 'btn', onclick: () => settleSheet({ worker_id: w.id }) }, t('payUntil')),
        !isForeman() && h('button', { class: 'btn ghost', onclick: () => settleSheet({ worker_id: w.id, only: true, deduct: true, until: today() }) }, t('closeAccount')))),
    (() => {
      const pi = payInfo(w.id);
      return h('div', { class: 'kpis three pay' },
        kpi(t('paidDays'), daysTxt(pi.paidDays), pi.paidUntil ? `${t('paidUntil')} ${dayLabel(pi.paidUntil)}` : null, 'good'),
        kpi(t('unpaidDays'), daysTxt(pi.unpaidDays), null, pi.unpaidDays > 0 ? 'warn' : ''),
        kpi(t('responsibleShort'), w.assigned_to ? memberName(w.assigned_to) || '—' : t('everyoneShort')));
    })(),
    h('div', { class: 'actionrow' },
      h('button', { class: 'btn ghost sm wa', onclick: () => sendStatement(w) }, icon('chat'), ' ', t('whatsapp')),
      h('button', { class: 'btn ghost sm', onclick: () => editPayment({ worker_id: w.id, kind: 'advance' }) }, icon('money'), ' ', t('giveAdvance')),
      h('button', { class: 'btn ghost sm', onclick: () => editAdjustment({ worker_id: w.id }) }, icon('plus'), ' ', t('adjust'))),
    periodBar(),
    h('div', { class: 'kpis' },
      kpi(t('days'), daysTxt(st.days)), kpi(t('earned'), usd(st.earned)),
      kpi(t('paid'), usd(st.paid), st.advances ? `${t('advances')}: ${usd(st.advances)}` : null, 'good'),
      kpi(st.left >= 0 ? t('left') : t('advance'), usd(Math.abs(st.left)), null, st.left > 0 ? 'warn' : 'good')),
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, t('history'))),
      hist.length ? h('ul', { class: 'hist' }, hist.map(x => {
        const dl = dayLabel(x.d);
        if (x.kind === 'p') return h('li', { class: 'pay', onclick: () => editPayment(x.p) },
          h('span', null, dl), h('span', { class: 'muted' }, [x.p.until && `🔒 ${t('paidUntil')} ${dayLabel(x.p.until)}`, x.p.kind === 'advance' ? t('advanceKind') : t('pay'), t(x.p.method), x.p.currency === 'LBP' && lbpRaw(x.p.lbp_amount)].filter(Boolean).join(' · ')), h('b', { class: 'good-t' }, '−' + usd(x.p.amount)));
        if (x.kind === 'a') return h('li', { class: 'adj', onclick: () => editAdjustment(x.a) },
          h('span', null, dl), h('span', { class: 'muted' }, [t(x.a.kind), x.a.hours && `${nf.format(x.a.hours)}${t('hoursShort')}`, x.a.note].filter(Boolean).join(' · ')), h('b', { class: x.a.kind === 'deduction' ? 'hot-t' : '' }, (x.a.kind === 'deduction' ? '−' : '+') + usd(x.a.amount)));
        const li = h('li', { onclick: () => editEntry(w, x.e.day) },
          h('span', null, dl), h('span', { class: 'muted' }, siteById(x.e.site_id) && dot(siteColor(x.e.site_id)), [x.e.paid_by && '🔒', entryLabel(x.e), siteById(x.e.site_id)?.name, x.e.del_by && t('pendingDelete')].filter(Boolean).join(' · ')),
          h('b', null, x.e.amount ? '+' + usd(x.e.amount) : ''));
        return li;
      })) : empty(t('noData'))),
    fab(t('addPayment'), () => editPayment({ worker_id: w.id })));
}

function editWorker(w = {}) {
  const f = {
    name: h('input', { name: 'name', required: true, maxlength: '120', autocomplete: 'off', value: w.name || '' }),
    trade: h('input', { name: 'trade', maxlength: '60', placeholder: t('tradeHint'), value: w.trade || '' }),
    daily_rate: h('input', { name: 'daily_rate', type: 'number', inputmode: 'decimal', min: '0', step: 'any', required: true, value: w.daily_rate ?? '' }),
    phone: h('input', { name: 'phone', type: 'tel', maxlength: '40', autocomplete: 'off', value: w.phone || '' }),
    notes: h('textarea', { name: 'notes', maxlength: '1000', rows: '2' }, w.notes || ''),
    active: h('input', { name: 'active', type: 'checkbox', checked: w.active !== false })
  };
  const team = S.data.team || [];
  const roleOf = m => m.role === 'main' ? t('mainOwner') : m.role === 'owner' ? t('partner') : t('foreman');
  const asg = team.length > 1 && h('select', { name: 'assigned_to' }, h('option', { value: '' }, t('everyone')), team.map(m => h('option', { value: m.id }, `${m.email} · ${roleOf(m)}`)));
  if (asg) asg.value = w.id ? (w.assigned_to || '') : (S.scope === 'mine' || S.scope === 'all') ? (S.data.me || '') : S.scope;
  const form = h('form', { class: 'form' },
    field(t('name'), f.name), field(t('trade'), f.trade), field(`${t('rate')} (USD)`, f.daily_rate), field(t('phone'), f.phone), asg && field(t('responsible'), asg), field(t('notes'), f.notes),
    h('label', { class: 'check' }, f.active, h('span', null, t('active'))));
  sheet(w.id ? t('editWorker') : t('addWorker'), form, async () => {
    const key = v => { let d = String(v || '').replace(/\D/g, ''); if (d.startsWith('00')) d = d.slice(2); if (d.startsWith('961') && d.length >= 10) { d = d.slice(3); if (d.length === 7) d = '0' + d; } return d; };
    const pk = key(f.phone.value);
    const clash = pk && S.data.workers.find(x => x.id !== w.id && key(x.phone) === pk);
    if (clash) throw new Error(t('phoneTaken', { name: clash.name }));
    await saveRow('workers', {
      id: w.id, name: f.name.value.trim(), trade: f.trade.value.trim() || null, daily_rate: Number(f.daily_rate.value),
      phone: f.phone.value.trim() || null, notes: f.notes.value.trim() || null, active: f.active.checked,
      ...(asg ? { assigned_to: asg.value || null } : {})
    });
  }, w.id && (async () => { await removeRow('workers', w.id); S.view = 'workers'; }));
  setTimeout(() => f.name.focus(), 50);
}

function moneyInputs(initial) {
  let cur = initial.currency || 'USD';
  const amt = h('input', { name: 'amount', type: 'number', inputmode: 'decimal', min: '0', step: 'any', required: true, value: cur === 'LBP' ? initial.lbp_amount ?? '' : initial.amount ?? '' });
  const rate = h('input', { name: 'lbp_rate', type: 'number', inputmode: 'numeric', min: '1', step: '1', value: initial.lbp_rate ?? S.data.biz.lbp_rate });
  const rateF = field(t('lbpRate'), rate);
  const amtF = field(t('amount'), amt);
  const hint = h('p', { class: 'preview' });
  const seg = h('div', { class: 'seg' });
  let extra = () => '';
  const refresh = () => {
    seg.replaceChildren(...['USD', 'LBP'].map(c => h('button', { type: 'button', class: cur === c ? 'on' : '', onclick: () => {
      if (cur !== c && amt.value) amt.value = c === 'LBP' ? Math.round(Number(amt.value) * Number(rate.value)) : round2(Number(amt.value) / Number(rate.value));
      cur = c; refresh();
    } }, c)));
    rateF.hidden = cur !== 'LBP';
    amtF.firstChild.textContent = `${t('amount')} (${cur})`;
    const v = Number(amt.value) || 0;
    hint.textContent = (cur === 'LBP' ? `= ${usd(v / (Number(rate.value) || 1))}` : v ? `= ${lbp(v)}` : '') + extra();
  };
  [amt, rate].forEach(i => i.addEventListener('input', refresh));
  return {
    nodes: [seg, amtF, rateF, hint], refresh, setExtra: fn => { extra = fn; },
    value() {
      const v = Number(amt.value), r = Number(rate.value);
      if (!(v > 0)) throw new Error(t('amount'));
      if (cur === 'LBP' && !(r > 0)) throw new Error(t('lbpRate'));
      return { currency: cur, amount: cur === 'USD' ? round2(v) : round2(v / r), lbp_amount: cur === 'LBP' ? Math.round(v) : null, lbp_rate: cur === 'LBP' ? Math.round(r) : null };
    }
  };
}

function editPayment(p = {}) {
  if (p.id && locked(p)) return infoSheet(`${workerById(p.worker_id)?.name || ''} · ${usd(p.amount)}`, [dayLabel(p.paid_on), t('lockedPayment', { date: dayLabel(p.until) })]);
  const ws = S.data.workers.filter(w => w.active || w.id === p.worker_id);
  let kind = p.kind || 'wage';
  const wsel = h('select', { name: 'worker_id', required: true }, h('option', { value: '' }, '—'), ws.map(w => h('option', { value: w.id }, w.name)));
  wsel.value = p.worker_id || '';
  const mi = moneyInputs(p);
  const date = h('input', { name: 'paid_on', type: 'date', required: true, value: p.paid_on || today() });
  const method = h('select', { name: 'method' }, ['cash', 'transfer', 'whish', 'omt', 'other'].map(m => h('option', { value: m }, t(m))));
  method.value = p.method || 'cash';
  const note = h('input', { name: 'note', maxlength: '500', value: p.note || '' });
  mi.setExtra(() => {
    const wid = wsel.value;
    if (!wid) return '';
    return `  ·  ${t('balance')}: ${usd(balance(wid) + (p.id && p.worker_id === wid ? Number(p.amount) : 0))}`;
  });
  wsel.addEventListener('change', mi.refresh);
  mi.refresh();
  const kindSeg = segPick([['wage', t('wage')], ['advance', t('advanceKind')]], kind, k => { kind = k; });
  const form = h('form', { class: 'form' }, field(t('worker'), wsel), kindSeg, ...mi.nodes, field(t('date'), date), field(t('method'), method), field(t('note'), note));
  sheet(p.id ? t('editPayment') : kind === 'advance' ? t('giveAdvance') : t('addPayment'), form, async () => {
    await saveRow('payments', { id: p.id, worker_id: wsel.value, kind, paid_on: date.value, method: method.value, note: note.value.trim() || null, ...mi.value() });
  }, p.id && (() => removeRow('payments', p.id)));
}

function editAdjustment(a = {}) {
  const w = workerById(a.worker_id);
  if (!w) return;
  if (a.id && locked(a)) return infoSheet(`${w.name} · ${t(a.kind)}`, [`${usd(a.amount)} · ${dayLabel(a.day)}`, t('lockedAdj')]);
  let kind = a.kind || 'bonus';
  const hourly = Number(w.daily_rate) / Number(S.data.biz.hours_per_day);
  const mult = Number(S.data.biz.overtime_multiplier || 1.5);
  const hours = h('input', { type: 'number', inputmode: 'decimal', min: '0.25', max: '24', step: 'any', value: a.hours ?? '' });
  const amount = h('input', { type: 'number', inputmode: 'decimal', min: '0', step: 'any', required: true, value: a.amount ?? '' });
  const date = h('input', { type: 'date', required: true, value: a.day || today() });
  const note = h('input', { maxlength: '500', value: a.note || '' });
  const hoursF = field(`${t('hours')} (${usd(hourly)} × ${mult})`, hours);
  const sync = () => {
    hoursF.hidden = kind !== 'overtime';
    if (kind === 'overtime' && hours.value) amount.value = round2(Number(hours.value) * hourly * mult);
  };
  hours.addEventListener('input', sync);
  const seg = segPick([['bonus', t('bonus')], ['overtime', t('overtime')], ['deduction', t('deduction')]], kind, k => { kind = k; sync(); });
  sync();
  const form = h('form', { class: 'form' }, seg, hoursF, field(`${t('amount')} (USD)`, amount), field(t('date'), date), field(t('note'), note));
  sheet(`${w.name} · ${t('adjust')}`, form, async () => {
    const v = Number(amount.value);
    if (!(v > 0)) throw new Error(t('amount'));
    await saveRow('adjustments', { id: a.id, worker_id: w.id, day: date.value, kind, amount: round2(v), hours: kind === 'overtime' && hours.value ? Number(hours.value) : null, note: note.value.trim() || null });
  }, a.id && (() => removeRow('adjustments', a.id)));
}

function viewPayments() {
  const r = curRange();
  const ps = S.data.payments.filter(p => inRange(p.paid_on, r)).sort((a, b) => b.paid_on.localeCompare(a.paid_on));
  const groups = new Map();
  ps.forEach(p => { if (!groups.has(p.paid_on)) groups.set(p.paid_on, []); groups.get(p.paid_on).push(p); });
  const st = stats(null, r);
  return h('div', { class: 'view' }, scopeBar(),
    h('button', { class: 'btn wide', onclick: () => settleSheet() }, icon('money'), ' ', t('payUntil')),
    periodBar(),
    h('div', { class: 'kpis three' }, kpi(t('paid'), usd(st.paid), st.advances ? `${t('advances')}: ${usd(st.advances)}` : lbp(st.paid), 'good'), kpi(t('earned'), usd(st.earned)),
      kpi(st.left >= 0 ? t('left') : t('advance'), usd(Math.abs(st.left)), null, st.left > 0 ? 'warn' : 'good')),
    ps.length ? [...groups.entries()].map(([d, list]) => h('div', { class: 'card' },
      h('div', { class: 'card-h' }, h('h3', null, dayLabel(d)), h('b', null, usd(sum(list, p => p.amount)))),
      h('ul', { class: 'plist' }, list.map(p => h('li', { onclick: () => editPayment(p) },
        avatar(workerById(p.worker_id)?.name || '?', 'sm'),
        h('span', { class: 'pl-main' }, h('b', null, workerById(p.worker_id)?.name || '?'), h('small', { class: 'muted' }, [p.until && `🔒 ${t('paidUntil')} ${dayLabel(p.until)}`, p.kind === 'advance' && t('advanceKind'), t(p.method), p.note].filter(Boolean).join(' · '))),
        h('span', { class: 'pl-amt' }, h('b', null, usd(p.amount)), p.currency === 'LBP' && h('small', { class: 'muted block' }, lbpRaw(p.lbp_amount)))))))) : empty(t('noData')),
    fab(t('addPayment'), () => editPayment()));
}

function viewSites() {
  const r = curRange();
  const list = [...S.data.sites].sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name));
  const td = S.data.entries.filter(e => e.day === today() && e.status !== 'absent');
  return h('div', { class: 'view' }, scopeBar(), periodBar(),
    list.length ? h('div', { class: 'wlist' }, list.map(s => {
      const st = siteStats(s.id, r);
      const here = td.filter(e => e.site_id === s.id).length;
      const card = h('button', { class: 'sitecard' + (s.active ? '' : ' off'), onclick: () => openSite(s.id) },
        h('div', { class: 'sc-top' }, dot(siteColor(s.id)), h('b', null, s.name), h('span', { class: 'chip sm' }, `${here} ${t('onSiteToday')}`)),
        h('small', { class: 'muted' }, [s.client, s.location, !s.active && t('inactive')].filter(Boolean).join(' · ') || ' '),
        h('div', { class: 'sc-nums' },
          h('span', null, h('small', null, t('labor')), usd(st.labor)),
          h('span', null, h('small', null, t('expenses')), usd(st.expenses)),
          h('span', null, h('small', null, t('income')), usd(st.income)),
          h('span', { class: st.profit >= 0 ? 'good-t' : 'hot-t' }, h('small', null, t('profit')), usd(st.profit))));
      card.style.setProperty('--site', siteColor(s.id));
      return card;
    })) : empty(t('noSites'), h('button', { class: 'btn', onclick: () => editSite() }, t('addSite'))),
    fab(t('addSite'), () => editSite()));
}

function openSite(id) { S.view = 'site'; S.siteId = id; render(); window.scrollTo(0, 0); }

function viewSite() {
  const s = siteById(S.siteId);
  if (!s) { S.view = 'sites'; return viewSites(); }
  const r = curRange();
  const st = siteStats(s.id, r);
  const allSt = siteStats(s.id);
  const td = S.data.entries.filter(e => e.day === today() && e.site_id === s.id && e.status !== 'absent');
  const byWorker = new Map();
  st.entries.filter(worked).forEach(e => {
    const x = byWorker.get(e.worker_id) || { days: 0, cost: 0 };
    x.days += Number(e.days); x.cost += Number(e.amount);
    byWorker.set(e.worker_id, x);
  });
  const txns = [...allSt.txns].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 100);
  return h('div', { class: 'view' },
    h('div', { class: 'whead' },
      h('button', { class: 'icon-btn flip', 'aria-label': 'back', onclick: () => { S.view = 'sites'; render(); } }, icon('back')),
      h('span', { class: 'av lg', style: { background: siteColor(s.id), color: '#fff' } }, s.name.slice(0, 1)),
      h('div', { class: 'wh-main' }, h('h2', null, s.name), h('small', { class: 'muted' }, [s.client, s.location].filter(Boolean).join(' · '))),
      h('button', { class: 'icon-btn', 'aria-label': t('edit'), onclick: () => editSite(s) }, icon('edit'))),
    h('div', { class: 'card balcard ' + (allSt.profit >= 0 ? 'good' : 'hot') },
      h('div', null, h('span', { class: 'kl' }, `${t('profit')} · ${t('allTime')}`), h('strong', { class: 'big' }, usd(allSt.profit)),
        h('small', { class: 'muted block' }, `${t('income')} ${usd(allSt.income)} − ${t('labor')} ${usd(allSt.labor)} − ${t('expenses')} ${usd(allSt.expenses)}`))),
    h('div', { class: 'actionrow' },
      h('button', { class: 'btn ghost sm', onclick: () => editSiteTxn({ site_id: s.id, kind: 'expense' }) }, icon('plus'), ' ', t('addExpense')),
      h('button', { class: 'btn ghost sm', onclick: () => editSiteTxn({ site_id: s.id, kind: 'income' }) }, icon('money'), ' ', t('addIncome')),
      h('button', { class: 'btn ghost sm', onclick: () => { S.view = 'planner'; S.period = 'week'; S.anchor = today(); S.brush = s.id; S.scrollToday = true; render(); } }, icon('planner'), ' ', t('assignSite')),
      h('button', { class: 'btn ghost sm', onclick: () => exportPdf(siteReport(s), `${s.name} - ${periodLabel()}`) }, icon('pdf'), ' ', t('reportPdf'))),
    periodBar(),
    h('div', { class: 'kpis' },
      kpi(t('income'), usd(st.income), null, 'good'), kpi(t('labor'), usd(st.labor)),
      kpi(t('expenses'), usd(st.expenses), null, 'warn'), kpi(t('profit'), usd(st.profit), null, st.profit >= 0 ? 'good' : 'hot')),
    h('div', { class: 'grid2' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, t('workedHere')), h('span', { class: 'chip sm' }, `${td.length} ${t('onSiteToday')}`)),
        byWorker.size ? h('ul', { class: 'plist' }, [...byWorker.entries()].sort((a, b) => b[1].cost - a[1].cost).map(([wid, x]) => h('li', { onclick: () => openWorker(wid) },
          h('span', { class: 'pl-main' }, h('b', null, workerById(wid)?.name || '?'), h('small', { class: 'muted' }, `${daysTxt(x.days)} ${t('days')}`)), h('b', null, usd(x.cost))))) : empty(t('noData'))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, `${t('expenses')} / ${t('income')}`)),
        txns.length ? h('ul', { class: 'plist' }, txns.map(x => h('li', { onclick: () => editSiteTxn(x) },
          h('span', { class: 'pl-main' }, h('b', null, x.kind === 'income' ? t('income') : (x.category ? (t(x.category) !== x.category ? t(x.category) : x.category) : t('expenses'))), h('small', { class: 'muted' }, [dayLabel(x.day), x.note].filter(Boolean).join(' · '))),
          h('span', { class: 'pl-amt' }, h('b', { class: x.kind === 'income' ? 'good-t' : '' }, (x.kind === 'income' ? '+' : '−') + usd(x.amount)), x.currency === 'LBP' && h('small', { class: 'muted block' }, lbpRaw(x.lbp_amount)))))) : empty(t('noData')))),
    fab(t('addExpense'), () => editSiteTxn({ site_id: s.id, kind: 'expense' })));
}

async function exportPdf(content, title) {
  if (S.store.demo) return printDoc(content, title);
  toast(t('pdfPreparing'));
  let blob;
  try {
    const res = await fetch('/api/pdf', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, content }) });
    if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || t('error')); }
    blob = await res.blob();
  } catch (err) {
    fail(err);
    return printDoc(content, title);
  }
  const name = `${String(title || 'Yawmiyyeh').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Yawmiyyeh'}.pdf`;
  const file = new File([blob], name, { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const canShare = !!navigator.canShare?.({ files: [file] });
  const open = h('a', { class: 'btn ghost wide', href: url, download: name, target: '_blank', rel: 'noopener' }, icon('eye'), ' ', t('pdfOpen'));
  const body = h('form', { class: 'form' }, h('div', { class: 'pdf-ready' }, icon('pdf'), h('b', null, name), h('small', { class: 'muted' }, `${Math.max(1, Math.round(blob.size / 1024))} KB`)), open);
  sheet(t('pdfReady'), body, async () => {
    if (canShare) { try { await navigator.share({ files: [file], title }); } catch (err) { if (err?.name !== 'AbortError') throw err; } }
    else open.click();
  }, null, { saveLabel: canShare ? t('share') : t('pdfOpen') });
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
}

function companyHeader(subtitle) {
  const b = S.data.biz;
  return { company: b.name || t('app'), subtitle, phones: b.phone || '', website: b.website || '' };
}

function siteReport(s) {
  const r = curRange();
  const st = siteStats(s.id, r);
  const byWorker = new Map();
  st.entries.filter(worked).forEach(e => {
    const x = byWorker.get(e.worker_id) || { days: 0, cost: 0 };
    x.days += Number(e.days); x.cost += Number(e.amount);
    byWorker.set(e.worker_id, x);
  });
  const wrows = [...byWorker.entries()].sort((a, b) => b[1].cost - a[1].cost).map(([id, x]) => [workerById(id)?.name || '?', daysTxt(x.days), usd(x.cost)]);
  const tx = kind => st.txns.filter(x => x.kind === kind).sort((a, b) => a.day.localeCompare(b.day));
  const catName = c => c ? (t(c) !== c ? t(c) : c) : '';
  return {
    header: companyHeader(`${t('siteReport')}: ${s.name}${s.client ? ' — ' + s.client : ''}`),
    meta: `${periodLabel()} · ${r.start} → ${r.end}`,
    sections: [
      { title: t('summary'), kind: 'kpis', items: [[t('income'), usd(st.income), 'good'], [t('labor'), usd(st.labor)], [t('expenses'), usd(st.expenses)], [t('profit'), usd(st.profit), st.profit >= 0 ? 'good' : 'hot']] },
      { title: t('workedHere'), kind: 'table', head: [t('worker'), t('days'), t('labor')], num: [1, 2], rows: wrows, foot: [t('total'), daysTxt(sum([...byWorker.values()], x => x.days)), usd(st.labor)], empty: t('noData') },
      { title: t('expenses'), kind: 'table', head: [t('date'), t('category'), t('note'), t('amount')], num: [3], rows: tx('expense').map(x => [x.day, catName(x.category), x.note || '', usd(x.amount)]), foot: tx('expense').length ? ['', '', t('total'), usd(st.expenses)] : null, empty: t('noData') },
      { title: t('income'), kind: 'table', head: [t('date'), t('note'), t('amount')], num: [2], rows: tx('income').map(x => [x.day, x.note || '', usd(x.amount)]), foot: tx('income').length ? ['', t('total'), usd(st.income)] : null, empty: t('noData') }
    ]
  };
}

const blankDoc = () => ({ title: t('newDoc'), content: { header: companyHeader(''), sections: [{ title: '', kind: 'numbered', items: [{ text: '' }] }] } });

function viewDocs() {
  const list = [...(S.data.docs || [])].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  return h('div', { class: 'view' },
    list.length ? h('div', { class: 'wlist' }, list.map(d => h('button', { class: 'wcard', onclick: () => openDoc(d.id) },
      h('span', { class: 'av' }, icon('docs')),
      h('span', { class: 'wc-main' }, h('b', null, d.title), h('small', { class: 'muted' }, [d.content?.header?.subtitle, String(d.updated_at || '').slice(0, 10)].filter(Boolean).join(' · '))),
      icon('right')))) : empty(t('noDocs')),
    fab(t('newDoc'), () => openDoc(null)));
}

function openDoc(id) {
  const d = id ? S.data.docs.find(x => x.id === id) : blankDoc();
  S.docDraft = JSON.parse(JSON.stringify(d));
  S.docPreview = false;
  S.view = 'doc';
  render();
  window.scrollTo(0, 0);
}

let docTimer = null;
let docSaving = Promise.resolve();
function docStatus(txt) { const el = document.getElementById('doc-status'); if (el) el.textContent = txt; }
function queueDocSave() {
  docStatus(t('saving'));
  clearTimeout(docTimer);
  docTimer = setTimeout(saveDocNow, 900);
}
function saveDocNow() {
  clearTimeout(docTimer);
  const draft = S.docDraft;
  if (!draft) return docSaving;
  docSaving = docSaving.then(async () => {
    try {
      const saved = await S.store.saveDoc({ id: draft.id, title: draft.title.trim() || t('newDoc'), content: draft.content });
      draft.id = saved.id;
      const list = S.data.docs;
      const i = list.findIndex(x => x.id === saved.id);
      if (i >= 0) list[i] = saved; else list.unshift(saved);
      S.store.snapshot(S.data);
      docStatus(t('savedAuto'));
    } catch (err) { docStatus(t('error')); fail(err); }
  });
  return docSaving;
}

function grow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; }

function viewDoc() {
  const d = S.docDraft;
  if (!d) { S.view = 'docs'; return viewDocs(); }
  const c = d.content;
  const bind = (obj, key, attrs = {}, multi) => {
    const el = h(multi ? 'textarea' : 'input', { ...attrs, value: multi ? undefined : obj[key] ?? '', rows: multi ? '1' : undefined }, multi ? obj[key] ?? '' : null);
    el.addEventListener('input', () => { obj[key] = el.value; if (multi) grow(el); queueDocSave(); });
    if (multi) requestAnimationFrame(() => grow(el));
    return el;
  };
  const restructure = fn => { fn(); queueDocSave(); render(); };
  const top = h('div', { class: 'whead' },
    h('button', { class: 'icon-btn flip', 'aria-label': 'back', onclick: async () => { await saveDocNow(); S.view = 'docs'; S.docDraft = null; render(); } }, icon('back')),
    h('div', { class: 'wh-main' }, bind(d, 'title', { class: 'title-input', maxlength: '160', 'aria-label': t('docTitle') }), h('small', { class: 'muted', id: 'doc-status' }, d.id ? t('savedAuto') : '')),
    h('button', { class: 'icon-btn' + (S.docPreview ? ' on' : ''), 'aria-label': t('preview'), onclick: () => { S.docPreview = !S.docPreview; render(); } }, icon('eye')),
    h('button', { class: 'icon-btn', 'aria-label': t('exportPdf'), onclick: async () => { await saveDocNow(); exportPdf(c, d.title); } }, icon('pdf')));
  if (S.docPreview) return h('div', { class: 'view' }, top, h('div', { class: 'doc-preview' }, renderDoc(c)),
    h('button', { class: 'btn wide', onclick: async () => { await saveDocNow(); exportPdf(c, d.title); } }, icon('pdf'), ' ', t('exportPdf')));

  const head = h('div', { class: 'card form' }, h('h3', null, t('docHeader')),
    field(t('company'), bind(c.header, 'company', { maxlength: '160' })),
    field(t('subtitle'), bind(c.header, 'subtitle', { maxlength: '240' })),
    h('div', { class: 'row2' }, field(t('phone'), bind(c.header, 'phones', { maxlength: '120', dir: 'ltr' })), field(t('website'), bind(c.header, 'website', { maxlength: '120', dir: 'ltr' }))));

  const secs = c.sections.map((sec, si) => h('div', { class: 'card doc-sec' },
    h('div', { class: 'doc-sec-h' },
      bind(sec, 'title', { class: 'sec-title', maxlength: '200', placeholder: t('sectionTitle') }),
      h('button', { class: 'icon-btn', 'aria-label': 'up', disabled: si === 0, onclick: () => restructure(() => { [c.sections[si - 1], c.sections[si]] = [c.sections[si], c.sections[si - 1]]; }) }, icon('up')),
      h('button', { class: 'icon-btn', 'aria-label': 'down', disabled: si === c.sections.length - 1, onclick: () => restructure(() => { [c.sections[si + 1], c.sections[si]] = [c.sections[si], c.sections[si + 1]]; }) }, icon('down')),
      h('button', { class: 'icon-btn danger', 'aria-label': t('delete'), onclick: () => { if (confirm(t('confirmDelete'))) restructure(() => c.sections.splice(si, 1)); } }, icon('trash'))),
    segPick([['numbered', t('kindNumbered')], ['notes', t('kindNotes')], ['text', t('kindText')]], sec.kind, k => { sec.kind = k; queueDocSave(); render(); }),
    h('div', { class: 'doc-items' }, sec.items.map((it, ii) => h('div', { class: 'doc-item' },
      h('span', { class: 'doc-n' }, sec.kind === 'numbered' ? ii + 1 : sec.kind === 'notes' ? '◆' : '¶'),
      bind(it, 'text', { maxlength: '2000', placeholder: t('itemHint') }, true),
      h('button', { class: 'icon-btn sm', 'aria-label': t('delete'), onclick: () => restructure(() => sec.items.splice(ii, 1)) }, icon('trash'))))),
    h('button', { class: 'btn ghost sm', onclick: () => restructure(() => sec.items.push({ text: '' })) }, icon('plus'), ' ', t('addItem'))));

  return h('div', { class: 'view narrow' }, top, head, secs,
    h('button', { class: 'btn ghost wide', onclick: () => restructure(() => c.sections.push({ title: '', kind: 'numbered', items: [{ text: '' }] })) }, icon('plus'), ' ', t('addSection')),
    h('div', { class: 'actionrow' },
      h('button', { class: 'btn', onclick: async () => { await saveDocNow(); exportPdf(c, d.title); } }, icon('pdf'), ' ', t('exportPdf')),
      h('button', { class: 'btn ghost', onclick: async () => { await saveDocNow(); const copy = JSON.parse(JSON.stringify(d)); delete copy.id; copy.title = `${d.title} (2)`; S.docDraft = copy; render(); queueDocSave(); } }, icon('copy'), ' ', t('duplicate')),
      d.id && h('button', { class: 'btn danger ghost', onclick: async () => {
        if (!confirm(t('confirmDelete'))) return;
        try { clearTimeout(docTimer); await S.store.removeDoc(d.id); S.data.docs = S.data.docs.filter(x => x.id !== d.id); S.store.snapshot(S.data); S.docDraft = null; S.view = 'docs'; toast(t('deleted')); render(); } catch (err) { fail(err); }
      } }, icon('trash'), ' ', t('delete'))));
}

function editSite(s = {}) {
  const name = h('input', { name: 'name', required: true, maxlength: '120', value: s.name || '' });
  const client = h('input', { name: 'client', maxlength: '120', value: s.client || '' });
  const loc = h('input', { name: 'location', maxlength: '200', value: s.location || '' });
  const active = h('input', { type: 'checkbox', checked: s.active !== false });
  sheet(s.id ? t('siteDetail') : t('addSite'), h('form', { class: 'form' }, field(t('name'), name), field(t('client'), client), field(t('location'), loc), h('label', { class: 'check' }, active, h('span', null, t('active')))),
    async () => {
      const saved = await saveRow('sites', { id: s.id, name: name.value.trim(), client: client.value.trim() || null, location: loc.value.trim() || null, active: active.checked });
      if (!s.id) openSite(saved.id);
    },
    s.id && (async () => { await removeRow('sites', s.id); S.view = 'sites'; }));
}

function editSiteTxn(x = {}) {
  let kind = x.kind || 'expense';
  const cats = ['materials', 'equipment', 'transport', 'food', 'other'];
  const cat = h('select', null, cats.map(c => h('option', { value: c }, t(c))));
  cat.value = cats.includes(x.category) ? x.category : 'materials';
  const catF = field(t('category'), cat);
  const mi = moneyInputs(x);
  mi.refresh();
  const date = h('input', { type: 'date', required: true, value: x.day || today() });
  const note = h('input', { maxlength: '500', value: x.note || '' });
  const seg = segPick([['expense', t('expenses')], ['income', t('income')]], kind, k => { kind = k; catF.hidden = k !== 'expense'; });
  catF.hidden = kind !== 'expense';
  const form = h('form', { class: 'form' }, seg, catF, ...mi.nodes, field(t('date'), date), field(t('note'), note));
  sheet(x.id ? t('editTxn') : kind === 'income' ? t('addIncome') : t('addExpense'), form, async () => {
    await saveRow('site_txns', { id: x.id, site_id: x.site_id, kind, category: kind === 'expense' ? cat.value : null, day: date.value, note: note.value.trim() || null, ...mi.value() });
  }, x.id && (() => removeRow('site_txns', x.id)));
}

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
const isIos = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function urlB64(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}

async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

function pushCard() {
  if (S.store.demo) return null;
  const card = h('div', { class: 'card stack' }, h('div', { class: 'card-h' }, h('h3', null, t('notifications')), icon('bell')));
  const fill = async () => {
    const parts = [];
    if (!pushSupported() || (isIos() && !isStandalone())) parts.push(h('p', { class: 'muted' }, isIos() ? t('pushInstallFirst') : t('pushUnsupported')));
    else {
      const sub = await currentSub().catch(() => null);
      const denied = Notification.permission === 'denied';
      parts.push(h('p', { class: 'muted' }, denied ? t('pushDenied') : sub ? t('pushOn') : t('pushHint')));
      if (!denied) parts.push(sub
        ? h('div', { class: 'actionrow' },
          h('button', { class: 'btn ghost sm', onclick: async () => { try { await S.store.pushTest(); toast(t('pushSent')); } catch (err) { fail(err); } } }, t('pushTest')),
          h('button', { class: 'btn danger ghost sm', onclick: async () => { try { await S.store.pushUnsubscribe(sub.endpoint); await sub.unsubscribe(); toast(t('saved')); fill(); } catch (err) { fail(err); } } }, t('pushOff')))
        : h('button', { class: 'btn', onclick: async () => {
          try {
            if (await Notification.requestPermission() !== 'granted') return fill();
            const reg = await navigator.serviceWorker.ready;
            const { key } = await S.store.pushKey();
            const s2 = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(key) });
            await S.store.pushSubscribe(s2.toJSON());
            toast(t('pushOn'));
            fill();
          } catch (err) { fail(err); }
        } }, icon('bell'), ' ', t('pushEnable')));
    }
    card.replaceChildren(card.firstChild, ...parts);
  };
  fill();
  return card;
}

function teamCard() {
  if (S.store.demo) return null;
  if (S.members === null) {
    S.members = { members: [] };
    S.store.members().then(m => { S.members = m; if (S.view === 'settings') render(); }).catch(() => {});
  }
  const { primary, me, members = [] } = S.members;
  const roleLabel = r => r === 'owner' ? t('partner') : t('foreman');
  const row = (email, label, extra) => h('li', null,
    avatar(email || '?', 'sm'),
    h('span', { class: 'pl-main' }, h('b', { dir: 'ltr' }, email), h('small', { class: 'muted' }, label)), extra);
  return h('div', { class: 'card' },
    h('div', { class: 'card-h' }, h('h3', null, t('team')), h('button', { class: 'btn ghost sm', onclick: chooseInvite }, icon('plus'), ' ', t('invite'))),
    h('p', { class: 'muted' }, t('teamHint')),
    h('ul', { class: 'plist' },
      primary && row(primary.email, `${t('mainOwner')}${primary.id === me ? ` · ${t('you')}` : ''}`),
      members.map(m => row(m.email, `${roleLabel(m.role)}${m.id === me ? ` · ${t('you')}` : ''}`, m.id !== me && h('button', { class: 'btn danger ghost sm', onclick: async () => {
        if (!confirm(t('confirmRemove'))) return;
        try { await S.store.removeMember(m.id); S.members.members = members.filter(x => x.id !== m.id); toast(t('deleted')); render(); } catch (err) { fail(err); }
      } }, t('removeMember'))))),
    !members.length && h('p', { class: 'muted' }, t('noMembers')));
}

function chooseInvite() {
  let role = 'owner';
  const form = h('form', { class: 'form' },
    segPick([['owner', t('partner')], ['foreman', t('foreman')]], role, r => { role = r; hint.textContent = t(r === 'owner' ? 'partnerHint' : 'foremanHint'); }),
    h('p', { class: 'muted' }));
  const hint = form.lastChild;
  hint.textContent = t('partnerHint');
  sheet(t('invite'), form, () => makeInvite(role), null, { saveLabel: t('createCode') });
}

async function makeInvite(role = 'foreman') {
  try {
    const { code } = await S.store.invite(role);
    const link = `${location.origin}/?invite=${encodeURIComponent(code)}`;
    const codeEl = h('div', { class: 'invite-code' }, code);
    const box = h('form', { class: 'form' }, h('p', { class: 'muted' }, t('inviteNote')), codeEl,
      h('div', { class: 'actionrow' },
        h('button', { type: 'button', class: 'btn ghost sm', onclick: async () => { try { await navigator.clipboard.writeText(link); toast(t('copiedOk')); } catch { fail(new Error(t('error'))); } } }, icon('copy'), ' ', t('copy')),
        navigator.share && h('button', { type: 'button', class: 'btn ghost sm', onclick: () => navigator.share({ title: t('app'), text: `${t('inviteCode')}: ${code}`, url: link }).catch(() => {}) }, t('share'))));
    sheet(`${t('invite')} · ${role === 'owner' ? t('partner') : t('foreman')}`, box, async () => {}, null, { saveLabel: t('done') });
  } catch (err) { fail(err); }
}

function viewSettings() {
  const fm = isForeman();
  const ts = h('select', { name: 'ts', onchange: () => { applyTextSize(ts.value); try { localStorage.setItem('worksite_ts', ts.value); } catch {} } },
    h('option', { value: '' }, t('tsNormal')), h('option', { value: 'l' }, t('tsLarge')), h('option', { value: 'xl' }, t('tsXLarge')));
  try { ts.value = localStorage.getItem('worksite_ts') || ''; } catch {}
  const leaveBtn = !S.store.demo && S.data.primary === false || (fm && !S.store.demo) ? h('button', { class: 'btn danger ghost', onclick: async () => {
    if (!confirm(t('confirmLeave'))) return;
    try { await S.store.leave(); toast(t('saved')); await boot(); } catch (err) { fail(err); }
  } }, t('leaveTeam')) : null;
  const acct = h('div', { class: 'card stack' },
    S.store.demo && h('p', { class: 'banner' }, t('demo')),
    leaveBtn,
    S.data.admin && h('button', { class: 'btn ghost', onclick: () => { S.logs = null; S.view = 'logs'; render(); window.scrollTo(0, 0); } }, icon('docs'), ' ', t('activityLog')),
    S.data.admin && h('button', { class: 'btn ghost', onclick: resetUserPassword }, t('resetUserPw')),
    !fm && h('button', { class: 'btn ghost', onclick: exportCsv }, t('exportCsv')),
    !S.store.demo && h('button', { class: 'btn ghost', onclick: changePassword }, t('changePassword')),
    h('button', { class: 'btn danger ghost', onclick: async () => { await S.store.signOut(); try { localStorage.removeItem('worksite_mode'); } catch {} location.reload(); } }, t('signOut')));
  const lk = getLang() === 'ar' ? 'ar' : 'en';
  const news = S.changelog.length > 0 && h('div', { class: 'card' },
    h('div', { class: 'card-h' }, h('h3', null, t('whatsNew')), h('span', { class: 'muted' }, `${t('version')} ${S.changelog[0].version}`)),
    h('ul', { class: 'news' }, S.changelog[0].items.map(i => h('li', null, i[lk] || i.en))));
  if (fm) return h('div', { class: 'view narrow' }, h('div', { class: 'card form' }, field(t('textSize'), ts)), pushCard(), news, acct);

  const b = S.data.biz;
  const name = h('input', { name: 'name', maxlength: '120', value: b.name || '' });
  const lang = h('select', { name: 'lang' }, h('option', { value: 'en' }, 'English'), h('option', { value: 'ar' }, 'العربية'));
  lang.value = b.lang;
  const period = h('select', { name: 'period' }, ['day', 'week', 'month'].map(p => h('option', { value: p }, t(p))));
  period.value = b.period;
  const ws = h('select', { name: 'week_start' }, [1, 6, 0].map(d => h('option', { value: String(d) }, t('weekdays')[d])));
  ws.value = String(b.week_start);
  const payday = h('select', { name: 'payday' }, [6, 5, 0, 1, 2, 3, 4].map(d => h('option', { value: String(d) }, t('weekdays')[d])));
  payday.value = String(b.payday ?? 6);
  const hpd = h('input', { name: 'hours_per_day', type: 'number', min: '1', max: '24', step: 'any', inputmode: 'decimal', value: b.hours_per_day });
  const rate = h('input', { name: 'lbp_rate', type: 'number', min: '1', step: '1', inputmode: 'numeric', value: b.lbp_rate });
  const ot = h('input', { name: 'overtime_multiplier', type: 'number', min: '1', max: '3', step: 'any', inputmode: 'decimal', value: b.overtime_multiplier ?? 1.5 });
  const weekly = h('input', { type: 'checkbox', checked: !!b.weekly_email });
  const phone = h('input', { name: 'phone', maxlength: '80', dir: 'ltr', value: b.phone || '' });
  const website = h('input', { name: 'website', maxlength: '120', dir: 'ltr', value: b.website || '' });
  const form = h('form', { class: 'form card', onsubmit: async ev => {
    ev.preventDefault();
    try {
      S.data.biz = await S.store.saveBiz({
        name: name.value.trim(), lang: lang.value, period: period.value, week_start: Number(ws.value), hours_per_day: Number(hpd.value),
        lbp_rate: Number(rate.value), payday: Number(payday.value), overtime_multiplier: Number(ot.value), weekly_email: weekly.checked,
        phone: phone.value.trim(), website: website.value.trim()
      });
      normalize();
      setLang(S.data.biz.lang);
      toast(t('saved'));
      render();
    } catch (err) { fail(err); }
  } },
    field(t('business'), name), h('div', { class: 'row2' }, field(t('phone'), phone), field(t('website'), website)),
    h('div', { class: 'row2' }, field(t('language'), lang), field(t('textSize'), ts)),
    h('div', { class: 'row2' }, field(t('defaultPeriod'), period), field(t('weekStart'), ws)),
    h('div', { class: 'row2' }, field(t('payday'), payday), field(t('hoursPerDay'), hpd)),
    h('div', { class: 'row2' }, field(t('lbpRate'), rate), field(t('otMultiplier'), ot)),
    !S.store.demo && h('label', { class: 'check' }, weekly, h('span', null, t('weeklyEmail'))),
    h('button', { class: 'btn', type: 'submit' }, t('save')));
  return h('div', { class: 'view narrow' }, form, pushCard(), teamCard(), news, acct);
}

async function loadLogs() {
  const L = S.logs;
  L.loading = true;
  try {
    const r = await S.store.logs(L.items.at(-1)?.id);
    L.items.push(...r.logs);
    Object.assign(L.names, r.names || {});
    if (r.users) L.users = r.users;
    L.more = r.logs.length === 100;
  } catch (err) { fail(err); L.more = false; }
  L.loading = false;
  if (S.view === 'logs') render();
}

function logText(l) {
  const n = l.names || S.logs.names;
  const d = l.detail;
  if (!d) return '';
  const nm = id => n[id] || workerById(id)?.name || siteById(id)?.name || '';
  const one = r => [nm(r.worker_id), nm(r.site_id), r.name, r.day || r.paid_on, r.status && t(r.status), r.kind && (t(r.kind) !== r.kind ? t(r.kind) : r.kind),
    r.days != null && r.status === 'worked' && `${daysTxt(r.days)} ${t('days')}`, r.amount != null && usd(r.amount), r.until && `${t('paidUntil')} ${r.until}`, r.role && t(r.role === 'owner' ? 'partner' : 'foreman')].filter(Boolean).join(' · ');
  if (Array.isArray(d.rows)) return `${d.rows.length} — ${d.rows.slice(0, 4).map(one).join(' | ')}${d.rows.length > 4 ? ' …' : ''}`;
  if (Array.isArray(d.items)) return `${t('paidUntil')} ${d.until} · ${usd(sum(d.items, i => i.amount))} · ${d.items.map(i => `${nm(i.worker_id)} ${usd(i.amount)}`).join(', ')}`;
  if (d.before && d.after) return Object.keys(d.after).map(k => `${k}: ${d.before[k] ?? '—'} → ${d.after[k] ?? '—'}`).join(' · ') + (d.before.worker_id ? ` (${nm(d.before.worker_id)})` : '');
  return one(d);
}

function viewLogs() {
  if (!S.data.admin) { S.view = 'settings'; return viewSettings(); }
  if (!S.logs) { S.logs = { items: [], users: [], names: {}, more: true, loading: true }; loadLogs(); }
  const L = S.logs;
  const fmt = new Intl.DateTimeFormat(getLang() === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const roleOf = r => r === 'main' ? t('mainOwner') : r === 'owner' ? t('partner') : t('foreman');
  return h('div', { class: 'view narrow' },
    h('div', { class: 'whead' },
      h('button', { class: 'icon-btn flip', 'aria-label': t('back'), onclick: () => { S.view = 'settings'; render(); } }, icon('back')),
      h('div', { class: 'wh-main' }, h('h2', null, t('activityLog')))),
    L.users.length > 0 && h('div', { class: 'card' },
      h('div', { class: 'card-h' }, h('h3', null, t('accounts')), h('b', null, String(L.users.length))),
      h('ul', { class: 'plist' }, L.users.map(u => h('li', null,
        avatar(u.email, 'sm'),
        h('span', { class: 'pl-main' }, h('b', { dir: 'ltr' }, u.email), h('small', { class: 'muted' }, [roleOf(u.role), u.biz, u.role === 'main' && `${u.workers} ${t('workers')}`].filter(Boolean).join(' · '))))))),
    h('div', { class: 'card' },
      h('div', { class: 'card-h' }, h('h3', null, t('history'))),
      L.items.length ? h('ul', { class: 'loglist' }, L.items.map(l => h('li', { class: 'log ' + l.action },
        h('div', { class: 'lg-top' }, h('b', null, `${t('act_' + l.action)}${l.kind ? ' · ' + t('k_' + l.kind) : ''}`), h('small', { class: 'muted' }, fmt.format(new Date(l.at)))),
        h('small', { class: 'muted block', dir: 'ltr' }, [l.email, l.biz && l.biz !== l.email && `@ ${l.biz}`, l.ip].filter(Boolean).join(' · ')),
        logText(l) && h('p', { class: 'lg-d' }, logText(l))))) : empty(L.loading ? '…' : t('noData')),
      L.more && !L.loading && L.items.length > 0 && h('button', { class: 'btn ghost wide', onclick: loadLogs }, t('loadMore'))));
}

function exportCsv() {
  const wName = id => workerById(id)?.name;
  const sName = id => siteById(id)?.name;
  const rows = [['type', 'date', 'worker', 'site', 'kind', 'days', 'hours', 'rate_usd', 'amount_usd', 'currency', 'lbp_amount', 'lbp_rate', 'method', 'note']];
  S.data.entries.forEach(e => rows.push(['work', e.day, wName(e.worker_id), sName(e.site_id), e.status, e.days, e.hours, e.rate, e.amount, 'USD', '', '', '', e.note]));
  S.data.payments.forEach(p => rows.push(['payment', p.paid_on, wName(p.worker_id), '', p.kind, '', '', '', p.amount, p.currency, p.lbp_amount, p.lbp_rate, p.method, p.note]));
  S.data.adjustments.forEach(a => rows.push(['adjustment', a.day, wName(a.worker_id), '', a.kind, '', a.hours, '', adjSigned(a), 'USD', '', '', '', a.note]));
  S.data.site_txns.forEach(x => rows.push(['site', x.day, '', sName(x.site_id), x.kind, '', '', '', x.amount, x.currency, x.lbp_amount, x.lbp_rate, x.category, x.note]));
  rows.splice(1, rows.length, ...rows.slice(1).sort((a, b) => a[1].localeCompare(b[1])));
  const url = URL.createObjectURL(new Blob([csv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: `worksite-${today()}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sheet(title, form, onSave, onDelete, opts = {}) {
  const close = () => { wrap.classList.remove('show'); document.removeEventListener('keydown', esc); setTimeout(() => { wrap.remove(); if (updatePending) checkUpdate(); }, 200); };
  const esc = ev => ev.key === 'Escape' && close();
  const saveBtn = h('button', { class: 'btn', type: 'submit' }, opts.saveLabel || t('save'));
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (!form.reportValidity()) return;
    saveBtn.disabled = true;
    try { await onSave(); close(); render(); } catch (err) { if (!err?.silent) fail(err); } finally { saveBtn.disabled = false; }
  });
  form.append(h('div', { class: 'actions' },
    onDelete && h('button', { class: 'btn danger ghost', type: 'button', onclick: async () => {
      if (!confirm(t('confirmDelete'))) return;
      try { const msg = await onDelete(); toast(typeof msg === 'string' ? msg : t('deleted')); close(); render(); } catch (err) { fail(err); }
    } }, t('delete')),
    h('span', { class: 'sp' }),
    h('button', { class: 'btn ghost', type: 'button', onclick: close }, t('cancel')), saveBtn));
  const wrap = h('div', { class: 'overlay', onclick: ev => ev.target === wrap && close() },
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'grab' }), h('h2', null, title), form));
  document.body.append(wrap);
  document.addEventListener('keydown', esc);
  requestAnimationFrame(() => wrap.classList.add('show'));
}

const NUM_FIELDS = ['days', 'hours', 'rate', 'amount', 'daily_rate', 'lbp_amount', 'lbp_rate'];
const numify = r => { NUM_FIELDS.forEach(f => { if (r[f] != null) r[f] = Number(r[f]); }); return r; };

function merge(kind, rows) {
  const list = S.data[kind];
  rows.forEach(r => { numify(r); const i = list.findIndex(x => x.id === r.id); if (i >= 0) list[i] = r; else list.push(r); });
}

async function saveRow(kind, row, quiet) {
  const saved = await S.store.save(kind, row);
  merge(kind, [saved]);
  S.store.snapshot(S.data);
  if (!quiet) toast(navigator.onLine ? t('saved') : t('savedOffline'));
  if (!navigator.onLine || S.store.pending?.()) render();
  return saved;
}

async function removeRow(kind, id) {
  const r = await S.store.remove(kind, id);
  if (kind === 'entries' && isForeman()) {
    const e = S.data.entries.find(x => x.id === id);
    if (e) e.del_by = r?.pending?.del_by || S.data.me || 'me';
    S.store.snapshot(S.data);
    return r;
  }
  S.data[kind] = S.data[kind].filter(r => r.id !== id);
  if (kind === 'workers') ['entries', 'payments', 'adjustments'].forEach(k => { S.data[k] = S.data[k].filter(x => x.worker_id !== id); });
  S.store.snapshot(S.data);
  if (kind === 'sites') {
    S.data.entries.forEach(e => { if (e.site_id === id) e.site_id = null; });
    S.data.site_txns = S.data.site_txns.filter(x => x.site_id !== id);
    if (S.brush === id) S.brush = '';
  }
  return r;
}

function normalize() {
  ['entries', 'payments', 'workers', 'adjustments', 'site_txns'].forEach(k => { S.data[k] = (S.data[k] || []).map(numify); });
  S.data.docs = S.data.docs || [];
  ['lbp_rate', 'hours_per_day', 'week_start', 'payday', 'overtime_multiplier'].forEach(f => { if (S.data.biz[f] != null) S.data.biz[f] = Number(S.data.biz[f]); });
}

function landing() {
  S.anchor = today();
  S.sel = null;
  let saved = null;
  try { saved = localStorage.getItem(scopeKey()); } catch {}
  const valid = k => k === 'mine' || k === 'all' || S.data.workers.some(w => w.assigned_to === k);
  S.scope = saved && valid(saved) ? saved : (!isForeman() && S.data.workers.some(w => w.assigned_to) ? 'mine' : 'all');
  if (isForeman()) { S.view = 'planner'; S.period = 'day'; }
  else { S.view = 'dashboard'; S.period = S.data.biz.period || 'week'; }
}

function applyTextSize(v) {
  document.documentElement.classList.remove('ts-l', 'ts-xl');
  if (v === 'l' || v === 'xl') document.documentElement.classList.add('ts-' + v);
}

const tabs = () => isForeman() ? ['planner', 'workers'] : ['dashboard', 'planner', 'workers', 'sites', 'payments'];
const parentTab = { worker: 'workers', site: 'sites', doc: 'docs', logs: 'settings' };

function go(k) {
  const list = tabs();
  const from = list.indexOf(parentTab[S.view] || S.view), to = list.indexOf(k);
  if (!S.slide && from >= 0 && to >= 0 && from !== to) S.slide = to > from ? 'next' : 'prev';
  S.view = k; S.q = ''; S.sel = null;
  if (k === 'planner') { S.period = isForeman() ? 'day' : 'week'; S.anchor = today(); S.scrollToday = true; }
  else if (k === 'dashboard' || k === 'payments' || k === 'sites') S.period = S.data.biz.period || 'week';
  render(); window.scrollTo(0, 0);
}

function syncChip() {
  const n = S.store?.pending?.() || 0;
  const off = !navigator.onLine || S.offline;
  if (!n && !off) return null;
  return h('span', { class: 'sync-chip' + (off ? ' off' : '') }, icon('cloud'), off ? t('offlineShort') : t('pendingSync', { n }));
}

async function syncNow() {
  if (!S.store?.pending || S.store.demo) return;
  if (!S.store.pending()) { if (document.visibilityState === 'visible') await reload(true); return; }
  const { done, failed } = await S.store.flush();
  if (failed) toast(t('syncFailed', { n: failed }), true);
  if (done || failed) { await reload(); if (done) toast(t('synced')); }
}

let lastSnap = '';
async function reload(quiet) {
  if (document.querySelector('.overlay') || S.view === 'doc') return;
  if (quiet && document.activeElement?.matches?.('input, textarea, select')) return;
  try {
    const d = await S.store.load();
    if (d.offline) return;
    const snap = JSON.stringify(d);
    if (quiet && snap === lastSnap) return;
    lastSnap = snap;
    S.data = d; S.offline = false;
    S.role = d.role === 'foreman' ? 'foreman' : 'owner';
    normalize();
    render();
  } catch {}
}

function render() {
  const views = { dashboard: viewDashboard, planner: viewPlanner, workers: viewWorkers, worker: viewWorker, sites: viewSites, site: viewSite, payments: viewPayments, settings: viewSettings, docs: viewDocs, doc: viewDoc, logs: viewLogs };
  if (isForeman() && !['planner', 'workers', 'settings'].includes(S.view)) S.view = 'planner';
  if (S.view !== 'doc' && S.docDraft) { saveDocNow(); S.docDraft = null; }
  const active = parentTab[S.view] || S.view;
  const navBtn = k => h('button', { class: active === k ? 'on' : '', 'aria-current': active === k ? 'page' : null, onclick: () => go(k) }, icon(k), h('span', null, t(k === 'sites' ? 'sitesTab' : k)));
  const title = t(active === 'sites' ? 'sitesTab' : active);
  const oldGrid = root.querySelector('.grid-wrap');
  const keepGrid = oldGrid && S.lastView === S.view && S.lastPeriod === S.period ? { l: oldGrid.scrollLeft, t: oldGrid.scrollTop } : null;
  S.lastView = S.view; S.lastPeriod = S.period;
  let view;
  if (SCOPED_VIEWS.has(S.view) && !S.full) {
    S.full = S.data;
    S.data = scopedData(S.full);
    try { view = views[S.view](); } finally { S.data = S.full; S.full = null; }
  } else view = views[S.view]();
  if (S.slide) { view.classList.add('from-' + S.slide); S.slide = null; }
  const fabEl = view.querySelector(':scope > .selbar') || view.querySelector(':scope > .fab');
  if (fabEl) $fab.replaceChildren(fabEl); else $fab.replaceChildren();
  document.body.classList.toggle('has-sel', !!S.sel && S.view === 'planner');

  root.replaceChildren(
    h('div', { class: 'shell' },
      h('aside', { class: 'side' },
        h('div', { class: 'brand' }, h('img', { class: 'logo', src: 'icons/icon.svg', alt: '' }), h('div', null, h('b', null, t('app')), h('small', null, S.data.biz.name || ''))),
        h('nav', null, [...tabs(), ...(isForeman() ? [] : ['docs']), 'settings'].map(navBtn)),
        S.store.demo && h('p', { class: 'banner sm' }, t('demo'))),
      h('main', null,
        h('header', { class: 'top' },
          h('img', { class: 'logo sm', src: 'icons/icon.svg', alt: '' }),
          h('div', { class: 'top-t' }, h('h1', null, title), h('small', { class: 'muted' }, S.data.biz.name || t('app'))),
          syncChip(),
          !isForeman() && h('button', { class: 'icon-btn gear' + (active === 'docs' ? ' on' : ''), 'aria-label': t('docs'), onclick: () => go('docs') }, icon('docs')),
          h('button', { class: 'icon-btn gear' + (S.view === 'settings' ? ' on' : ''), 'aria-label': t('settings'), onclick: () => go('settings') }, icon('settings'))),
        view)));
  drawNav(active);
  const newGrid = keepGrid && !S.scrollToday && root.querySelector('.grid-wrap');
  if (newGrid) { newGrid.scrollLeft = keepGrid.l; newGrid.scrollTop = keepGrid.t; }
  if (S.scrollToday && S.view === 'planner') {
    S.scrollToday = false;
    requestAnimationFrame(() => root.querySelector('.grid-wrap .dh.now')?.scrollIntoView({ inline: 'center', block: 'nearest' }));
  }
}

const $fab = h('div', { class: 'fab-slot' });
const $ptr = h('div', { class: 'ptr', 'aria-hidden': 'true' }, h('span', { class: 'ptr-spin' }));
document.body.append($fab, $ptr);
const $dock = h('nav', { class: 'dock', 'aria-label': 'Main' });
const $lens = h('span', { class: 'lens', 'aria-hidden': 'true' });
document.body.append($dock);
let navList = [];
let drag = null;
let dragEnd = 0;
const isRtl = () => document.documentElement.dir === 'rtl';

function drawNav(active) {
  navList = active === null ? [] : tabs();
  document.body.classList.toggle('has-nav', navList.length > 0);
  if (!navList.length) { $dock.replaceChildren(); return; }
  const idx = navList.indexOf(active);
  $dock.style.setProperty('--n', String(navList.length));
  $dock.replaceChildren($lens, ...navList.map(k => h('button', {
    type: 'button', class: 'tab' + (active === k ? ' on' : ''), 'aria-current': active === k ? 'page' : null, onclick: () => go(k)
  }, icon(k), h('span', null, t(k === 'sites' ? 'sitesTab' : k)))));
  requestAnimationFrame(() => {
    $lens.style.opacity = idx < 0 ? '0' : '1';
    if (idx >= 0) $lens.style.transform = `translateX(${(isRtl() ? -idx : idx) * 100}%)`;
  });
}

function dragIndex(d) {
  const near = Math.round(d.pos / d.w);
  return isRtl() ? d.n - 1 - near : near;
}

function dragStop() {
  $dock.classList.remove('dragging');
  $dock.querySelectorAll('.tab').forEach(el => el.classList.remove('over'));
  drag = null;
}

$dock.addEventListener('pointerdown', ev => {
  if (!navList.length || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  const r = $dock.getBoundingClientRect();
  drag = { id: ev.pointerId, x0: ev.clientX, left: r.left + 6, w: (r.width - 12) / navList.length, n: navList.length, moved: false, pos: 0 };
});

$dock.addEventListener('pointermove', ev => {
  if (!drag || ev.pointerId !== drag.id) return;
  if (!drag.moved && Math.abs(ev.clientX - drag.x0) < 8) return;
  if (!drag.moved) {
    drag.moved = true;
    try { $dock.setPointerCapture(ev.pointerId); } catch {}
    $dock.classList.add('dragging');
    $lens.style.opacity = '1';
  }
  const max = (drag.n - 1) * drag.w;
  drag.pos = Math.max(0, Math.min(max, ev.clientX - drag.left - drag.w / 2));
  $lens.style.transform = `translateX(${isRtl() ? drag.pos - max : drag.pos}px)`;
  const i = dragIndex(drag);
  $dock.querySelectorAll('.tab').forEach((el, j) => el.classList.toggle('over', j === i));
});

function dragDone(ev) {
  if (!drag || ev.pointerId !== drag.id) return;
  const d = drag;
  dragStop();
  if (!d.moved) return;
  dragEnd = Date.now();
  const target = navList[dragIndex(d)];
  if (ev.type === 'pointerup' && target && target !== (parentTab[S.view] || S.view)) {
    if (navigator.vibrate) navigator.vibrate(8);
    go(target);
  } else drawNav(parentTab[S.view] || S.view);
}

$dock.addEventListener('pointerup', dragDone);
$dock.addEventListener('pointercancel', dragDone);
$dock.addEventListener('click', ev => { if (Date.now() - dragEnd < 400) { ev.stopPropagation(); ev.preventDefault(); } }, true);

function authScreen(msg) {
  drawNav(null);
  $fab.replaceChildren();
  document.documentElement.classList.remove('booting');
  const params = new URLSearchParams(location.search);
  const invited = params.get('invite') || '';
  if (invited) history.replaceState(null, '', location.pathname);
  let mode = invited ? 'up' : 'in';
  const email = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'email', maxlength: '254' });
  const pw = h('input', { type: 'password', name: 'password', required: true, minlength: '10', maxlength: '128', autocomplete: 'current-password' });
  const code = h('input', { name: 'invite', maxlength: '40', autocomplete: 'off', value: invited, dir: 'ltr' });
  const codeF = field(t('haveInvite'), code);
  const info = h('p', { class: 'info' }, msg || '');
  const submit = h('button', { class: 'btn wide', type: 'submit' });
  const toggle = h('button', { class: 'link-btn', type: 'button' });
  const draw = () => {
    submit.textContent = mode === 'in' ? t('signIn') : t('signUp');
    toggle.textContent = mode === 'in' ? t('noAccount') : t('haveAccount');
    pw.autocomplete = mode === 'in' ? 'current-password' : 'new-password';
    codeF.hidden = mode === 'in' && !invited && !showCode;
    codeLink.hidden = !codeF.hidden;
  };
  let showCode = false;
  const codeLink = h('button', { class: 'link-btn', type: 'button', onclick: () => { showCode = true; draw(); code.focus(); } }, t('haveCode'));
  toggle.onclick = () => { mode = mode === 'in' ? 'up' : 'in'; draw(); };
  const form = h('form', { class: 'form', onsubmit: async ev => {
    ev.preventDefault();
    submit.disabled = true;
    try {
      if (mode === 'in') {
        await S.store.signIn(email.value.trim(), pw.value);
        if (code.value.trim()) { try { await S.store.join(code.value.trim()); toast(t('joined')); } catch (err) { fail(err); } }
        await boot();
      }
      else { const r = await S.store.signUp(email.value.trim(), pw.value, code.value.trim()); if (r.session) await boot(); else { info.textContent = t('checkEmail'); mode = 'in'; draw(); } }
    } catch (err) { fail(err); } finally { submit.disabled = false; }
  } }, field(t('email'), email), field(t('password'), pw, t('pwRule')), codeF, submit, h('div', { class: 'auth-links' }, toggle, codeLink), info);
  draw();
  const langBtn = h('button', { class: 'chip', onclick: () => { setLang(getLang() === 'ar' ? 'en' : 'ar'); try { localStorage.setItem('worksite_lang', getLang()); } catch {} authScreen(); } }, getLang() === 'ar' ? 'English' : 'العربية');
  root.replaceChildren(h('div', { class: 'auth' },
    h('div', { class: 'auth-card' }, h('div', { class: 'auth-top' }, h('img', { class: 'logo lg', src: 'icons/icon.svg', alt: '' }), langBtn),
      h('h1', null, t('app')), h('p', { class: 'muted' }, t('tagline')), form,
      !invited && h('button', { class: 'btn ghost wide', onclick: async () => { try { localStorage.setItem('worksite_mode', 'demo'); } catch {} S.store = createStore(true); await boot(); } }, t('tryDemo')))));
}

function changePassword(forced = false) {
  const cur = h('input', { type: 'password', required: true, maxlength: '128', autocomplete: 'current-password' });
  const pw = h('input', { type: 'password', required: true, minlength: '10', maxlength: '128', autocomplete: 'new-password' });
  const form = forced === true
    ? h('form', { class: 'form' }, h('p', { class: 'banner' }, t('mustChangePw')), field(t('newPassword'), pw, t('pwRule')))
    : h('form', { class: 'form' }, field(t('currentPassword'), cur), field(t('newPassword'), pw, t('pwRule')));
  sheet(t('changePassword'), form, async () => { await S.store.changePassword(forced === true ? '' : cur.value, pw.value); toast(t('saved')); });
}

function resetUserPassword() {
  const email = h('input', { type: 'email', required: true, maxlength: '254', autocomplete: 'off', inputmode: 'email', dir: 'ltr' });
  sheet(t('resetUserPw'), h('form', { class: 'form' }, h('p', { class: 'muted' }, t('resetUserPwHint')), field(t('email'), email)), async () => {
    if (!confirm(t('confirmResetPw', { email: `\u2066${email.value.trim()}\u2069` }))) throw Object.assign(new Error(''), { silent: true });
    const r = await S.store.resetPassword(email.value.trim());
    const pwEl = h('div', { class: 'temp-pw', dir: 'ltr' }, r.password);
    const done = h('form', { class: 'form' }, h('p', null, t('tempPwFor', { email: `\u2066${r.email}\u2069` })), pwEl,
      h('button', { type: 'button', class: 'btn ghost', onclick: async () => { try { await navigator.clipboard.writeText(r.password); toast(t('copiedOk')); } catch { fail(new Error(t('error'))); } } }, icon('copy'), ' ', t('copy')),
      h('p', { class: 'muted' }, t('tempPwHint')));
    setTimeout(() => sheet(t('resetUserPw'), done, async () => {}, null, { saveLabel: t('done') }), 250);
  }, null, { saveLabel: t('resetPw') });
}

async function boot() {
  const s = await S.store.session();
  if (!s) return authScreen();
  S.data = await S.store.load();
  S.offline = !!S.data.offline;
  S.role = S.data.role === 'foreman' ? 'foreman' : 'owner';
  S.data.biz = S.data.biz || {};
  normalize();
  S.members = null;
  S.store.changelog().then(c => { S.changelog = Array.isArray(c) ? c : []; if (S.view === 'settings') render(); }).catch(() => {});
  setLang(S.data.biz.lang || getLang());
  landing();
  render();
  document.documentElement.classList.remove('booting');
  if (s.must_change) changePassword(true);
}

function bootFail() {
  if (!document.documentElement.classList.contains('booting')) return;
  document.documentElement.classList.remove('booting');
  drawNav(null);
  root.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
    h('img', { class: 'logo lg', src: 'icons/icon.svg', alt: '' }),
    h('h1', null, t('app')),
    h('p', { class: 'muted' }, t('loadFailed')),
    h('button', { class: 'btn wide', onclick: hardReload }, t('retry')))));
}

async function hardReload() {
  try { const regs = await navigator.serviceWorker?.getRegistrations(); await Promise.all((regs || []).map(r => r.unregister())); } catch {}
  try { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); } catch {}
  location.reload();
}

window.addEventListener('error', () => setTimeout(bootFail, 0));
window.addEventListener('unhandledrejection', () => setTimeout(bootFail, 0));

async function start() {
  setTimeout(bootFail, 25000);
  let mode = null;
  try { mode = localStorage.getItem('worksite_mode'); setLang(localStorage.getItem('worksite_lang') || 'ar'); applyTextSize(localStorage.getItem('worksite_ts')); } catch {}
  S.store = createStore(mode === 'demo' && !new URLSearchParams(location.search).get('invite'));
  S.store.onAuth((ev) => {
    if (ev === 'SIGNED_OUT' && S.data) { S.data = null; authScreen(t('sessionExpired')); }
  });
  try { await boot(); syncNow(); } catch (err) { fail(err); authScreen(); }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}

let pull = null;
let refreshing = false;
const PULL_MAX = 90, PULL_GO = 70;
window.addEventListener('touchstart', ev => {
  pull = null;
  if (!S.data || refreshing || ev.touches.length !== 1 || window.scrollY > 0 || document.querySelector('.overlay')) return;
  if (ev.target.closest('.dock, .grid-wrap, textarea, input, select')) return;
  pull = { y: ev.touches[0].clientY, x: ev.touches[0].clientX, d: 0 };
}, { passive: true });
window.addEventListener('touchmove', ev => {
  if (!pull) return;
  const dy = ev.touches[0].clientY - pull.y, dx = ev.touches[0].clientX - pull.x;
  if (dy <= 0 || Math.abs(dx) > dy || window.scrollY > 0) { pull.d = 0; $ptr.style.transform = ''; $ptr.classList.remove('show', 'ready'); return; }
  pull.d = Math.min(PULL_MAX, dy * 0.5);
  $ptr.classList.add('show');
  $ptr.classList.toggle('ready', pull.d >= PULL_GO);
  $ptr.style.transform = `translate(-50%, ${pull.d}px) rotate(${pull.d * 4}deg)`;
}, { passive: true });
window.addEventListener('touchend', async () => {
  if (!pull) return;
  const go = pull.d >= PULL_GO;
  pull = null;
  if (!go) { $ptr.style.transform = ''; $ptr.classList.remove('show', 'ready'); return; }
  refreshing = true;
  $ptr.classList.add('spin');
  $ptr.style.transform = `translate(-50%, ${PULL_GO}px)`;
  try {
    if (await newVersion()) { try { sessionStorage.setItem('worksite_updated', '1'); } catch {} location.reload(); return; }
    await syncNow();
    await reload();
    toast(t('refreshed'));
  } finally {
    refreshing = false;
    $ptr.classList.remove('spin', 'show', 'ready');
    $ptr.style.transform = '';
  }
});

let swipe = null;
root.addEventListener('touchstart', ev => {
  swipe = null;
  if (!S.data || ev.touches.length !== 1 || document.querySelector('.overlay')) return;
  if (ev.target.closest('.grid-wrap, .tbl-wrap, .brushes, .ptools, .sb-acts, .chart, input, select, textarea, .auth')) return;
  swipe = { x: ev.touches[0].clientX, y: ev.touches[0].clientY, t: Date.now() };
}, { passive: true });
root.addEventListener('touchend', ev => {
  if (!swipe) return;
  const p = ev.changedTouches[0];
  const dx = p.clientX - swipe.x, dy = p.clientY - swipe.y, dt = Date.now() - swipe.t;
  swipe = null;
  if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6 || dt > 700) return;
  const forward = document.documentElement.dir === 'rtl' ? dx > 0 : dx < 0;
  const list = tabs();
  if (parentTab[S.view] || S.view === 'settings') {
    if (!forward) { S.slide = 'prev'; S.view = parentTab[S.view] || list[0]; render(); window.scrollTo(0, 0); }
    return;
  }
  const i = list.indexOf(S.view);
  const j = i + (forward ? 1 : -1);
  if (i < 0 || j < 0 || j >= list.length) return;
  go(list[j]);
}, { passive: true });

let loadedBuild = null;
let updatePending = false;

async function fetchBuild() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch('/api/version', { cache: 'no-store', credentials: 'same-origin', signal: ctrl.signal });
    return res.ok ? (await res.json()).build : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

async function newVersion() {
  const build = await fetchBuild();
  if (!build) return false;
  if (!loadedBuild) { loadedBuild = build; return false; }
  if (build === loadedBuild) return false;
  try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch {}
  return true;
}

async function checkUpdate() {
  const build = await fetchBuild();
  if (!build) return;
  if (!loadedBuild) { loadedBuild = build; return; }
  if (build === loadedBuild) return;
  if (document.querySelector('.overlay')) { updatePending = true; return; }
  try { sessionStorage.setItem('worksite_updated', '1'); } catch {}
  try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch {}
  location.reload();
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkUpdate(); if (S.data && navigator.onLine) syncNow(); } });
window.addEventListener('focus', checkUpdate);
setInterval(checkUpdate, 5 * 60 * 1000);
checkUpdate();
try { if (sessionStorage.getItem('worksite_updated')) { sessionStorage.removeItem('worksite_updated'); setTimeout(() => toast(t('appUpdated')), 600); } } catch {}

window.addEventListener('offline', () => { toast(t('offline'), true); if (S.data) render(); });
window.addEventListener('online', () => { if (S.data) { render(); syncNow(); } });
setInterval(() => { if (navigator.onLine && S.data) syncNow(); }, 30000);
start();
