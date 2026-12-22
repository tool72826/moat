import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  CheckCircle2,
  Compass,
  Eye,
  CandlestickChart,
  ShieldAlert,
  ArrowUpRight,
  Layers,
  ShieldCheck,
  AlertTriangle,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronUp,
  Building2,
  GitBranch,
  BarChart3
} from 'lucide-react';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';
import { ensureDeepDiveDiagram } from '../../utils/deepDiveSynthesizer';
import type {
  DeepDiveContent,
  DeepDiveDiagramNode,
  DeepDiveDiagramNodeTone,
  DeepDiveVisualDiagram,
  DiscoveryNoveltyStatus,
  VerificationBadgeStatus
} from '../../types/intelligenceCore';

interface Props {
  deepDive: DeepDiveContent | null;
  onClose: () => void;
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
  onOpenBroker?: (brokerNo: number) => void;
  onOpenRiskOs?: () => void;
}

function verificationLabel(status?: VerificationBadgeStatus): { text: string; tone: string } {
  switch (status) {
    case 'CONFIRMED_OFFICIAL':
      return { text: 'Confirmed Official Filing', tone: 'text-emerald-400' };
    case 'MULTI_SOURCE_VERIFIED':
      return { text: 'Verified Across Sources', tone: 'text-sky-300' };
    case 'NEEDS_CAUTION':
      return { text: 'Developing · Use Caution', tone: 'text-amber-300' };
    case 'SINGLE_SOURCE':
      return { text: 'Single Source Report', tone: 'text-stone-300' };
    default:
      return { text: 'Verified Market Context', tone: 'text-sky-300' };
  }
}

function noveltyLabel(status?: DiscoveryNoveltyStatus): { text: string; tone: string } | null {
  switch (status) {
    case 'NEW_EVENT':
      return { text: 'New Discovery', tone: 'text-emerald-300' };
    case 'MATERIAL_UPDATE':
      return { text: 'Material Update', tone: 'text-amber-300' };
    case 'CORROBORATED_UPDATE':
      return { text: 'Confirmed Follow-Up', tone: 'text-sky-300' };
    default:
      return null;
  }
}

function toneColors(tone: DeepDiveDiagramNodeTone): {
  stroke: string;
  selectedStroke: string;
  fill: string;
  tagColor: string;
  textColor: string;
} {
  switch (tone) {
    case 'emerald':
      return {
        stroke: 'rgba(52, 211, 153, 0.45)',
        selectedStroke: '#34d399',
        fill: '#0f1715',
        tagColor: '#6ee7b7',
        textColor: '#ecfdf5'
      };
    case 'amber':
      return {
        stroke: 'rgba(251, 191, 36, 0.45)',
        selectedStroke: '#fbbf24',
        fill: '#18140d',
        tagColor: '#fcd34d',
        textColor: '#fffbeb'
      };
    case 'rose':
      return {
        stroke: 'rgba(251, 113, 133, 0.45)',
        selectedStroke: '#fb7185',
        fill: '#1a1012',
        tagColor: '#fda4af',
        textColor: '#fff1f2'
      };
    case 'sky':
      return {
        stroke: 'rgba(56, 189, 248, 0.45)',
        selectedStroke: '#38bdf8',
        fill: '#0e161d',
        tagColor: '#7dd3fc',
        textColor: '#f0f9ff'
      };
    default:
      return {
        stroke: 'rgba(120, 113, 108, 0.5)',
        selectedStroke: '#a8a29e',
        fill: '#161514',
        tagColor: '#a8a29e',
        textColor: '#f5f5f4'
      };
  }
}

interface PositionedNode extends DeepDiveDiagramNode {
  x: number;
  y: number;
  w: number;
  h: number;
}

