import React from 'react';
import {
  InstitutionalStrategyDesk,
  type InstitutionalStrategyDeskProps
} from './InstitutionalStrategyDesk';

export const StrategyLabWorkspace: React.FC<InstitutionalStrategyDeskProps> = (props) => {
  return <InstitutionalStrategyDesk {...props} />;
};
