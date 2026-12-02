/**
 * Credit distribution report -> docs/credit_analysis.pdf
 *
 *   cd scripts && npm run report:credits            # full live data
 *   node credit_report.mjs --sample 50              # synthetic dry run
 *
 * Reads credit_ledger, profiles, fraud_flags and rewards from the live
 * Appwrite project (credentials from ../.env) and renders a PDF via pdfkit.
 * Read-only: nothing is written back to the database.
 */
import { config as dotenv } from 'dotenv';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import PDFDocument from 'pdfkit';

import {
  aggregateLedger,
  distributionStats,
  histogram,
  detectSuspicious,
  creditValueInr,
  fetchReportData,
} from './lib/ledger_analytics.mjs';

dotenv({ path: new URL('../.env', import.meta.url).pathname });

const OUT = resolve(new URL('..', import.meta.url).pathname, 'docs/credit_analysis.pdf');

// ---------------------------------------------------------------------------
// Data assembly
// ---------------------------------------------------------------------------

/** Synthetic ledger rows so --sample can render a valid PDF without a network. */
function sampleData(n) {
  const rows = [];
  const sources = [
    ['tree_plant', 5],
    ['tree_verify', 12],
    ['referral', 25],
    ['bottle_return', 2],
    ['streak_bonus', 30],
    ['badge_bonus', 10],
    ['redemption', -50],
  ];
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    const [source, base] = sources[i % sources.length];
    const delta = source === 'redemption' ? base : base * (1 + (i % 3));
    const when = new Date(now - (n - i) * 36e5 * 24).toISOString();
    rows.push({ userId: `user${i % 7}`, source, delta, occurredAt: when });
  }

  const aggregates = aggregateLedger(rows);
  for (const [id, u] of Object.entries(aggregates.byUser)) {
    if (id === 'user1') u.referralEntries = 6;
    if (id === 'user2') u.trustScore = 20;
    u.trustScore ??= 100;
  }
  return {
    aggregates,
    ledgerCount: n,
    profiles: [],
    flags: [{ userId: 'user3', resolved: false }],
    rewards: [
      { title: 'Electricity Bill Credit ₹50', creditsCost: 250, faceValueInr: 50, isActive: true },
      { title: 'Electricity Bill Credit ₹100', creditsCost: 480, faceValueInr: 100, isActive: true },
      { title: 'Movie Ticket Voucher', creditsCost: 600, faceValueInr: 200, isActive: true },
      { title: 'Mobile Recharge ₹99', creditsCost: 460, faceValueInr: 99, isActive: true },
      { title: 'Shopping Voucher ₹200', creditsCost: 900, faceValueInr: 200, isActive: true },
    ],
  };
}

function buildModel(data) {
  const { aggregates, flags, rewards } = data;

  const dist = distributionStats(aggregates.byUser);
  const value = creditValueInr(rewards);
  const suspicious = detectSuspicious(aggregates.byUser, flags);
  const hist = histogram(aggregates.byUser);

  const outstanding = aggregates.issued - aggregates.redeemed;

  return {
    bySource: aggregates.bySource,
    byMonth: aggregates.byMonth,
    byUser: aggregates.byUser,
    issued: aggregates.issued,
    redeemed: aggregates.redeemed,
    outstanding,
    ledgerRows: aggregates.rows,
    dist,
    hist,
    value,
    suspicious,
  };
}

// ---------------------------------------------------------------------------
// PDF rendering
// ---------------------------------------------------------------------------

const INK = '#1a2e1a';
const ACCENT = '#2e7d32';
const MUTED = '#66706a';

function newDoc() {
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: 'Dhara Credit Analysis' } });
  doc.font('Helvetica');
  return doc;
}

function h1(doc, text) {
  doc.moveDown(1).fontSize(20).fillColor(INK).text(text, { pageBreak: 'addIfNecessaryAbove' });
  doc.moveDown(0.3).rect(doc.x, doc.y, 60, 3).fill(ACCENT);
  doc.moveDown(0.6);
}

