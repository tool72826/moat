import { DataValidationEngine, SnapshotValidationResult } from './dataValidationEngine.ts';
import {
  nepseRealDataService,
  RealMarketSnapshotPayload,
  SnapshotSummaryItem
} from './nepseRealDataService.ts';

export type MarketSnapshotEra = RealMarketSnapshotPayload & {
  validationStatus?: SnapshotValidationResult;
};

export type SnapshotSummary = SnapshotSummaryItem;

export class MarketSnapshotEngine {
  public static async getAllSnapshotSummaries(): Promise<SnapshotSummary[]> {
    return nepseRealDataService.getAllSnapshotSummaries();
  }

  public static async getSnapshotByDate(date?: string): Promise<MarketSnapshotEra> {
    const snapshot = await nepseRealDataService.getSnapshotByDate(date);
    const validationStatus = DataValidationEngine.validateSnapshot(snapshot.date, snapshot.stocks);
    return {
      ...snapshot,
      validationStatus
    };
  }

  public static async getCurrentSnapshot(): Promise<MarketSnapshotEra> {
    const snapshot = await nepseRealDataService.getSnapshotByDate(undefined);
    const validationStatus = DataValidationEngine.validateSnapshot(snapshot.date, snapshot.stocks);
    return {
      ...snapshot,
      validationStatus
    };
  }

  public static async runFullValidationAudit(): Promise<{
    totalErasAudited: number;
    allPassed: boolean;
    asOfDate: string;
    results: SnapshotValidationResult[];
  }> {
    const current = await this.getCurrentSnapshot();
    const res = DataValidationEngine.validateSnapshot(current.date, current.stocks);
    return {
      totalErasAudited: 1,
      allPassed: res.passed,
      asOfDate: current.date,
      results: [res]
    };
  }
}
