/**
 * NEPSE EVENT ONTOLOGY — engine-core (Phase 0)
 * ------------------------------------------------------------------
 * The canonical dictionary of market events the self-learning engine
 * reasons about. This is DATA, not code: extend the dictionary, not
 * the engine. Every event type carries:
 *   - deterministic aliases (English + common Nepali terms)
 *   - a temporal model (which dates matter and the expected lag)
 *   - a drift hypothesis (direction + window) that the backtest
 *     layer must CONFIRM OR KILL — priors are hypotheses, not facts.
 *
 * Framework-free, dependency-free, client-safe (no node imports).
 * Portable 1:1 into Nepse_Stonk (server/services/engine-core/).
 *
 * Nepali aliases below are the conservative, high-confidence subset.
 * Phase 1 collectors must verify/extend them against a real corpus of
 * NEPSE/SEBON/CDSC notices before trusting the resolver.
 */

export type EventCategory =
  | 'corporate'      // corporate actions: dividends, rights, FPO
  | 'listing'        // listing/delisting lifecycle
  | 'governance'     // AGM/EGM, boards, auditors
  | 'regulatory'     // NRB / SEBON / NEPSE policy (market-wide)
  | 'operational'    // hydro construction, PPA, COD, generation
  | 'results';       // earnings reports

export type DriftPrior = 'positive' | 'negative' | 'mixed' | 'none';

/** Canonical event type codes. The universe the engine speaks. */
export type OntologyCode =
  | 'DIVIDEND_CASH'
  | 'DIVIDEND_BONUS'
  | 'RIGHT_ISSUE'
  | 'FPO'
  | 'IPO_RESULT'
  | 'BOOK_CLOSURE'
  | 'AGM'
  | 'EGM'
  | 'LOCK_IN_END'
  | 'LISTING'
  | 'DELISTING'
  | 'MERGER'
  | 'ACQUISITION'
  | 'PROMOTER_SHARE_SALE'
  | 'QUARTERLY_RESULTS'
  | 'ANNUAL_RESULTS'
  | 'NRB_CIRCULAR'
  | 'MARGIN_RULE_CHANGE'
  | 'SEBON_NOTICE'
  | 'NEPSE_CIRCULAR'
  | 'LICENSE_GRANT'
  | 'PPA_SIGNED'
  | 'COD_ACHIEVED'
  | 'CONSTRUCTION_UPDATE'
  | 'GENERATION_UPDATE'
  | 'BOARD_CHANGE'
  | 'AUDIT_OPINION';

export interface EventDefinition {
  code: OntologyCode;
  label: string;
  category: EventCategory;
  /** Does this event attach to a single listed symbol? */
  symbolRequired: boolean;
  /** Matching aliases. ASCII ones are word-boundary matched, case-insensitive.
   *  Devanagari ones are substring matched. Longest alias = strongest evidence. */
  aliases: string[];
  /** Which dates define the event's life, and the expected lag between them. */
  temporalModel: {
    announcement: string;
    event?: string;
    expectedLagDays?: number;
  };
  /** The hypothesis the engine must test — never assume it. */
  drift: {
    windowDays: number;
    prior: DriftPrior;
    note: string;
  };
}

