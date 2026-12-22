import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ShieldAlert,
  Cloud,
  Plus,
  Trash2,
  Edit3,
  Check,
  RefreshCw,
  LogIn,
  Bookmark,
  History,
  Compass,
  ArrowRight
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type {
  FactorRiskDecompositionPayload,
  IntelligencePortfolioInput,
  LookbackWindowDays,
  ProcessedMarketBriefingPayload,
  ProjectionMode,
  RiskMonteCarloSnapshot,
  ShockSensitivityMatrixPayload,
  StressScenarioPresetId,
  StressSimulationResult,
  StudentTDof,
  WatchlistCorrelationMatrixPayload
} from '../../types/intelligenceCore';
import {
  buildWatchlistPortfolioInput,
  computePortfolioRisk,
  fetchProcessedMarketBriefing,
  fetchShockSensitivityMatrix,
  fetchWatchlistCorrelationMatrix,
  formatNprCompact,
  loadDematPortfolioInput,
  loadSavedCustomPortfolio,
  runStressSimulation,
  saveCustomPortfolioLocal
} from '../../services/intelligenceCoreService';
import {
  auth,
  deleteIntelligencePortfolioFromCloud,
  deleteRiskSimulationFromCloud,
  loadIntelligencePortfoliosFromCloud,
  loadRiskSimulationsFromCloud,
  saveIntelligencePortfolioToCloud,
  saveRiskSimulationToCloud,
  signInWithGoogleWorkspace,
  subscribeAuthUser
} from '../../lib/firebase';
import {
  RISK_OS_STRESS_PRESETS,
  StressControlPanel,
  type StressPresetDefinition
} from './StressControlPanel';
import { RiskOsAnalyticsStage, type RiskOsStageTab } from './RiskOsAnalyticsStage';

interface Props {
  stocks: NepseStock[];
  watchlistSymbols: string[];
  customPortfolioSeed?: { portfolio: IntelligencePortfolioInput; ts: number } | null;
  onToggleWatchlist?: (symbol: string) => void;
  onInspectTicker: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
}

type BookSourceMode = 'CLOUD' | 'DEMAT' | 'WATCHLIST' | 'CUSTOM';

