// Temperatures web app: draws api.php's JSON. No libraries.
'use strict';

const REFRESH_MS = 30000;
const STALE_S = 60;          // matches the Grafana dashboards and alerts
const FROST = 3;             // °C: shown in blue below this
const RANGES = { '24h': '24 h', '48h': '48 h', '7d': '7 days' };

const MEASURES = {
	temperature: { title: 'Temperature', unit: '°C', decimals: 1, minSpan: 2, zero: true },
	humidity: { title: 'Humidity', unit: '%', decimals: 0, minSpan: 10 },
	co2: {
		title: 'CO₂', unit: ' ppm', decimals: 0, minSpan: 200,
		bands: [
			{ from: 800, to: 1000, cls: 'band-fair' },
			{ from: 1000, to: 1400, cls: 'band-warn' },
			{ from: 1400, to: Infinity, cls: 'band-bad' },
		],
	},
};

let range = RANGES[localStorage.getItem('range')] ? localStorage.getItem('range') : '24h';
const expanded = new Set(JSON.parse(localStorage.getItem('expanded') || '[]'));
let data = null;
let fetchedAt = 0;   // Date.now() of the last good fetch
let loading = false;

const $ = (id) => document.getElementById(id);

// ---- formatting ---------------------------------------------------------

function fmt(v, decimals) {
	const s = v.toFixed(decimals);
	return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s; // no "-0.0"
}

function fmtTemp(v) { return fmt(v, 1) + '°'; }

function ago(s) {
	s = Math.max(0, Math.round(s));
	if (s < 60) return s + ' s';
	if (s < 3600) return Math.round(s / 60) + ' min';
	if (s < 86400) return Math.round(s / 3600) + ' h';
	return Math.round(s / 86400) + ' d';
}

const ARROWS = { rising: '↑', falling: '↓', steady: '→' };

function trendText(l) {
	if (l.direction == null) return '';
	if (l.direction === 'steady') return 'steady';
	return `${l.direction} ${fmt(Math.abs(l.trend), 1)} °C/h`;
}

function rhLevel(v) { return v < 40 ? 'warn' : v < 60 ? 'ok' : v < 70 ? 'warn' : 'bad'; }
function co2Level(v) { return v < 800 ? 'ok' : v < 1000 ? 'fair' : v < 1400 ? 'warn' : 'bad'; }

// seconds since the location last reported, allowing for time since the fetch
function age(l) {
	return l.age == null ? null : l.age + (Date.now() - fetchedAt) / 1000;
}

// tiny DOM helper: h('span', {class: 'x'}, 'text', child, ...)
function h(tag, attrs, ...kids) {
	const e = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs || {})) {
		if (v == null || v === false) continue;
		if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
		else e.setAttribute(k, v === true ? '' : v);
	}
	for (const k of kids.flat()) {
		if (k == null || k === false) continue;
		e.append(k instanceof Node ? k : document.createTextNode(String(k)));
	}
	return e;
}

// ---- charts -------------------------------------------------------------

const NS = 'http://www.w3.org/2000/svg';

function s(tag, attrs, parent) {
	const e = document.createElementNS(NS, tag);
	for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
	if (parent) parent.appendChild(e);
	return e;
}