export const ONTOLOGY: Record<OntologyCode, EventDefinition> = {
  DIVIDEND_CASH: {
    code: 'DIVIDEND_CASH',
    label: 'Cash dividend',
    category: 'corporate',
    symbolRequired: true,
    aliases: ['cash dividend', 'dividend', 'लभांश'],
    temporalModel: { announcement: 'board decision / AGM', event: 'book closure / distribution' },
    drift: { windowDays: 5, prior: 'positive', note: 'announcement-day pop, then fade into record date' },
  },
  DIVIDEND_BONUS: {
    code: 'DIVIDEND_BONUS',
    label: 'Bonus share issue',
    category: 'corporate',
    symbolRequired: true,
    aliases: ['bonus share', 'bonus', 'stock dividend', 'बोनस शेयर', 'बोनस'],
    temporalModel: { announcement: 'board decision / AGM', event: 'listing of bonus shares', expectedLagDays: 90 },
    drift: { windowDays: 10, prior: 'positive', note: 'retail favourite; run-up between announcement and listing' },
  },
  RIGHT_ISSUE: {
    code: 'RIGHT_ISSUE',
    label: 'Rights issue',
    category: 'corporate',
    symbolRequired: true,
    aliases: ['right issue', 'rights issue', 'rights share', 'right share', 'right shares', 'हकप्रत', 'हकप्रद'],
    temporalModel: { announcement: 'board decision', event: 'book closure for entitlement' },
    drift: { windowDays: 10, prior: 'negative', note: 'dilution overhang; unexercised rights depress price' },
  },
  FPO: {
    code: 'FPO',
    label: 'Further public offering',
    category: 'corporate',
    symbolRequired: true,
    aliases: ['further public offering', 'fpo', 'थप सार्वजनिक'],
    temporalModel: { announcement: 'board decision / SEBON approval', event: 'issue open / allotment' },
    drift: { windowDays: 5, prior: 'negative', note: 'supply shock; promoter-diluting issues drift down' },
  },
  IPO_RESULT: {
    code: 'IPO_RESULT',
    label: 'IPO allotment result',
    category: 'listing',
    symbolRequired: true,
    aliases: ['ipo allotment', 'ipo result', 'draw of lots', 'allotment'],
    temporalModel: { announcement: 'allotment published', event: 'listing day', expectedLagDays: 30 },
    drift: { windowDays: 1, prior: 'positive', note: 'NEPSE listing-day pop is the strongest documented anomaly' },
  },
  BOOK_CLOSURE: {
    code: 'BOOK_CLOSURE',
    label: 'Book closure / record date',
    category: 'corporate',
    symbolRequired: true,
    aliases: ['book closure', 'book close', 'record date', 'बित्ता जाने'],
    temporalModel: { announcement: 'notice published', event: 'closure date' },
    drift: { windowDays: 5, prior: 'mixed', note: 'run-up into record date, post-event drift negative' },
  },
  AGM: {
    code: 'AGM',
    label: 'Annual general meeting',
    category: 'governance',
    symbolRequired: true,
    aliases: ['annual general meeting', 'agm', 'साधारण सभा'],
    temporalModel: { announcement: 'notice', event: 'meeting date' },
    drift: { windowDays: 3, prior: 'none', note: 'agenda content matters more than the meeting itself' },
  },
  EGM: {
    code: 'EGM',
    label: 'Extraordinary general meeting',
    category: 'governance',
    symbolRequired: true,
    aliases: ['extraordinary general meeting', 'egm', 'special general meeting', 'sgm', 'असाधारण सभा'],
    temporalModel: { announcement: 'notice', event: 'meeting date' },
    drift: { windowDays: 3, prior: 'none', note: 'usually convened for capital structure changes — read the agenda' },
  },
  LOCK_IN_END: {
    code: 'LOCK_IN_END',
    label: 'Promoter lock-in period end',
    category: 'listing',
    symbolRequired: true,
    aliases: ['lock-in period end', 'lock-in ended', 'lock in period ended', 'lock-in', 'लकइन'],
    temporalModel: { announcement: 'notice', event: 'unlock date' },
    drift: { windowDays: 5, prior: 'negative', note: 'unlock overhang: freely-tradable float jumps' },
  },
  LISTING: {
    code: 'LISTING',
    label: 'New listing',
    category: 'listing',
    symbolRequired: true,
    aliases: ['listing', 'listed', 'सूचीकरण', 'सूचीकृत'],
    temporalModel: { announcement: 'NEPSE listing notice', event: 'first trading day' },
    drift: { windowDays: 5, prior: 'mixed', note: 'listing pop momentum, then fade' },
  },
  DELISTING: {
    code: 'DELISTING',
    label: 'Delisting',
    category: 'listing',
    symbolRequired: true,
    aliases: ['delisting', 'delisted', 'सूचीबाट हटाउने'],
    temporalModel: { announcement: 'notice', event: 'last trading day' },
    drift: { windowDays: 0, prior: 'none', note: 'rare; handled by universe maintenance, not signal' },
  },
  MERGER: {
    code: 'MERGER',
    label: 'Merger',
    category: 'corporate',
    symbolRequired: true,
    aliases: ['merger', 'merged', 'एकीकरण', 'मर्जर'],
    temporalModel: { announcement: 'board/NRB final approval', event: 'swap ratio effective' },
    drift: { windowDays: 10, prior: 'positive', note: 'BFI consolidation wave: announcement-day pop for the weaker twin' },
  },
  ACQUISITION: {
    code: 'ACQUISITION',
    label: 'Acquisition',
    category: 'corporate',
    symbolRequired: true,
    aliases: ['acquisition', 'acquired', 'अधिग्रहण'],
    temporalModel: { announcement: 'notice', event: 'completion' },
    drift: { windowDays: 10, prior: 'mixed', note: 'direction depends on premium paid vs. strategic value' },
  },
  PROMOTER_SHARE_SALE: {
    code: 'PROMOTER_SHARE_SALE',
    label: 'Promoter / insider share sale or auction',
    category: 'corporate',
    symbolRequired: true,
    aliases: ['intention of share sale', 'share sale', 'existing promoter', 'in an auction', 'selling its', 'selling to its promoter shareholders', 'intention to sell', 'intention for sale'],
    temporalModel: { announcement: 'disclosure / exchange notice', event: 'auction or transfer window' },
    drift: { windowDays: 5, prior: 'negative', note: 'insider supply overhang — Nepali-language notices dominate this family' },
  },
  QUARTERLY_RESULTS: {
    code: 'QUARTERLY_RESULTS',
    label: 'Quarterly report',
    category: 'results',
    symbolRequired: true,
    aliases: ['quarterly report', 'quarterly results', 'first quarter', 'second quarter', 'third quarter', 'fourth quarter', 'त्रैमासिक'],
    temporalModel: { announcement: 'publication', event: 'same day' },
    drift: { windowDays: 3, prior: 'mixed', note: 'surprise vs. expectation, not the absolute number, moves price' },
  },
  ANNUAL_RESULTS: {
    code: 'ANNUAL_RESULTS',
    label: 'Annual report / results',
    category: 'results',
    symbolRequired: true,
    aliases: ['annual report', 'annual results', 'वार्षिक प्रतिवेदन', 'वार्षिक'],
    temporalModel: { announcement: 'publication', event: 'same day' },
    drift: { windowDays: 3, prior: 'mixed', note: 'annual results confirm or break the dividend narrative' },
  },
  NRB_CIRCULAR: {
    code: 'NRB_CIRCULAR',
    label: 'NRB circular / monetary policy',
    category: 'regulatory',
    symbolRequired: false,
    aliases: ['nrb circular', 'nepal rastra bank', 'monetary policy', 'मौद्रिक नीति', 'नेपाल राष्ट्र बैंक'],
    temporalModel: { announcement: 'circular published', event: 'effective date' },
    drift: { windowDays: 0, prior: 'none', note: 'regime-level: feeds regime detector, not per-symbol signal' },
  },
  MARGIN_RULE_CHANGE: {
    code: 'MARGIN_RULE_CHANGE',
    label: 'Margin trading rule change',
    category: 'regulatory',
    symbolRequired: false,
    aliases: ['margin lending', 'margin rule', 'margin trading', 'मार्जिन कारोबार'],
    temporalModel: { announcement: 'NEPSE/NRB notice', event: 'effective date' },
    drift: { windowDays: 0, prior: 'none', note: 'leverage availability shifts the whole regime; margin balance is the feature' },
  },
  SEBON_NOTICE: {
    code: 'SEBON_NOTICE',
    label: 'SEBON notice / directive',
    category: 'regulatory',
    symbolRequired: false,
    aliases: ['sebon', 'सेबोन'],
    temporalModel: { announcement: 'directive published', event: 'compliance deadline' },
    drift: { windowDays: 0, prior: 'none', note: 'regime-level governance changes' },
  },
  NEPSE_CIRCULAR: {
    code: 'NEPSE_CIRCULAR',
    label: 'NEPSE circular',
    category: 'regulatory',
    symbolRequired: false,
    aliases: ['nepse circular', 'nepse notice', 'नेप्से परिपत्र'],
    temporalModel: { announcement: 'circular published', event: 'effective date' },
    drift: { windowDays: 0, prior: 'none', note: 'market microstructure changes (circuits, sessions, fees)' },
  },
  LICENSE_GRANT: {
    code: 'LICENSE_GRANT',
    label: 'Survey/construction/generation license granted',
    category: 'operational',
    symbolRequired: true,
    aliases: ['license', 'licence', 'इजाजत'],
    temporalModel: { announcement: 'DOED/authority notice', event: 'license issued' },
    drift: { windowDays: 10, prior: 'positive', note: 'hydro licenses revalue the project pipeline' },
  },
  PPA_SIGNED: {
    code: 'PPA_SIGNED',
    label: 'Power purchase agreement signed',
    category: 'operational',
    symbolRequired: true,
    aliases: ['power purchase agreement', 'ppa'],
    temporalModel: { announcement: 'company disclosure', event: 'signing date' },
    drift: { windowDays: 10, prior: 'positive', note: 'revenue visibility jump for hydro names' },
  },
  COD_ACHIEVED: {
    code: 'COD_ACHIEVED',
    label: 'Commercial operation date achieved',
    category: 'operational',
    symbolRequired: true,
    aliases: ['commercial operation date', 'commercial operation', 'cod'],
    temporalModel: { announcement: 'company disclosure', event: 'COD date' },
    drift: { windowDays: 10, prior: 'positive', note: 'from paper project to cash flows: biggest hydro revaluation' },
  },
  CONSTRUCTION_UPDATE: {
    code: 'CONSTRUCTION_UPDATE',
    label: 'Construction progress / delay',
    category: 'operational',
    symbolRequired: true,
    aliases: ['construction progress', 'construction update', 'निर्माण प्रगति'],
    temporalModel: { announcement: 'company disclosure', event: 'reported milestone' },
    drift: { windowDays: 5, prior: 'mixed', note: 'delays are punished hard by NEPSE retail' },
  },
  GENERATION_UPDATE: {
    code: 'GENERATION_UPDATE',
    label: 'Generation / production update',
    category: 'operational',
    symbolRequired: true,
    aliases: ['generation update', 'energy generation', 'उत्पादन'],
    temporalModel: { announcement: 'company disclosure / NEA data', event: 'reported period' },
    drift: { windowDays: 3, prior: 'mixed', note: 'seasonal hydro generation is the physical P&L' },
  },
  BOARD_CHANGE: {
    code: 'BOARD_CHANGE',
    label: 'Board / director change',
    category: 'governance',
    symbolRequired: true,
    aliases: ['director appointed', 'director resigned', 'board change', 'निर्देशक नियुक्त', 'appointment of', 'appointment', 'appoinment', 'resignation of', 'resignation', 'appointed', 'resigned'],
    temporalModel: { announcement: 'company disclosure', event: 'effective date' },
    drift: { windowDays: 3, prior: 'none', note: 'weak retail interest; candidate for the graveyard' },
  },
  AUDIT_OPINION: {
    code: 'AUDIT_OPINION',
    label: 'Audit report / opinion',
    category: 'governance',
    symbolRequired: true,
    aliases: ['audit report', 'qualified audit', 'audit opinion', 'लेखापरीक्षण'],
    temporalModel: { announcement: 'publication', event: 'same day' },
    drift: { windowDays: 3, prior: 'negative', note: 'qualified opinions precede governance blow-ups' },
  },
};