function h2(doc, text) {
  doc.moveDown(0.8).fontSize(13).fillColor(ACCENT).text(text, { pageBreak: 'addIfNecessaryAbove' });
  doc.moveDown(0.2);
}

function body(doc, text, opts = {}) {
  doc.fontSize(10).fillColor(INK).text(text, { lineGap: 3, ...opts });
}

/** Simple bordered table. [rows] is an array of string arrays, first = header. */
function table(doc, rows, { widths = null, align = null } = {}) {
  const colCount = rows[0]?.length ?? 0;
  const total = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const w = widths ?? Array(colCount).fill(total / colCount);
  const startY = doc.y;
  const rowH = 20;

  doc.save();
  rows.forEach((cells, r) => {
    const y = startY + r * rowH;
    if (y + rowH > doc.page.height - doc.page.margins.bottom) {
      doc.restore();
      doc.addPage();
      return table(doc, rows, { widths: w, align });
    }
    if (r === 0) doc.save().rect(doc.x, y, total, rowH).fill('#e8f0e8').restore();

    cells.forEach((cell, c) => {
      doc.fontSize(9).fillColor(r === 0 ? INK : '#333')
        .text(String(cell ?? ''), doc.x + w.slice(0, c).reduce((s, x) => s + x, 0) + 4, y + 5, {
          width: w[c] - 8,
          align: align?.[c] ?? 'left',
          lineBreak: false,
        });
    });
  });
  doc.restore();

  // Grid lines
  const lastY = startY + rows.length * rowH;
  doc.save().lineWidth(0.5).strokeColor('#c8d0c8');
  for (let r = 0; r <= rows.length; r++) {
    const y = startY + r * rowH;
    if (y > doc.page.height - doc.page.margins.bottom) break;
    doc.moveTo(doc.x, y).lineTo(doc.x + total, y);
  }
  let x = doc.x;
  for (let c = 0; c <= colCount; c++) {
    doc.moveTo(x, startY).lineTo(x, Math.min(lastY, doc.page.height - doc.page.margins.bottom));
    x += w[c] ?? total / colCount;
  }
  doc.stroke().restore();

  doc.y = Math.min(lastY, doc.page.height - doc.page.margins.bottom) + 8;
  doc.x = doc.page.margins.left;
}

/** Month-by-month bars for a single source (or all sources stacked simple). */
function barChart(doc, labels, series, { height = 90 } = {}) {
  const total = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const max = Math.max(1, ...series.map((s) => s.value));
  const gap = 6;
  const barW = Math.max(4, (total - gap * (labels.length - 1)) / Math.max(1, labels.length));
  const baseY = doc.y + height;
  const startX = doc.x;

  doc.save();
  labels.forEach((label, i) => {
    const v = series[i]?.value ?? 0;
    const barH = (v / max) * height;
    doc.rect(startX + i * (barW + gap), baseY - barH, barW, barH).fill(ACCENT);
    doc.fontSize(6.5).fillColor(MUTED).text(
      label,
      startX + i * (barW + gap) - 4,
      baseY + 4,
      { width: barW + 8, align: 'center', lineBreak: false },
    );
  });
  doc.lineWidth(0.5).strokeColor('#bbb')
    .moveTo(startX, baseY).lineTo(startX + total, baseY).stroke();
  doc.restore();
  doc.y = baseY + 20;
  doc.x = doc.page.margins.left;
}

function money(credits, rate) {
  const inr = credits * rate;
  return `₹${inr >= 1000 ? Math.round(inr).toLocaleString('en-IN') : inr.toFixed(0)}`;
}

const pct = (x) => `${(x * 100).toFixed(0)}%`;