function niceStep(span, n) {
	const raw = span / n;
	const p = Math.pow(10, Math.floor(Math.log10(raw)));
	const m = raw / p;
	return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

// x-axis ticks at local times: every 6 h (24 h), 12 h (48 h) or midnight (7 d)
function timeTicks(t0, t1, rangeKey) {
	const every = rangeKey === '24h' ? 6 : rangeKey === '48h' ? 12 : 24;
	const d = new Date(t0 * 1000);
	d.setHours(0, 0, 0, 0);
	const ticks = [];
	while (d.getTime() / 1000 <= t1) {
		const t = d.getTime() / 1000;
		if (t >= t0) ticks.push(t);
		d.setHours(d.getHours() + every);
	}
	return ticks;
}

function tickLabel(t) {
	const d = new Date(t * 1000);
	if (d.getHours() === 0) return d.toLocaleDateString([], { weekday: 'short' });
	return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function cursorLabel(t, rangeKey) {
	const d = new Date(t * 1000);
	const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	return rangeKey === '24h' ? time : d.toLocaleDateString([], { weekday: 'short' }) + ' ' + time;
}

// spec: {points: [[t, v]], measure, end, seconds, step, range, height}
function drawChart(svg, spec) {
	svg._spec = spec;
	const m = MEASURES[spec.measure];
	const W = Math.max(200, svg.clientWidth || svg.parentNode.clientWidth || 300);
	const H = spec.height;
	svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
	svg.setAttribute('height', H);
	svg.textContent = '';

	const L = 38, R = 6, T = 10, B = 20;
	const pw = W - L - R, ph = H - T - B;
	const t1 = spec.end, t0 = spec.end - spec.seconds;
	const pts = spec.points || [];

	if (!pts.length) {
		s('text', { x: W / 2, y: H / 2, class: 'empty', 'text-anchor': 'middle' }, svg).textContent = 'No data in this range';
		svg._geom = null;
		return;
	}

	let lo = Infinity, hi = -Infinity;
	for (const [, v] of pts) { if (v < lo) lo = v; if (v > hi) hi = v; }
	if (hi - lo < m.minSpan) {
		const c = (hi + lo) / 2;
		lo = c - m.minSpan / 2;
		hi = c + m.minSpan / 2;
	}
	const st = niceStep(hi - lo, 4);
	lo = Math.floor(lo / st) * st;
	hi = Math.ceil(hi / st) * st;

	const x = (t) => L + (t - t0) / (t1 - t0) * pw;
	const y = (v) => T + (hi - v) / (hi - lo) * ph;

	for (const b of m.bands || []) {
		const from = Math.max(b.from, lo), to = Math.min(b.to, hi);
		if (to > from) s('rect', { x: L, y: y(to), width: pw, height: y(from) - y(to), class: b.cls }, svg);
	}

	const yDecimals = st >= 1 ? 0 : st >= 0.1 ? 1 : 2;
	for (let v = lo; v <= hi + st / 2; v += st) {
		s('line', { x1: L, x2: L + pw, y1: y(v), y2: y(v), class: 'grid' }, svg);
		s('text', { x: L - 5, y: y(v) + 4, 'text-anchor': 'end', class: 'axis' }, svg).textContent = fmt(v, yDecimals);
	}
	if (m.zero && lo < 0 && hi > 0) {
		s('line', { x1: L, x2: L + pw, y1: y(0), y2: y(0), class: 'zero' }, svg);
	}
	for (const t of timeTicks(t0, t1, spec.range)) {
		s('line', { x1: x(t), x2: x(t), y1: T, y2: T + ph, class: 'grid' }, svg);
		s('text', { x: x(t), y: H - 5, 'text-anchor': 'middle', class: 'axis' }, svg).textContent = tickLabel(t);
	}

	// one line (and shaded area) per run of points without a gap; a lone
	// point between gaps is drawn as a dot
	const gap = spec.step * 3;
	let line = '', area = '', run = [];
	const dots = [];
	const flush = () => {
		if (!run.length) return;
		if (run.length === 1) { dots.push(run[0]); run = []; return; }
		line += 'M' + run.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join('L');
		area += `M${x(run[0][0]).toFixed(1)},${T + ph}` +
			run.map(([t, v]) => `L${x(t).toFixed(1)},${y(v).toFixed(1)}`).join('') +
			`L${x(run[run.length - 1][0]).toFixed(1)},${T + ph}Z`;
		run = [];
	};
	for (let i = 0; i < pts.length; i++) {
		if (i && pts[i][0] - pts[i - 1][0] > gap) flush();
		run.push(pts[i]);
	}
	flush();
	s('path', { d: area, class: 'area ' + spec.measure }, svg);
	s('path', { d: line, class: 'line ' + spec.measure }, svg);
	for (const [t, v] of dots) s('circle', { cx: x(t), cy: y(v), r: 2, class: 'dot ' + spec.measure }, svg);

	// drag (or hover) to read a value
	const cur = s('g', { class: 'cursor', visibility: 'hidden' }, svg);
	const cl = s('line', { y1: T, y2: T + ph }, cur);
	const cc = s('circle', { r: 4, class: spec.measure }, cur);
	const ct = s('text', { y: T + 2 }, cur);
	svg._geom = { L, pw, W, t0, t1, x, y, pts, gap, cur, cl, cc, ct, m, range: spec.range };

	if (!svg._bound) {
		svg._bound = true;
		const show = (e) => {
			const g = svg._geom;
			if (!g) return;
			const r = svg.getBoundingClientRect();
			const px = (e.clientX - r.left) * (g.W / r.width);
			const t = g.t0 + (px - g.L) / g.pw * (g.t1 - g.t0);
			// nearest point (binary search)
			let a = 0, b = g.pts.length - 1;
			while (b - a > 1) { const mid = (a + b) >> 1; if (g.pts[mid][0] < t) a = mid; else b = mid; }
			const p = Math.abs(g.pts[a][0] - t) <= Math.abs(g.pts[b][0] - t) ? g.pts[a] : g.pts[b];
			if (Math.abs(p[0] - t) > g.gap) { g.cur.setAttribute('visibility', 'hidden'); return; }
			const cx = g.x(p[0]);
			g.cl.setAttribute('x1', cx); g.cl.setAttribute('x2', cx);
			g.cc.setAttribute('cx', cx); g.cc.setAttribute('cy', g.y(p[1]));
			g.ct.textContent = `${cursorLabel(p[0], g.range)}  ${fmt(p[1], g.m.decimals)}${g.m.unit}`;
			const anchor = cx < g.L + 70 ? 'start' : cx > g.W - 70 ? 'end' : 'middle';
			g.ct.setAttribute('text-anchor', anchor);
			g.ct.setAttribute('x', anchor === 'start' ? cx + 4 : anchor === 'end' ? cx - 4 : cx);
			g.ct.setAttribute('y', 12);
			g.cur.setAttribute('visibility', 'visible');
		};
		const hide = () => svg._geom && svg._geom.cur.setAttribute('visibility', 'hidden');
		svg.addEventListener('pointerdown', (e) => { svg.setPointerCapture(e.pointerId); show(e); });
		svg.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || svg.hasPointerCapture(e.pointerId)) show(e); });
		svg.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') hide(); });
		svg.addEventListener('pointercancel', hide);
		svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
	}
}

