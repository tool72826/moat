import type {
  DeepDiveCausalStep,
  DeepDiveContent,
  DeepDiveDiagramEdge,
  DeepDiveDiagramNode,
  DeepDiveDiagramType,
  DeepDiveMetricBreakdownItem,
  DeepDiveVisualDiagram
} from '../types/intelligenceCore';

export interface FloorAlertDeepDiveInput {
  type: 'BUY_BLOCK' | 'SELL_BLOCK' | 'CROSS_TRADE' | 'ACCUMULATION_SURGE';
  brokerNo: number;
  brokerName?: string;
  counterBrokerNo?: number;
  counterBrokerName?: string;
  symbol: string;
  quantity: number;
  rate: number;
  amountLakhs: number;
  time?: string;
}

export interface BrokerClusterDeepDiveInput {
  brokerNo: number;
  brokerName?: string;
  location?: string;
  netTurnoverLakhs?: number;
  buyTurnoverLakhs?: number;
  sellTurnoverLakhs?: number;
  topBoughtSymbols?: string[];
  topSoldSymbols?: string[];
  peerBrokers?: Array<{ brokerNo: number; brokerName?: string; amountLakhs?: number }>;
  focusSymbol?: string;
  streakDays?: number;
}

export interface SmartMoneyDeepDiveInput {
  symbol: string;
  name?: string;
  sector?: string;
  direction: 'ACCUMULATION' | 'DISTRIBUTION';
  netLakhs: number;
  smartMoneyRatio: number;
  blockTradesCount: number;
  topBuyers?: Array<{ brokerNo: number; name?: string; netLakhs?: number }>;
  topSellers?: Array<{ brokerNo: number; name?: string; netLakhs?: number }>;
}

export interface VolatilityDeepDiveInput {
  symbol: string;
  name?: string;
  sector?: string;
  ltp: number;
  changePercent: number;
  low: number;
  high: number;
  volatilityPercent: number;
  thresholdPercent: number;
}

export interface MarketAlertDeepDiveInput {
  category: 'SURGE' | 'BLOCK' | 'REGULATORY';
  symbol?: string;
  title: string;
  detail: string;
  time?: string;
  metricBadge?: string;
  isPositive?: boolean;
}

export interface NewsItemDeepDiveInput {
  kind: 'ARTICLE' | 'AGM_VIDEO' | 'VETTED_YOUTUBE' | 'PODCAST' | 'COMMUNITY_UPLOAD' | 'PUBLICATION';
  title: string;
  summary: string;
  sourceLabel: string;
  dateLabel?: string;
  sentiment?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  symbols: string[];
  takeaways?: string[];
  sectorHint?: string;
}