function renderPdf(doc, model, meta) {
  const rate = model.value.median;

  // -- Cover
  doc.fontSize(28).fillColor(ACCENT).text('Dhara Green Credits', 48, 160, { align: 'center' });
  doc.fontSize(16).fillColor(INK).text('Credit Distribution Analysis', { align: 'center' });
  doc.moveDown(2);
  doc.fontSize(10).fillColor(MUTED).text(
    `Generated ${new Date().toUTCString()} · ${meta.note}`,
    { align: 'center' },
  );

  // -- 1. Executive summary
  h1(doc, '1 · Executive Summary');
  table(doc, [
    ['Metric', 'Credits', '≈ Rupees'],
    ['Members with ledger activity', String(model.dist.users), '—'],
    ['Total credits issued (lifetime)', model.issued.toLocaleString('en-IN'), money(model.issued, rate)],
    ['Total credits redeemed', model.redeemed.toLocaleString('en-IN'), money(model.redeemed, rate)],
    ['Outstanding balance (liability)', model.outstanding.toLocaleString('en-IN'), money(model.outstanding, rate)],
    ['Per-credit value (catalog median)', '—', `₹${rate.toFixed(2)}`],
    ['Suspicious accounts', String(model.suspicious.length), '—'],
  ], { widths: [220, 140, 140], align: ['left', 'right', 'right'] });
  body(doc,
    `The ledger holds ${model.ledgerRows.toLocaleString('en-IN')} entries. The median active member has earned ` +
    `${model.dist.median.toLocaleString('en-IN')} credits; the top 10% of earners hold ${pct(model.dist.top10Share)} ` +
    `of all issued credits (Gini ${model.dist.gini.toFixed(2)}). At the catalog's median rate the outstanding ` +
    `balance is a redemption liability of about ${money(model.outstanding, rate)}.`);

  // -- 2. Credits by source
  h1(doc, '2 · Credits by Source');
  const sourceRows = Object.entries(model.bySource)
    .sort((a, b) => (b[1].earned + b[1].spent) - (a[1].earned + a[1].spent))
    .map(([source, s]) => [
      source,
      s.count.toLocaleString('en-IN'),
      s.earned.toLocaleString('en-IN'),
      s.earned > 0 ? money(s.earned, rate) : '—',
      s.spent.toLocaleString('en-IN'),
    ]);
  table(doc, [['Source', 'Entries', 'Earned', '≈ ₹', 'Spent'], ...sourceRows],
    { widths: [130, 70, 100, 90, 100], align: ['left', 'right', 'right', 'right', 'right'] });

  // Month bars: issued per month
  h2(doc, 'Issued per month (all sources)');
  const months = Object.keys(model.byMonth).sort().slice(-12);
  const total = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  barChart(
    doc,
    months,
    months.map((m) => ({
      value: Object.values(model.byMonth[m]).reduce((s, x) => s + (x.earned ?? 0), 0),
    })),
  );
  doc.fontSize(8).fillColor(MUTED).text(
    months.length ? 'Last 12 months with activity.' : 'No monthly data.',
    doc.page.margins.left, doc.y, { width: total },
  );

  // -- 3. User distribution
  h1(doc, '3 · Distribution Across Members');
  table(doc, [
    ['Statistic', 'Value'],
    ['Members', model.dist.users.toLocaleString('en-IN')],
    ['Median earned', model.dist.median.toLocaleString('en-IN')],
    ['Top 10% share', pct(model.dist.top10Share)],
    ['Gini coefficient', model.dist.gini.toFixed(3)],
    ['Total issued', model.dist.total.toLocaleString('en-IN')],
  ], { widths: [260, 120], align: ['left', 'right'] });

  h2(doc, 'Earnings histogram');
  const h = model.hist;
  barChart(doc, h.map((x) => x.label), h.map((x) => ({ value: x.count })));

  // -- 4. Rupee value
  h1(doc, '4 · What a Credit Buys');
  body(doc,
    `One credit is worth ₹${rate.toFixed(2)} at the catalog's median rate. The rewards below are ranked by ` +
    `value per credit — these are the ones members will redeem first.`);
  table(
    doc,
    [
      ['Reward', 'Credits', 'Face value', '₹ / credit'],
      ...model.value.rates.slice(0, 8).map((r) => [
        r.title, String(r.cost), `₹${r.faceValueInr}`, r.rate.toFixed(2),
      ]),
    ],
    { widths: [200, 70, 90, 80], align: ['left', 'right', 'right', 'right'] },
  );

  // -- 5. Suspicious accounts
  h1(doc, '5 · Suspicious Accounts');
  if (!model.suspicious.length) {
    body(doc, 'No accounts met the thresholds (5+ paid referrals, trust score below 40, or an unresolved fraud flag).');
  } else {
    table(doc, [
      ['Member', 'Earned', 'Referrals', 'Trust', 'Reasons'],
      ...model.suspicious.slice(0, 30).map((s) => [
        s.userId, s.earned.toLocaleString('en-IN'), String(s.referrals), String(s.trust),
        s.reasons.join(', '),
      ]),
    ], { widths: [90, 80, 70, 60, 180], align: ['left', 'right', 'right', 'right', 'left'] });
    if (model.suspicious.length > 30) {
      body(doc, `…and ${model.suspicious.length - 30} more (see the ledger for the full list).`);
    }
  }

  // -- 6. Rule findings
  h1(doc, '6 · Rule Findings');
  const findings = [
    'Vesting unenforced (now fixed): tree.vesting_months (12) was stored but never checked, so a tree earned monthly check-in credits indefinitely.',
    'Double streak payment (now fixed): reaching a 3/6/12-month streak paid both a streak_bonus (30/60/120) and a streak badge (30/80/250). Streak badges are now recognition-only.',
    'Unlimited referrals (now capped): every invite paid the inviter 25 credits (about ₹5–8) with no ceiling, making fake accounts profitable. The cap is now 10 paid referrals per member.',
    'Earning shape: with one tree and full streaks, about 80% of a member\'s payout came from bonuses rather than the tree itself (779 credits over 12 months, of which the tree earns 149).',
    'Redemption: minimum 50 credits per redemption, 500 credits per member per day. The best-value rewards (about ₹0.33 per credit) will drain first.',
  ];
  findings.forEach((f) => {
    doc.fontSize(10).fillColor(INK).text(`•  ${f}`, { lineGap: 4 });
    doc.moveDown(0.15);
  });

  doc.moveDown(1).fontSize(8).fillColor(MUTED).text(
    'Dhara credit analysis · generated by scripts/credit_report.mjs · read-only',
    { align: 'center' },
  );
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const sampleIdx = args.indexOf('--sample');
const sample = sampleIdx !== -1 ? parseInt(args[sampleIdx + 1], 10) || 50 : null;

let data;
try {
  data = sample
    ? sampleData(sample)
    : await fetchReportData();
} catch (e) {
  console.error(`\nCould not read live data: ${e.message}`);
  console.error('Run with --sample 50 to render a PDF from synthetic rows.');
  process.exit(1);
}

const model = buildModel(data);

mkdirSync(dirname(OUT), { recursive: true });
const doc = newDoc();
const stream = doc.pipe(
  (await import('node:fs')).createWriteStream(OUT),
);

renderPdf(doc, model, {
  note: sample ? `synthetic sample (${sample} rows)` : 'live credit_ledger data',
});

// Page numbers on every page including the cover.
doc.on('pageAdded', () => {
  const page = doc.bufferedPageRange();
  const n = page.start + page.count;
  const { width, height } = doc.page;
  doc.fontSize(8).fillColor(MUTED).text(
    `${n}`,
    width / 2 - 10,
    height - 30,
    { lineBreak: false },
  );
});

doc.end();
await new Promise((resolve) => stream.on('finish', resolve));

const { size } = statSync(OUT);
console.log(`\n\u001b[32m+\u001b[0m ${OUT} (${(size / 1024).toFixed(0)} KB)`);
console.log(
  `  issued ${model.issued.toLocaleString('en-IN')} · redeemed ${model.redeemed.toLocaleString('en-IN')} ` +
    `· members ${model.dist.users} · rate ₹${model.value.median.toFixed(2)}/credit` +
    (model.suspicious.length ? ` · suspicious ${model.suspicious.length}` : ''),
);