export const ONTOLOGY_LIST: EventDefinition[] = Object.keys(ONTOLOGY).map(
  (k) => ONTOLOGY[k as OntologyCode]
);

export function isOntologyCode(x: unknown): x is OntologyCode {
  return typeof x === 'string' && Object.prototype.hasOwnProperty.call(ONTOLOGY, x);
}

export function codesForCategory(category: EventCategory): OntologyCode[] {
  return ONTOLOGY_LIST.filter((d) => d.category === category).map((d) => d.code);
}

/** -----------------------------------------------------------------
 * Deterministic event-type resolver.
 * ASCII aliases: word-boundary, case-insensitive.
 * Devanagari aliases: substring (word boundaries are unreliable).
 * Scoring: matched aliases are first de-duplicated within a code —
 * an alias contained in a longer matched alias counts once (so
 * "cash dividend" + "dividend" scores 13, not 21). Ranking: total
 * score, then alias count, then code.
 * Zero randomness, zero LLM — same input, same answer, forever.
 * ----------------------------------------------------------------- */
export interface ResolutionCandidate {
  code: OntologyCode;
  score: number;
  matchedAliases: string[];
}

const DEVANAGARI_RANGE = /[\u0900-\u097F]/;

export function resolveEventType(text: string): ResolutionCandidate[] {
  const lower = String(text ?? '').toLowerCase();
  if (!lower.trim()) return [];

  const candidates: ResolutionCandidate[] = [];
  for (const def of ONTOLOGY_LIST) {
    const matched: string[] = [];
    for (const alias of def.aliases) {
      const isDeva = DEVANAGARI_RANGE.test(alias);
      const hit = isDeva
        ? alias.length > 0 && lower.includes(alias)
        : wordBoundaryMatch(lower, alias);
      if (hit) matched.push(alias);
    }
    // drop aliases fully contained in a longer matched alias of the same code
    const dedup = matched.filter(
      (a) => !matched.some((b) => b !== a && b.includes(a))
    );
    if (dedup.length > 0) {
      let score = 0;
      for (const a of dedup) score += a.length;
      candidates.push({ code: def.code, score, matchedAliases: dedup });
    }
  }
  candidates.sort((a, b) => b.score - a.score || b.matchedAliases.length - a.matchedAliases.length || (a.code < b.code ? -1 : 1));
  return candidates.slice(0, 3);
}

function wordBoundaryMatch(lowerText: string, alias: string): boolean {
  if (!alias) return false;
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`);
  return re.test(lowerText);
}

/**
 * Map NEPSE API corporate-action type strings (as seen in
 * /api/nots/security/corporate-actions) into ontology codes.
 * Tolerant contains-matching because the exchange's own vocabulary
 * drifts; unmappable values return null and land in a review queue.
 */
export function mapCorporateActionType(apiType: string): OntologyCode | null {
  const t = String(apiType ?? '').toLowerCase();
  if (!t) return null;
  if (t.includes('bonus')) return 'DIVIDEND_BONUS';
  if (t.includes('right')) return 'RIGHT_ISSUE';
  if (t.includes('cash') || t.includes('dividend')) return 'DIVIDEND_CASH';
  if (t.includes('fpo')) return 'FPO';
  return null;
}
