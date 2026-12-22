import React, { useMemo, useState } from 'react';
import {
  Network,
  Send,
  Sparkles,
  RefreshCw,
  ArrowUpRight,
  BookOpen,
  Compass,
  CheckCircle2
} from 'lucide-react';
import type {
  ContagionGraphPayload,
  ContagionNode,
  DeepDiveContent,
  MarketGuideAnswerPayload,
  PlainConnectionItem
} from '../../types/intelligenceCore';

interface Props {
  graph: ContagionGraphPayload | null;
  connections: PlainConnectionItem[];
  isLoadingGraph: boolean;
  graphError: string | null;
  focusSymbol: string;
  onChangeFocusSymbol: (sym: string) => void;
  onReloadGraph: () => void;
  guideResult: MarketGuideAnswerPayload | null;
  isLoadingGuide: boolean;
  guideError: string | null;
  onAskGuide: (query: string) => void;
  onInspectTicker: (symbol: string) => void;
  onOpenBroker: (brokerNo: number) => void;
  onOpenDeepDive: (deepDive: DeepDiveContent) => void;
}

const STARTER_QUESTIONS = [
  'How would tighter NRB interest rates or bank liquidity affect the stocks in my portfolio?',
  'Do any of my stocks share directors, big broker flows, or tend to drop at the same time?',
  'Summarize today’s verified NEPSE updates and the biggest risks I should watch this week.'
];

const COLUMN_LABELS: Record<ContagionNode['nodeType'], string> = {
  PORTFOLIO: 'Portfolio',
  SECTOR: 'Sectors',
  STOCK: 'Stocks',
  PERSON: 'Leadership',
  BROKER: 'Brokers',
  MACRO: 'Interest Rates'
};

const NODE_COLORS: Record<ContagionNode['nodeType'], { fill: string; stroke: string; text: string }> = {
  PORTFOLIO: { fill: '#0c4a6e', stroke: '#38bdf8', text: '#e0f2fe' },
  SECTOR: { fill: '#1c1917', stroke: '#a8a29e', text: '#f5f5f4' },
  STOCK: { fill: '#064e3b', stroke: '#34d399', text: '#d1fae5' },
  PERSON: { fill: '#451a03', stroke: '#fbbf24', text: '#fef3c7' },
  BROKER: { fill: '#312e81', stroke: '#818cf8', text: '#e0e7ff' },
  MACRO: { fill: '#4c0519', stroke: '#fb7185', text: '#ffe4e6' }
};

function connectionKindLabel(kind: PlainConnectionItem['connectionKind']): string {
  switch (kind) {
    case 'SHARED_LEADERSHIP':
      return 'Shared Leadership';
    case 'MOVING_TOGETHER':
      return 'Moving Together';
    case 'BROKER_ACTIVITY':
      return 'Broker Overlap';
    case 'POLICY_SENSITIVITY':
      return 'Interest Rate Link';
    default:
      return 'Sector Link';
  }
}