function chartSpec(l, measure, height) {
	return {
		points: (l.series || {})[measure] || [],
		measure,
		end: data.generated,
		seconds: data.seconds,
		step: data.step,
		range: data.range,
		height,
	};
}

// ---- rendering ----------------------------------------------------------

function renderHero() {
	const o = data.locations.find((l) => l.sensor === data.outside);
	const temp = $('hero-temp');
	temp.textContent = '';
	temp.className = 'hero-temp';
	if (!o || o.now.temperature == null) {
		$('hero-name').textContent = 'Outside';
		temp.textContent = '–';
		$('hero-trend').textContent = 'No outside reading';
		$('hero-trend').className = 'hero-trend';
		$('hero-stats').textContent = '';
		drawChart($('hero-chart'), { points: [], measure: 'temperature', end: data.generated, seconds: data.seconds, step: data.step, range: data.range, height: 150 });
		return;
	}
	const v = o.now.temperature;
	const [int, frac] = fmt(v, 1).split('.');
	temp.append(h('span', { class: 'int' }, int), h('span', { class: 'frac' }, '.' + frac), h('span', { class: 'unit' }, '°C'));
	if (v < FROST) temp.classList.add('cold');
	$('hero-name').textContent = o.name;

	const tr = $('hero-trend');
	tr.className = 'hero-trend ' + (o.direction || '');
	tr.textContent = o.direction ? `${ARROWS[o.direction]} ${trendText(o)}` : '';

	const bits = [];
	if (o.min != null && o.max != null) bits.push(`low ${fmtTemp(o.min)}  high ${fmtTemp(o.max)} over ${RANGES[data.range]}`);
	if (o.now.humidity != null) bits.push(`${fmt(o.now.humidity, 0)}% RH`);
	const a = age(o);
	if (a != null && a > STALE_S) bits.push(`⚠ last heard ${ago(a)} ago`);
	$('hero-stats').textContent = bits.join(' · ');

	drawChart($('hero-chart'), chartSpec(o, 'temperature', 150));
}

function renderDetail(l, box) {
	box.textContent = '';
	const bits = [];
	if (l.min != null && l.max != null) bits.push(`low ${fmtTemp(l.min)}  high ${fmtTemp(l.max)} over ${RANGES[data.range]}`);
	if (l.direction) bits.push(trendText(l));
	if (l.now.dewpoint_margin != null) bits.push(`${fmt(l.now.dewpoint_margin, 1)} °C above dew point`);
	const a = age(l);
	if (a != null) bits.push(`heard ${ago(a)} ago`);
	box.append(h('div', { class: 'detail-stats' }, bits.join(' · ')));
	for (const measure of Object.keys(MEASURES)) {
		if (!(l.series || {})[measure]) continue;
		const svg = document.createElementNS(NS, 'svg');
		svg.setAttribute('class', 'chart');
		svg.setAttribute('role', 'img');
		svg.setAttribute('aria-label', `${l.name} ${MEASURES[measure].title} graph`);
		box.append(h('h3', null, MEASURES[measure].title), svg);
		drawChart(svg, chartSpec(l, measure, 120));
	}
}