export const RiskOsWorkspace: React.FC<Props> = ({
  stocks,
  watchlistSymbols,
  customPortfolioSeed = null,
  onToggleWatchlist,
  onInspectTicker,
  onOpenChart
}) => {
  const [sourceMode, setSourceMode] = useState<BookSourceMode>('DEMAT');
  const [customBook, setCustomBook] = useState<IntelligencePortfolioInput>(() =>
    loadSavedCustomPortfolio(stocks)
  );
  const [selectedCloudId, setSelectedCloudId] = useState<string>('');
  const [cloudBooks, setCloudBooks] = useState<IntelligencePortfolioInput[]>([]);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(() =>
    auth.currentUser?.emailVerified ? auth.currentUser.email || 'Signed In' : null
  );
  const [cloudStatus, setCloudStatus] = useState<{ type: 'ok' | 'err'; message: string } | null>(null);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);

  // Saved Monte Carlo Snapshots in Firestore
  const [savedSimulations, setSavedSimulations] = useState<RiskMonteCarloSnapshot[]>([]);
  const [selectedSimId, setSelectedSimId] = useState<string>('');
  const [snapshotLabelInput, setSnapshotLabelInput] = useState<string>('');
  const [loadedSnapshotLabel, setLoadedSnapshotLabel] = useState<string | null>(null);
  const [isSyncingSim, setIsSyncingSim] = useState(false);
  const [simStatus, setSimStatus] = useState<{ type: 'ok' | 'err'; message: string } | null>(null);

  // Inline custom holdings editor
  const [editorOpen, setEditorOpen] = useState(false);
  const [addSymbol, setAddSymbol] = useState(() => stocks[0]?.symbol || 'NABIL');
  const [addShares, setAddShares] = useState(100);

  // Multi-factor risk engine state
  const [riskPayload, setRiskPayload] = useState<FactorRiskDecompositionPayload | null>(null);
  const [isLoadingRisk, setIsLoadingRisk] = useState(false);
  const [riskError, setRiskError] = useState<string | null>(null);

  // Simulation engine calibration & macro stress control state
  const initialPreset = RISK_OS_STRESS_PRESETS[0];
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>('STRESS');
  const [lookbackDays, setLookbackDays] = useState<LookbackWindowDays>(130);
  const [studentTDof, setStudentTDof] = useState<StudentTDof>(5);
  const [presetId, setPresetId] = useState<StressScenarioPresetId>(initialPreset.id);
  const [marketShockPct, setMarketShockPct] = useState(initialPreset.marketShockPct);
  const [rateShockBps, setRateShockBps] = useState(initialPreset.rateShockBps);
  const [liquidityFreezePct, setLiquidityFreezePct] = useState(initialPreset.liquidityFreezePct);
  const [horizonDays, setHorizonDays] = useState(20);
  const [pathsCount, setPathsCount] = useState(1200);
  const [isStressDirty, setIsStressDirty] = useState(false);

  const [activeStageTab, setActiveStageTab] = useState<RiskOsStageTab>('RISK_STRESS');
  const [stressResult, setStressResult] = useState<StressSimulationResult | null>(null);
  const [isLoadingStress, setIsLoadingStress] = useState(false);
  const [stressError, setStressError] = useState<string | null>(null);

  const [shockMatrix, setShockMatrix] = useState<ShockSensitivityMatrixPayload | null>(null);
  const [isLoadingShockMatrix, setIsLoadingShockMatrix] = useState(false);
  const [shockMatrixError, setShockMatrixError] = useState<string | null>(null);

  const [correlationMatrix, setCorrelationMatrix] = useState<WatchlistCorrelationMatrixPayload | null>(null);
  const [isLoadingCorrelations, setIsLoadingCorrelations] = useState(false);
  const [correlationError, setCorrelationError] = useState<string | null>(null);
  const [marketBriefing, setMarketBriefing] = useState<ProcessedMarketBriefingPayload | null>(null);

  const riskReqSeq = useRef(0);
  const stressReqSeq = useRef(0);
  const shockMatrixReqSeq = useRef(0);
  const corrReqSeq = useRef(0);

  useEffect(() => {
    if (!customPortfolioSeed) return;
    setCustomBook(customPortfolioSeed.portfolio);
    setSourceMode('CUSTOM');
    setEditorOpen(false);
    setLoadedSnapshotLabel(null);
  }, [customPortfolioSeed]);

  useEffect(() => {
    return subscribeAuthUser((user) => {
      setVerifiedEmail(user?.emailVerified ? user.email || 'Verified User' : null);
    });
  }, []);

  const refreshCloudBooks = useCallback(async (autoSelectFirst = false) => {
    if (!auth.currentUser?.emailVerified) {
      setCloudBooks([]);
      return;
    }
    try {
      const books = await loadIntelligencePortfoliosFromCloud();
      setCloudBooks(books);
      if (books.length > 0 && autoSelectFirst) {
        setSelectedCloudId(books[0].id);
        setSourceMode('CLOUD');
      } else if (books.length > 0 && !books.some((b) => b.id === selectedCloudId)) {
        setSelectedCloudId(books[0].id);
      }
    } catch (e: any) {
      setCloudStatus({
        type: 'err',
        message: e?.message || 'Unable to read saved cloud portfolios.'
      });
    }
  }, [selectedCloudId]);

  const refreshSavedSimulations = useCallback(async () => {
    if (!auth.currentUser?.emailVerified) {
      setSavedSimulations([]);
      setSelectedSimId('');
      return;
    }
    try {
      const runs = await loadRiskSimulationsFromCloud();
      setSavedSimulations(runs);
      if (runs.length > 0 && !runs.some((r) => r.id === selectedSimId)) {
        setSelectedSimId(runs[0].id);
      }
    } catch (e: any) {
      setSimStatus({
        type: 'err',
        message: e?.message || 'Unable to load saved Firestore Monte Carlo runs.'
      });
    }
  }, [selectedSimId]);

  useEffect(() => {
    if (verifiedEmail) {
      void refreshCloudBooks(false);
      void refreshSavedSimulations();
    } else {
      setCloudBooks([]);
      setSavedSimulations([]);
      setSelectedSimId('');
      if (sourceMode === 'CLOUD') setSourceMode('DEMAT');
    }
  }, [verifiedEmail, refreshCloudBooks, refreshSavedSimulations, sourceMode]);

  useEffect(() => {
    if (stocks.length > 0 && !stocks.some((s) => s.symbol === addSymbol)) {
      setAddSymbol(stocks[0].symbol);
    }
  }, [stocks, addSymbol]);

  const dematBook = useMemo(() => loadDematPortfolioInput(stocks), [stocks]);
  const watchlistBook = useMemo(
    () => buildWatchlistPortfolioInput(watchlistSymbols, stocks, 1_000_000),
    [watchlistSymbols, stocks]
  );

  const activePortfolio: IntelligencePortfolioInput = useMemo(() => {
    if (sourceMode === 'CLOUD') {
      const found = cloudBooks.find((b) => b.id === selectedCloudId) || cloudBooks[0];
      if (found) return found;
    }
    if (sourceMode === 'WATCHLIST') return watchlistBook;
    if (sourceMode === 'CUSTOM') return customBook;
    return dematBook;
  }, [sourceMode, cloudBooks, selectedCloudId, watchlistBook, customBook, dematBook]);

  const activeBookSignature = useMemo(() => {
    const posKey = activePortfolio.positions
      .map((p) => `${p.symbol}:${p.shares}:${p.avgCostNpr}`)
      .sort()
      .join('|');
    return `${activePortfolio.id}_${activePortfolio.cashNpr}_${posKey}`;
  }, [activePortfolio]);

  const fetchRisk = useCallback(async () => {
    if (activePortfolio.positions.length === 0) {
      setRiskPayload(null);
      return;
    }
    const seq = ++riskReqSeq.current;
    setIsLoadingRisk(true);
    setRiskError(null);
    try {
      const res = await computePortfolioRisk(activePortfolio, lookbackDays);
      if (seq === riskReqSeq.current) {
        setRiskPayload(res);
      }
    } catch (e: any) {
      if (seq === riskReqSeq.current) {
        setRiskError(e?.message || 'Multi-factor risk engine unavailable.');
      }
    } finally {
      if (seq === riskReqSeq.current) {
        setIsLoadingRisk(false);
      }
    }
  }, [activePortfolio, lookbackDays]);

  const executeMonteCarlo = useCallback(async () => {
    if (activePortfolio.positions.length === 0) {
      setStressResult(null);
      return;
    }
    const seq = ++stressReqSeq.current;
    setIsLoadingStress(true);
    setStressError(null);
    setLoadedSnapshotLabel(null);
    try {
      const res = await runStressSimulation({
        portfolio: activePortfolio,
        projectionMode,
        lookbackDays,
        studentTDof,
        presetId,
        horizonDays,
        pathsCount,
        customMarketShockPct: marketShockPct,
        customRateShockBps: rateShockBps,
        customLiquidityFreezePct: liquidityFreezePct
      });
      if (seq === stressReqSeq.current) {
        setStressResult(res);
        setIsStressDirty(false);
        if (presetId === 'CUSTOM') {
          void fetchShockMatrix();
        }
      }
    } catch (e: any) {
      if (seq === stressReqSeq.current) {
        setStressError(e?.message || 'NEPSE Monte Carlo simulation failed.');
      }
    } finally {
      if (seq === stressReqSeq.current) {
        setIsLoadingStress(false);
      }
    }
  }, [
    activePortfolio,
    projectionMode,
    lookbackDays,
    studentTDof,
    presetId,
    horizonDays,
    pathsCount,
    marketShockPct,
    rateShockBps,
    liquidityFreezePct
  ]);

  const fetchShockMatrix = useCallback(async () => {
    if (activePortfolio.positions.length === 0) {
      setShockMatrix(null);
      return;
    }
    const seq = ++shockMatrixReqSeq.current;
    setIsLoadingShockMatrix(true);
    setShockMatrixError(null);
    try {
      const res = await fetchShockSensitivityMatrix({
        portfolio: activePortfolio,
        lookbackDays,
        studentTDof,
        horizonDays,
        pathsPerScenario: 600,
        customScenario:
          presetId === 'CUSTOM'
            ? {
                marketShockPct,
                rateShockBps,
                liquidityFreezePct
              }
            : undefined
      });
      if (seq === shockMatrixReqSeq.current) {
        setShockMatrix(res);
      }
    } catch (e: any) {
      if (seq === shockMatrixReqSeq.current) {
        setShockMatrixError(e?.message || 'Unable to compute multi-scenario shock sensitivity heatmap.');
      }
    } finally {
      if (seq === shockMatrixReqSeq.current) {
        setIsLoadingShockMatrix(false);
      }
    }
  }, [activePortfolio, lookbackDays, studentTDof, horizonDays, presetId, marketShockPct, rateShockBps, liquidityFreezePct]);

  const watchlistSignature = useMemo(
    () => watchlistSymbols.map((s) => s.trim().toUpperCase()).filter(Boolean).join('|'),
    [watchlistSymbols]
  );

  const fetchWatchlistCorrelations = useCallback(async () => {
    const clean = watchlistSymbols.map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (clean.length < 2) {
      setCorrelationMatrix(null);
      setCorrelationError(null);
      return;
    }
    const seq = ++corrReqSeq.current;
    setIsLoadingCorrelations(true);
    setCorrelationError(null);
    try {
      const res = await fetchWatchlistCorrelationMatrix(clean, lookbackDays);
      if (seq === corrReqSeq.current) {
        setCorrelationMatrix(res);
      }
    } catch (e: any) {
      if (seq === corrReqSeq.current) {
        setCorrelationError(e?.message || 'Unable to compute watchlist correlation matrix.');
      }
    } finally {
      if (seq === corrReqSeq.current) {
        setIsLoadingCorrelations(false);
      }
    }
  }, [watchlistSymbols, lookbackDays]);

  // Keep factor covariance aligned with active book and selected lookback window
  useEffect(() => {
    void fetchRisk();
  }, [activeBookSignature, lookbackDays, fetchRisk]);

  // Keep multi-scenario shock sensitivity heatmap aligned with book, lookback, studentTDof, horizon
  useEffect(() => {
    void fetchShockMatrix();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBookSignature, lookbackDays, studentTDof, horizonDays]);

  // Keep watchlist correlation matrix aligned with selected watchlist symbols and lookback window
  useEffect(() => {
    void fetchWatchlistCorrelations();
  }, [watchlistSignature, lookbackDays, fetchWatchlistCorrelations]);

  // Run Monte Carlo on initial mount & active book change
  useEffect(() => {
    void executeMonteCarlo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBookSignature]);

  // Fetch live policy & liquidity backdrop for active book
  useEffect(() => {
    let cancelled = false;
    void fetchProcessedMarketBriefing({ portfolio: activePortfolio })
      .then((res) => {
        if (!cancelled) setMarketBriefing(res);
      })
      .catch(() => {
        // non-blocking backdrop
      });
    return () => {
      cancelled = true;
    };
  }, [activeBookSignature, activePortfolio]);

  const handleSelectPreset = (preset: StressPresetDefinition) => {
    setProjectionMode('STRESS');
    setPresetId(preset.id);
    setMarketShockPct(preset.marketShockPct);
    setRateShockBps(preset.rateShockBps);
    setLiquidityFreezePct(preset.liquidityFreezePct);
    setLoadedSnapshotLabel(null);
    setIsStressDirty(true);
  };

  const handleApplyScenarioFromHeatmap = (scenarioId: StressScenarioPresetId) => {
    const preset = RISK_OS_STRESS_PRESETS.find((p) => p.id === scenarioId);
    if (!preset) return;
    setProjectionMode('STRESS');
    setPresetId(preset.id);
    setMarketShockPct(preset.marketShockPct);
    setRateShockBps(preset.rateShockBps);
    setLiquidityFreezePct(preset.liquidityFreezePct);
    setLoadedSnapshotLabel(null);
    setIsStressDirty(false);
    void (async () => {
      if (activePortfolio.positions.length === 0) return;
      const seq = ++stressReqSeq.current;
      setIsLoadingStress(true);
      setStressError(null);
      try {
        const res = await runStressSimulation({
          portfolio: activePortfolio,
          projectionMode: 'STRESS',
          lookbackDays,
          studentTDof,
          presetId: preset.id,
          horizonDays,
          pathsCount,
          customMarketShockPct: preset.marketShockPct,
          customRateShockBps: preset.rateShockBps,
          customLiquidityFreezePct: preset.liquidityFreezePct
        });
        if (seq === stressReqSeq.current) {
          setStressResult(res);
        }
      } catch (e: any) {
        if (seq === stressReqSeq.current) {
          setStressError(e?.message || 'NEPSE Monte Carlo simulation failed.');
        }
      } finally {
        if (seq === stressReqSeq.current) {
          setIsLoadingStress(false);
        }
      }
    })();
  };

  const handleCustomSliderChange = (
    field: 'market' | 'rate' | 'liquidity' | 'horizon' | 'paths',
    val: number
  ) => {
    if (field === 'market') {
      setProjectionMode('STRESS');
      setPresetId('CUSTOM');
      setMarketShockPct(val);
    } else if (field === 'rate') {
      setProjectionMode('STRESS');
      setPresetId('CUSTOM');
      setRateShockBps(val);
    } else if (field === 'liquidity') {
      setProjectionMode('STRESS');
      setPresetId('CUSTOM');
      setLiquidityFreezePct(val);
    } else if (field === 'horizon') {
      setHorizonDays(val);
    } else if (field === 'paths') {
      setPathsCount(val);
    }
    setLoadedSnapshotLabel(null);
    setIsStressDirty(true);
  };

  const handleResetDefaults = () => {
    const def = RISK_OS_STRESS_PRESETS[0];
    setProjectionMode('STRESS');
    setLookbackDays(130);
    setStudentTDof(5);
    setPresetId(def.id);
    setMarketShockPct(def.marketShockPct);
    setRateShockBps(def.rateShockBps);
    setLiquidityFreezePct(def.liquidityFreezePct);
    setHorizonDays(20);
    setPathsCount(1200);
    setLoadedSnapshotLabel(null);
    setIsStressDirty(true);
  };

  const updateCustomBook = (next: IntelligencePortfolioInput) => {
    const clamped: IntelligencePortfolioInput = {
      ...next,
      name: (next.name || 'Custom NEPSE Portfolio').slice(0, 80),
      source: 'CUSTOM',
      cashNpr: Math.max(0, Math.min(10_000_000_000, Number(next.cashNpr || 0))),
      positions: (next.positions || []).slice(0, 60)
    };
    setCustomBook(clamped);
    saveCustomPortfolioLocal(clamped);
  };

  const handleAddPosition = () => {
    const sym = addSymbol.trim().toUpperCase();
    const stk = stocks.find((s) => s.symbol === sym);
    if (!stk || addShares <= 0) return;

    const basePositions = sourceMode === 'CUSTOM' ? customBook.positions : activePortfolio.positions;
    const baseCash = sourceMode === 'CUSTOM' ? customBook.cashNpr : activePortfolio.cashNpr;
    const baseName = sourceMode === 'CUSTOM' ? customBook.name : `${activePortfolio.name} (Edited)`;

    const cost = stk.ltp;
    const exists = basePositions.find((p) => p.symbol === sym);
    const nextPositions = exists
      ? basePositions.map((p) =>
          p.symbol === sym
            ? { ...p, shares: p.shares + addShares, avgCostNpr: Math.round(cost * 100) / 100 }
            : p
        )
      : [
          ...basePositions,
          { symbol: sym, shares: Math.round(addShares), avgCostNpr: Math.round(cost * 100) / 100 }
        ];

    updateCustomBook({
      id: customBook.id || 'custom_primary',
      name: baseName.slice(0, 80),
      source: 'CUSTOM',
      cashNpr: baseCash,
      positions: nextPositions
    });
    setSourceMode('CUSTOM');
  };

  const handleRemovePosition = (sym: string) => {
    const basePositions = sourceMode === 'CUSTOM' ? customBook.positions : activePortfolio.positions;
    const baseCash = sourceMode === 'CUSTOM' ? customBook.cashNpr : activePortfolio.cashNpr;
    const baseName = sourceMode === 'CUSTOM' ? customBook.name : `${activePortfolio.name} (Edited)`;

    updateCustomBook({
      id: customBook.id || 'custom_primary',
      name: baseName.slice(0, 80),
      source: 'CUSTOM',
      cashNpr: baseCash,
      positions: basePositions.filter((p) => p.symbol !== sym)
    });
    setSourceMode('CUSTOM');
  };

  const handleCloudSignIn = async () => {
    setCloudStatus(null);
    setSimStatus(null);
    setIsSyncingCloud(true);
    try {
      const user = await signInWithGoogleWorkspace();
      if (user?.emailVerified) {
        setVerifiedEmail(user.email || 'Verified User');
        await Promise.all([refreshCloudBooks(true), refreshSavedSimulations()]);
        setCloudStatus({ type: 'ok', message: 'Connected to Firestore workspace.' });
      }
    } catch (e: any) {
      setCloudStatus({
        type: 'err',
        message: e?.message || 'Google sign-in canceled or unavailable.'
      });
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const handleSaveToCloud = async () => {
    setCloudStatus(null);
    setIsSyncingCloud(true);
    try {
      if (!auth.currentUser?.emailVerified) {
        const user = await signInWithGoogleWorkspace();
        if (!user?.emailVerified) {
          setCloudStatus({
            type: 'err',
            message: 'Verified Google sign-in required to save portfolios to Firestore.'
          });
          return;
        }
      }

      const bookToSave: IntelligencePortfolioInput = {
        ...activePortfolio,
        id:
          sourceMode === 'CLOUD' && selectedCloudId
            ? selectedCloudId
            : `riskos_${activePortfolio.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32) || 'book'}`,
        name: (activePortfolio.name || 'Risk OS Portfolio').trim().slice(0, 80),
        positions: activePortfolio.positions.slice(0, 60)
      };

      const savedId = await saveIntelligencePortfolioToCloud(bookToSave);
      if (savedId) {
        await refreshCloudBooks(false);
        setSelectedCloudId(savedId);
        setSourceMode('CLOUD');
        setCloudStatus({
          type: 'ok',
          message: `Saved "${bookToSave.name}" to Firestore.`
        });
      }
    } catch (e: any) {
      setCloudStatus({
        type: 'err',
        message: e?.message || 'Failed to save portfolio to Firestore.'
      });
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const handleDeleteCloudBook = async (id: string) => {
    if (!id) return;
    setIsSyncingCloud(true);
    setCloudStatus(null);
    try {
      await deleteIntelligencePortfolioFromCloud(id);
      const remaining = cloudBooks.filter((b) => b.id !== id);
      setCloudBooks(remaining);
      if (remaining.length > 0) {
        setSelectedCloudId(remaining[0].id);
      } else {
        setSelectedCloudId('');
        setSourceMode('DEMAT');
      }
      setCloudStatus({ type: 'ok', message: 'Removed portfolio from Firestore.' });
    } catch (e: any) {
      setCloudStatus({
        type: 'err',
        message: e?.message || 'Failed to delete Firestore portfolio.'
      });
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const handleSaveMonteCarloSnapshot = async () => {
    if (!stressResult || stressResult.percentilePaths.length === 0) return;
    setSimStatus(null);
    setIsSyncingSim(true);
    try {
      if (!auth.currentUser?.emailVerified) {
        const user = await signInWithGoogleWorkspace();
        if (!user?.emailVerified) {
          setSimStatus({
            type: 'err',
            message: 'Verified Google sign-in required to save simulation snapshots.'
          });
          return;
        }
      }

      const defaultLabel =
        snapshotLabelInput.trim() ||
        `${activePortfolio.name.slice(0, 24)} · ${
          projectionMode === 'BASELINE' ? 'Baseline' : presetId.replace(/_/g, ' ')
        } · ν=${studentTDof}`.slice(0, 80);

      const savedId = await saveRiskSimulationToCloud({
        label: defaultLabel,
        portfolioName: activePortfolio.name.slice(0, 80),
        projectionMode: stressResult.projectionMode || projectionMode,
        presetId: stressResult.scenario.id,
        lookbackDays: stressResult.lookbackDays || lookbackDays,
        studentTDof: stressResult.studentTDof || studentTDof,
        horizonDays: stressResult.horizonDays,
        pathsCount: stressResult.pathsCount,
        marketShockPct:
          (stressResult.projectionMode || projectionMode) === 'BASELINE' ? 0 : marketShockPct,
        rateShockBps:
          (stressResult.projectionMode || projectionMode) === 'BASELINE' ? 0 : rateShockBps,
        liquidityFreezePct:
          (stressResult.projectionMode || projectionMode) === 'BASELINE' ? 0 : liquidityFreezePct,
        startingNavNpr: stressResult.startingNavNpr,
        medianNavNpr: stressResult.shockedMedianNavNpr,
        var95HorizonPct: stressResult.var95HorizonPct,
        cvar99HorizonPct: stressResult.cvar99HorizonPct,
        expectedReturnPct: stressResult.expectedReturnPct,
        circuitLockFreqPct: stressResult.circuitLockFrequencyPct,
        percentilePaths: stressResult.percentilePaths
      });

      if (savedId) {
        await refreshSavedSimulations();
        setSelectedSimId(savedId);
        setSnapshotLabelInput('');
        setSimStatus({
          type: 'ok',
          message: `Saved snapshot "${defaultLabel}" to Firestore.`
        });
      }
    } catch (e: any) {
      setSimStatus({
        type: 'err',
        message: e?.message || 'Failed to save simulation snapshot.'
      });
    } finally {
      setIsSyncingSim(false);
    }
  };

  const handleLoadSnapshot = (simId: string) => {
    setSelectedSimId(simId);
    const snap = savedSimulations.find((s) => s.id === simId);
    if (!snap) return;

    const safeLookback = ([30, 60, 90, 130].includes(snap.lookbackDays)
      ? snap.lookbackDays
      : 130) as LookbackWindowDays;
    const safeDof = ([3, 5, 8, 12, 30].includes(snap.studentTDof)
      ? snap.studentTDof
      : 5) as StudentTDof;

    setProjectionMode(snap.projectionMode);
    setLookbackDays(safeLookback);
    setStudentTDof(safeDof);
    setPresetId(snap.presetId);
    setMarketShockPct(snap.marketShockPct);
    setRateShockBps(snap.rateShockBps);
    setLiquidityFreezePct(snap.liquidityFreezePct);
    setHorizonDays(snap.horizonDays);
    setPathsCount(snap.pathsCount);
    setIsStressDirty(false);
    setLoadedSnapshotLabel(snap.label);

    const lastPt = snap.percentilePaths[snap.percentilePaths.length - 1];
    const p5Pct = lastPt?.p5ReturnPct ?? -snap.var95HorizonPct;
    const p95Pct = lastPt?.p95ReturnPct ?? snap.expectedReturnPct;

    setStressResult((prev) => ({
      computedAt: snap.savedAtIso,
      asOfDate: snap.savedAtIso.slice(0, 10),
      projectionMode: snap.projectionMode,
      lookbackDays: snap.lookbackDays,
      studentTDof: snap.studentTDof,
      scenario: {
        id: snap.presetId,
        title:
          snap.projectionMode === 'BASELINE'
            ? 'Baseline Historical Drift Projection'
            : RISK_OS_STRESS_PRESETS.find((p) => p.id === snap.presetId)?.label || snap.label,
        category: 'CUSTOM',
        description: `Archived Firestore run (${snap.label})`,
        marketShockPct: snap.marketShockPct,
        rateShockBps: snap.rateShockBps,
        liquidityHaircutPct: snap.liquidityFreezePct,
        volMultiplier: snap.projectionMode === 'BASELINE' ? 1.0 : 1.45
      },
      horizonDays: snap.horizonDays,
      pathsCount: snap.pathsCount,
      startingNavNpr: snap.startingNavNpr,
      shockedMedianNavNpr: snap.medianNavNpr,
      shockedP5NavNpr: Math.round(snap.startingNavNpr * (1 + p5Pct / 100)),
      shockedP95NavNpr: Math.round(snap.startingNavNpr * (1 + p95Pct / 100)),
      expectedReturnPct: snap.expectedReturnPct,
      var95HorizonPct: snap.var95HorizonPct,
      var95HorizonNpr: Math.round((snap.startingNavNpr * snap.var95HorizonPct) / 100),
      var99HorizonPct: snap.var95HorizonPct,
      var99HorizonNpr: Math.round((snap.startingNavNpr * snap.var95HorizonPct) / 100),
      cvar99HorizonPct: snap.cvar99HorizonPct,
      cvar99HorizonNpr: Math.round((snap.startingNavNpr * snap.cvar99HorizonPct) / 100),
      circuitLockFrequencyPct: snap.circuitLockFreqPct,
      circuitLockedSymbols: prev?.circuitLockedSymbols || [],
      stressedDaysToLiquidate: prev?.stressedDaysToLiquidate || 0,
      percentilePaths: snap.percentilePaths,
      positionImpacts: prev?.positionImpacts || [],
      sectorImpacts: prev?.sectorImpacts || []
    }));
  };

  const handleDeleteSavedSnapshot = async (simId: string) => {
    if (!simId) return;
    setIsSyncingSim(true);
    setSimStatus(null);
    try {
      await deleteRiskSimulationFromCloud(simId);
      const remaining = savedSimulations.filter((s) => s.id !== simId);
      setSavedSimulations(remaining);
      setSelectedSimId(remaining[0]?.id || '');
      if (loadedSnapshotLabel && savedSimulations.find((s) => s.id === simId)?.label === loadedSnapshotLabel) {
        setLoadedSnapshotLabel(null);
      }
      setSimStatus({ type: 'ok', message: 'Deleted saved Monte Carlo snapshot.' });
    } catch (e: any) {
      setSimStatus({
        type: 'err',
        message: e?.message || 'Failed to delete saved snapshot.'
      });
    } finally {
      setIsSyncingSim(false);
    }
  };

  const approxNav = useMemo(() => {
    let nav = activePortfolio.cashNpr;
    for (const p of activePortfolio.positions) {
      const stk = stocks.find((s) => s.symbol === p.symbol);
      nav += p.shares * (stk?.ltp || p.avgCostNpr || 0);
    }
    return nav;
  }, [activePortfolio, stocks]);

  return (
    <div className="space-y-4 pb-10">
      {/* Risk OS Top View Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800 pb-3">
        <div>
          <h1 className="text-base font-display font-bold text-white flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-sky-400" />
            <span>Risk OS</span>
          </h1>
          <p className="text-xs font-mono text-stone-400 mt-0.5">
            Multi-factor NEPSE portfolio attribution &amp; calibrated Student-t Monte Carlo command desk
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono text-stone-300 flex-wrap">
          <span className="tabular-nums">
            Book: <strong className="text-white">{activePortfolio.name}</strong> ·{' '}
            <span className="text-sky-300">{formatNprCompact(approxNav)}</span>
          </span>
          <button
            type="button"
            onClick={() => void fetchRisk()}
            disabled={isLoadingRisk}
            className="px-2.5 py-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${isLoadingRisk ? 'animate-spin text-sky-400' : ''}`} />
            <span>Recalculate Risk</span>
          </button>
        </div>
      </div>

      {/* Split Command Desk: Left Command Rail + Right Analytical Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT COMMAND RAIL */}
        <aside className="lg:col-span-4 xl:col-span-3 space-y-4 lg:sticky lg:top-4">
          {/* Saved Portfolio Source & Cloud Firestore Switcher */}
          <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-800">
              <div>
                <h2 className="text-sm font-semibold text-white">Portfolio Source</h2>
                <p className="text-[11px] font-mono text-stone-400">
                  {activePortfolio.positions.length} holdings · Cash {formatNprCompact(activePortfolio.cashNpr)}
                </p>
              </div>
              {verifiedEmail ? (
                <button
                  type="button"
                  onClick={() => void handleSaveToCloud()}
                  disabled={isSyncingCloud || activePortfolio.positions.length === 0}
                  className="px-2.5 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-xs font-mono text-sky-300 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>{isSyncingCloud ? 'Saving...' : 'Save Book'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleCloudSignIn()}
                  disabled={isSyncingCloud}
                  className="px-2.5 py-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-700 text-xs font-mono text-sky-300 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Load Cloud Books</span>
                </button>
              )}
            </div>

            {/* Source Selector Tabs */}
            <div className="grid grid-cols-2 gap-1.5 text-xs font-mono">
              <button
                type="button"
                onClick={() => {
                  if (!verifiedEmail) {
                    void handleCloudSignIn();
                  } else {
                    setSourceMode('CLOUD');
                  }
                }}
                className={`py-1.5 px-2 rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  sourceMode === 'CLOUD'
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                    : 'bg-stone-950 border-stone-800 text-stone-400 hover:text-stone-200'
                }`}
              >
                Firestore ({cloudBooks.length})
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('DEMAT')}
                className={`py-1.5 px-2 rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  sourceMode === 'DEMAT'
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                    : 'bg-stone-950 border-stone-800 text-stone-400 hover:text-stone-200'
                }`}
              >
                TMS DEMAT ({dematBook.positions.length})
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('WATCHLIST')}
                className={`py-1.5 px-2 rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  sourceMode === 'WATCHLIST'
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                    : 'bg-stone-950 border-stone-800 text-stone-400 hover:text-stone-200'
                }`}
              >
                Watchlist ({watchlistBook.positions.length})
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('CUSTOM')}
                className={`py-1.5 px-2 rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  sourceMode === 'CUSTOM'
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                    : 'bg-stone-950 border-stone-800 text-stone-400 hover:text-stone-200'
                }`}
              >
                Custom ({customBook.positions.length})
              </button>
            </div>

            {/* Firestore Saved Books Picker */}
            {sourceMode === 'CLOUD' && verifiedEmail && (
              <div className="space-y-1.5 pt-1">
                {cloudBooks.length === 0 ? (
                  <p className="text-[11px] font-mono text-stone-400">
                    No portfolios saved to Firestore yet. Click &ldquo;Save Book&rdquo; above to persist your active book.
                  </p>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Select Firestore portfolio"
                      value={selectedCloudId}
                      onChange={(e) => setSelectedCloudId(e.target.value)}
                      className="flex-1 min-w-0 bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 text-xs font-mono text-white outline-none focus:border-sky-500"
                    >
                      {cloudBooks.map((book) => (
                        <option key={book.id} value={book.id}>
                          {book.name} ({book.positions.length})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCloudBook(selectedCloudId)}
                      disabled={!selectedCloudId || isSyncingCloud}
                      title="Delete selected cloud book"
                      className="p-1.5 rounded bg-stone-950 hover:bg-rose-500/20 border border-stone-800 text-stone-400 hover:text-rose-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {cloudStatus && (
              <div
                className={`text-[11px] font-mono ${
                  cloudStatus.type === 'err' ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {cloudStatus.message}
              </div>
            )}

            {/* Toggle Inline Holding Editor */}
            <div className="pt-1 border-t border-stone-800/70">
              <button
                type="button"
                onClick={() => setEditorOpen((v) => !v)}
                className="w-full py-1.5 px-2.5 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-xs font-mono text-stone-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {editorOpen ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Close Holdings Editor</span>
                  </>
                ) : (
                  <>
                    <Edit3 className="w-3.5 h-3.5 text-sky-400" />
                    <span>Modify Portfolio Holdings</span>
                  </>
                )}
              </button>
            </div>

            {editorOpen && (
              <div className="space-y-2.5 pt-2 border-t border-stone-800 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-mono text-stone-400 mb-1">Book Name</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={sourceMode === 'CUSTOM' ? customBook.name : activePortfolio.name}
                      onChange={(e) => {
                        updateCustomBook({
                          ...activePortfolio,
                          id: customBook.id || 'custom_primary',
                          name: e.target.value
                        });
                        setSourceMode('CUSTOM');
                      }}
                      className="w-full bg-stone-950 border border-stone-800 rounded px-2 py-1 font-mono text-white outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-stone-400 mb-1">Cash (NPR)</label>
                    <input
                      type="number"
                      min={0}
                      step={10000}
                      value={sourceMode === 'CUSTOM' ? customBook.cashNpr : activePortfolio.cashNpr}
                      onChange={(e) => {
                        updateCustomBook({
                          ...activePortfolio,
                          id: customBook.id || 'custom_primary',
                          cashNpr: Math.max(0, Number(e.target.value) || 0)
                        });
                        setSourceMode('CUSTOM');
                      }}
                      className="w-full bg-stone-950 border border-stone-800 rounded px-2 py-1 font-mono text-white outline-none focus:border-sky-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-1.5 items-end">
                  <div className="col-span-5">
                    <label className="block text-[10px] font-mono text-stone-400 mb-1">Ticker</label>
                    <select
                      value={addSymbol}
                      onChange={(e) => setAddSymbol(e.target.value)}
                      className="w-full bg-stone-950 border border-stone-800 rounded px-1.5 py-1 font-mono text-white outline-none"
                    >
                      {stocks.slice(0, 120).map((s) => (
                        <option key={s.symbol} value={s.symbol}>
                          {s.symbol} ({s.ltp.toFixed(0)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-3">
                    <label className="block text-[10px] font-mono text-stone-400 mb-1">Shares</label>
                    <input
                      type="number"
                      min={10}
                      step={10}
                      value={addShares}
                      onChange={(e) => setAddShares(Math.max(10, Number(e.target.value) || 10))}
                      className="w-full bg-stone-950 border border-stone-800 rounded px-1.5 py-1 font-mono text-white outline-none"
                    />
                  </div>
                  <div className="col-span-4">
                    <button
                      type="button"
                      onClick={handleAddPosition}
                      className="w-full py-1 px-2 rounded bg-sky-500 hover:bg-sky-400 text-black font-mono font-semibold text-xs inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>
                  </div>
                </div>

                <div className="max-h-36 overflow-y-auto divide-y divide-stone-800/70 border border-stone-800 rounded bg-stone-950/60">
                  {activePortfolio.positions.map((pos) => (
                    <div
                      key={pos.symbol}
                      className="px-2.5 py-1.5 flex items-center justify-between text-[11px] font-mono"
                    >
                      <span className="text-stone-200">
                        <strong className="text-white">{pos.symbol}</strong> · {pos.shares.toLocaleString()} sh
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemovePosition(pos.symbol)}
                        aria-label={`Remove ${pos.symbol}`}
                        className="text-stone-500 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Macro Stress & Student-t Monte Carlo Calibration Controls */}
          <StressControlPanel
            projectionMode={projectionMode}
            onChangeProjectionMode={(mode) => {
              setProjectionMode(mode);
              setLoadedSnapshotLabel(null);
              setIsStressDirty(true);
            }}
            lookbackDays={lookbackDays}
            onChangeLookbackDays={(days) => {
              setLookbackDays(days);
              setLoadedSnapshotLabel(null);
              setIsStressDirty(true);
            }}
            studentTDof={studentTDof}
            onChangeStudentTDof={(dof) => {
              setStudentTDof(dof);
              setLoadedSnapshotLabel(null);
              setIsStressDirty(true);
            }}
            presetId={presetId}
            onSelectPreset={handleSelectPreset}
            marketShockPct={marketShockPct}
            onChangeMarketShockPct={(v) => handleCustomSliderChange('market', v)}
            rateShockBps={rateShockBps}
            onChangeRateShockBps={(v) => handleCustomSliderChange('rate', v)}
            liquidityFreezePct={liquidityFreezePct}
            onChangeLiquidityFreezePct={(v) => handleCustomSliderChange('liquidity', v)}
            horizonDays={horizonDays}
            onChangeHorizonDays={(v) => handleCustomSliderChange('horizon', v)}
            pathsCount={pathsCount}
            onChangePathsCount={(v) => handleCustomSliderChange('paths', v)}
            isDirty={isStressDirty}
            isSimulating={isLoadingStress}
            hasPortfolioHoldings={activePortfolio.positions.length > 0}
            onRunSimulation={() => void executeMonteCarlo()}
            onResetDefaults={handleResetDefaults}
          />

          {/* Saved Monte Carlo Snapshots (Firestore Persistence) */}
          <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-800">
              <div className="flex items-center gap-2 min-w-0">
                <History className="w-4 h-4 text-sky-400 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-white truncate">Saved Monte Carlo Runs</h2>
                  <p className="text-[11px] font-mono text-stone-400">
                    {verifiedEmail ? `${savedSimulations.length} snapshots in Firestore` : 'Sign in to archive runs'}
                  </p>
                </div>
              </div>
            </div>

            {verifiedEmail ? (
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    maxLength={80}
                    value={snapshotLabelInput}
                    onChange={(e) => setSnapshotLabelInput(e.target.value)}
                    placeholder="Label run (optional)..."
                    className="flex-1 min-w-0 bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white placeholder-stone-500 outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveMonteCarloSnapshot()}
                    disabled={isSyncingSim || !stressResult || stressResult.percentilePaths.length === 0}
                    className="px-2.5 py-1.5 rounded bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-black font-mono font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    <span>{isSyncingSim ? 'Saving...' : 'Save Run'}</span>
                  </button>
                </div>

                {savedSimulations.length > 0 ? (
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Reload saved Monte Carlo run"
                      value={selectedSimId}
                      onChange={(e) => handleLoadSnapshot(e.target.value)}
                      className="flex-1 min-w-0 bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
                    >
                      {savedSimulations.map((sim) => (
                        <option key={sim.id} value={sim.id}>
                          {sim.label} ({sim.expectedReturnPct >= 0 ? '+' : ''}
                          {sim.expectedReturnPct.toFixed(1)}%)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSavedSnapshot(selectedSimId)}
                      disabled={!selectedSimId || isSyncingSim}
                      title="Delete saved Monte Carlo run"
                      className="p-1.5 rounded bg-stone-950 hover:bg-rose-500/20 border border-stone-800 text-stone-400 hover:text-rose-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] font-mono text-stone-400">
                    Run a Monte Carlo scenario and click &ldquo;Save Run&rdquo; to archive trajectories &amp; parameters.
                  </p>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleCloudSignIn()}
                disabled={isSyncingCloud}
                className="w-full py-1.5 px-3 rounded bg-stone-950 hover:bg-stone-800 border border-stone-700 text-xs font-mono text-sky-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In to Save &amp; Reload Runs</span>
              </button>
            )}

            {simStatus && (
              <div
                className={`text-[11px] font-mono ${
                  simStatus.type === 'err' ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {simStatus.message}
              </div>
            )}
          </div>
        </aside>

        {/* RIGHT ANALYTICAL STAGE */}
        <section className="lg:col-span-8 xl:col-span-9 min-w-0 space-y-4">
          {marketBriefing && (
            <div className="bg-stone-900/75 border border-stone-800 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="inline-flex items-center gap-1.5 text-sky-300 font-semibold">
                    <Compass className="w-3.5 h-3.5" />
                    <span>Live Policy &amp; Liquidity Context</span>
                  </span>
                  <span className="text-stone-600">·</span>
                  <span
                    className={
                      marketBriefing.policyBackdropLabel === 'SUPPORTIVE'
                        ? 'text-emerald-400 font-semibold'
                        : marketBriefing.policyBackdropLabel === 'TIGHTENING'
                        ? 'text-rose-400 font-semibold'
                        : 'text-amber-300 font-semibold'
                    }
                  >
                    {marketBriefing.policyBackdropLabel}
                  </span>
                  <span className="text-stone-600">·</span>
                  <span className="text-stone-400">{marketBriefing.marketDirectionLabel}</span>
                </div>
                <p className="text-xs text-stone-200 leading-relaxed">
                  {marketBriefing.policyPlainSummary}
                </p>
                <p className="text-[11px] text-stone-400">{marketBriefing.suggestedStressReason}</p>
              </div>

              <button
                type="button"
                onClick={() => handleApplyScenarioFromHeatmap(marketBriefing.suggestedStressPresetId)}
                disabled={isLoadingStress}
                className="px-3 py-1.5 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/50 text-sky-300 font-mono text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Apply Recommended Stress Test</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <RiskOsAnalyticsStage
            activeStageTab={activeStageTab}
            onSelectStageTab={setActiveStageTab}
            activePortfolio={activePortfolio}
            risk={riskPayload}
            isLoadingRisk={isLoadingRisk}
            riskError={riskError}
            onRetryRisk={() => void fetchRisk()}
            stress={stressResult}
            isLoadingStress={isLoadingStress}
            stressError={stressError}
            isStressStale={isStressDirty}
            loadedSnapshotLabel={loadedSnapshotLabel}
            onClearLoadedSnapshot={() => void executeMonteCarlo()}
            onRetryStress={() => void executeMonteCarlo()}
            shockMatrix={shockMatrix}
            isLoadingShockMatrix={isLoadingShockMatrix}
            shockMatrixError={shockMatrixError}
            activeScenarioId={presetId}
            onRetryShockMatrix={() => void fetchShockMatrix()}
            onSelectScenarioColumn={handleApplyScenarioFromHeatmap}
            watchlistSymbols={watchlistSymbols}
            stocks={stocks}
            lookbackDays={lookbackDays}
            onChangeLookbackDays={(days) => {
              setLookbackDays(days);
              setLoadedSnapshotLabel(null);
              setIsStressDirty(true);
            }}
            correlationMatrix={correlationMatrix}
            isLoadingCorrelations={isLoadingCorrelations}
            correlationError={correlationError}
            onRetryCorrelations={() => void fetchWatchlistCorrelations()}
            onToggleWatchlist={onToggleWatchlist}
            onInspectTicker={onInspectTicker}
            onOpenChart={onOpenChart}
          />
        </section>
      </div>
    </div>
  );
};