export const ContagionBrainPanel: React.FC<Props> = ({
  graph,
  connections,
  isLoadingGraph,
  graphError,
  focusSymbol,
  onChangeFocusSymbol,
  onReloadGraph,
  guideResult,
  isLoadingGuide,
  guideError,
  onAskGuide,
  onInspectTicker,
  onOpenBroker,
  onOpenDeepDive
}) => {
  const [question, setQuestion] = useState(STARTER_QUESTIONS[0]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const layout = useMemo(() => {
    if (!graph || graph.nodes.length === 0) return null;

    const width = 820;
    const height = 430;
    const columns: ContagionNode['nodeType'][] = [
      'PORTFOLIO',
      'SECTOR',
      'STOCK',
      'PERSON',
      'BROKER',
      'MACRO'
    ];
    const xMap: Record<ContagionNode['nodeType'], number> = {
      PORTFOLIO: 75,
      SECTOR: 215,
      STOCK: 380,
      PERSON: 535,
      BROKER: 660,
      MACRO: 755
    };

    const grouped = new Map<ContagionNode['nodeType'], ContagionNode[]>();
    for (const c of columns) grouped.set(c, []);
    for (const node of graph.nodes) {
      const list = grouped.get(node.nodeType) || [];
      list.push(node);
      grouped.set(node.nodeType, list);
    }

    const posMap = new Map<string, { x: number; y: number; node: ContagionNode }>();
    for (const col of columns) {
      const nodes = grouped.get(col) || [];
      const count = nodes.length;
      if (count === 0) continue;
      const topPad = 48;
      const bottomPad = 32;
      const usableH = height - topPad - bottomPad;
      nodes.forEach((node, idx) => {
        const y = count === 1 ? topPad + usableH / 2 : topPad + (usableH * idx) / (count - 1);
        posMap.set(node.id, { x: xMap[col], y, node });
      });
    }

    return { width, height, posMap, columns, xMap };
  }, [graph]);

  const activeNode = useMemo(() => {
    if (!graph || !selectedNodeId) return null;
    return graph.nodes.find((n) => n.id === selectedNodeId) || null;
  }, [graph, selectedNodeId]);

  const handleNodeAction = (node: ContagionNode) => {
    setSelectedNodeId(node.id);
    if (node.nodeType === 'STOCK') {
      const sym = node.id.replace(/^STOCK[_:]/, '').trim();
      onChangeFocusSymbol(sym);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left 7 Cols: Stock Connections Map + Plain-English Cards */}
        <div className="xl:col-span-7 bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-sky-400" />
              <div>
                <h2 className="text-sm font-semibold text-white">
                  How Your Stocks Are Connected
                </h2>
                <p className="text-xs text-stone-400">
                  Visual map showing how your holdings connect through sectors, shared directors, active brokers, and NRB interest rates
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {focusSymbol && (
                <button
                  type="button"
                  onClick={() => onChangeFocusSymbol('')}
                  className="px-2 py-1 rounded bg-stone-800 hover:bg-stone-700 text-[11px] font-mono text-stone-200 cursor-pointer"
                >
                  Clear Focus ({focusSymbol})
                </button>
              )}
              <button
                type="button"
                onClick={onReloadGraph}
                disabled={isLoadingGraph}
                className="px-2.5 py-1 rounded bg-stone-800 hover:bg-stone-700 text-xs font-mono text-sky-300 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingGraph ? 'animate-spin' : ''}`} />
                <span>Refresh Map</span>
              </button>
            </div>
          </div>

          {graphError && (
            <div className="p-3 rounded bg-rose-500/10 border border-rose-500/30 text-xs font-mono text-rose-400">
              {graphError}
            </div>
          )}

          {layout ? (
            <div className="w-full overflow-x-auto bg-stone-950/75 border border-stone-800/80 rounded-md p-2">
              <svg
                viewBox={`0 0 ${layout.width} ${layout.height}`}
                className="w-full min-w-[640px] h-[360px] select-none"
              >
                {/* Layer Headers */}
                {(['PORTFOLIO', 'SECTOR', 'STOCK', 'PERSON', 'BROKER', 'MACRO'] as const).map((col) => (
                  <text
                    key={col}
                    x={layout.xMap[col]}
                    y={20}
                    textAnchor="middle"
                    fill="#a8a29e"
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {COLUMN_LABELS[col]}
                  </text>
                ))}

                {/* Edges */}
                {graph?.edges.map((edge, idx) => {
                  const s = layout.posMap.get(edge.source);
                  const t = layout.posMap.get(edge.target);
                  if (!s || !t) return null;
                  const isHighlighted =
                    !selectedNodeId || edge.source === selectedNodeId || edge.target === selectedNodeId;
                  const strokeColor =
                    edge.edgeType === 'CORRELATION'
                      ? '#fbbf24'
                      : edge.edgeType === 'DIRECTOR_INTERLOCK'
                      ? '#f59e0b'
                      : edge.edgeType === 'BROKER_SYNDICATE'
                      ? '#818cf8'
                      : edge.edgeType === 'MACRO_CHANNEL'
                      ? '#fb7185'
                      : '#38bdf8';
                  return (
                    <line
                      key={`${edge.source}-${edge.target}-${idx}`}
                      x1={s.x}
                      y1={s.y}
                      x2={t.x}
                      y2={t.y}
                      stroke={strokeColor}
                      strokeWidth={Math.max(1, edge.strength * 2.2)}
                      strokeOpacity={isHighlighted ? 0.7 : 0.14}
                      strokeDasharray={edge.edgeType === 'CORRELATION' ? '4 3' : undefined}
                    />
                  );
                })}

                {/* Nodes */}
                {Array.from(layout.posMap.values()).map(({ x, y, node }) => {
                  const style = NODE_COLORS[node.nodeType];
                  const selected = selectedNodeId === node.id;
                  const r = node.nodeType === 'PORTFOLIO' ? 19 : node.nodeType === 'STOCK' ? 15 : 12;
                  const shortLabel =
                    node.label.length > 16 ? `${node.label.slice(0, 15)}…` : node.label;
                  return (
                    <g
                      key={node.id}
                      onClick={() => handleNodeAction(node)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={x}
                        cy={y}
                        r={r}
                        fill={style.fill}
                        stroke={selected ? '#ffffff' : style.stroke}
                        strokeWidth={selected ? 2.5 : 1.5}
                      />
                      <text
                        x={x}
                        y={y + r + 12}
                        textAnchor="middle"
                        fill={style.text}
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {shortLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          ) : (
            <div className="p-8 text-center font-mono text-xs text-stone-400">
              {isLoadingGraph ? 'Mapping stock relationships...' : 'Select a portfolio above to see stock connections.'}
            </div>
          )}

          {/* Selected Node Inspector Strip */}
          {activeNode && (
            <div className="bg-stone-950/75 border border-stone-800 rounded-md p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-mono font-semibold text-white">
                  {COLUMN_LABELS[activeNode.nodeType]} · {activeNode.label}
                </div>
                <div className="text-[11px] text-stone-400">{activeNode.subtitle}</div>
              </div>
              {activeNode.nodeType === 'STOCK' && (
                <button
                  type="button"
                  onClick={() => onInspectTicker(activeNode.id.replace(/^STOCK[_:]/, ''))}
                  className="px-2.5 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 font-mono text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Inspect Stock</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
              {activeNode.nodeType === 'BROKER' && (
                <button
                  type="button"
                  onClick={() => {
                    const num = Number(activeNode.id.replace(/^BROKER[_:]/, ''));
                    if (Number.isFinite(num) && num > 0) onOpenBroker(num);
                  }}
                  className="px-2.5 py-1 rounded bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 font-mono text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>View Floorsheet</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Plain-English Connections & Hidden Overlap Cards */}
          <div className="space-y-2 pt-1">
            <div className="text-xs font-semibold text-stone-200 flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 text-sky-400" />
              <span>Why Your Stocks Move Together &amp; Hidden Links</span>
            </div>

            {connections.length > 0 ? (
              <div className="space-y-2">
                {connections.map((conn) => (
                  <div
                    key={conn.id}
                    className="bg-stone-950/60 border border-stone-800/80 rounded-md p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[11px] font-mono">
                          <span className="text-sky-300 font-semibold">
                            {connectionKindLabel(conn.connectionKind)}
                          </span>
                          <span className="text-stone-600">·</span>
                          <span
                            className={
                              conn.impactLevel === 'HIGH'
                                ? 'text-rose-400 font-semibold'
                                : conn.impactLevel === 'MODERATE'
                                ? 'text-amber-300'
                                : 'text-emerald-400'
                            }
                          >
                            {conn.impactLevel === 'HIGH'
                              ? 'High Attention'
                              : conn.impactLevel === 'MODERATE'
                              ? 'Worth Watching'
                              : 'Good to Know'}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-white">{conn.headline}</div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenDeepDive(conn.deepDive)}
                        className="px-2.5 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <BookOpen className="w-3 h-3" />
                        <span>Open Deep-Dive</span>
                      </button>
                    </div>

                    <p className="text-xs text-stone-300 leading-relaxed">{conn.plainSummary}</p>
                    <p className="text-[11px] text-stone-400 leading-relaxed">
                      <span className="text-emerald-300 font-semibold">What this means: </span>
                      {conn.whyItMatters}
                    </p>

                    {conn.relatedSymbols.length > 0 && (
                      <div className="flex items-center flex-wrap gap-1.5 pt-0.5 text-[11px] font-mono">
                        <span className="text-stone-500">Stocks involved:</span>
                        {conn.relatedSymbols.map((sym) => (
                          <button
                            key={sym}
                            type="button"
                            onClick={() => onInspectTicker(sym)}
                            className="px-1.5 py-0.5 rounded bg-stone-800 hover:bg-stone-700 text-sky-300 cursor-pointer"
                          >
                            {sym}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4 rounded bg-stone-950/50 border border-stone-800/80 text-xs text-stone-400">
                No major hidden overlaps detected across your current portfolio. Click any node in the map above to inspect a stock or broker.
              </div>
            )}
          </div>
        </div>

        {/* Right 5 Cols: Ask Market Guide */}
        <div className="xl:col-span-5 bg-stone-900/70 border border-stone-800 rounded-lg p-4 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="pb-2 border-b border-stone-800 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-400" />
              <div>
                <h2 className="text-sm font-semibold text-white">Ask Market Guide</h2>
                <p className="text-xs text-stone-400">
                  Clear, plain-English explanations grounded in your portfolio, verified news, and NEPSE market trends
                </p>
              </div>
            </div>

            {/* Beginner-Friendly Starter Questions */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono text-stone-400">Suggested Questions</div>
              <div className="space-y-1">
                {STARTER_QUESTIONS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      setQuestion(prompt);
                      onAskGuide(prompt);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded bg-stone-950/70 hover:bg-stone-800/80 border border-stone-800/80 text-[11px] text-stone-300 transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>

            {/* Question Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (question.trim()) onAskGuide(question.trim());
              }}
              className="space-y-2"
            >
              <textarea
                rows={3}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask anything about your holdings, why a stock moved, interest rate impact, or verified news..."
                className="w-full bg-stone-950 border border-stone-800 focus:border-sky-500 rounded-md p-2.5 text-xs text-white placeholder-stone-500 outline-none resize-none"
              />
              <button
                type="submit"
                disabled={isLoadingGuide || !question.trim()}
                className="w-full py-2 px-3 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-black font-mono font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isLoadingGuide ? 'Preparing Answer...' : 'Explain in Plain English'}</span>
              </button>
            </form>

            {guideError && (
              <div className="p-3 rounded bg-rose-500/10 border border-rose-500/30 text-xs font-mono text-rose-400">
                {guideError}
              </div>
            )}

            {/* Plain-English Guided Answer Output */}
            {guideResult && (
              <div className="space-y-3 pt-3 border-t border-stone-800 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white leading-snug">
                    {guideResult.headline}
                  </h3>
                  <button
                    type="button"
                    onClick={() => onOpenDeepDive(guideResult.deepDive)}
                    className="px-2.5 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <BookOpen className="w-3 h-3" />
                    <span>Open Full Deep-Dive</span>
                  </button>
                </div>

                <p className="text-stone-200 leading-relaxed">{guideResult.plainAnswer}</p>

                <div className="bg-sky-950/25 border border-sky-500/30 rounded p-2.5 text-[11px] text-stone-200 leading-relaxed">
                  <span className="font-mono font-semibold text-emerald-300">Why It Matters: </span>
                  {guideResult.whyItMatters}
                </div>

                {guideResult.stepByStepPoints.length > 0 && (
                  <div className="space-y-1">
                    <div className="font-mono text-[11px] text-stone-400">Step-by-Step Breakdown</div>
                    <ul className="space-y-1 text-[11px] text-stone-300 list-disc pl-4">
                      {guideResult.stepByStepPoints.map((pt, i) => (
                        <li key={i} className="leading-relaxed">
                          {pt}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {guideResult.actionableNextSteps.length > 0 && (
                  <div className="space-y-1">
                    <div className="font-mono text-[11px] text-amber-300 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>What to Watch Next</span>
                    </div>
                    <ul className="space-y-1 text-[11px] text-stone-200 list-disc pl-4">
                      {guideResult.actionableNextSteps.map((step, i) => (
                        <li key={i} className="leading-relaxed">
                          {step}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {guideResult.referencedSymbols.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] font-mono text-stone-500">Tickers:</span>
                    {guideResult.referencedSymbols.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => onInspectTicker(sym)}
                        className="px-2 py-0.5 rounded bg-stone-800 hover:bg-stone-700 font-mono text-[11px] text-sky-300 cursor-pointer"
                      >
                        {sym}
                      </button>
                    ))}
                  </div>
                )}

                {guideResult.sourcesCited.length > 0 && (
                  <div className="text-[11px] font-mono text-stone-400">
                    Sources checked:{' '}
                    <span className="text-stone-300">{guideResult.sourcesCited.join(' · ')}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