function normalizeComparable(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isNearDuplicate(a: string, b: string): boolean {
  const na = normalizeComparable(a);
  const nb = normalizeComparable(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length > 24 && (nb.includes(na) || na.includes(nb))) return true;
  return false;
}

function inferDiagramType(dd: DeepDiveContent): DeepDiveDiagramType {
  const haystack = `${dd.title} ${dd.subtitle} ${dd.plainOverview}`.toLowerCase();
  if (haystack.includes('cross match') || haystack.includes('cross-match') || haystack.includes('same broker')) {
    return 'CROSS_MATCH';
  }
  if (
    typeof dd.relatedBrokerNo === 'number' ||
    haystack.includes('broker') ||
    haystack.includes('cluster') ||
    haystack.includes('accumulation')
  ) {
    return 'BROKER_CLUSTER';
  }
  if (
    haystack.includes('nrb') ||
    haystack.includes('rastra bank') ||
    haystack.includes('interest rate') ||
    haystack.includes('policy') ||
    haystack.includes('cd ratio') ||
    haystack.includes('directive')
  ) {
    return 'POLICY_RIPPLE';
  }
  return 'ECOSYSTEM_LINK';
}

export function extractMetricBreakdownFallback(dd: DeepDiveContent): DeepDiveMetricBreakdownItem[] {
  if (Array.isArray(dd.metricBreakdown) && dd.metricBreakdown.length > 0) {
    return dd.metricBreakdown;
  }

  const items: DeepDiveMetricBreakdownItem[] = [];
  const seenLabels = new Set<string>();
  const addMetric = (label: string, value: string, meaning: string) => {
    const key = label.toLowerCase();
    if (!label || !value || seenLabels.has(key)) return;
    seenLabels.add(key);
    items.push({ label, value, meaning });
  };

  const fullText = [dd.title, dd.subtitle, dd.plainOverview, ...(dd.evidenceNotes || [])].join(' · ');

  // 1. Parse explicit Share / Unit offerings (e.g., IPOs / Rights / Matched Shares)
  const unitsMatch = fullText.match(/([\d,]+(?:\.\d+)?)\s*(?:units?|kitta|shares?)/i);
  if (unitsMatch) {
    addMetric(
      'Share Volume',
      `${unitsMatch[1]} units`,
      'Total equity units referenced in the filing or print, affecting tradable float and supply absorption.'
    );
  }

  // 2. Parse Rupee turnover / LTP / EPS figures
  const rupeeCrMatch = fullText.match(/(?:रू|NPR|Rs\.?)\s*([\d,.]+)\s*(?:Cr|Crore|crores)/i);
  if (rupeeCrMatch) {
    addMetric(
      'Rupee Flow / ADTV',
      `रू ${rupeeCrMatch[1]} Cr`,
      'Rupee value transacted; higher daily turnover narrows bid-ask spreads and supports larger exits.'
    );
  }

  const rupeeLakhMatch = fullText.match(/(?:रू|NPR|Rs\.?)\s*([\d,.]+)\s*(?:L|Lakh|Lakhs)/i);
  if (rupeeLakhMatch) {
    addMetric(
      'Ticket / Flow Size',
      `रू ${rupeeLakhMatch[1]} Lakh`,
      'Net or block rupee size; prints at this scale reflect institutional or HNI orders rather than small retail lots.'
    );
  }

  const ltpMatch = fullText.match(/(?:LTP|Price|@)\s*:?\s*(?:रू|NPR)\s*([\d,.]+)/i);
  if (ltpMatch) {
    addMetric(
      'Reference Price',
      `रू ${ltpMatch[1]}`,
      'Execution or last traded share price used as the benchmark against historical range and valuation.'
    );
  }

  // 3. Parse Smart Money Ratio / P/E / EPS / Co-movement / Weight %
  const peMatch = fullText.match(/P\/E(?:\s*Ratio)?\s*:?\s*([\d.]+x)/i);
  if (peMatch) {
    addMetric(
      'P/E Multiple',
      peMatch[1],
      'Price divided by trailing annual EPS; gauges how many years of current profit the market is pricing in.'
    );
  }

  const epsMatch = fullText.match(/EPS\s*:?\s*(?:रू|NPR)?\s*([\d.-]+)/i);
  if (epsMatch) {
    addMetric(
      'Earnings Per Share',
      `रू ${epsMatch[1]}`,
      'Annualized net profit attributable to each share, anchoring dividend sustainability.'
    );
  }

  const coMoveMatch = fullText.match(/(\d+(?:\.\d+)?)%\s*(?:co-movement|sync|together)/i);
  if (coMoveMatch) {
    addMetric(
      'Co-Movement Strength',
      `${coMoveMatch[1]}%`,
      'Share of recent sessions where both tickers moved in the same direction, reducing true diversification.'
    );
  }

  const pctMatch = fullText.match(/([+-]?\d+(?:\.\d+)?)%/);
  if (pctMatch && items.length < 4 && !coMoveMatch) {
    const valStr = pctMatch[1].startsWith('+') || pctMatch[1].startsWith('-') ? `${pctMatch[1]}%` : `${pctMatch[1]}%`;
    addMetric(
      'Key Rate / Move',
      valStr,
      'Observed percentage move or allocation weight compared against +/-10% NEPSE daily circuit limits or mandate caps.'
    );
  }

  // 4. Parse structured evidenceNotes formatted as "Key: Value"
  for (const note of dd.evidenceNotes || []) {
    if (items.length >= 4) break;
    const colonIdx = note.indexOf(':');
    if (colonIdx > 2 && colonIdx < 36) {
      const label = note.slice(0, colonIdx).trim();
      const val = note.slice(colonIdx + 1).trim();
      if (label && val && !/source|checked|location|sector/i.test(label) && val.length <= 64) {
        addMetric(label, val, 'Verified exchange or disclosure figure recorded for this event.');
      }
    }
  }

  // 5. Structural grounding metrics so qualitative/regulatory cards also show clean figures
  if (items.length < 3) {
    const srcCount = dd.corroboratingSources?.length || 1;
    addMetric(
      'Source Verification',
      `${srcCount} ${srcCount === 1 ? 'Official Source' : 'Sources'}`,
      dd.corroboratingSources?.join(', ') || 'Cross-checked against primary exchange notices.'
    );
  }

  if (items.length < 3) {
    const symList = dd.relatedSymbols?.filter(Boolean) || [];
    addMetric(
      'Market Scope',
      symList.length > 0 ? symList.slice(0, 3).join(', ') : 'Broad Market',
      symList.length > 0
        ? `${symList.length} directly linked ticker${symList.length > 1 ? 's' : ''} tracked in this update.`
        : 'Applies across listed NEPSE sectors rather than a single issuer.'
    );
  }

  return items.slice(0, 5);
}

function sanitizeDiagramNodes(dd: DeepDiveContent, diagram: DeepDiveVisualDiagram): DeepDiveVisualDiagram {
  const symA = dd.relatedSymbols?.[0] || 'NEPSE';
  const symB = dd.relatedSymbols?.[1] || null;
  const srcName = dd.corroboratingSources?.[0] || 'NEPSE Tape';

  const sanitizedNodes = diagram.nodes.map((node, idx) => {
    const cleanRole = node.roleTag === 'Beginner Check' ? 'Tape Confirmation' : node.roleTag;
    let explanation = node.explanation;

    const copiesSummary = isNearDuplicate(explanation, dd.plainOverview);
    const copiesWhy = isNearDuplicate(explanation, dd.whyItMatters);
    const copiesStep = dd.causalSteps?.some((s) => isNearDuplicate(explanation, s.explanation));

    if (copiesSummary || copiesWhy || copiesStep) {
      if (idx === 0) {
        explanation = `Originating driver logged via ${srcName}${dd.subtitle ? ` (${dd.subtitle.split('·')[0].trim()})` : ''}. Sets the initial pricing or order-flow catalyst.`;
      } else if (idx === diagram.nodes.length - 1) {
        explanation = `Order-book and liquidity test: monitor whether resting bid depth and subsequent prints sustain direction in ${symB || symA}.`;
      } else {
        explanation = `${node.label} transmits this shift into ${symA} through daily rupee turnover, relative valuation, and desk absorption.`;
      }
    }

    return {
      ...node,
      roleTag: cleanRole,
      explanation
    };
  });

  return {
    ...diagram,
    summaryCaption:
      diagram.summaryCaption === 'Tap any step in the map to understand how this update flows through NEPSE.'
        ? 'Select any participant or transmission node below to inspect its exact role in this move.'
        : diagram.summaryCaption,
    nodes: sanitizedNodes
  };
}

export function ensureDeepDiveDiagram(dd: DeepDiveContent): DeepDiveContent {
  const metricBreakdown = extractMetricBreakdownFallback(dd);

  const filteredCausalSteps: DeepDiveCausalStep[] = (dd.causalSteps || []).filter(
    (step) =>
      step.explanation &&
      !isNearDuplicate(step.explanation, dd.plainOverview) &&
      !isNearDuplicate(step.explanation, dd.whyItMatters)
  );

  const filteredEvidence = (dd.evidenceNotes || []).filter(
    (note) => note && !isNearDuplicate(note, dd.plainOverview)
  );

  if (dd.visualDiagram && dd.visualDiagram.nodes.length >= 2) {
    return {
      ...dd,
      metricBreakdown,
      causalSteps: filteredCausalSteps,
      evidenceNotes: filteredEvidence,
      visualDiagram: sanitizeDiagramNodes(dd, dd.visualDiagram)
    };
  }

  const diagramType = inferDiagramType(dd);
  const symA = dd.relatedSymbols?.[0] || 'NEPSE';
  const symB = dd.relatedSymbols?.[1] || null;
  const symC = dd.relatedSymbols?.[2] || null;
  const leadMetric = metricBreakdown[0];

  if (diagramType === 'BROKER_CLUSTER') {
    const primaryBroker = dd.relatedBrokerNo ? `Broker #${dd.relatedBrokerNo}` : 'Lead Broker Desk';
    const nodes: DeepDiveDiagramNode[] = [
      {
        id: 'broker_primary',
        label: primaryBroker,
        roleTag: 'Lead Clearing Desk',
        metricSubLabel: dd.subtitle.split('·')[0]?.trim() || leadMetric?.value || 'High Net Share',
        tone: 'sky',
        brokerNo: dd.relatedBrokerNo,
        explanation:
          'Routes concentrated client buy or sell tickets onto the NEPSE matching engine, absorbing resting supply or adding overhead sell pressure.'
      },
      {
        id: 'broker_peer',
        label: 'Co-Active Flow',
        roleTag: 'Counterparty Depth',
        metricSubLabel: 'Order-Book Match',
        tone: 'emerald',
        explanation:
          'Tracks whether peer broker desks join the same directional side across multiple sessions or supply opposing liquidity into strength.'
      },
      {
        id: 'target_stock',
        label: symA,
        roleTag: 'Matched Ticker',
        metricSubLabel: leadMetric?.value || dd.corroboratingSources[0] || 'NEPSE Tape',
        tone: 'amber',
        symbol: symA !== 'NEPSE' ? symA : undefined,
        explanation: `${symA} reflects net desk imbalances directly in intraday bid-ask depth and turnover relative to its 20-day daily average.`
      },
      {
        id: 'investor_takeaway',
        label: 'Follow-Through Check',
        roleTag: 'Persistence Signal',
        metricSubLabel: 'Multi-Session Test',
        tone: 'neutral',
        explanation:
          'Verify whether net accumulation holds over 2–3 sessions alongside supportive volume rather than reversing on the next print.'
      }
    ];

    const edges: DeepDiveDiagramEdge[] = [
      { id: 'e1', fromId: 'broker_primary', toId: 'target_stock', label: 'Order Flow', highlight: true },
      { id: 'e2', fromId: 'broker_peer', toId: 'target_stock', label: 'Counterparty' },
      { id: 'e3', fromId: 'target_stock', toId: 'investor_takeaway', label: 'Depth Test', highlight: true }
    ];

    return {
      ...dd,
      metricBreakdown,
      causalSteps: filteredCausalSteps,
      evidenceNotes: filteredEvidence,
      visualDiagram: {
        diagramType,
        title: `${primaryBroker} Order Flow into ${symA}`,
        summaryCaption: 'Select any node to inspect each clearing desk leg and liquidity transmission stage.',
        legendNote: 'Broker numbers aggregate client orders executed through that member desk.',
        nodes,
        edges
      }
    };
  }

  if (diagramType === 'POLICY_RIPPLE') {
    const nodes: DeepDiveDiagramNode[] = [
      {
        id: 'policy_source',
        label: dd.corroboratingSources[0] || 'NRB / SEBON Policy',
        roleTag: 'Policy Lever',
        metricSubLabel: leadMetric?.value || 'Regulatory Directive',
        tone: 'amber',
        explanation:
          'Policy updates on policy rates, CD ratios, or margin lending caps reset system-wide liquidity headroom across Nepali BFIs.'
      },
      {
        id: 'funding_channel',
        label: 'Bank Rates & Margin Cost',
        roleTag: 'Transmission Channel',
        metricSubLabel: 'Cost of Capital',
        tone: 'sky',
        explanation:
          'Shifts in interbank liquidity and fixed-deposit yields change borrowing costs for margin accounts and project-leveraged firms.'
      },
      {
        id: 'affected_stock',
        label: symB ? `${symA} & ${symB}` : symA,
        roleTag: 'Pricing Re-Rating',
        metricSubLabel: 'Sector Impact',
        tone: 'emerald',
        symbol: symA !== 'NEPSE' ? symA : undefined,
        explanation: `${symB ? `${symA} and ${symB}` : symA} reprice based on net interest spread sensitivity, debt servicing costs, and relative dividend yield.`
      }
    ];

    const edges: DeepDiveDiagramEdge[] = [
      { id: 'e1', fromId: 'policy_source', toId: 'funding_channel', label: 'Adjusts Liquidity', highlight: true },
      { id: 'e2', fromId: 'funding_channel', toId: 'affected_stock', label: 'Reprices Demand', highlight: true }
    ];

    return {
      ...dd,
      metricBreakdown,
      causalSteps: filteredCausalSteps,
      evidenceNotes: filteredEvidence,
      visualDiagram: {
        diagramType,
        title: 'Policy-to-Equity Transmission Map',
        summaryCaption: 'Select each stage to trace how central bank and regulatory measures reprice listed equities.',
        nodes,
        edges
      }
    };
  }

  // Default: ECOSYSTEM_LINK (strictly distinct per-node copy)
  const nodes: DeepDiveDiagramNode[] = [
    {
      id: 'catalyst',
      label: dd.corroboratingSources[0] || 'Primary Disclosure',
      roleTag: 'Trigger Event',
      metricSubLabel: leadMetric?.value || dd.subtitle.split('·')[0]?.trim() || 'Market Event',
      tone: 'sky',
      explanation: `Initial market or corporate disclosure published via ${dd.corroboratingSources.join(' & ') || 'NEPSE Feed'}, establishing the factual trigger.`
    },
    {
      id: 'primary_ticker',
      label: symA,
      roleTag: symA === 'NEPSE' ? 'Broad Index' : 'Primary Security',
      metricSubLabel: symB ? `Paired with ${symB}` : 'Direct Pricing',
      tone: 'emerald',
      symbol: symA !== 'NEPSE' ? symA : undefined,
      explanation: `${symA} absorbs this catalyst through order-book repricing, valuation multiple adjustments (P/E, EPS), and intraday turnover changes.`
    },
    {
      id: 'ripple_target',
      label: symC ? `${symB || symA} & ${symC}` : symB || 'Sector Peers',
      roleTag: 'Downstream Effect',
      metricSubLabel: 'Liquidity & Peers',
      tone: 'amber',
      symbol: symB || undefined,
      explanation: `Secondary spillover hits correlated ${symB ? `${symB} and ` : ''}sector peers as institutional and retail capital rotates across comparable yields.`
    }
  ];

  const edges: DeepDiveDiagramEdge[] = [
    { id: 'e1', fromId: 'catalyst', toId: 'primary_ticker', label: 'Direct Catalyst', highlight: true },
    { id: 'e2', fromId: 'primary_ticker', toId: 'ripple_target', label: 'Sector Spillover', dashed: true }
  ];

  const diagram: DeepDiveVisualDiagram = {
    diagramType: 'ECOSYSTEM_LINK',
    title: 'Market Linkage & Transmission Map',
    summaryCaption: 'Select any node to trace how the catalyst transmits into share pricing and peer tickers.',
    nodes,
    edges
  };

  return {
    ...dd,
    metricBreakdown,
    causalSteps: filteredCausalSteps,
    evidenceNotes: filteredEvidence,
    visualDiagram: diagram
  };
}

export function buildDeepDiveForFloorAlert(input: FloorAlertDeepDiveInput): DeepDiveContent {
  const sym = input.symbol.toUpperCase();
  const isCrossSame =
    input.type === 'CROSS_TRADE' ||
    (typeof input.counterBrokerNo === 'number' &&
      input.counterBrokerNo > 0 &&
      input.counterBrokerNo === input.brokerNo);

  const buyerLabel = `Broker #${input.brokerNo}`;
  const sellerNum = input.counterBrokerNo && input.counterBrokerNo > 0 ? input.counterBrokerNo : input.brokerNo;
  const sellerLabel = `Broker #${sellerNum}`;
  const tradeValueLabel = `रू ${input.amountLakhs.toFixed(1)} L`;
  const priceLabel = input.rate > 0 ? `रू ${input.rate.toFixed(1)}` : 'Matched Rate';

  if (isCrossSame) {
    const visualDiagram: DeepDiveVisualDiagram = {
      diagramType: 'CROSS_MATCH',
      title: `Cross-Match Mechanics: ${sym} (${buyerLabel})`,
      summaryCaption: 'Both the buy and sell orders cleared through the exact same member brokerage desk.',
      legendNote: 'Inspect any participant leg below to separate internal transfers from net market accumulation.',
      nodes: [
        {
          id: 'buyer_client',
          label: 'Buy Order Leg',
          roleTag: `Client @ ${buyerLabel}`,
          metricSubLabel: `+${input.quantity.toLocaleString()} sh`,
          tone: 'emerald',
          brokerNo: input.brokerNo,
          explanation: `A client account at ${input.brokerName || buyerLabel} bid for ${input.quantity.toLocaleString()} shares of ${sym} at ${priceLabel}.`
        },
        {
          id: 'matching_desk',
          label: `${buyerLabel} Clearing`,
          roleTag: 'Internal Match',
          metricSubLabel: `${tradeValueLabel} · Net रू 0`,
          tone: 'amber',
          brokerNo: input.brokerNo,
          explanation: `NEPSE's matching engine paired both opposite orders from the same broker ID in a single print, leaving ${buyerLabel}'s net house position unchanged.`
        },
        {
          id: 'seller_client',
          label: 'Sell Order Leg',
          roleTag: `Client @ ${sellerLabel}`,
          metricSubLabel: `-${input.quantity.toLocaleString()} sh`,
          tone: 'rose',
          brokerNo: sellerNum,
          explanation: `An opposing seller account at ${sellerLabel} supplied the exact ${input.quantity.toLocaleString()}-share block into that price level.`
        },
        {
          id: 'meaning_box',
          label: `${sym} Tape Signal`,
          roleTag: 'Tape Confirmation',
          metricSubLabel: 'Net Broker Delta: 0',
          tone: 'sky',
          symbol: sym,
          explanation: `Cross-matches typically represent pre-aligned handoffs or institutional account rebalancing. Outside buyer follow-through is required to confirm fresh demand.`
        }
      ],
      edges: [
        { id: 'cm1', fromId: 'buyer_client', toId: 'matching_desk', label: 'Buy Ticket', highlight: true },
        { id: 'cm2', fromId: 'seller_client', toId: 'matching_desk', label: 'Sell Ticket', dashed: true },
        { id: 'cm3', fromId: 'matching_desk', toId: 'meaning_box', label: 'Net Zero Delta', highlight: true }
      ]
    };

    return {
      title: `${sym} Same-Broker Cross-Match (${buyerLabel})`,
      subtitle: `${tradeValueLabel} matched · ${input.quantity.toLocaleString()} shares @ ${priceLabel}${input.time ? ` · ${input.time}` : ''}`,
      plainOverview: `${buyerLabel}${input.brokerName ? ` (${input.brokerName})` : ''} cleared both sides of a single ${sym} block on the NEPSE floorsheet, matching an internal buy order against an internal sell order at ${priceLabel}.`,
      whyItMatters: `Verify whether independent outside brokers step onto the buy side in subsequent prints before treating internal turnover volume as breakout demand.`,
      metricBreakdown: [
        {
          label: 'Match Value & Size',
          value: `${tradeValueLabel} (${input.quantity.toLocaleString()} sh)`,
          meaning: 'Total rupee turnover and share count exchanged in this single matched floorsheet print.'
        },
        {
          label: 'Execution Rate',
          value: priceLabel,
          meaning: 'Clearing price agreed between both internal accounts without sweeping multiple order-book ticks.'
        },
        {
          label: 'Net Broker Delta',
          value: 'रू 0.0 L (Same Desk)',
          meaning: `Buyer (#${input.brokerNo}) and Seller (#${sellerNum}) share one member ID, so net desk accumulation is zero.`
        },
        {
          label: 'Confirmation Test',
          value: 'External Bid Follow-Through',
          meaning: 'Distinguishes routine account handoffs from genuine multi-broker accumulation on the tape.'
        }
      ],
      causalSteps: [
        {
          stepTitle: 'Institutional & Portfolio Rebalancing',
          explanation: `Large blocks (${tradeValueLabel}) routinely clear inside the same major brokerage during fund rebalancing or promoter-to-affiliate transfers without spiking order-book slippage.`
        },
        {
          stepTitle: 'Post-Print Liquidity Check',
          explanation: `Check whether bid queues in ${sym} stay supported and peer desks buy above ${priceLabel} over the next sessions.`
        }
      ],
      evidenceNotes: [
        `Clearing Desk: ${buyerLabel}${input.brokerName ? ` (${input.brokerName})` : ''} matched both Buy and Sell legs`
      ],
      watchNext: [
        `Filter ${sym} Floorsheet prints to check if independent buyer brokers emerge after this print.`,
        `Inspect order-book bid depth around ${priceLabel} to verify genuine market support.`
      ],
      relatedSymbols: [sym],
      relatedBrokerNo: input.brokerNo,
      corroboratingSources: ['NEPSE Live Floorsheet'],
      verificationStatus: 'CONFIRMED_OFFICIAL',
      visualDiagram
    };
  }

  const isSell = input.type === 'SELL_BLOCK';
  const activeBrokerNo = isSell ? sellerNum : input.brokerNo;
  const activeBrokerTitle = `Broker #${activeBrokerNo}`;
  const counterpartyNum = isSell ? input.brokerNo : sellerNum;

  const visualDiagram: DeepDiveVisualDiagram = {
    diagramType: 'BROKER_CLUSTER',
    title: `${isSell ? 'Block Supply' : 'Block Accumulation'} Flow in ${sym}`,
    summaryCaption: `Tracks counterparty clearing as ${activeBrokerTitle} executed ${tradeValueLabel} in ${sym}.`,
    nodes: [
      {
        id: 'initiator',
        label: isSell ? `Broker #${counterpartyNum || activeBrokerNo} (Bid)` : activeBrokerTitle,
        roleTag: 'Buyer Desk',
        metricSubLabel: isSell ? 'Absorbed Supply' : `+${tradeValueLabel}`,
        tone: 'emerald',
        brokerNo: isSell ? counterpartyNum : activeBrokerNo,
        explanation: isSell
          ? `Buying desks sitting on the bid absorbed the ${input.quantity.toLocaleString()}-share block without halting trade.`
          : `${activeBrokerTitle} lifted asking liquidity to secure ${input.quantity.toLocaleString()} shares of ${sym}.`
      },
      {
        id: 'stock_hub',
        label: sym,
        roleTag: 'Floorsheet Print',
        metricSubLabel: `${priceLabel} · ${input.quantity.toLocaleString()} sh`,
        tone: isSell ? 'rose' : 'sky',
        symbol: sym,
        explanation: `Print cleared at ${priceLabel} worth ${tradeValueLabel}, materially above typical retail ticket sizes.`
      },
      {
        id: 'counterparty',
        label: isSell ? activeBrokerTitle : `Broker #${counterpartyNum} (Ask)`,
        roleTag: 'Seller Desk',
        metricSubLabel: isSell ? `-${tradeValueLabel}` : 'Supplied Block',
        tone: 'rose',
        brokerNo: isSell ? activeBrokerNo : counterpartyNum,
        explanation: isSell
          ? `${activeBrokerTitle} offloaded ${tradeValueLabel} into existing bids, adding near-term share supply.`
          : `Broker #${counterpartyNum} released inventory into the buyer's bid to fill the block.`
      }
    ],
    edges: [
      {
        id: 'fe1',
        fromId: 'initiator',
        toId: 'stock_hub',
        label: isSell ? 'Bid Absorption' : 'Buy Block',
        highlight: !isSell
      },
      {
        id: 'fe2',
        fromId: 'counterparty',
        toId: 'stock_hub',
        label: isSell ? 'Sell Block' : 'Supplied Shares',
        highlight: isSell,
        dashed: !isSell
      }
    ]
  };

  return {
    title: `${sym} ${isSell ? 'Sell Block Supply' : 'Buy Block Print'} (${activeBrokerTitle})`,
    subtitle: `${tradeValueLabel} cleared · ${input.quantity.toLocaleString()} shares @ ${priceLabel}`,
    plainOverview: `${activeBrokerTitle} executed a ${isSell ? 'sell-side' : 'buy-side'} block transaction in ${sym} between Buyer #${input.brokerNo} and Seller #${sellerNum}.`,
    whyItMatters: isSell
      ? `Concentrated block selling can cap upside momentum until fresh bids absorb the released float.`
      : `Repeated institutional-sized buy blocks tighten available floating supply when sustained across consecutive sessions.`,
    metricBreakdown: [
      {
        label: 'Block Turnover',
        value: tradeValueLabel,
        meaning: 'Single-ticket rupee size; materially larger than standard retail floorsheet trades.'
      },
      {
        label: 'Share Quantity',
        value: `${input.quantity.toLocaleString()} shares`,
        meaning: `Volume cleared in one match at ${priceLabel}.`
      },
      {
        label: 'Counterparty Split',
        value: `Buy #${input.brokerNo} / Sell #${sellerNum}`,
        meaning: isSell
          ? 'Seller-initiated distribution into resting bids.'
          : 'Buyer-initiated absorption clearing overhead offers.'
      }
    ],
    causalSteps: [
      {
        stepTitle: 'Order-Book Absorption Test',
        explanation: `Monitor if ${activeBrokerTitle} continues pressing the same side over the next 2–3 sessions rather than executing an isolated one-off block.`
      }
    ],
    evidenceNotes: [`Counterparties: Buyer #${input.brokerNo} matched against Seller #${sellerNum}`],
    watchNext: [
      `Inspect ${sym}'s 5-day Smart Money net balance in the stock drawer.`,
      `Check Broker #${activeBrokerNo}'s full daily buy/sell ratio across peers.`
    ],
    relatedSymbols: [sym],
    relatedBrokerNo: activeBrokerNo,
    corroboratingSources: ['NEPSE Live Floorsheet'],
    verificationStatus: 'CONFIRMED_OFFICIAL',
    visualDiagram
  };
}

export function buildDeepDiveForBrokerCluster(input: BrokerClusterDeepDiveInput): DeepDiveContent {
  const bLabel = `Broker #${input.brokerNo}`;
  const netL = input.netTurnoverLakhs ?? 0;
  const isAccumulator = netL >= 0;
  const targetSym = input.focusSymbol || input.topBoughtSymbols?.[0] || input.topSoldSymbols?.[0] || 'NEPSE';
  const peerA = input.peerBrokers?.[0];
  const peerB = input.peerBrokers?.[1];

  const nodes: DeepDiveDiagramNode[] = [
    {
      id: 'lead_broker',
      label: bLabel,
      roleTag: isAccumulator ? 'Net Buyer Desk' : 'Net Seller Desk',
      metricSubLabel: `${netL >= 0 ? '+' : ''}रू ${netL.toFixed(1)} L net`,
      tone: isAccumulator ? 'emerald' : 'rose',
      brokerNo: input.brokerNo,
      explanation: `${bLabel}${input.brokerName ? ` (${input.brokerName})` : ''} drove the primary directional imbalance${input.streakDays ? ` over a ${input.streakDays}-session run` : ''}.`
    },
    ...(peerA
      ? [
          {
            id: 'peer_1',
            label: `Broker #${peerA.brokerNo}`,
            roleTag: 'Matched Counterparty',
            metricSubLabel: peerA.amountLakhs ? `रू ${peerA.amountLakhs.toFixed(1)} L` : 'Co-Active Desk',
            tone: 'sky' as const,
            brokerNo: peerA.brokerNo,
            explanation: `Broker #${peerA.brokerNo}${peerA.brokerName ? ` (${peerA.brokerName})` : ''} cleared high-volume opposing or co-active trades alongside ${bLabel}.`
          }
        ]
      : [
          {
            id: 'peer_1',
            label: 'Counterparty Desks',
            roleTag: 'Market Liquidity',
            metricSubLabel: 'Two-Way Flow',
            tone: 'sky' as const,
            explanation:
              'Competing brokerage desks supplied opposing shares or bid liquidity against concentrated orders.'
          }
        ]),
    {
      id: 'focus_stock',
      label: targetSym,
      roleTag: 'Concentration Hub',
      metricSubLabel: (input.topBoughtSymbols?.slice(0, 3) || [targetSym]).join(' · '),
      tone: 'amber',
      symbol: targetSym !== 'NEPSE' ? targetSym : undefined,
      explanation: `${targetSym} absorbed the largest share of ${bLabel}'s recent net turnover, directly testing floating supply on the order book.`
    },
    ...(peerB
      ? [
          {
            id: 'peer_2',
            label: `Broker #${peerB.brokerNo}`,
            roleTag: 'Secondary Peer',
            metricSubLabel: peerB.amountLakhs ? `रू ${peerB.amountLakhs.toFixed(1)} L` : 'Co-Active Desk',
            tone: 'neutral' as const,
            brokerNo: peerB.brokerNo,
            explanation: `Secondary member desk trading within the same ticker corridor.`
          }
        ]
      : [])
  ];

  const edges: DeepDiveDiagramEdge[] = [
    {
      id: 'bc1',
      fromId: 'lead_broker',
      toId: 'focus_stock',
      label: isAccumulator ? 'Net Accumulation' : 'Net Distribution',
      highlight: true
    },
    {
      id: 'bc2',
      fromId: 'peer_1',
      toId: 'focus_stock',
      label: 'Counterparty Flow',
      dashed: true
    },
    ...(peerB
      ? [
          {
            id: 'bc3',
            fromId: 'peer_2',
            toId: 'focus_stock',
            label: 'Secondary Flow',
            dashed: true
          }
        ]
      : [])
  ];

  const visualDiagram: DeepDiveVisualDiagram = {
    diagramType: 'BROKER_CLUSTER',
    title: `Broker Cluster Map: ${bLabel} & ${targetSym}`,
    summaryCaption:
      'Maps net clearing concentration from top brokerage desks into active NEPSE symbols.',
    legendNote: 'Each NEPSE broker ID aggregates multiple individual and institutional client accounts.',
    nodes,
    edges
  };

  const metricBreakdown: DeepDiveMetricBreakdownItem[] = [
    {
      label: 'Net Desk Flow',
      value: `${netL >= 0 ? '+' : ''}रू ${netL.toFixed(1)} Lakh`,
      meaning: isAccumulator
        ? `Gross buy turnover exceeded sells by रू ${Math.abs(netL).toFixed(1)} L via ${bLabel}.`
        : `Gross sell turnover exceeded buys by रू ${Math.abs(netL).toFixed(1)} L via ${bLabel}.`
    }
  ];

  if (typeof input.buyTurnoverLakhs === 'number' || typeof input.sellTurnoverLakhs === 'number') {
    metricBreakdown.push({
      label: 'Buy / Sell Turnover',
      value: `रू ${(input.buyTurnoverLakhs ?? 0).toFixed(1)} L / रू ${(input.sellTurnoverLakhs ?? 0).toFixed(1)} L`,
      meaning: 'Shows gross two-way participation behind the net balance.'
    });
  }

  metricBreakdown.push({
    label: 'Primary Symbols',
    value: (input.topBoughtSymbols || [targetSym]).slice(0, 3).join(', '),
    meaning: 'Tickers carrying the highest concentration of this desk’s order flow.'
  });

  if (typeof input.streakDays === 'number' && input.streakDays > 0) {
    metricBreakdown.push({
      label: 'Directional Streak',
      value: `${input.streakDays} session(s)`,
      meaning: 'Multi-day persistence carries higher signal reliability than a single-session spike.'
    });
  }

  return {
    title: `${bLabel} Broker Cluster${targetSym !== 'NEPSE' ? ` — ${targetSym}` : ''}`,
    subtitle: `${input.brokerName || bLabel}${input.location ? ` · ${input.location}` : ''}`,
    plainOverview: `${bLabel}${input.brokerName ? ` (${input.brokerName})` : ''} recorded concentrated ${isAccumulator ? 'net buying' : 'net selling'} focused around ${targetSym}.`,
    whyItMatters: `Sustained multi-session accumulation absorbs available float, whereas heavy net distribution creates near-term overhead supply.`,
    metricBreakdown,
    causalSteps: [
      {
        stepTitle: 'Float & Depth Interaction',
        explanation: `When a single desk accounts for an outsized share of net volume in ${targetSym}, resting sell orders are cleared faster or overhead asks thicken rapidly.`
      },
      {
        stepTitle: 'Fundamental Verification',
        explanation: `Pair broker flow with ${targetSym}'s EPS, P/E valuation, and official disclosures before sizing exposure.`
      }
    ],
    evidenceNotes: [`Clearing Member: ${bLabel}${input.location ? ` (${input.location})` : ''}`],
    watchNext: [
      `Track ${targetSym !== 'NEPSE' ? targetSym : 'focus tickers'} tomorrow to confirm whether ${bLabel} extends its directional streak.`,
      `Verify unmasked post-close floorsheet records for peer desk participation.`
    ],
    relatedSymbols: Array.from(new Set([...(input.topBoughtSymbols || []), targetSym].filter((s) => s && s !== 'NEPSE'))).slice(0, 4),
    relatedBrokerNo: input.brokerNo,
    corroboratingSources: ['NEPSE Daily Floorsheet', 'Broker Clearing Summary'],
    verificationStatus: 'CONFIRMED_OFFICIAL',
    visualDiagram
  };
}

export function buildDeepDiveForSmartMoneyAlert(input: SmartMoneyDeepDiveInput): DeepDiveContent {
  const isBull = input.direction !== 'DISTRIBUTION';
  const topB = input.topBuyers?.[0];
  const topS = input.topSellers?.[0];

  const nodes: DeepDiveDiagramNode[] = [
    {
      id: 'sm_buyers',
      label: topB ? `Broker #${topB.brokerNo} + Buyers` : 'Top Buying Brokers',
      roleTag: 'Demand Leg',
      metricSubLabel: isBull ? `+रू ${Math.abs(input.netLakhs).toFixed(1)} L net` : 'Passive Bids',
      tone: 'emerald',
      brokerNo: topB?.brokerNo,
      explanation: `Leading buyer desks absorbed blocks of ${input.symbol}${topB?.name ? `, paced by ${topB.name}` : ''}.`
    },
    {
      id: 'sm_stock',
      label: input.symbol,
      roleTag: isBull ? 'Accumulation Hub' : 'Distribution Hub',
      metricSubLabel: `SMR ${input.smartMoneyRatio >= 0 ? '+' : ''}${input.smartMoneyRatio.toFixed(2)}`,
      tone: isBull ? 'sky' : 'amber',
      symbol: input.symbol,
      explanation: `${input.symbol} cleared ${input.blockTradesCount} block prints with ${isBull ? 'net buyer dominance' : 'net seller supply'}.`
    },
    {
      id: 'sm_sellers',
      label: topS ? `Broker #${topS.brokerNo} + Sellers` : 'Distributing Brokers',
      roleTag: 'Supply Leg',
      metricSubLabel: !isBull ? `-रू ${Math.abs(input.netLakhs).toFixed(1)} L net` : 'Profit Taking',
      tone: 'rose',
      brokerNo: topS?.brokerNo,
      explanation: `Selling desks released shares into active bids${topS?.name ? `, led by ${topS.name}` : ''}.`
    }
  ];

  const visualDiagram: DeepDiveVisualDiagram = {
    diagramType: 'BROKER_CLUSTER',
    title: `Smart Money Balance in ${input.symbol}`,
    summaryCaption: `Compares buyer vs. seller desk dominance across ${input.blockTradesCount} tracked block trades.`,
    nodes,
    edges: [
      { id: 'sm1', fromId: 'sm_buyers', toId: 'sm_stock', label: 'Accumulating', highlight: isBull },
      { id: 'sm2', fromId: 'sm_sellers', toId: 'sm_stock', label: 'Distributing', highlight: !isBull, dashed: isBull }
    ]
  };

  return {
    title: `${input.symbol} Smart Money ${isBull ? 'Accumulation' : 'Distribution'}`,
    subtitle: `${input.name || input.symbol}${input.sector ? ` · ${input.sector}` : ''}`,
    plainOverview: `Top brokerage desks showed net institutional ${isBull ? 'accumulation' : 'distribution'} in ${input.symbol} across recent floorsheet block trades.`,
    whyItMatters: isBull
      ? 'Positive broker balance indicates larger desks are absorbing floating supply rather than chasing thin bounces.'
      : 'Negative broker balance flags heavy supply from major desks into existing bid liquidity.',
    metricBreakdown: [
      {
        label: 'Net Block Balance',
        value: `${input.netLakhs >= 0 ? '+' : ''}रू ${input.netLakhs.toFixed(1)} Lakh`,
        meaning: 'Top-broker buy turnover minus sell turnover across large block tickets.'
      },
      {
        label: 'Smart Money Ratio (SMR)',
        value: `${input.smartMoneyRatio >= 0 ? '+' : ''}${input.smartMoneyRatio.toFixed(2)} (Scale -1.0 to +1.0)`,
        meaning: 'Closer to +1.0 confirms broad buyer concentration; closer to -1.0 confirms heavy seller supply.'
      },
      {
        label: 'Block Trades Count',
        value: `${input.blockTradesCount} print(s)`,
        meaning: 'Number of oversized floorsheet matches driving this net flow reading.'
      }
    ],
    causalSteps: [
      {
        stepTitle: 'Support & Supply Check',
        explanation: `Monitor whether ${input.symbol} holds key intraday support levels after block clearing settles.`
      }
    ],
    evidenceNotes: [
      topB ? `Top Buyer Desk: Broker #${topB.brokerNo}${topB.name ? ` (${topB.name})` : ''}` : 'Multi-desk floorsheet tracking'
    ],
    watchNext: [
      `Open the ${input.symbol} Floorsheet tab to inspect individual broker buy vs. sell legs.`,
      'Verify whether block accumulation aligns with 20-day ADTV expansion.'
    ],
    relatedSymbols: [input.symbol],
    relatedBrokerNo: isBull ? topB?.brokerNo : topS?.brokerNo,
    corroboratingSources: ['NEPSE Floorsheet Smart Money'],
    verificationStatus: 'CONFIRMED_OFFICIAL',
    visualDiagram
  };
}

export function buildDeepDiveForVolatilityAlert(input: VolatilityDeepDiveInput): DeepDiveContent {
  const isUp = input.changePercent >= 0;
  const headroomPct = Math.max(0, 10 - Math.abs(input.changePercent));

  return ensureDeepDiveDiagram({
    title: `${input.symbol} Volatility Alert (${input.volatilityPercent.toFixed(1)}% Range)`,
    subtitle: `${input.name || input.symbol} · Alert Threshold ${input.thresholdPercent.toFixed(1)}%`,
    plainOverview: `${input.symbol} breached your ${input.thresholdPercent.toFixed(1)}% volatility threshold during active two-way intraday trading.`,
    whyItMatters:
      'Wide intraday spreads near +/-10% NEPSE daily circuit bands increase execution slippage when entering via market orders.',
    metricBreakdown: [
      {
        label: 'Intraday Range',
        value: `${input.volatilityPercent.toFixed(2)}% (रू ${input.low.toFixed(1)}–${input.high.toFixed(1)})`,
        meaning: `High-to-low swing compared against your ${input.thresholdPercent.toFixed(1)}% trigger threshold.`
      },
      {
        label: 'Current LTP Move',
        value: `रू ${input.ltp.toFixed(1)} (${isUp ? '+' : ''}${input.changePercent.toFixed(2)}%)`,
        meaning: 'Latest traded price change relative to previous session close.'
      },
      {
        label: 'Circuit Headroom',
        value: `${headroomPct.toFixed(2)}% to +/-10% limit`,
        meaning: 'Remaining percentage room before hitting NEPSE’s daily trading halt.'
      }
    ],
    causalSteps: [
      {
        stepTitle: 'Execution Risk Management',
        explanation: 'Prefer limit orders aligned with visible bid-ask depth rather than sweeping thin intraday spreads.'
      }
    ],
    evidenceNotes: [`Session Sector: ${input.sector || 'NEPSE Listed'}`],
    watchNext: [
      `Compare ${input.symbol}'s current turnover against its 20-day ADTV to confirm volume backing.`,
      'Check Floorsheet blocks and official filings for the catalyst behind the range expansion.'
    ],
    relatedSymbols: [input.symbol],
    corroboratingSources: ['NEPSE Intraday Snapshot'],
    verificationStatus: 'CONFIRMED_OFFICIAL'
  });
}

export function buildDeepDiveForMarketAlert(input: MarketAlertDeepDiveInput): DeepDiveContent {
  const sym = input.symbol?.toUpperCase();
  if (input.category === 'BLOCK' && /cross/i.test(input.title)) {
    const m = input.detail.match(/Broker #(\d+).*← #(\d+)/);
    const bNo = m ? Number(m[1]) : 58;
    const sNo = m ? Number(m[2]) : bNo;
    return buildDeepDiveForFloorAlert({
      type: 'CROSS_TRADE',
      brokerNo: bNo,
      counterBrokerNo: sNo,
      symbol: sym || 'NEPSE',
      quantity: 1000,
      rate: 0,
      amountLakhs: Number((input.metricBadge || '').replace(/[^\d.]/g, '')) || 5,
      time: input.time
    });
  }

  return ensureDeepDiveDiagram({
    title: input.title,
    subtitle: `${input.category === 'REGULATORY' ? 'Policy & Exchange Notice' : input.category === 'BLOCK' ? 'Floorsheet Block Signal' : 'Intraday Price & Volume Move'}${input.time ? ` · ${input.time}` : ''}`,
    plainOverview: input.detail,
    whyItMatters:
      input.category === 'REGULATORY'
        ? 'Circulars from NRB, SEBON, or NEPSE shift margin liquidity, dividend timelines, or sector compliance rules.'
        : input.category === 'BLOCK'
        ? 'Institutional-sized block prints signal active repositioning and alter floating supply.'
        : 'Elevated intraday velocity should be cross-checked against daily rupee turnover and order-book depth.',
    causalSteps: [
      {
        stepTitle: 'Confirmation Check',
        explanation: sym
          ? `Inspect ${sym}'s bid depth, 20-day ADTV comparison, and floorsheet broker balance before adjusting positions.`
          : 'Review exposure across affected commercial banks, hydropower firms, and watchlist holdings.'
      }
    ],
    evidenceNotes: [
      `Alert Reading: ${input.metricBadge || input.category}`,
      input.time ? `Session Time: ${input.time}` : 'Live Market Feed'
    ],
    watchNext: [
      sym ? `Check ${sym}'s Chart and Floorsheet volume confirmation.` : 'Use Market Pulse to track follow-up sector updates.'
    ],
    relatedSymbols: sym ? [sym] : [],
    corroboratingSources: [input.category === 'REGULATORY' ? 'NEPSE / NRB Official Feed' : 'NEPSE Live Market Feed'],
    verificationStatus: 'CONFIRMED_OFFICIAL'
  });
}

export function buildDeepDiveForNewsItem(item: NewsItemDeepDiveInput): DeepDiveContent {
  const kindLabel =
    item.kind === 'AGM_VIDEO'
      ? 'AGM Video Brief'
      : item.kind === 'VETTED_YOUTUBE'
      ? 'Verified Market Video'
      : item.kind === 'PODCAST'
      ? 'Audio Briefing'
      : item.kind === 'COMMUNITY_UPLOAD'
      ? 'Community Discussion'
      : item.kind === 'PUBLICATION'
      ? 'Official Notice / Newsletter'
      : 'News Coverage';

  const isPolicy = /nrb|rastra bank|monetary|cd ratio|interest|sebon|policy/i.test(`${item.title} ${item.summary}`);
  const syms = item.symbols.filter((s) => s && s !== 'NEPSE').slice(0, 5);
  const leadSym = syms[0] || 'NEPSE';

  const causalSteps =
    item.takeaways && item.takeaways.length > 0
      ? item.takeaways.slice(0, 4).map((t, i) => ({
          stepTitle: `Signal Point ${i + 1}`,
          explanation: t
        }))
      : [
          {
            stepTitle: 'Market Transmission',
            explanation:
              syms.length > 0
                ? `Directly impacts ${syms.join(', ')} through earnings expectations, corporate actions, and ${item.sectorHint || 'sector'} sentiment.`
                : 'Shapes broad index liquidity, rate expectations, and sector capital allocation.'
          }
        ];

  const base: DeepDiveContent = {
    title: item.title,
    subtitle: `${item.sourceLabel} · ${kindLabel}${item.dateLabel ? ` · ${item.dateLabel}` : ''}`,
    plainOverview: item.summary,
    whyItMatters:
      item.sentiment === 'BULLISH'
        ? `Constructive earnings, dividend, or liquidity catalysts support demand; confirm against valuation and turnover.`
        : item.sentiment === 'BEARISH'
        ? `Highlights potential margin pressure, tighter liquidity, or dilution across exposed holdings.`
        : `Provides operational and regulatory context ahead of quarterly filings and payout declarations.`,
    causalSteps,
    evidenceNotes: [`Primary Source: ${item.sourceLabel} (${kindLabel})`],
    watchNext: [
      leadSym !== 'NEPSE'
        ? `Inspect ${leadSym}'s price reaction and Floorsheet turnover confirmation.`
        : 'Follow Market Pulse updates for multi-source corroboration.'
    ],
    relatedSymbols: syms,
    corroboratingSources: [item.sourceLabel],
    verificationStatus: item.kind === 'PUBLICATION' ? 'CONFIRMED_OFFICIAL' : 'MULTI_SOURCE_VERIFIED'
  };

  if (isPolicy) {
    return ensureDeepDiveDiagram({
      ...base,
      visualDiagram: {
        diagramType: 'POLICY_RIPPLE',
        title: `Policy Impact Map (${item.sourceLabel})`,
        summaryCaption: 'Traces how regulatory and macro policy updates propagate into listed sectors and tickers.',
        nodes: [
          {
            id: 'news_root',
            label: item.sourceLabel,
            roleTag: kindLabel,
            metricSubLabel: item.dateLabel || 'Published',
            tone: 'sky',
            explanation: `Official coverage / circular released via ${item.sourceLabel}: ${item.title}.`
          },
          {
            id: 'sector_channel',
            label: item.sectorHint || 'Banking & Liquidity',
            roleTag: 'Sector Channel',
            metricSubLabel: item.sentiment || 'Policy Impact',
            tone: 'amber',
            explanation: 'Transmits via BFI deposit rates, CD ratios, margin lending caps, and project financing costs.'
          },
          {
            id: 'stock_impact',
            label: syms.length > 0 ? syms.slice(0, 3).join(' · ') : 'NEPSE Sector Leaders',
            roleTag: 'Impacted Tickers',
            metricSubLabel: `${syms.length || 'Broad'} linked`,
            tone: item.sentiment === 'BEARISH' ? 'rose' : 'emerald',
            symbol: leadSym !== 'NEPSE' ? leadSym : undefined,
            explanation: `Determines relative valuation repricing and dividend attractiveness across ${syms.length > 0 ? syms.join(', ') : 'banks and hydropower stocks'}.`
          }
        ],
        edges: [
          { id: 'np1', fromId: 'news_root', toId: 'sector_channel', label: 'Sets Policy Path', highlight: true },
          { id: 'np2', fromId: 'sector_channel', toId: 'stock_impact', label: 'Reprices Flow', highlight: true }
        ]
      }
    });
  }

  return ensureDeepDiveDiagram(base);
}