function computeDiagramPositions(diagram: DeepDiveVisualDiagram): {
  width: number;
  height: number;
  nodes: PositionedNode[];
} {
  const raw = diagram.nodes;
  const count = raw.length;
  const width = 660;
  const boxW = 166;
  const boxH = 74;

  if (count === 4 && diagram.diagramType === 'CROSS_MATCH') {
    // 2 inputs (top/bottom left) -> center matching desk -> right meaning node
    const height = 224;
    const coords = [
      { x: 16, y: 18 },
      { x: 244, y: 74 },
      { x: 16, y: 132 },
      { x: 472, y: 74 }
    ];
    return {
      width,
      height,
      nodes: raw.map((n, i) => ({
        ...n,
        x: coords[i]?.x ?? 20 + i * 160,
        y: coords[i]?.y ?? 60,
        w: boxW,
        h: boxH
      }))
    };
  }

  if (count === 4) {
    // Broker Cluster 4-node fan-in: left cluster column -> center target -> right outcome
    const height = 224;
    const coords = [
      { x: 16, y: 20 },
      { x: 16, y: 130 },
      { x: 246, y: 75 },
      { x: 474, y: 75 }
    ];
    return {
      width,
      height,
      nodes: raw.map((n, i) => ({
        ...n,
        x: coords[i]?.x ?? 20 + i * 155,
        y: coords[i]?.y ?? 65,
        w: boxW,
        h: boxH
      }))
    };
  }

  if (count === 3) {
    const height = 148;
    const coords = [
      { x: 16, y: 36 },
      { x: 246, y: 36 },
      { x: 476, y: 36 }
    ];
    return {
      width,
      height,
      nodes: raw.map((n, i) => ({
        ...n,
        x: coords[i].x,
        y: coords[i].y,
        w: boxW,
        h: boxH
      }))
    };
  }

  // Fallback horizontal row (1-2+ nodes)
  const height = 144;
  const gap = count <= 2 ? 220 : 28;
  const startX = count === 2 ? 95 : 20;
  return {
    width,
    height,
    nodes: raw.map((n, i) => ({
      ...n,
      x: startX + i * (boxW + gap),
      y: 34,
      w: boxW,
      h: boxH
    }))
  };
}

function truncateSvgLabel(text: string, max = 20): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