function renderList() {
	const ul = $('locations');
	ul.textContent = '';
	for (const l of data.locations) {
		if (l.sensor === data.outside) continue;
		const n = l.now;
		const a = age(l);
		const stale = a != null && a > STALE_S;
		const chips = [];
		if (n.humidity != null) chips.push(h('span', { class: 'chip ' + rhLevel(n.humidity) }, `${fmt(n.humidity, 0)}% RH`));
		if (n.co2 != null) chips.push(h('span', { class: 'chip ' + co2Level(n.co2) }, `${n.co2} ppm CO₂`));
		if (n.dewpoint_margin != null && n.dewpoint_margin < 3) chips.push(h('span', { class: 'chip warn' }, 'condensation risk'));
		if (stale) chips.push(h('span', { class: 'chip bad' }, `⚠ ${ago(a)} ago`));

		const temp = n.temperature != null
			? h('span', { class: 'temp' + (n.temperature < FROST ? ' cold' : '') },
				fmtTemp(n.temperature),
				h('span', { class: 'arrow ' + (l.direction || ''), title: trendText(l) }, ARROWS[l.direction] || ''))
			: h('span', { class: 'temp' }, '');

		const open = expanded.has(l.sensor);
		const detail = h('div', { class: 'detail', hidden: !open });
		const row = h('button', { type: 'button', class: 'row', 'aria-expanded': String(open) },
			h('span', { class: 'name' }, l.name),
			h('span', { class: 'chips' }, chips),
			temp);
		row.addEventListener('click', () => {
			const nowOpen = !expanded.has(l.sensor);
			if (nowOpen) expanded.add(l.sensor); else expanded.delete(l.sensor);
			localStorage.setItem('expanded', JSON.stringify([...expanded]));
			row.setAttribute('aria-expanded', String(nowOpen));
			detail.hidden = !nowOpen;
			if (nowOpen) renderDetail(l, detail); // drawn once visible, so it has a width
		});
		ul.append(h('li', { class: 'loc' + (stale ? ' stale' : '') }, row, detail));
		if (open) renderDetail(l, detail);
	}
	if (!ul.children.length) ul.append(h('li', { class: 'loc' }, h('div', { class: 'row' }, 'No other locations')));
}

function renderFooter() {
	const f = $('footer');
	f.textContent = '';
	const t = new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
	f.append(`Fetched ${t}`);
	if (data.grafana_url) f.append(' · ', h('a', { href: data.grafana_url, target: '_blank', rel: 'noopener' }, 'Grafana'));
}

function renderUpdated() {
	if (!fetchedAt) return;
	$('updated').textContent = 'updated ' + ago((Date.now() - fetchedAt) / 1000) + ' ago';
}

function renderRange() {
	for (const b of $('range').querySelectorAll('button')) {
		b.setAttribute('aria-pressed', String(b.dataset.range === range));
	}
}

function render() {
	renderHero();
	renderList();
	renderFooter();
	renderUpdated();
	renderRange();
}

// ---- data ---------------------------------------------------------------

function banner(msg) {
	const b = $('banner');
	b.hidden = !msg;
	b.textContent = msg || '';
}

async function load() {
	if (loading) return;
	loading = true;
	try {
		const r = await fetch(`api.php?range=${encodeURIComponent(range)}&format=json`, { cache: 'no-store' });
		const j = await r.json().catch(() => null);
		if (!r.ok || !j || !j.locations) throw new Error((j && j.error) || `HTTP ${r.status}`);
		data = j;
		fetchedAt = Date.now();
		banner(null);
		render();
	} catch (e) {
		const since = fetchedAt ? ` (showing data from ${new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : '';
		banner(`Can't get readings: ${e.message}${since}`);
		if (!data) $('hero-trend').textContent = '';
	} finally {
		loading = false;
	}
}

// ---- wiring -------------------------------------------------------------

$('range').addEventListener('click', (e) => {
	const b = e.target.closest('button[data-range]');
	if (!b || b.dataset.range === range) return;
	range = b.dataset.range;
	localStorage.setItem('range', range);
	renderRange();
	load();
});

let resizeTimer;
window.addEventListener('resize', () => {
	clearTimeout(resizeTimer);
	resizeTimer = setTimeout(() => {
		for (const svg of document.querySelectorAll('svg.chart')) {
			if (svg._spec && svg.clientWidth) drawChart(svg, svg._spec);
		}
	}, 150);
});

// A home-screen app is often resumed rather than reopened, so refresh as
// soon as it's visible again, as well as every 30 s while it's on screen.
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
window.addEventListener('pageshow', (e) => { if (e.persisted) load(); });
setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
setInterval(renderUpdated, 5000);

renderRange();
load();
