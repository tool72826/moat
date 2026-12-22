import React from 'react';
import type { NepseStock } from '../../data/nepseData';
import { MarketPulse } from './MarketPulse';

interface Props {
  stocks: NepseStock[];
  watchlistSymbols: string[];
  onInspectTicker: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onOpenBroker: (brokerNo: number) => void;
  onOpenRiskOs?: () => void;
  compact?: boolean;
  onOpenFullPulse?: () => void;
}

export const IntelligenceCoreWorkspace: React.FC<Props> = (props) => {
  return <MarketPulse {...props} />;
};