const DeepDiveVisualCanvas: React.FC<{
  diagram: DeepDiveVisualDiagram;
  onInspectTicker?: (symbol: string) => void;
  onOpenBroker?: (brokerNo: number) => void;
  onCloseDrawer: () => void;
}> = ({ diagram, onInspectTicker, onOpenBroker, onCloseDrawer }) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string>(diagram.nodes[0]?.id || '');

  useEffect(() => {
    setSelectedNodeId(diagram.nodes[0]?.id || '');
  }, [diagram]);

  const layout = useMemo(() => computeDiagramPositions(diagram), [diagram]);
  const nodeMap = useMemo(() => new Map(layout.nodes.map((n) => [n.id, n])), [layout]);
  const selectedNode = nodeMap.get(selectedNodeId) || layout.nodes[0] || null;

  return (
    <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="text-[11px] font-mono text-sky-300 flex items-center gap-1.5">
            <GitBranch className="w-3.5 h-3.5 shrink-0" />
            <span>Visual Relationship Map</span>
          </div>
          <h3 className="text-sm font-semibold text-white">{diagram.title}</h3>
        </div>
        <span className="text-[11px] font-mono text-stone-400">Select node to inspect</span>
      </div>

      <p className="text-xs text-stone-400 leading-relaxed">{diagram.summaryCaption}</p>

      {/* Interactive SVG Diagram */}
      <div className="bg-stone-950/90 border border-stone-800/90 rounded-lg p-2 overflow-x-auto no-scrollbar">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="w-full min-w-[540px] h-auto select-none"
          role="img"
          aria-label={diagram.title}
        >
          <defs>
            <marker
              id="dd-arrow-muted"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 8 3.5, 0 7" fill="#78716c" />
            </marker>
            <marker
              id="dd-arrow-active"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 8 3.5, 0 7" fill="#38bdf8" />
            </marker>
          </defs>

          {/* Directional Edges */}
          {diagram.edges.map((edge) => {
            const from = nodeMap.get(edge.fromId);
            const to = nodeMap.get(edge.toId);
            if (!from || !to) return null;

            const isConnectedToSelected =
              selectedNode && (edge.fromId === selectedNode.id || edge.toId === selectedNode.id);

            const fromRightX = from.x + from.w;
            const fromCenterY = from.y + from.h / 2;
            const toLeftX = to.x;
            const toCenterY = to.y + to.h / 2;

            // Handle vertical/stacked connection cleanly if needed
            const sameCol = Math.abs(from.x - to.x) < 40;
            const x1 = sameCol ? from.x + from.w / 2 : fromRightX;
            const y1 = sameCol ? from.y + from.h : fromCenterY;
            const x2 = sameCol ? to.x + to.w / 2 : toLeftX;
            const y2 = sameCol ? to.y : toCenterY;

            const midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2;
            const d = sameCol
              ? `M ${x1} ${y1} L ${x2} ${y2}`
              : `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2 - 4} ${y2}`;

            const activeStroke = isConnectedToSelected || edge.highlight ? '#38bdf8' : '#57534e';

            return (
              <g key={edge.id}>
                <path
                  d={d}
                  fill="none"
                  stroke={activeStroke}
                  strokeWidth={isConnectedToSelected ? 2 : 1.5}
                  strokeDasharray={edge.dashed ? '4 4' : undefined}
                  markerEnd={isConnectedToSelected || edge.highlight ? 'url(#dd-arrow-active)' : 'url(#dd-arrow-muted)'}
                  opacity={selectedNode && !isConnectedToSelected ? 0.45 : 0.95}
                />
                {edge.label && (
                  <g transform={`translate(${midX}, ${midY - 8})`}>
                    <rect
                      x={-38}
                      y={-9}
                      width={76}
                      height={16}
                      rx={4}
                      fill="#0c0a09"
                      stroke="#292524"
                      strokeWidth={1}
                    />
                    <text
                      x={0}
                      y={2}
                      textAnchor="middle"
                      fill={isConnectedToSelected ? '#bae6fd' : '#a8a29e'}
                      fontSize="9.5"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {truncateSvgLabel(edge.label, 14)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Interactive Clickable Nodes */}
          {layout.nodes.map((node) => {
            const c = toneColors(node.tone);
            const isSelected = selectedNode?.id === node.id;
            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                onClick={() => setSelectedNodeId(node.id)}
                style={{ cursor: 'pointer' }}
                role="button"
                tabIndex={0}
                aria-label={`${node.label}: ${node.roleTag}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedNodeId(node.id);
                  }
                }}
              >
                <rect
                  x={0}
                  y={0}
                  width={node.w}
                  height={node.h}
                  rx={8}
                  fill={c.fill}
                  stroke={isSelected ? c.selectedStroke : c.stroke}
                  strokeWidth={isSelected ? 2 : 1}
                />
                <text
                  x={12}
                  y={20}
                  fill={c.tagColor}
                  fontSize="9.5"
                  fontWeight={600}
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {truncateSvgLabel(node.roleTag, 22)}
                </text>
                <text
                  x={12}
                  y={41}
                  fill={c.textColor}
                  fontSize="12.5"
                  fontWeight={700}
                  fontFamily="system-ui, -apple-system, sans-serif"
                >
                  {truncateSvgLabel(node.label, 20)}
                </text>
                {node.metricSubLabel && (
                  <text
                    x={12}
                    y={60}
                    fill="#a8a29e"
                    fontSize="10"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {truncateSvgLabel(node.metricSubLabel, 24)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Node Spotlight */}
      {selectedNode && (
        <div className="bg-stone-950/75 border border-stone-800 rounded-md p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-[11px] font-mono text-stone-400">
              <span className="text-sky-300 font-semibold">{selectedNode.label}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedNode.roleTag}</span>
              {selectedNode.metricSubLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums text-stone-300">{selectedNode.metricSubLabel}</span>
                </>
              )}
            </div>
            <p className="text-xs text-stone-200 leading-relaxed">{selectedNode.explanation}</p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {selectedNode.symbol && onInspectTicker && (
              <button
                type="button"
                onClick={() => {
                  onInspectTicker(selectedNode.symbol!);
                  onCloseDrawer();
                }}
                className="px-2.5 py-1.5 rounded bg-stone-900 hover:bg-stone-800 border border-stone-700 text-sky-300 font-mono text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Inspect {selectedNode.symbol}</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
            {typeof selectedNode.brokerNo === 'number' && selectedNode.brokerNo > 0 && onOpenBroker && (
              <button
                type="button"
                onClick={() => {
                  onOpenBroker(selectedNode.brokerNo!);
                  onCloseDrawer();
                }}
                className="px-2.5 py-1.5 rounded bg-stone-900 hover:bg-stone-800 border border-stone-700 text-amber-300 font-mono text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Building2 className="w-3 h-3" />
                <span>Broker #{selectedNode.brokerNo}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {diagram.legendNote && (
        <p className="text-[11px] text-stone-400 leading-relaxed">{diagram.legendNote}</p>
      )}
    </div>
  );
};

export const GuidedDeepDiveDrawer: React.FC<Props> = ({
  deepDive,
  onClose,
  onInspectTicker,
  onOpenChart,
  onOpenBroker,
  onOpenRiskOs
}) => {
  const [isWideExpanded, setIsWideExpanded] = useState(false);
  const [showFullDetails, setShowFullDetails] = useState(true);

  useEscapeToClose(Boolean(deepDive), onClose);

  useEffect(() => {
    if (deepDive) {
      setShowFullDetails(true);
    }
  }, [deepDive]);

  const enrichedDeepDive = useMemo(
    () => (deepDive ? ensureDeepDiveDiagram(deepDive) : null),
    [deepDive]
  );

  if (!enrichedDeepDive) return null;

  const verif = verificationLabel(enrichedDeepDive.verificationStatus);
  const novelty = noveltyLabel(enrichedDeepDive.noveltyStatus);
  const primarySymbol = enrichedDeepDive.relatedSymbols?.[0] || null;
  const formattedDate = enrichedDeepDive.discoveredAt
    ? new Date(enrichedDeepDive.discoveredAt).toLocaleString('en-NP', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : null;

  return (
    <div
      className="fixed inset-0 z-[95] flex justify-end bg-black/65 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Deep-Dive: ${enrichedDeepDive.title}`}
    >
      <div
        className={`w-full h-full bg-stone-950 border-l border-stone-800 text-stone-100 shadow-2xl flex flex-col overflow-hidden transition-all duration-200 ${
          isWideExpanded ? 'max-w-4xl' : 'max-w-2xl'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Drawer Header */}
        <div className="shrink-0 px-5 py-4 border-b border-stone-800 bg-stone-900/90 flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-[11px] font-mono">
              <span className={`inline-flex items-center gap-1 font-semibold ${verif.tone}`}>
                {enrichedDeepDive.verificationStatus === 'NEEDS_CAUTION' ? (
                  <AlertTriangle className="w-3.5 h-3.5" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>{verif.text}</span>
              </span>
              {novelty && (
                <>
                  <span className="text-stone-600" aria-hidden="true">·</span>
                  <span className={`font-semibold ${novelty.tone}`}>{novelty.text}</span>
                </>
              )}
              {formattedDate && (
                <>
                  <span className="text-stone-600" aria-hidden="true">·</span>
                  <span className="text-stone-400 tabular-nums">{formattedDate}</span>
                </>
              )}
            </div>

            <h2 className="text-lg font-display font-bold text-white leading-snug max-w-2xl">
              {enrichedDeepDive.title}
            </h2>
            {enrichedDeepDive.subtitle && (
              <p className="text-xs text-stone-400 leading-relaxed">{enrichedDeepDive.subtitle}</p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsWideExpanded((v) => !v)}
              aria-label={isWideExpanded ? 'Shrink Deep-Dive drawer' : 'Expand Deep-Dive drawer'}
              title={isWideExpanded ? 'Compact width' : 'Expand drawer width'}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 border border-stone-700 text-stone-300 hover:text-white text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {isWideExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{isWideExpanded ? 'Compact' : 'Expand'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Deep-Dive"
              className="p-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 border border-stone-700 text-stone-300 hover:text-white transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* 1. Summary & Metric-by-Metric Numbers Breakdown */}
          <div className="grid grid-cols-1 gap-3">
            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-1.5">
              <div className="text-[11px] font-mono text-sky-300 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 shrink-0" />
                <span>Summary</span>
              </div>
              <p className="text-sm text-stone-100 leading-relaxed">{enrichedDeepDive.plainOverview}</p>
            </div>

            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-mono text-emerald-300 flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span>Numbers Breakdown</span>
                </div>
                <span className="text-[11px] font-mono text-stone-400">Exact figures &amp; market meaning</span>
              </div>

              {enrichedDeepDive.metricBreakdown && enrichedDeepDive.metricBreakdown.length > 0 && (
                <div className="bg-stone-950/75 border border-stone-800/80 rounded-md divide-y divide-stone-800/70">
                  {enrichedDeepDive.metricBreakdown.map((row, idx) => (
                    <div
                      key={`${row.label}-${idx}`}
                      className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4"
                    >
                      <div className="sm:w-48 shrink-0 space-y-0.5">
                        <div className="text-[11px] font-mono text-stone-400">{row.label}</div>
                        <div className="text-xs font-mono font-semibold text-white tabular-nums">
                          {row.value}
                        </div>
                      </div>
                      <p className="text-xs text-stone-300 leading-relaxed min-w-0 flex-1">
                        {row.meaning}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {enrichedDeepDive.whyItMatters && (
                <div className="pt-2 border-t border-stone-800/80 flex items-start gap-2 text-xs text-stone-200 leading-relaxed">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-mono text-[11px] font-semibold text-emerald-300 mr-1.5">
                      Market Takeaway:
                    </span>
                    <span>{enrichedDeepDive.whyItMatters}</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 2. Interactive Visual Relationship Diagram */}
          {enrichedDeepDive.visualDiagram && (
            <DeepDiveVisualCanvas
              diagram={enrichedDeepDive.visualDiagram}
              onInspectTicker={onInspectTicker}
              onOpenBroker={onOpenBroker}
              onCloseDrawer={onClose}
            />
          )}

          {/* 3. Market Signals & Execution Checks */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-stone-800 pb-2">
              <div className="text-xs font-mono text-stone-300 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>Market Signals &amp; What to Watch</span>
              </div>
              <button
                type="button"
                onClick={() => setShowFullDetails((v) => !v)}
                className="text-[11px] font-mono text-sky-300 hover:text-sky-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{showFullDetails ? 'Hide Signals' : 'Show Signals'}</span>
                {showFullDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {showFullDetails && (
              <div className="space-y-4">
                {enrichedDeepDive.causalSteps && enrichedDeepDive.causalSteps.length > 0 && (
                  <div className="space-y-2">
                    {enrichedDeepDive.causalSteps.map((step, idx) => (
                      <div
                        key={`${step.stepTitle}-${idx}`}
                        className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5 flex items-start gap-3"
                      >
                        <span className="w-6 h-6 rounded-md bg-sky-500/15 border border-sky-500/40 text-sky-300 font-mono font-bold text-xs flex items-center justify-center shrink-0 tabular-nums">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 space-y-1">
                          <div className="text-xs font-semibold text-white">{step.stepTitle}</div>
                          <p className="text-xs text-stone-300 leading-relaxed">{step.explanation}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {(enrichedDeepDive.evidenceNotes?.length > 0 || enrichedDeepDive.corroboratingSources?.length > 0) && (
                  <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-2.5">
                    <div className="text-xs font-mono text-stone-300 font-semibold">
                      Supporting Records &amp; Sources
                    </div>

                    {enrichedDeepDive.evidenceNotes && enrichedDeepDive.evidenceNotes.length > 0 && (
                      <ul className="space-y-1.5 text-xs text-stone-300 list-disc pl-4">
                        {enrichedDeepDive.evidenceNotes.map((note, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {note}
                          </li>
                        ))}
                      </ul>
                    )}

                    {enrichedDeepDive.corroboratingSources && enrichedDeepDive.corroboratingSources.length > 0 && (
                      <div className="pt-2 border-t border-stone-800/80 text-[11px] font-mono text-stone-400">
                        <span className="text-stone-500">Checked against: </span>
                        <span className="text-stone-200">
                          {enrichedDeepDive.corroboratingSources.join(' · ')}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {enrichedDeepDive.watchNext && enrichedDeepDive.watchNext.length > 0 && (
                  <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-2">
                    <div className="text-xs font-mono text-amber-300 flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5 shrink-0" />
                      <span>Next Checks</span>
                    </div>
                    <ul className="space-y-1.5 text-xs text-stone-200">
                      {enrichedDeepDive.watchNext.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2 leading-relaxed">
                          <span className="text-amber-400 font-mono mt-0.5">→</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Sticky Quick Action Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-stone-800 bg-stone-900/95 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center flex-wrap gap-1.5">
            {enrichedDeepDive.relatedSymbols && enrichedDeepDive.relatedSymbols.length > 0 ? (
              <>
                <span className="text-[11px] font-mono text-stone-400 mr-1">Related:</span>
                {enrichedDeepDive.relatedSymbols.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => {
                      if (onInspectTicker) {
                        onInspectTicker(sym);
                        onClose();
                      }
                    }}
                    className="px-2 py-1 rounded bg-stone-800 hover:bg-stone-700 border border-stone-700 font-mono text-xs font-semibold text-sky-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>{sym}</span>
                    {onInspectTicker && <ArrowUpRight className="w-3 h-3" />}
                  </button>
                ))}
              </>
            ) : (
              <span className="text-[11px] font-mono text-stone-400">NEPSE Ecosystem Context</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {typeof enrichedDeepDive.relatedBrokerNo === 'number' &&
              enrichedDeepDive.relatedBrokerNo > 0 &&
              onOpenBroker && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenBroker(enrichedDeepDive.relatedBrokerNo!);
                    onClose();
                  }}
                  className="px-3 py-1.5 rounded-md bg-stone-800 hover:bg-stone-700 border border-stone-700 text-stone-200 font-mono text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Building2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>Broker #{enrichedDeepDive.relatedBrokerNo} Flow</span>
                </button>
              )}
            {primarySymbol && onOpenChart && (
              <button
                type="button"
                onClick={() => {
                  onOpenChart(primarySymbol);
                  onClose();
                }}
                className="px-3 py-1.5 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/50 text-sky-300 font-mono text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CandlestickChart className="w-3.5 h-3.5" />
                <span>{primarySymbol} Chart</span>
              </button>
            )}
            {onOpenRiskOs && (
              <button
                type="button"
                onClick={() => {
                  onOpenRiskOs();
                  onClose();
                }}
                className="px-3 py-1.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/50 text-amber-300 font-mono text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Risk OS</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
