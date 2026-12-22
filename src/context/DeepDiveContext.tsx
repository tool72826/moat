import React, { createContext, useCallback, useContext, useState } from 'react';
import type { DeepDiveContent } from '../types/intelligenceCore';
import {
  buildDeepDiveForBrokerCluster,
  buildDeepDiveForFloorAlert,
  buildDeepDiveForMarketAlert,
  buildDeepDiveForNewsItem,
  buildDeepDiveForSmartMoneyAlert,
  buildDeepDiveForVolatilityAlert,
  ensureDeepDiveDiagram,
  type BrokerClusterDeepDiveInput,
  type FloorAlertDeepDiveInput,
  type MarketAlertDeepDiveInput,
  type NewsItemDeepDiveInput,
  type SmartMoneyDeepDiveInput,
  type VolatilityDeepDiveInput
} from '../utils/deepDiveSynthesizer';
import { GuidedDeepDiveDrawer } from '../components/intelligence/GuidedDeepDiveDrawer';

interface DeepDiveContextValue {
  openDeepDive: (content: DeepDiveContent) => void;
  openFloorAlertDeepDive: (input: FloorAlertDeepDiveInput) => void;
  openBrokerClusterDeepDive: (input: BrokerClusterDeepDiveInput) => void;
  openSmartMoneyDeepDive: (input: SmartMoneyDeepDiveInput) => void;
  openVolatilityAlertDeepDive: (input: VolatilityDeepDiveInput) => void;
  openMarketAlertDeepDive: (input: MarketAlertDeepDiveInput) => void;
  openNewsItemDeepDive: (input: NewsItemDeepDiveInput) => void;
  closeDeepDive: () => void;
}

const noop = () => {};

const DeepDiveContext = createContext<DeepDiveContextValue>({
  openDeepDive: noop,
  openFloorAlertDeepDive: noop,
  openBrokerClusterDeepDive: noop,
  openSmartMoneyDeepDive: noop,
  openVolatilityAlertDeepDive: noop,
  openMarketAlertDeepDive: noop,
  openNewsItemDeepDive: noop,
  closeDeepDive: noop
});

interface ProviderProps {
  children: React.ReactNode;
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
  onOpenBroker?: (brokerNo: number) => void;
  onOpenRiskOs?: () => void;
}

export const DeepDiveProvider: React.FC<ProviderProps> = ({
  children,
  onInspectTicker,
  onOpenChart,
  onOpenBroker,
  onOpenRiskOs
}) => {
  const [activeDeepDive, setActiveDeepDive] = useState<DeepDiveContent | null>(null);

  const openDeepDive = useCallback((content: DeepDiveContent) => {
    setActiveDeepDive(ensureDeepDiveDiagram(content));
  }, []);

  const openFloorAlertDeepDive = useCallback((input: FloorAlertDeepDiveInput) => {
    setActiveDeepDive(buildDeepDiveForFloorAlert(input));
  }, []);

  const openBrokerClusterDeepDive = useCallback((input: BrokerClusterDeepDiveInput) => {
    setActiveDeepDive(buildDeepDiveForBrokerCluster(input));
  }, []);

  const openSmartMoneyDeepDive = useCallback((input: SmartMoneyDeepDiveInput) => {
    setActiveDeepDive(buildDeepDiveForSmartMoneyAlert(input));
  }, []);

  const openVolatilityAlertDeepDive = useCallback((input: VolatilityDeepDiveInput) => {
    setActiveDeepDive(buildDeepDiveForVolatilityAlert(input));
  }, []);

  const openMarketAlertDeepDive = useCallback((input: MarketAlertDeepDiveInput) => {
    setActiveDeepDive(buildDeepDiveForMarketAlert(input));
  }, []);

  const openNewsItemDeepDive = useCallback((input: NewsItemDeepDiveInput) => {
    setActiveDeepDive(buildDeepDiveForNewsItem(input));
  }, []);

  const closeDeepDive = useCallback(() => {
    setActiveDeepDive(null);
  }, []);

  return (
    <DeepDiveContext.Provider
      value={{
        openDeepDive,
        openFloorAlertDeepDive,
        openBrokerClusterDeepDive,
        openSmartMoneyDeepDive,
        openVolatilityAlertDeepDive,
        openMarketAlertDeepDive,
        openNewsItemDeepDive,
        closeDeepDive
      }}
    >
      {children}
      <GuidedDeepDiveDrawer
        deepDive={activeDeepDive}
        onClose={closeDeepDive}
        onInspectTicker={onInspectTicker}
        onOpenChart={onOpenChart}
        onOpenBroker={onOpenBroker}
        onOpenRiskOs={onOpenRiskOs}
      />
    </DeepDiveContext.Provider>
  );
};

export function useDeepDive(): DeepDiveContextValue {
  return useContext(DeepDiveContext);
}
