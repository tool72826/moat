import React from 'react';
import type { TickerSentimentTrend } from '../../types/researchAndStrategy';

interface Props {
  trend?: TickerSentimentTrend | null;
  fallbackSymbol?: string;
}

export const TickerSentimentSparkline: React.FC<Props> = ({ trend, fallbackSymbol }) => {
  if (!trend || !Array.isArray(trend.points) || trend.points.length < 2) {
    if (!fallbackSymbol) return null;
    return (
      <span className="text-[10px] font-mono text-stone-500 tabular-nums whitespace-nowrap shrink-0">
        {fallbackSymbol} · Syncing trend
      </span>
    );
  }

  const width = 64;
  const height = 22;
  const padX = 3;
  const padY = 3;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const pts = trend.points;
  const values = pts.map((p) => p.compositeScore);
  const rawMin = Math.min(-25, ...values);
  const rawMax = Math.max(25, ...values);
  const span = Math.max(20, rawMax - rawMin);

  const coords = pts.map((pt, idx) => {
    const x = padX + (pts.length > 1 ? (idx / (pts.length - 1)) * innerW : innerW / 2);
    const normY = (pt.compositeScore - rawMin) / span;
    const y = padY + (1 - normY) * innerH;
    return { x, y };
  });

  const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const zeroNorm = (0 - rawMin) / span;
  const zeroY = padY + (1 - zeroNorm) * innerH;

  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaPoints = `${first.x.toFixed(1)},${height - 1} ${linePoints} ${last.x.toFixed(1)},${height - 1}`;

  const strokeColor =
    trend.direction === 'RISING'
      ? '#34d399'
      : trend.direction === 'FALLING'
      ? '#fb7185'
      : '#fbbf24';

  const fillColor =
    trend.direction === 'RISING'
      ? 'rgba(52, 211, 153, 0.14)'
      : trend.direction === 'FALLING'
      ? 'rgba(251, 113, 133, 0.14)'
      : 'rgba(251, 191, 36, 0.12)';

  const textColor =
    trend.direction === 'RISING'
      ? 'text-emerald-400'
      : trend.direction === 'FALLING'
      ? 'text-rose-400'
      : 'text-amber-300';

  const scorePrefix = trend.latestScore > 0 ? '+' : '';
  const deltaPrefix = trend.deltaScore > 0 ? '+' : '';
  const latestPoint = pts[pts.length - 1];
  const tooltipText = `${trend.symbol} Dual-Signal Sentiment (${pts.length} sessions): Score ${scorePrefix}${trend.latestScore} (1D ${deltaPrefix}${trend.deltaScore}) · Price Mom: ${latestPoint.marketScore >= 0 ? '+' : ''}${latestPoint.marketScore} · News Bias: ${latestPoint.mediaScore >= 0 ? '+' : ''}${latestPoint.mediaScore}`;

  return (
    <div
      title={tooltipText}
      aria-label={tooltipText}
      className="inline-flex items-center gap-1.5 shrink-0 font-mono tabular-nums"
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="overflow-visible shrink-0"
        aria-hidden="true"
      >
        <line
          x1={padX}
          y1={zeroY}
          x2={width - padX}
          y2={zeroY}
          stroke="#44403c"
          strokeWidth="0.8"
          strokeDasharray="2 2"
        />
        <polygon points={areaPoints} fill={fillColor} />
        <polyline
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={linePoints}
        />
        <circle cx={last.x} cy={last.y} r="2.2" fill={strokeColor} />
      </svg>

      <div className="text-[10px] leading-tight text-right whitespace-nowrap">
        <div className={`font-bold ${textColor}`}>
          {trend.symbol} {scorePrefix}
          {trend.latestScore}
        </div>
        <div className="text-[9px] text-stone-500">
          {deltaPrefix}
          {trend.deltaScore} · {pts.length}d
        </div>
      </div>
    </div>
  );
};
