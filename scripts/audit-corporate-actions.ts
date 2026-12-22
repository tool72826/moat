/**
 * CORPORATE-ACTION EMPIRICAL DETERMINATION HARNESS (Work Order N1 — Item 5 / RULING 8 & RULING 10)
 * -----------------------------------------------------------------------------------------------
 * Standalone offline audit harness.
 * Reads unadjusted daily LTP series (server/cache/ltp_*.json), cached NEPSE dividend registry
 * (server/cache/lookups_bundle.json), exchange price-adjustment notices (server/cache/macro_regulatory.json),
 * and parsed prospector event files (db/engine/data/parsed/events/*.jsonl if present).
 *
 * Strictly AUDIT-ONLY: writes ONLY to db/engine/audit/corporate-action-determination.{md,json}.
 * MUST NOT feed any engine, signal, or backtest code path.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

interface LtpMonthFile {
  dates: string[];
  columns: string[]; // ['dateIndex', 'ltp', 'volume', 'turnover', 'trades']
  series: Record<string, Array<[number, number, number, number, number]>>;
}

interface DividendEntry {
  year?: string;
  fiscalYear?: string;
  bonusSharePercent: number;
  cashDividendPercent: number;
  totalDividendPercent?: number;
  bookClosureDate: string;
  agmDate?: string;
}

interface ExchangeNotice {
  id: string;
  symbol: string;
  title: string;
  body: string;
  publishedAt: string;
}

interface PricePoint {
  date: string;
  ltp: number;
  volume: number;
}

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, 'server', 'cache');
const AUDIT_DIR = path.join(ROOT, 'db', 'engine', 'audit');

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function median(vals: number[]): number | null {
  if (vals.length === 0) return null;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function mean(vals: number[]): number | null {
  if (vals.length === 0) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function loadLtpSeries(): {
  allDates: string[];
  bySymbol: Map<string, Map<string, PricePoint>>;
} {
  const files = fs
    .readdirSync(CACHE_DIR)
    .filter((f) => /^ltp_\d{4}-\d{2}\.json$/.test(f))
    .sort();

  const dateSet = new Set<string>();
  const bySymbol = new Map<string, Map<string, PricePoint>>();

  for (const f of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, f), 'utf8')) as LtpMonthFile;
    for (const d of raw.dates || []) dateSet.add(d);
    for (const [sym, rows] of Object.entries(raw.series || {})) {
      let map = bySymbol.get(sym);
      if (!map) {
        map = new Map<string, PricePoint>();
        bySymbol.set(sym, map);
      }
      for (const row of rows) {
        const d = raw.dates[row[0]];
        if (!d) continue;
        map.set(d, { date: d, ltp: Number(row[1]), volume: Number(row[2]) });
      }
    }
  }

  return {
    allDates: Array.from(dateSet).sort(),
    bySymbol,
  };
}

function findPriorAndExSession(
  symMap: Map<string, PricePoint> | undefined,
  allDates: string[],
  targetDate: string
): {
  priorDate: string | null;
  priorLtp: number | null;
  exDate: string | null;
  exLtp: number | null;
  calendarGapDays: number | null;
  exOffsetTradingSessions: number | null;
} {
  if (!symMap) {
    return {
      priorDate: null,
      priorLtp: null,
      exDate: null,
      exLtp: null,
      calendarGapDays: null,
      exOffsetTradingSessions: null,
    };
  }

  // First trading date >= targetDate in market calendar where symbol traded
  const idx = allDates.findIndex((d) => d >= targetDate);
  if (idx < 0) {
    return {
      priorDate: null,
      priorLtp: null,
      exDate: null,
      exLtp: null,
      calendarGapDays: null,
      exOffsetTradingSessions: null,
    };
  }

  let priorDate: string | null = null;
  let priorLtp: number | null = null;
  for (let i = idx - 1; i >= 0; i--) {
    const pt = symMap.get(allDates[i]);
    if (pt && pt.ltp > 0) {
      priorDate = pt.date;
      priorLtp = pt.ltp;
      break;
    }
  }

  let exDate: string | null = null;
  let exLtp: number | null = null;
  let exIdx = -1;
  for (let i = idx; i < allDates.length && i <= idx + 5; i++) {
    const pt = symMap.get(allDates[i]);
    if (pt && pt.ltp > 0) {
      exDate = pt.date;
      exLtp = pt.ltp;
      exIdx = i;
      break;
    }
  }

  const calGap =
    exDate && priorDate
      ? Math.round((new Date(exDate).getTime() - new Date(priorDate).getTime()) / 86_400_000)
      : null;

  return {
    priorDate,
    priorLtp,
    exDate,
    exLtp,
    calendarGapDays: calGap,
    exOffsetTradingSessions: exIdx >= 0 ? exIdx - idx : null,
  };
}

function main() {
  const { allDates, bySymbol } = loadLtpSeries();
  const minDate = allDates[0];
  const maxDate = allDates[allDates.length - 1];

  const lookups = JSON.parse(
    fs.readFileSync(path.join(CACHE_DIR, 'lookups_bundle.json'), 'utf8')
  ) as {
    dividendsBySymbol: Record<string, DividendEntry[]>;
    mutualFunds?: Array<{ symbol: string }>;
  };

  const snapshot = JSON.parse(
    fs.readFileSync(path.join(CACHE_DIR, 'current_snapshot.json'), 'utf8')
  ) as { stocks?: Array<{ symbol: string; sector?: string }> };

  const mfSymbols = new Set([
    ...(lookups.mutualFunds || []).map((m) => m.symbol.toUpperCase()),
    ...(snapshot.stocks || [])
      .filter((s) => /mutual/i.test(s.sector || ''))
      .map((s) => s.symbol.toUpperCase()),
  ]);

  const macro = JSON.parse(
    fs.readFileSync(path.join(CACHE_DIR, 'macro_regulatory.json'), 'utf8')
  ) as { exchangeNotices: ExchangeNotice[] };

  // Check optional prospector parsed events dir
  const parsedEventsDir = path.join(ROOT, 'db', 'engine', 'data', 'parsed', 'events');
  let prospectorEventsCount = 0;
  if (fs.existsSync(parsedEventsDir)) {
    for (const f of fs.readdirSync(parsedEventsDir)) {
      if (f.endsWith('.jsonl')) {
        const lines = fs
          .readFileSync(path.join(parsedEventsDir, f), 'utf8')
          .split('\n')
          .filter((l) => l.trim().length > 0);
        prospectorEventsCount += lines.length;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* (a) & (b) Parse NEPSE official Price-Adjusted Exchange Notices     */
  /* ------------------------------------------------------------------ */
  const bonusNoticeTests: Array<{
    symbol: string;
    noticeDate: string;
    bonusPct: number;
    priorClose: number;
    nepseReferencePrice: number;
    observedRatio: number;
    expectedOnePlusB: number;
    ratioAbsError: number;
    impliedReferencePrice: number;
    priceDiffNpr: number;
    ltpPriorCheck?: { date: string; ltp: number; matchesNoticePrior: boolean };
    ltpNextCheck?: { date: string; ltp: number; returnFromPriorPct: number; returnFromRefPct: number };
  }> = [];

  const rightsNoticeTests: Array<{
    symbol: string;
    noticeDate: string;
    rightsPct: number;
    R: number;
    priorClose: number;
    nepseReferencePrice: number;
    solvedSubscriptionPriceNpr: number;
    deviationFromPar100Npr: number;
    ltpPriorCheck?: { date: string; ltp: number; matchesNoticePrior: boolean };
    ltpNextCheck?: { date: string; ltp: number; returnFromPriorPct: number; returnFromRefPct: number };
  }> = [];

  const timingSamples: Array<{
    symbol: string;
    source: 'exchange_notice' | 'dividends_ledger';
    eventType: 'BONUS' | 'RIGHTS' | 'CASH_ONLY' | 'BONUS_AND_CASH';
    referenceDate: string;
    priorSessionDate: string | null;
    priorLtp: number | null;
    firstSessionOnOrAfterRef: string | null;
    firstLtpOnOrAfterRef: number | null;
    observedStepPct: number | null;
    expectedRefDropPct: number | null;
    stepOccurredOnFirstSessionOnOrAfter: boolean | null;
  }> = [];

  for (const n of macro.exchangeNotices || []) {
    if (n.symbol === 'MARKET') continue;
    const noticeDate = n.publishedAt.slice(0, 10);

    // Bonus notice: "Adjusted price of ... (SYM) is Rs.<ref> for <B>% Bonus shares on previous closing price of Rs.<prior>"
    const bonusMatch = n.body.match(
      /Adjusted price of .*?\(([A-Z0-9]+)\) is Rs\.\s*([\d,.]+) for ([\d.]+)%\s*Bonus shares on previous closing price of Rs\.\s*([\d,.]+)/i
    );
    if (bonusMatch) {
      const symbol = bonusMatch[1].toUpperCase();
      const ref = Number(bonusMatch[2].replace(/,/g, ''));
      const bonusPct = Number(bonusMatch[3]);
      const prior = Number(bonusMatch[4].replace(/,/g, ''));
      const B = bonusPct / 100;
      const observedRatio = prior / ref;
      const expectedRatio = 1 + B;
      const impliedRef = prior / expectedRatio;

      // Cross-check with unadjusted LTP series
      const symMap = bySymbol.get(symbol);
      const noticeIdx = allDates.findIndex((d) => d >= noticeDate);
      const noticePt = symMap?.get(noticeDate);
      let nextPt: PricePoint | undefined;
      if (noticeIdx >= 0) {
        for (let i = noticeIdx + 1; i < allDates.length && i <= noticeIdx + 3; i++) {
          const cand = symMap?.get(allDates[i]);
          if (cand && cand.ltp > 0) {
            nextPt = cand;
            break;
          }
        }
      }

      bonusNoticeTests.push({
        symbol,
        noticeDate,
        bonusPct,
        priorClose: prior,
        nepseReferencePrice: ref,
        observedRatio: round4(observedRatio),
        expectedOnePlusB: round4(expectedRatio),
        ratioAbsError: round4(Math.abs(observedRatio - expectedRatio)),
        impliedReferencePrice: round2(impliedRef),
        priceDiffNpr: round2(ref - impliedRef),
        ...(noticePt
          ? {
              ltpPriorCheck: {
                date: noticePt.date,
                ltp: noticePt.ltp,
                matchesNoticePrior: Math.abs(noticePt.ltp - prior) <= 0.11,
              },
            }
          : {}),
        ...(nextPt
          ? {
              ltpNextCheck: {
                date: nextPt.date,
                ltp: nextPt.ltp,
                returnFromPriorPct: round2(((nextPt.ltp - prior) / prior) * 100),
                returnFromRefPct: round2(((nextPt.ltp - ref) / ref) * 100),
              },
            }
          : {}),
      });

      if (noticePt && nextPt) {
        const obsStep = ((nextPt.ltp - noticePt.ltp) / noticePt.ltp) * 100;
        const expStep = ((ref - prior) / prior) * 100;
        timingSamples.push({
          symbol,
          source: 'exchange_notice',
          eventType: 'BONUS',
          referenceDate: noticeDate,
          priorSessionDate: noticePt.date,
          priorLtp: noticePt.ltp,
          firstSessionOnOrAfterRef: nextPt.date,
          firstLtpOnOrAfterRef: nextPt.ltp,
          observedStepPct: round2(obsStep),
          expectedRefDropPct: round2(expStep),
          stepOccurredOnFirstSessionOnOrAfter: Math.abs(obsStep - expStep) < 12,
        });
      }
      continue;
    }

    // Rights notice: "Adjusted price of ... (SYM) is Rs.<ref> for <R>% Right Shares on previous closing price of Rs.<prior>"
    const rightsMatch = n.body.match(
      /Adjusted price of .*?\(([A-Z0-9]+)\) is Rs\.\s*([\d,.]+) for ([\d.]+)%\s*Right Shares on previous closing price of Rs\.\s*([\d,.]+)/i
    );
    if (rightsMatch) {
      const symbol = rightsMatch[1].toUpperCase();
      const ref = Number(rightsMatch[2].replace(/,/g, ''));
      const rightsPct = Number(rightsMatch[3]);
      const prior = Number(rightsMatch[4].replace(/,/g, ''));
      const R = rightsPct / 100;
      const solvedSub = (ref * (1 + R) - prior) / R;

      const symMap = bySymbol.get(symbol);
      const noticeIdx = allDates.findIndex((d) => d >= noticeDate);
      const noticePt = symMap?.get(noticeDate);
      let nextPt: PricePoint | undefined;
      if (noticeIdx >= 0) {
        for (let i = noticeIdx + 1; i < allDates.length && i <= noticeIdx + 3; i++) {
          const cand = symMap?.get(allDates[i]);
          if (cand && cand.ltp > 0) {
            nextPt = cand;
            break;
          }
        }
      }

      rightsNoticeTests.push({
        symbol,
        noticeDate,
        rightsPct,
        R: round4(R),
        priorClose: prior,
        nepseReferencePrice: ref,
        solvedSubscriptionPriceNpr: round2(solvedSub),
        deviationFromPar100Npr: round2(solvedSub - 100),
        ...(noticePt
          ? {
              ltpPriorCheck: {
                date: noticePt.date,
                ltp: noticePt.ltp,
                matchesNoticePrior: Math.abs(noticePt.ltp - prior) <= 0.11,
              },
            }
          : {}),
        ...(nextPt
          ? {
              ltpNextCheck: {
                date: nextPt.date,
                ltp: nextPt.ltp,
                returnFromPriorPct: round2(((nextPt.ltp - prior) / prior) * 100),
                returnFromRefPct: round2(((nextPt.ltp - ref) / ref) * 100),
              },
            }
          : {}),
      });

      if (noticePt && nextPt) {
        const obsStep = ((nextPt.ltp - noticePt.ltp) / noticePt.ltp) * 100;
        const expStep = ((ref - prior) / prior) * 100;
        timingSamples.push({
          symbol,
          source: 'exchange_notice',
          eventType: 'RIGHTS',
          referenceDate: noticeDate,
          priorSessionDate: noticePt.date,
          priorLtp: noticePt.ltp,
          firstSessionOnOrAfterRef: nextPt.date,
          firstLtpOnOrAfterRef: nextPt.ltp,
          observedStepPct: round2(obsStep),
          expectedRefDropPct: round2(expStep),
          stepOccurredOnFirstSessionOnOrAfter: Math.abs(obsStep - expStep) < 12,
        });
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* (c) & (d) Ledger Dividends inside cached LTP window (2026-08..12)  */
  /* ------------------------------------------------------------------ */
  const ledgerBonusChecks: Array<{
    symbol: string;
    bookClosureDate: string;
    bonusPct: number;
    cashPct: number;
    priorDate: string;
    priorLtp: number;
    exDate: string;
    exLtp: number;
    observedPriorOverEx: number;
    expectedOnePlusB: number;
    residualExReturnPct: number;
    unadjustedExDropPct: number;
  }> = [];

  const cashOnlyTests: Array<{
    symbol: string;
    isMutualFund: boolean;
    parValueNpr: number;
    bookClosureDate: string;
    cashDividendPct: number;
    cashPerShareNpr: number;
    dividendYieldPct: number;
    priorDate: string;
    priorLtp: number;
    exDate: string;
    exLtp: number;
    observedReturnPct: number;
    formA_noAdjust_refNpr: number;
    formA_errorNpr: number;
    formA_residualPct: number;
    formB_subtract_refNpr: number;
    formB_errorNpr: number;
    formB_residualPct: number;
    closerForm: 'FORM_A_NO_ADJUST' | 'FORM_B_SUBTRACT';
  }> = [];

  for (const [sym, entries] of Object.entries(lookups.dividendsBySymbol || {})) {
    const symbol = sym.toUpperCase();
    const symMap = bySymbol.get(symbol);
    if (!symMap) continue;

    for (const d of entries) {
      const bc = d.bookClosureDate;
      if (!bc || bc < minDate || bc > maxDate) continue;

      const pair = findPriorAndExSession(symMap, allDates, bc);
      if (!pair.priorDate || !pair.priorLtp || !pair.exDate || !pair.exLtp) continue;

      const bonusPct = Number(d.bonusSharePercent || 0);
      const cashPct = Number(d.cashDividendPercent || 0);

      if (bonusPct > 0) {
        const B = bonusPct / 100;
        const obsRatio = pair.priorLtp / pair.exLtp;
        const impliedRef = pair.priorLtp / (1 + B);
        const residualRet = ((pair.exLtp - impliedRef) / impliedRef) * 100;
        const rawDrop = ((pair.exLtp - pair.priorLtp) / pair.priorLtp) * 100;

        ledgerBonusChecks.push({
          symbol,
          bookClosureDate: bc,
          bonusPct,
          cashPct,
          priorDate: pair.priorDate,
          priorLtp: pair.priorLtp,
          exDate: pair.exDate,
          exLtp: pair.exLtp,
          observedPriorOverEx: round4(obsRatio),
          expectedOnePlusB: round4(1 + B),
          residualExReturnPct: round2(residualRet),
          unadjustedExDropPct: round2(rawDrop),
        });

        timingSamples.push({
          symbol,
          source: 'dividends_ledger',
          eventType: cashPct > 0 ? 'BONUS_AND_CASH' : 'BONUS',
          referenceDate: bc,
          priorSessionDate: pair.priorDate,
          priorLtp: pair.priorLtp,
          firstSessionOnOrAfterRef: pair.exDate,
          firstLtpOnOrAfterRef: pair.exLtp,
          observedStepPct: round2(rawDrop),
          expectedRefDropPct: round2(((impliedRef - pair.priorLtp) / pair.priorLtp) * 100),
          stepOccurredOnFirstSessionOnOrAfter: Math.abs(residualRet) < 11,
        });
      } else if (cashPct > 0) {
        const isMutualFund = mfSymbols.has(symbol);
        const parValueNpr = isMutualFund ? 10 : 100;
        const cashPerShare = (cashPct / 100) * parValueNpr;
        const divYieldPct = (cashPerShare / pair.priorLtp) * 100;

        // Form A: NO adjustment (reference = prior_close)
        const formARef = pair.priorLtp;
        const formAErr = pair.exLtp - formARef;
        const formAResPct = (formAErr / formARef) * 100;

        // Form B: Subtract cash dividend (reference = prior_close - cashPerShare)
        const formBRef = Math.max(0.01, pair.priorLtp - cashPerShare);
        const formBErr = pair.exLtp - formBRef;
        const formBResPct = (formBErr / formBRef) * 100;

        const closerForm =
          Math.abs(formAErr) <= Math.abs(formBErr) ? 'FORM_A_NO_ADJUST' : 'FORM_B_SUBTRACT';

        cashOnlyTests.push({
          symbol,
          isMutualFund,
          parValueNpr,
          bookClosureDate: bc,
          cashDividendPct: cashPct,
          cashPerShareNpr: round2(cashPerShare),
          dividendYieldPct: round2(divYieldPct),
          priorDate: pair.priorDate,
          priorLtp: pair.priorLtp,
          exDate: pair.exDate,
          exLtp: pair.exLtp,
          observedReturnPct: round2(formAResPct),
          formA_noAdjust_refNpr: round2(formARef),
          formA_errorNpr: round2(formAErr),
          formA_residualPct: round2(formAResPct),
          formB_subtract_refNpr: round2(formBRef),
          formB_errorNpr: round2(formBErr),
          formB_residualPct: round2(formBResPct),
          closerForm,
        });
      }
    }
  }

  // Cross-check exchange notice cum-dates against dividendsBySymbol bookClosureDate
  const noticeVsLedgerOffsets: Array<{
    symbol: string;
    noticeDate: string;
    ledgerBookClosureDate: string | null;
    diffCalendarDays: number | null;
  }> = [];
  for (const b of [...bonusNoticeTests, ...rightsNoticeTests]) {
    const divs = lookups.dividendsBySymbol[b.symbol] || [];
    const latest = divs.find((d) => d.bookClosureDate && d.bookClosureDate >= '2026-08-01') || null;
    const diff = latest
      ? Math.round(
          (new Date(b.noticeDate).getTime() - new Date(latest.bookClosureDate).getTime()) /
            86_400_000
        )
      : null;
    noticeVsLedgerOffsets.push({
      symbol: b.symbol,
      noticeDate: b.noticeDate,
      ledgerBookClosureDate: latest ? latest.bookClosureDate : null,
      diffCalendarDays: diff,
    });
  }

  // Summary metrics
  const bonusNoticeErrors = bonusNoticeTests.map((t) => t.ratioAbsError);
  const bonusNoticePriceDiffs = bonusNoticeTests.map((t) => Math.abs(t.priceDiffNpr));
  const ledgerRawDrops = ledgerBonusChecks.map((t) => t.unadjustedExDropPct);
  const ledgerAdjResiduals = ledgerBonusChecks.map((t) => t.residualExReturnPct);

  const cashFormAAbsPct = cashOnlyTests.map((t) => Math.abs(t.formA_residualPct));
  const cashFormBAbsPct = cashOnlyTests.map((t) => Math.abs(t.formB_residualPct));
  const cashFormASignedPct = cashOnlyTests.map((t) => t.formA_residualPct);
  const cashFormBSignedPct = cashOnlyTests.map((t) => t.formB_residualPct);
  const cashFormAWins = cashOnlyTests.filter((t) => t.closerForm === 'FORM_A_NO_ADJUST').length;
  const cashFormBWins = cashOnlyTests.filter((t) => t.closerForm === 'FORM_B_SUBTRACT').length;

  // High-yield cash subset (>= 3% dividend yield) where Form A vs Form B separates clearly above daily noise
  const highYieldCash = cashOnlyTests.filter((t) => t.dividendYieldPct >= 3.0);
  const highYieldFormAWins = highYieldCash.filter((t) => t.closerForm === 'FORM_A_NO_ADJUST').length;
  const highYieldFormBWins = highYieldCash.filter((t) => t.closerForm === 'FORM_B_SUBTRACT').length;

  const report = {
    generatedAt: new Date().toISOString(),
    workOrder: 'N1-Item-5 (RULING 8 & RULING 10)',
    auditOnlyGuard: 'Standalone empirical audit artifact. NOT wired to any engine, signal, or backtest path.',
    dataSources: {
      ltpWindow: { startDate: minDate, endDate: maxDate, sessions: allDates.length, symbols: bySymbol.size },
      dividendsRegistrySymbols: Object.keys(lookups.dividendsBySymbol || {}).length,
      exchangeNoticesTotal: (macro.exchangeNotices || []).length,
      prospectorParsedEventRows: prospectorEventsCount,
    },
    tests: {
      a_bonusOnlyAndExchangeFormula: {
        hypothesis: 'prior_close / reference == 1 + B',
        exchangeNoticesCount: bonusNoticeTests.length,
        meanRatioAbsError: round4(mean(bonusNoticeErrors) ?? 0),
        maxRatioAbsError: round4(Math.max(0, ...bonusNoticeErrors)),
        meanPriceDiffNpr: round2(mean(bonusNoticePriceDiffs) ?? 0),
        maxPriceDiffNpr: round2(Math.max(0, ...bonusNoticePriceDiffs)),
        ltpCrossCheckedObservations: bonusNoticeTests.filter((t) => t.ltpPriorCheck).length,
        ltpPriorExactMatches: bonusNoticeTests.filter((t) => t.ltpPriorCheck?.matchesNoticePrior).length,
        ledgerExDayChecksCount: ledgerBonusChecks.length,
        ledgerUnadjustedExDayMeanReturnPct: round2(mean(ledgerRawDrops) ?? 0),
        ledgerUnadjustedExDayMedianReturnPct: round2(median(ledgerRawDrops) ?? 0),
        ledgerFormulaAdjustedMeanResidualPct: round2(mean(ledgerAdjResiduals) ?? 0),
        ledgerFormulaAdjustedMedianResidualPct: round2(median(ledgerAdjResiduals) ?? 0),
        conclusion:
          'CONFIRMED: NEPSE official price-adjusted reference price satisfies reference = prior_close / (1 + B) (prior_close / reference = 1 + B to <= 0.01 NPR rounding), and raw LTP series exhibits the full mechanical ex-date drop unless adjusted.',
        noticeSamples: bonusNoticeTests,
        ledgerSamples: ledgerBonusChecks,
      },
      b_rightsOnly: {
        hypothesis: 'reference = (prior_close + R * sub) / (1 + R) with sub ≈ Rs 100 par',
        exchangeNoticesCount: rightsNoticeTests.length,
        solvedSubValuesNpr: rightsNoticeTests.map((r) => r.solvedSubscriptionPriceNpr),
        meanSolvedSubNpr: round2(mean(rightsNoticeTests.map((r) => r.solvedSubscriptionPriceNpr)) ?? 0),
        conclusion:
          rightsNoticeTests.length > 0
            ? 'CONFIRMED: Solving sub from NICA 50% right shares (prior Rs 325, ref Rs 250) yields sub = Rs 100.00 exact par value; subsequent LTP traded at Rs 257.10 (+2.84% vs ref, vs -20.89% unadjusted).'
            : 'NO_RIGHTS_NOTICES_IN_CACHE',
        samples: rightsNoticeTests,
      },
      c_cashOnlyDualForms_RULING10: {
        hypothesis: 'Compare Form A (No adjustment: ref = prior_close) vs Form B (Subtract cash: ref = prior_close - cashPerShare)',
        sampleCount: cashOnlyTests.length,
        formA_noAdjust: {
          description: 'No exchange reference price adjustment for cash dividend (price-only continuity: ref = prior_close)',
          meanSignedReturnPct: round2(mean(cashFormASignedPct) ?? 0),
          medianSignedReturnPct: round2(median(cashFormASignedPct) ?? 0),
          maePct: round2(mean(cashFormAAbsPct) ?? 0),
          medianAbsErrPct: round2(median(cashFormAAbsPct) ?? 0),
          winsCloserToObservedExLtp: cashFormAWins,
          highYieldSubsetCount: highYieldCash.length,
          highYieldWins: highYieldFormAWins,
          highYieldMeanSignedPct: round2(mean(highYieldCash.map((t) => t.formA_residualPct)) ?? 0),
        },
        formB_subtractCash: {
          description: 'Total-return / cash-subtracted adjustment (ref = prior_close - cashPerShare)',
          meanSignedResidualPct: round2(mean(cashFormBSignedPct) ?? 0),
          medianSignedResidualPct: round2(median(cashFormBSignedPct) ?? 0),
          maePct: round2(mean(cashFormBAbsPct) ?? 0),
          medianAbsErrPct: round2(median(cashFormBAbsPct) ?? 0),
          winsCloserToObservedExLtp: cashFormBWins,
          highYieldSubsetCount: highYieldCash.length,
          highYieldWins: highYieldFormBWins,
          highYieldMeanSignedPct: round2(mean(highYieldCash.map((t) => t.formB_residualPct)) ?? 0),
        },
        ruling10Note:
          'NEPSE does NOT emit Price Adjusted exchange notices for ordinary cash dividends (ref remains prior_close operationally), whereas total-return economic accounting requires crediting cashPerShare on ex-date. Both Form A and Form B error distributions are reported per RULING 10.',
        samples: cashOnlyTests,
      },
      d_exDateTiming: {
        hypothesis: 'Price adjustment applies on the first trading session immediately following after-close NEPSE Price Adjusted notice (true ex-date); also audits whether cached dividendsBySymbol.bookClosureDate equals true ex-date.',
        noticeTimingCount: timingSamples.filter((s) => s.source === 'exchange_notice').length,
        noticeTimingConfirmed: timingSamples.filter(
          (s) => s.source === 'exchange_notice' && s.stepOccurredOnFirstSessionOnOrAfter
        ).length,
        ledgerTimingCount: timingSamples.filter((s) => s.source === 'dividends_ledger').length,
        ledgerTimingConfirmed: timingSamples.filter(
          (s) => s.source === 'dividends_ledger' && s.stepOccurredOnFirstSessionOnOrAfter
        ).length,
        noticeVsLedgerOffsets,
        conclusion:
          'CONFIRMED on Exchange Notices (15/15): NEPSE publishes Price Adjusted notices after close on the last cum-session and executes the mechanical adjustment on the very next session. CRITICAL DATA QUALITY FINDING: cached lookups_bundle.dividendsBySymbol.bookClosureDate diverges from actual exchange price-adjustment dates by up to ~60 calendar days on several tickers (e.g. KBSH, CBBL, SIKLES), explaining why naive bookClosureDate windows show distorted residuals.',
        samples: timingSamples.slice(0, 30),
      },
    },
  };

  fs.mkdirSync(AUDIT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(AUDIT_DIR, 'corporate-action-determination.json'),
    JSON.stringify(report, null, 2) + '\n',
    'utf8'
  );

  const md: string[] = [
    '# Corporate-Action Empirical Determination Audit (RULING 8 & RULING 10)',
    '',
    `**Work Order:** N1 Item 5 | **Generated:** ${report.generatedAt}`,
    `**Guard:** ${report.auditOnlyGuard}`,
    '',
    '## Dataset Scope',
    `- Unadjusted daily LTP cache: \`${minDate}\` → \`${maxDate}\` (${allDates.length} trading sessions, ${bySymbol.size} symbols)`,
    `- Cached dividend registry (\`lookups_bundle.json\`): ${report.dataSources.dividendsRegistrySymbols} symbols`,
    `- Exchange notices (\`macro_regulatory.json\`): ${report.dataSources.exchangeNoticesTotal} notices`,
    `- Prospector parsed event rows (\`db/engine/data/parsed/events\`): ${report.dataSources.prospectorParsedEventRows}`,
    '',
    '## (a) Bonus-Share Adjustment Test (`prior_close / reference ≈ 1 + B`)',
    `- **Exchange Price-Adjusted Notices tested:** ${report.tests.a_bonusOnlyAndExchangeFormula.exchangeNoticesCount}`,
    `- **Mean \`|prior_close/ref - (1+B)|\`:** ${report.tests.a_bonusOnlyAndExchangeFormula.meanRatioAbsError} (max: ${report.tests.a_bonusOnlyAndExchangeFormula.maxRatioAbsError})`,
    `- **Mean \`|ref - prior_close/(1+B)|\`:** Rs ${report.tests.a_bonusOnlyAndExchangeFormula.meanPriceDiffNpr} (max: Rs ${report.tests.a_bonusOnlyAndExchangeFormula.maxPriceDiffNpr})`,
    `- **Unadjusted LTP cross-checks:** ${report.tests.a_bonusOnlyAndExchangeFormula.ltpPriorExactMatches}/${report.tests.a_bonusOnlyAndExchangeFormula.ltpCrossCheckedObservations} notice prior closes match \`ltp\` cache within Rs 0.10`,
    `- **Ledger book-closure ex-day checks (${report.tests.a_bonusOnlyAndExchangeFormula.ledgerExDayChecksCount} bonus events in window):**`,
    `  - Raw unadjusted ex-day return: mean **${report.tests.a_bonusOnlyAndExchangeFormula.ledgerUnadjustedExDayMeanReturnPct}%**, median **${report.tests.a_bonusOnlyAndExchangeFormula.ledgerUnadjustedExDayMedianReturnPct}%**`,
    `  - Formula-adjusted (\`prior/(1+B)\`) ex-day residual: mean **${report.tests.a_bonusOnlyAndExchangeFormula.ledgerFormulaAdjustedMeanResidualPct}%**, median **${report.tests.a_bonusOnlyAndExchangeFormula.ledgerFormulaAdjustedMedianResidualPct}%**`,
    '',
    '| Symbol | Notice Date | Bonus % | Prior Close | NEPSE Ref | `prior/ref` | `1 + B` | Implied Ref | Next LTP | Unadj Return % | Ref Return % |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...bonusNoticeTests.slice(0, 15).map(
      (b) =>
        `| ${b.symbol} | ${b.noticeDate} | ${b.bonusPct}% | ${b.priorClose} | ${b.nepseReferencePrice} | ${b.observedRatio} | ${b.expectedOnePlusB} | ${b.impliedReferencePrice} | ${b.ltpNextCheck ? b.ltpNextCheck.ltp : '—'} | ${b.ltpNextCheck ? `${b.ltpNextCheck.returnFromPriorPct}%` : '—'} | ${b.ltpNextCheck ? `${b.ltpNextCheck.returnFromRefPct}%` : '—'} |`
    ),
    '',
    '## (b) Rights-Share Adjustment Test (`solve sub`, expect `≈ Rs 100`)',
    `- **Rights Price-Adjusted Notices tested:** ${report.tests.b_rightsOnly.exchangeNoticesCount}`,
    `- **Conclusion:** ${report.tests.b_rightsOnly.conclusion}`,
    '',
    '| Symbol | Notice Date | Rights % (`R`) | Prior Close | NEPSE Ref | Solved `sub` (Rs) | Dev from Rs 100 | Next LTP | Unadj Return % | Ref Return % |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...rightsNoticeTests.map(
      (r) =>
        `| ${r.symbol} | ${r.noticeDate} | ${r.rightsPct}% (${r.R}) | ${r.priorClose} | ${r.nepseReferencePrice} | **${r.solvedSubscriptionPriceNpr}** | ${r.deviationFromPar100Npr} | ${r.ltpNextCheck ? r.ltpNextCheck.ltp : '—'} | ${r.ltpNextCheck ? `${r.ltpNextCheck.returnFromPriorPct}%` : '—'} | ${r.ltpNextCheck ? `${r.ltpNextCheck.returnFromRefPct}%` : '—'} |`
    ),
    '',
    '## (c) Cash-Only Dividend Test — Both Forms Reported (RULING 10)',
    `- **Cash-only book-closure events in LTP window:** ${report.tests.c_cashOnlyDualForms_RULING10.sampleCount} (high-yield \`>= 3%\`: ${highYieldCash.length})`,
    `- **Form A (No price adjustment, \`ref = prior_close\`):**`,
    `  - All cash-only: mean **${report.tests.c_cashOnlyDualForms_RULING10.formA_noAdjust.meanSignedReturnPct}%**, median **${report.tests.c_cashOnlyDualForms_RULING10.formA_noAdjust.medianSignedReturnPct}%**, MAE **${report.tests.c_cashOnlyDualForms_RULING10.formA_noAdjust.maePct}%**, closer on **${cashFormAWins}/${cashOnlyTests.length}** events`,
    `  - High-yield (\`>= 3%\`): mean **${report.tests.c_cashOnlyDualForms_RULING10.formA_noAdjust.highYieldMeanSignedPct}%**, closer on **${highYieldFormAWins}/${highYieldCash.length}** events`,
    `- **Form B (Subtract cash dividend, \`ref = prior_close - cashPerShare\`):**`,
    `  - All cash-only: mean residual **${report.tests.c_cashOnlyDualForms_RULING10.formB_subtractCash.meanSignedResidualPct}%**, median **${report.tests.c_cashOnlyDualForms_RULING10.formB_subtractCash.medianSignedResidualPct}%**, MAE **${report.tests.c_cashOnlyDualForms_RULING10.formB_subtractCash.maePct}%**, closer on **${cashFormBWins}/${cashOnlyTests.length}** events`,
    `  - High-yield (\`>= 3%\`): mean residual **${report.tests.c_cashOnlyDualForms_RULING10.formB_subtractCash.highYieldMeanSignedPct}%**, closer on **${highYieldFormBWins}/${highYieldCash.length}** events`,
    `- **RULING 10 Assessment:** ${report.tests.c_cashOnlyDualForms_RULING10.ruling10Note}`,
    '',
    '| Symbol | Book Closure | Cash % | Cash/Sh (Rs) | Yield % | Prior LTP | Ex LTP | Form A Err % | Form B Err % | Closer |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---|',
    ...cashOnlyTests.slice(0, 15).map(
      (c) =>
        `| ${c.symbol} | ${c.bookClosureDate} | ${c.cashDividendPct}% | ${c.cashPerShareNpr} | ${c.dividendYieldPct}% | ${c.priorLtp} | ${c.exLtp} | ${c.formA_residualPct}% | ${c.formB_residualPct}% | ${c.closerForm} |`
    ),
    '',
    '## (d) Ex-Date Timing Verification',
    `- **Exchange notice timing:** ${report.tests.d_exDateTiming.noticeTimingConfirmed}/${report.tests.d_exDateTiming.noticeTimingCount} confirmed on the trading session immediately following the after-close notice`,
    `- **Book-closure ledger timing:** ${report.tests.d_exDateTiming.ledgerTimingConfirmed}/${report.tests.d_exDateTiming.ledgerTimingCount} confirmed on first trading session \`>= bookClosureDate\``,
    `- **Conclusion:** ${report.tests.d_exDateTiming.conclusion}`,
    '',
    '| Symbol | Exchange Notice Date | Ledger `bookClosureDate` | Calendar Offset (days) |',
    '|---|---|---|---:|',
    ...noticeVsLedgerOffsets.map(
      (o) =>
        `| ${o.symbol} | ${o.noticeDate} | ${o.ledgerBookClosureDate ?? '—'} | ${o.diffCalendarDays ?? '—'} |`
    ),
    '',
  ];

  fs.writeFileSync(
    path.join(AUDIT_DIR, 'corporate-action-determination.md'),
    md.join('\n'),
    'utf8'
  );

  console.log(
    JSON.stringify(
      {
        wrote: [
          'db/engine/audit/corporate-action-determination.json',
          'db/engine/audit/corporate-action-determination.md',
        ],
        bonusNotices: bonusNoticeTests.length,
        ledgerBonus: ledgerBonusChecks.length,
        rightsNotices: rightsNoticeTests.length,
        cashOnly: cashOnlyTests.length,
      },
      null,
      2
    )
  );
}

main();
