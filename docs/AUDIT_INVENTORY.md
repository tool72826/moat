# Audit Inventory

**Generated:** 2026-12-30 (includes `.github/` and `marketDataService.ts` read-attempt record)  
**Verified Git repo tree:** `tool72826/moat@22907d4c99f20db3eed067002022bac0c520708c` (`truncated: false`, `279` total repo entries)  
**Scope:** Every file in `src/`, `server/`, `scripts/`, `db/`, `config/`, and `.github/`. Git blob SHA-1 computed locally as `sha1("blob " + bytes + "\0" + content)`.

## Verified Repo Tree vs Local Workspace Tree

| Tree | Files (6 roots) | Bytes | Notes |
|---|---:|---:|---|
| **Verified `IN_GIT` (`tool72826/moat@22907d4c`)** | 198 | 4,241,436 | Committed source, scripts, config, `db/engine/` audits, and `.github/` (7 files / 11,317 bytes). **0** `server/cache/` files exist in Git (`HTTP 404`). Missing locally: 0. Local SHA drifts vs HEAD: 0. |
| **`LOCAL_ONLY` (workspace only, NOT in Git)** | 61 | 114,982,440 | All `server/cache/*` raw JSON/SQLite files. **Zero committed — NOT durable.** |
| **Combined local workspace total** | 259 | 119,223,876 | Sum of `IN_GIT` + `LOCAL_ONLY`. |

## Read / Unread Coverage Summary

- **Files marked `READ_BY_ARCHITECT`** (includes overlap with worker): 9
- **Files marked `READ_BY_WORKER`** (partial line-window reads noted inline): 27
- **Non-cache `IN_GIT` `UNREAD` files:** **165 files / 3,542,835 bytes (3.38 MB / 3459.8 KB)** — *prior "~300 KB" estimate was wrong by ~10×.*
- **`LOCAL_ONLY` `UNREAD` files (`server/cache/*`):** 61 files / 114,982,440 bytes
- **Total `UNREAD` (workspace):** 226 files / 118,525,275 bytes
- **`src/services/marketDataService.ts`:** **`UNREAD`** — *attempt made, extractor returned interfaces only -> UNREAD.*

> **Honesty & durability note:** Only files actually fetched/inspected are marked READ. `server/cache/` returns **404** on GitHub Contents API — all 61 files (114,982,440 bytes) are `LOCAL_ONLY`. Across committed non-cache files, **165 files (3,542,835 bytes)** remain `UNREAD`.

## Complete File Table

| File | Bytes | Git Blob SHA-1 | Persistence | Status |
|---|---:|---|---|---|
| `src/App.tsx` | 33,050 | `4a81f78f66acb1d38d7300bac5179a9a71014a0d` | IN_GIT | UNREAD |
| `src/components/brain/SectorCorrelationMatrix.tsx` | 30,453 | `6ba41e7d922530d943fb5d768a8d0df71a12e513` | IN_GIT | READ_BY_WORKER |
| `src/components/intelligence/ContagionBrainPanel.tsx` | 23,265 | `601af9f7eaa7edd56d387f13f61f1728ea3f3417` | IN_GIT | UNREAD |
| `src/components/intelligence/GuidedDeepDiveDrawer.tsx` | 30,943 | `737f8ebb49a351d8d00177855c56894eb30699ae` | IN_GIT | UNREAD |
| `src/components/intelligence/IntelligenceCoreWorkspace.tsx` | 527 | `feb29309a2388410415f638337f68c8f0f6f295c` | IN_GIT | UNREAD |
| `src/components/intelligence/MarketBriefingsPanel.tsx` | 26,929 | `7b5f92d62c528424000b24637362f162658e31fa` | IN_GIT | UNREAD |
| `src/components/intelligence/MarketPulse.tsx` | 56,756 | `5f1ffa1da462137d852588b0e91f81f32db9895b` | IN_GIT | UNREAD |
| `src/components/intelligence/PreTradeCompliancePanel.tsx` | 23,144 | `ba855bb998241e4a5272493921591049eb7c955a` | IN_GIT | UNREAD |
| `src/components/intelligence/RiskFactorMatrixPanel.tsx` | 20,275 | `e778f5f3f832f85c59af4fa760ecc6385cae6da2` | IN_GIT | UNREAD |
| `src/components/intelligence/StressMonteCarloPanel.tsx` | 25,129 | `f2cbc61f9135ded41b1a544a9a76340d9ca064b9` | IN_GIT | UNREAD |
| `src/components/news/BroadcastWatchPortal.tsx` | 35,304 | `d70ee0c9e820840f0c577de2faea8dd97b337a46` | IN_GIT | UNREAD |
| `src/components/news/CommunityVideoUploadPanel.tsx` | 11,168 | `a2bc171952f8ccc1840c9e7d99dc35ff67c600d3` | IN_GIT | UNREAD |
| `src/components/news/InAppArticleReader.tsx` | 9,745 | `8c099b74062abc6f1299b9f01add05d26527a3b1` | IN_GIT | UNREAD |
| `src/components/news/MediaIntelligenceReader.tsx` | 38,258 | `f75639d7545daacad38390cc03c506d3df733fe9` | IN_GIT | UNREAD |
| `src/components/news/NepseNewsWorkspace.tsx` | 51,473 | `dd96b211fc9d4967b19c0dd41f48c53295fa706e` | IN_GIT | UNREAD |
| `src/components/news/TickerSentimentSparkline.tsx` | 3,832 | `bb0aab2c044db65b7a5e6790c33e4369481c1980` | IN_GIT | UNREAD |
| `src/components/news/TrendingTopicsSidebar.tsx` | 6,700 | `3098a42ee174856e2c31a6dd27d0a66c5f645e82` | IN_GIT | UNREAD |
| `src/components/PulsatingDots.tsx` | 2,717 | `a2a3ba1f37be0e01dff8da79767ea2052026e9c3` | IN_GIT | UNREAD |
| `src/components/riskos/RiskCopilotPanel.tsx` | 10,212 | `8a702e8dfb377ceb2c76d99bcb6e6720b9f9f041` | IN_GIT | UNREAD |
| `src/components/riskos/RiskOsAnalyticsStage.tsx` | 43,136 | `c5058b6b1604e548ddd6557ece88e853ab2adb2e` | IN_GIT | UNREAD |
| `src/components/riskos/RiskOsWorkspace.tsx` | 53,193 | `c95b76e62e048aee2165baf54f741ec0b5fe04fe` | IN_GIT | UNREAD |
| `src/components/riskos/ShockSensitivityHeatmap.tsx` | 15,517 | `e6ba9eb9ec320595d07c96f7637a89a41972ca6e` | IN_GIT | UNREAD |
| `src/components/riskos/StressControlPanel.tsx` | 16,002 | `9fbdf2b9ee17b4924d3f57038a0cb5d9f4c14b23` | IN_GIT | UNREAD |
| `src/components/riskos/WatchlistCorrelationMatrix.tsx` | 26,441 | `99aacbe44f63bcfac02f787a817804b8b0d0c576` | IN_GIT | UNREAD |
| `src/components/strategy/InstitutionalStrategyDesk.tsx` | 49,370 | `f53024b39a62c41024e8e39d432cad93e67addf3` | IN_GIT | UNREAD |
| `src/components/strategy/StrategyAuditDrawer.tsx` | 27,401 | `50ad7ad6b637e4eede04421d39ceef05763874bb` | IN_GIT | UNREAD |
| `src/components/strategy/StrategyLabWorkspace.tsx` | 287 | `ef7a12da68be33dba4a3cc5dfdf369729e15e460` | IN_GIT | UNREAD |
| `src/components/strategy/StrategyTradeReplayChart.tsx` | 8,156 | `dc118ed826162624fdc132ea7d8514c733372321` | IN_GIT | UNREAD |
| `src/components/terminal/BrokerFloorAlertTicker.tsx` | 27,583 | `3a306c1641fc39388d132bfbdb26e5b971b80ead` | IN_GIT | UNREAD |
| `src/components/terminal/FloorsheetExplanationPanel.tsx` | 32,276 | `f6924cea14b2ee0da5bed6aeb9a9e66591a48bc2` | IN_GIT | UNREAD |
| `src/components/terminal/InstitutionalTradeAlertMenu.tsx` | 18,306 | `28b819150631df626700f223c0a77149197308e1` | IN_GIT | UNREAD |
| `src/components/terminal/MarketChartDrawer.tsx` | 10,682 | `3a931d25e9d17363c9653130dbc69068ee22ec9a` | IN_GIT | UNREAD |
| `src/components/terminal/NepseBrokerIntelligence.tsx` | 35,312 | `2942f8eaf0ecd43ea5092fc5f131227226f7af40` | IN_GIT | UNREAD |
| `src/components/terminal/NepseFinancialNewsFeed.tsx` | 15,147 | `15b99e0e98ad55dbfc38b97d3e8d324d94081ec5` | IN_GIT | UNREAD |
| `src/components/terminal/NepseHistoryTimeline.tsx` | 12,711 | `9aeab61d252197f80cc347882bf0a739f002ae38` | IN_GIT | UNREAD |
| `src/components/terminal/NepseMarketHeatmap.tsx` | 21,605 | `c0d34f63c0bffad8b24924f8bdbc523b6786f327` | IN_GIT | READ_BY_WORKER — *lines 240-420 read (rest UNREAD)* |
| `src/components/terminal/NepseOrderBook.tsx` | 20,640 | `0ad67f5079591ff8706a2ea2e7d4d73e44a6c3d8` | IN_GIT | UNREAD |
| `src/components/terminal/NepseStockHistoryModal.tsx` | 17,715 | `e76e1becec2c3ffb0ac8b8b50c524a663e72ce6a` | IN_GIT | UNREAD |
| `src/components/terminal/NepseTerminalView.tsx` | 117,272 | `45094eda7a138c407b275ab9ac433b3a0d724adb` | IN_GIT | UNREAD |
| `src/components/terminal/OneClickTradeModal.tsx` | 33,841 | `1edcb933509b68c1b057312f1e77c321d13bbe8d` | IN_GIT | UNREAD |
| `src/components/terminal/RegimeAnalysisPanel.tsx` | 31,929 | `412a5980093f849d03e6e5c38efd4ddf04554071` | IN_GIT | UNREAD |
| `src/components/terminal/RegimeCorrelationHeatmap.tsx` | 18,566 | `ecd249edb67e83a44df9bdcf67aadb2832b002b3` | IN_GIT | UNREAD |
| `src/components/terminal/RegimeProofModal.tsx` | 23,149 | `584af1618094cb3abc5352fcdd2bbd0efcb9b7db` | IN_GIT | UNREAD |
| `src/components/terminal/SeasonalEarningsHeatmap.tsx` | 23,283 | `633cc0efa91cdb9e649bd2506b0e07953aa9138c` | IN_GIT | UNREAD |
| `src/components/terminal/SectorRotationMonitor.tsx` | 30,102 | `48c2a882af8a6a2f99e799b9a1a9bb8f43f1c263` | IN_GIT | UNREAD |
| `src/components/terminal/StockContextMenu.tsx` | 4,728 | `5573302d3b0d0d776ae29b35d843d549e3573bbf` | IN_GIT | UNREAD |
| `src/components/terminal/TechnicalChartWorkspace.tsx` | 5,600 | `490fafd76967be26c9a83697408b4cb0745c96ac` | IN_GIT | UNREAD |
| `src/components/terminal/TradingViewCandlestickChart.tsx` | 66,722 | `a8d87fb136645344ee263fb934872f98f548aaf0` | IN_GIT | UNREAD |
| `src/components/terminal/VolatilityVoltmeter.tsx` | 31,409 | `87cb546272a32fc87b4a538c21bf0410eff702ad` | IN_GIT | UNREAD |
| `src/components/terminal/WatchlistTray.tsx` | 21,942 | `321eba1e935e1194ec96c964f1b88362403f57c8` | IN_GIT | UNREAD |
| `src/components/xr/AccumulationDistributionGauge.tsx` | 13,030 | `cab12d22f4d32083ef85a7cc0d2dfd51b76deac5` | IN_GIT | UNREAD |
| `src/components/xr/CompanyDossierTab.tsx` | 29,302 | `40f86f2ea90f0ab0f2d5b2b39be536a7a914b960` | IN_GIT | UNREAD |
| `src/components/xr/FundamentalsExplainerDesk.tsx` | 33,065 | `c4616adf13bafb72b834e47ca6631f51258fb17b` | IN_GIT | READ_BY_WORKER — *lines 280-310 read (rest UNREAD)* |
| `src/components/xr/MarketAlertsModal.tsx` | 15,937 | `c4fee99395242686a9e077482d92a06d5f541b52` | IN_GIT | UNREAD |
| `src/components/xr/PeerComparisonCard.tsx` | 10,210 | `e484b2743ff27424ca02cb2d2a22590ccbb993fd` | IN_GIT | UNREAD |
| `src/components/xr/PeerComparisonScatterPlot.tsx` | 50,728 | `0136f1a0bad639f5539d183a12195d94b84b5f98` | IN_GIT | READ_BY_WORKER — *lines 155-210 & 1005-1025 read (rest UNREAD)* |
| `src/components/xr/SectorPerformanceSummary.tsx` | 12,965 | `64b46a1a94af6437f141a6948baff25f75bf5d5e` | IN_GIT | UNREAD |
| `src/components/xr/SentimentAnalysisGauge.tsx` | 12,341 | `3c2b1b5149e9957eab87fc9841a41b647fb5f2cb` | IN_GIT | UNREAD |
| `src/components/xr/SmartMoneyAlertBanner.tsx` | 6,028 | `7e1ddcb8a2fb3402abf30398786c2790960d188c` | IN_GIT | UNREAD |
| `src/components/xr/StockDetailDrawer.tsx` | 111,889 | `9e5e184320a2e62f266c38410ffca478abc0e5f7` | IN_GIT | UNREAD |
| `src/components/xr/StockVsNepseComparisonCard.tsx` | 21,558 | `24e0d504c7e3d659864b3ffee6d94a86cd2e15f8` | IN_GIT | UNREAD |
| `src/components/xr/TopMarketBar.tsx` | 18,803 | `f07f88984ada2d4acf594b70787c57003a820a83` | IN_GIT | UNREAD |
| `src/components/xr/VolatilityAlertBanner.tsx` | 14,973 | `b95546fbe52914d5cf7dc1ba0eb9fe96b024c987` | IN_GIT | UNREAD |
| `src/context/DeepDiveContext.tsx` | 3,881 | `a6787fb71f8d8328ff4577dc17e907f55ab556f6` | IN_GIT | UNREAD |
| `src/data/floorsheetData.ts` | 8,458 | `a6bf9928d5b54c91749de294d12336c1792f23f8` | IN_GIT | READ_BY_WORKER |
| `src/data/nepseData.ts` | 7,109 | `cb2f251cbc284932b6ea857817bb0b3f8e3b8182` | IN_GIT | READ_BY_WORKER — *lines 1-160 read (rest UNREAD)* |
| `src/data/nepseHistoryData.ts` | 2,700 | `f5f7901d5ec797e033e56e0448f0cfb9216900fc` | IN_GIT | UNREAD |
| `src/data.ts` | 510 | `0d12b0af3084c61b313ea7db730d723357ac44cb` | IN_GIT | UNREAD |
| `src/hooks/useOverlayDismiss.ts` | 2,274 | `ab3adf77d38ae7d0d9070993d17aac1ebf96552a` | IN_GIT | UNREAD |
| `src/index.css` | 1,754 | `b85aa059c55da62de68478ca16fa44f91327afd6` | IN_GIT | UNREAD |
| `src/lib/firebase.ts` | 61,519 | `e3330147f10a86e1412e5771106f5eac6fad1cab` | IN_GIT | UNREAD |
| `src/main.tsx` | 231 | `080dac371e6d8ba952c0c9a6f668e7195d77091e` | IN_GIT | UNREAD |
| `src/ReportTemplate.tsx` | 24,001 | `ae2d831c9c7cb5a6afc766b805c2588c38a6c9ff` | IN_GIT | UNREAD |
| `src/services/algorithmicExecutionEngine.ts` | 7,700 | `8e2e51558fd123a828ca9c421519e0c9474503ea` | IN_GIT | READ_BY_ARCHITECT |
| `src/services/broadcastClient.ts` | 774 | `ca07961cf003e1ccba22c4da00706f42415e0dde` | IN_GIT | UNREAD |
| `src/services/institutionalSmartMoney.ts` | 20,997 | `95244d649414a8ac8666a5ccb0996afa7f4ae4a5` | IN_GIT | READ_BY_WORKER — *lines 1-245 & 355-545 read (rest UNREAD)* |
| `src/services/intelligenceCoreService.ts` | 14,575 | `a4401964bcd0aa288ba7a23026487af1881b5ca6` | IN_GIT | READ_BY_WORKER — *lines 60-100 read (rest UNREAD)* |
| `src/services/marketDataService.ts` | 34,768 | `8f069834f145abcf84c6ceb2feb56d827069a9ff` | IN_GIT | UNREAD — *attempt made, extractor returned interfaces only -> UNREAD* |
| `src/services/portfolioRiskEngine.ts` | 20,312 | `8169362bc185a99443d00d90715690c7d895b4eb` | IN_GIT | READ_BY_WORKER |
| `src/services/quantMathClient.ts` | 5,629 | `c3d6018e51f69058e8ac23220e01a1b930905031` | IN_GIT | UNREAD |
| `src/services/regulatoryRadarService.ts` | 2,642 | `72ce9b3b7e24224d7972ae9e284d4c2161fcc957` | IN_GIT | UNREAD |
| `src/services/reportSynthesisService.ts` | 13,334 | `f9b05a0e5ce44876e8896d8240dd7be0f2559b3c` | IN_GIT | UNREAD |
| `src/services/researchClient.ts` | 8,252 | `11e74621f0286973a323261e7ed7a5e30b3c1b98` | IN_GIT | UNREAD |
| `src/services/tmsTradeSimulator.ts` | 15,504 | `b0e564ccf51fbba11f755810cd0cc922aa409e5e` | IN_GIT | READ_BY_ARCHITECT |
| `src/types/broadcast.ts` | 2,894 | `472ca93c780989835e0c7dbf2bb703c236fadeb1` | IN_GIT | UNREAD |
| `src/types/intelligenceCore.ts` | 25,928 | `b9ae03e8f87c1082aff1542879136a2bb76a625d` | IN_GIT | UNREAD |
| `src/types/researchAndStrategy.ts` | 18,509 | `6e18fc2f8db01a46246762de91737711288e9ba3` | IN_GIT | UNREAD |
| `src/types.ts` | 891 | `32f2570c25f52180639b4955b8d2dbc9e91b885b` | IN_GIT | UNREAD |
| `src/utils/deepDiveSynthesizer.ts` | 47,332 | `b6836bdf863fb4ff2034f92f1103f9db4721b186` | IN_GIT | UNREAD |
| `src/utils/nepseCostModel.test.ts` | 5,531 | `1c6d2b34ac384a1577bd9e9f2989040cb8b64170` | IN_GIT | READ_BY_WORKER |
| `src/utils/nepseCostModel.ts` | 12,698 | `64e8d58d9e746364060a5ad64c8852176e53c043` | IN_GIT | READ_BY_WORKER |
| `src/utils/priceAdjuster.test.ts` | 4,949 | `af4a2f8b6b89f23046923bf1a822b3e9bec98348` | IN_GIT | READ_BY_WORKER |
| `src/utils/priceAdjuster.ts` | 10,718 | `1f4686db18f3754039798d75db8b460eafb49bc0` | IN_GIT | READ_BY_WORKER |
| `src/utils/regimeMarkovModel.ts` | 53,820 | `286d6b2aec89c792a244300946cd2a5be844decf` | IN_GIT | READ_BY_WORKER — *lines 225-285, 300-345, 620-710 read (rest UNREAD)* |
| `src/utils/sectorCorrelation.ts` | 10,046 | `3fcdc3c103e1c6ffcef0fd11aa756f9b64b283a6` | IN_GIT | READ_BY_WORKER |
| `src/utils/securityClassifier.ts` | 10,524 | `e93d07599e0a3a033808da4997acb3a446f90eb1` | IN_GIT | READ_BY_WORKER |
| `src/utils/sentimentAnalysis.ts` | 5,820 | `a9c83e9c9534b1b22b707d265ffb5e938218b771` | IN_GIT | UNREAD |
| `src/utils/sparklineData.ts` | 5,734 | `fbe218a443bc766d31cc04ed8caa0455c8ebccb8` | IN_GIT | UNREAD |
| `src/utils/spatialAudio.ts` | 3,522 | `0d4a17e67c16db295df35a4f48f984a2e502b7dd` | IN_GIT | UNREAD |
| `src/utils/trial0017.test.ts` | 8,382 | `73d53296708e7beeda1e63e297ff3981158861f6` | IN_GIT | READ_BY_WORKER |
| `src/utils/volatilityCalculator.ts` | 8,901 | `0287929ca860a10c5023eb079939297c8606ca22` | IN_GIT | READ_BY_WORKER |
| `server/cache/current_snapshot.json` | 383,589 | `ff1c430f1ed23d9cac4d88ef1a4b257c18e9b4eb` | LOCAL_ONLY | UNREAD |
| `server/cache/exogenous_world_context_v1.json` | 16,327 | `2a4e984c63a4c14fff3c23661a868bc114230e45` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-11-06.json` | 4,618,207 | `4fefb938d25fcde8b8a321cfade41522fdfc8379` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-11-12.json` | 4,618,207 | `4fefb938d25fcde8b8a321cfade41522fdfc8379` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-11-13.json` | 4,355,488 | `8bef94667699095628d9e7fb4921c868190c05e9` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-11-16.json` | 4,355,488 | `8bef94667699095628d9e7fb4921c868190c05e9` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-11-17.json` | 6,777,111 | `a3756e54b4bf4bbda9e9e66523932384c45d9ede` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-11-18.json` | 5,794,183 | `f93dac3b6f67026e3b7f8b2c21c9cf33dec044c6` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-11-19.json` | 5,682,795 | `7e8f11e96414dd1e7b00149908a527b94cba969d` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-14.json` | 5,054,622 | `75804e6851ba903e19f43d7d271aa1862f97f564` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-15.json` | 4,649,029 | `c80ec5917177f1338514c94bd7fb91c1fc30c9c5` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-16.json` | 4,699,683 | `6dd6e88afe57e30c10f7ee8d739cd069d300db9b` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-17.json` | 4,080,729 | `bdc01f88b63a08309e0186c8ef6ad3d76e1110c9` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-18.json` | 4,173,065 | `27f12f3b183fdf48030a54420dc4e3e0536e4434` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-21.json` | 4,820,389 | `ce0820829987b5a0bb859bbe5f5c746965f7348b` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-22.json` | 5,202,285 | `e1b604e09f699d4baf9c4fabf5fc102c7a5f57af` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-23.json` | 415,850 | `a88e743b0aac9c9ee0ce017207737687f790ead0` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-28.json` | 7,433,133 | `f02d763ef810277fdd339482078d0082bd21d8ef` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-29.json` | 6,343,691 | `1c368c012616c2b8c62832d8c76be7a5ce661db1` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_2026-12-30.json` | 6,322,686 | `b3c5dd933a43825037730a7548708bf5b025eb4f` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-14.json` | 868,133 | `ae73e0779805029ea0f9ac52e7a04bcf17193ce3` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-15.json` | 861,565 | `28b4c3f403774429ae27b97b95c7be9875b710df` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-16.json` | 853,947 | `d3f6368f51e9e964398eb86710f32e78519613b8` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-17.json` | 816,844 | `2e37c7f231db6a4292fde03cd31475a2f39bd486` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-18.json` | 820,023 | `2423cbd95206f346a79fe836ce1f8a4ef17caead` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-21.json` | 865,466 | `b6f1a9f16b216581526ee089b1cad49ed419900b` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-22.json` | 886,142 | `79f043fa9bc8334dff7b2d69a747bcab3421230c` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-23.json` | 217,135 | `52b856068a254540a090e9f50e3779b5e3086f1a` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-28.json` | 988,123 | `e1899ed9b2f029477d84266d8c775bbe1b728198` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-29.json` | 942,883 | `543719141ba84435b615e9d54d9e81b03ccc1716` | LOCAL_ONLY | UNREAD |
| `server/cache/fs_summary_2026-12-30.json` | 937,584 | `d30511df3e703e82df611a1cb3db3d1fd6bf57a2` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-03.json` | 19,095 | `7d562276e01a9d599d283446cd9a4c6d3ab2bf69` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-04.json` | 22,125 | `587921de9f247f7c7945f7faa86f472d56ade276` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-05.json` | 18,791 | `75952a85be4b5f43ab611dc78702cd59fa2a6cc2` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-06.json` | 22,980 | `24363de7a026cdce71c83a97cb7aee27bbde0fec` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-07.json` | 23,904 | `f002e7af206405a0d93dadb5ef2cf4d76588baa6` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-08.json` | 20,754 | `c370439bbe977ce1c9d3f6e5e2fa78af9797f88d` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-09.json` | 18,733 | `a92af7542c3444851c365619b3e1a2c6a2f179ed` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-10.json` | 17,658 | `6998d25ae11abc4bfc9ef5705391fe83393cce75` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-11.json` | 16,650 | `890878a8ad7cd16f04dab6fbdc23eacbb84fc2c7` | LOCAL_ONLY | UNREAD |
| `server/cache/indices_2026-12.json` | 19,681 | `2e2f5e129997dba90838ca3bb00c1c5a69d28184` | LOCAL_ONLY | UNREAD |
| `server/cache/intelligence_learning_ledger_v1.json` | 35,351 | `94806f32140d844902a10ae1eb9a6ea689395e09` | LOCAL_ONLY | UNREAD |
| `server/cache/knowledge_ledger_v1.json` | 47,193 | `56508b57ddabe223a1b3cd5e4f4fefd9322b1d49` | LOCAL_ONLY | UNREAD |
| `server/cache/latest_floorsheet.json` | 6,322,717 | `a73cda7c749c193d4173ab8d5cc5dee53aa4793c` | LOCAL_ONLY | UNREAD |
| `server/cache/lookups_bundle.json` | 2,948,954 | `fdbb2f02d69c163bae0939cbced835e44e1447a6` | LOCAL_ONLY | UNREAD |
| `server/cache/ltp_2026-08.json` | 194,581 | `9fb68175a144028b9382843b01d6bd90942bb862` | LOCAL_ONLY | UNREAD |
| `server/cache/ltp_2026-09.json` | 178,969 | `fa02ce429220f52643841aebb23b12ee6b8f136a` | LOCAL_ONLY | UNREAD |
| `server/cache/ltp_2026-10.json` | 172,890 | `528906bbcdaf79f67d4bb8bc0a271c11bd3bf22e` | LOCAL_ONLY | UNREAD |
| `server/cache/ltp_2026-11.json` | 158,300 | `a93b5cfac8d56b058dde809e839b86e35e0ff537` | LOCAL_ONLY | UNREAD |
| `server/cache/ltp_2026-12.json` | 190,105 | `c53e58a7d87d4a7501def065de94d72850f11789` | LOCAL_ONLY | UNREAD |
| `server/cache/macro_regulatory.json` | 59,063 | `569a026e307b0b2cab9f6619a00480fa0f137a5f` | LOCAL_ONLY | UNREAD |
| `server/cache/media_discovery_scheduler_v1.json` | 819 | `f1a8adc1e75ae3a36f3253cbeffc2fed54c0de15` | LOCAL_ONLY | UNREAD |
| `server/cache/multi_engine_state_v1.json` | 2,206 | `f9c32524fe6c1677882bc4e178021008127cf6c6` | LOCAL_ONLY | UNREAD |
| `server/cache/nepse_css.wasm` | 750 | `06162abc9206c6a855648ed5c0abb2fd515aa555` | LOCAL_ONLY | UNREAD |
| `server/cache/nepse_pit_datalake_v1.sqlite` | 1,003,520 | `55401185741b4d7f6d62fa7c0766c0f43783219d` | LOCAL_ONLY | UNREAD |
| `server/cache/nepse_pit_datalake_v1.sqlite-shm` | 32,768 | `801ba2097888c70b412d69831740a62efec76fa3` | LOCAL_ONLY | UNREAD |
| `server/cache/nepse_pit_datalake_v1.sqlite-wal` | 4,268,352 | `f6382b0aa411855d511532d847a8604aead52fce` | LOCAL_ONLY | UNREAD |
| `server/cache/news_broadcasts_v1.json` | 16,705 | `fadb3473d9d56b4111d659bb1ce7a32fef590323` | LOCAL_ONLY | UNREAD |
| `server/cache/python_qlib_predictions_v1.json` | 153,513 | `e81de08091597fb5b9db463bb5881686efeeac30` | LOCAL_ONLY | UNREAD |
| `server/cache/sync_meta.json` | 220 | `c34aab5a17af574ffec23dfaa14cbbcc399546b3` | LOCAL_ONLY | UNREAD |
| `server/cache/viking_price_2026-12-29.json` | 140,691 | `e69cfb0d9a8a9aa5e5c78306f32a94b516928303` | LOCAL_ONLY | UNREAD |
| `server/data/nepseHistoricalSeed.ts` | 21,512 | `ca56321d601bb64cb6202f35bdd3360f9ad1e926` | IN_GIT | UNREAD |
| `server/lib/agentClient.ts` | 12,431 | `25baadcadeee30f95765f315eab756880502d0a6` | IN_GIT | UNREAD |
| `server/lib/agentClientPerseus.ts` | 12,431 | `1cb0dadb10ba6c6fcf08c83cb7ba61185791a2cd` | IN_GIT | UNREAD |
| `server/lib/jsonExtractor.ts` | 776 | `3410c1c89ea6d824c21f269da7072cfc8161a724` | IN_GIT | UNREAD |
| `server/marketStream.ts` | 27,385 | `b13d89f7ae29053715ca0e9b3d0b8d40854b53fb` | IN_GIT | UNREAD |
| `server/python_ml/worker.py` | 25,862 | `d6b9c27c58b0b602962b3bca5876ffcda25cc6b9` | IN_GIT | UNREAD |
| `server/services/backtestEngine.ts` | 39,376 | `5b166ed5b52c08a203a1a71e28e91ffaf4c31758` | IN_GIT | UNREAD |
| `server/services/companyResearchService.ts` | 59,570 | `4d357c7256a7f034060fae33dc439b425bef49a1` | IN_GIT | UNREAD |
| `server/services/corporateIntelligenceEngine.ts` | 96,370 | `c6931503c7ee856f4e966b2f873eb6778e1e4260` | IN_GIT | UNREAD |
| `server/services/dataValidationEngine.ts` | 3,154 | `a81a5290bf350f41041f676fd3d3b5cdb552923f` | IN_GIT | UNREAD |
| `server/services/engine-core/contracts.ts` | 19,203 | `865aca63275ced6807b99a20382255d3089a99b6` | IN_GIT | UNREAD |
| `server/services/engine-core/cpcv.ts` | 6,485 | `8cd61ef26d138c52e2667ce15f2b0cc17ad28a45` | IN_GIT | UNREAD |
| `server/services/engine-core/datafloor.ts` | 12,383 | `5715cd8b2822ab2224458bf60e91398ae6f0b1ef` | IN_GIT | UNREAD |
| `server/services/engine-core/ontology.ts` | 17,667 | `ff47c6f16a9516c35220dc3180b9c81c01324ac9` | IN_GIT | UNREAD |
| `server/services/engine-core/README.md` | 4,832 | `342748855b29f51341f3dd1d99d507bbf80a15bb` | IN_GIT | UNREAD |
| `server/services/engine-core/signals.ts` | 13,542 | `3d1b15b8ac54e85846b50aa2bd26c9307f34c073` | IN_GIT | UNREAD |
| `server/services/engine-core/stats.test.ts` | 4,495 | `2e2e7e5db49828498ad9a249b7cf49879c088d7f` | IN_GIT | UNREAD |
| `server/services/engine-core/stats.ts` | 6,089 | `2f3977d5a2ec5085745600b18b2feeefc71278d4` | IN_GIT | UNREAD |
| `server/services/engine-core/trial-registry.ts` | 12,406 | `8f26c228e8f1047e74e44f15dd0ed65a765188a2` | IN_GIT | UNREAD |
| `server/services/exogenousContextEngine.ts` | 36,105 | `99adb283b186756f36fc2e455e810ef729606817` | IN_GIT | UNREAD |
| `server/services/floorsheetIntelligenceEngine.ts` | 42,850 | `e04b5fc128b9e06c10f10d5b104ac0ed97a33812` | IN_GIT | UNREAD |
| `server/services/honestValidationEngine.ts` | 19,327 | `030d25c70e89d2bd5d5d1d37f771f3bfed712b8c` | IN_GIT | UNREAD |
| `server/services/institutionalStrategyEngine.ts` | 51,131 | `2d1694cf28533a4f0e520663d3f7b63e17a17938` | IN_GIT | UNREAD |
| `server/services/intelligenceCoreEngine.ts` | 185,241 | `5198f3da9cde822b782dfa569a053e3cb4c4cf80` | IN_GIT | UNREAD |
| `server/services/macroAndExogenousConnectors.ts` | 15,561 | `6fc8e7fd6cda8c6403abb23b2b68fce5983b7cfa` | IN_GIT | UNREAD |
| `server/services/marketDataFinderEngine.ts` | 38,154 | `ca9199daa864a4104cfc31b60c275a8ce78d61aa` | IN_GIT | UNREAD |
| `server/services/marketMicrostructureEngine.ts` | 6,301 | `a2eabe8cc79d78bfdfb29cb4ad9173e8ec66f659` | IN_GIT | UNREAD |
| `server/services/marketSnapshotEngine.ts` | 1,652 | `4a3337c415aba12f480e65e8b68d262cbea963ce` | IN_GIT | UNREAD |
| `server/services/mediaDiscoveryEngine.ts` | 8,575 | `205159ca2dc7f47f4b4fed30fb89178ea9d15ced` | IN_GIT | UNREAD |
| `server/services/multiEngineQuantCore.ts` | 24,688 | `44a913460f6b3ee4a33c77cba0da4b9157bbdd06` | IN_GIT | UNREAD |
| `server/services/nepseDataLake.ts` | 46,417 | `3823ac5623ae4efbb475e67c6411bb791296013d` | IN_GIT | UNREAD |
| `server/services/nepseLiveClient.ts` | 17,067 | `1ae64125b050a810552769f8b0ad282bd13383e7` | IN_GIT | UNREAD |
| `server/services/nepseRealDataService.ts` | 122,744 | `58fa333fec50f62a391eb7d01afff9c66569ae11` | IN_GIT | UNREAD |
| `server/services/newsBroadcastEngine.ts` | 72,680 | `117c33dd43d38096b2483e2ecd59a8fe7d9d8326` | IN_GIT | UNREAD |
| `server/services/prospector/adapter.ts` | 2,788 | `f8c560e5e02176bd072ec35a3a469d59b3907db7` | IN_GIT | UNREAD |
| `server/services/prospector/announcements.ts` | 6,148 | `d42d192272bf91d34c2186a16060115019a49d51` | IN_GIT | UNREAD |
| `server/services/prospector/auditor.ts` | 8,581 | `f9d6eb7f54834ff51fcce219928578646b7e4881` | IN_GIT | UNREAD |
| `server/services/prospector/calendar.ts` | 3,919 | `cf7a822f6fa3a634e90f9e1ba549d89a9bd3f464` | IN_GIT | UNREAD |
| `server/services/prospector/extract-events.ts` | 15,853 | `2356a50376a94d1b8db777258e9e29946a4592c8` | IN_GIT | UNREAD |
| `server/services/prospector/floorsheet-archive.ts` | 10,204 | `8850d435d200e86a32ea424d22a4dde7de90a4cb` | IN_GIT | UNREAD |
| `server/services/prospector/floorsheet-live.ts` | 3,921 | `e03fe0836dda6c6c5f68875c0db378845d178ecf` | IN_GIT | UNREAD |
| `server/services/prospector/index.ts` | 2,438 | `0064676989f1ba49cfd433472e6c4a5d3337dcfe` | IN_GIT | UNREAD |
| `server/services/prospector/nepse-authed-client.ts` | 21,273 | `b60f0adc71b7d09eac6b2885ccf713d1d889541a` | IN_GIT | UNREAD |
| `server/services/prospector/ohlcv.ts` | 8,716 | `0534c850a185f4e59637b2c1d675b0549c3729e5` | IN_GIT | UNREAD |
| `server/services/prospector/README.md` | 5,873 | `57daf2a63b0c89ec4d4cd6bf61398a79aa9298cf` | IN_GIT | UNREAD |
| `server/services/prospector/sources.ts` | 6,046 | `68c230f02318fd87d822e303e21617fefa6627cc` | IN_GIT | UNREAD |
| `server/services/prospector/store.ts` | 5,759 | `f6646d418f9a8ba9024f845a693cb89b208aceb9` | IN_GIT | UNREAD |
| `server/services/prospector/types.ts` | 3,446 | `89e1724b58f5682cdc4b9f77bc8175c074a20768` | IN_GIT | UNREAD |
| `server/services/pythonQlibBridge.ts` | 13,790 | `9507b54499bc4361eb33fcb6ee80ddf49565ea2f` | IN_GIT | UNREAD |
| `server/services/quantMathEngine.ts` | 22,852 | `61de1706ee30b8cc7705adf357697d9fd1a4431d` | IN_GIT | UNREAD |
| `scripts/analyze-archive.ts` | 14,221 | `99cd81d4038974c529d711d2b73bbdb310d30d94` | IN_GIT | UNREAD |
| `scripts/analyze-calendar.ts` | 13,659 | `b10f579af9ac7466555cdbf5082b8ffb37523fd3` | IN_GIT | UNREAD |
| `scripts/analyze-capacity.ts` | 31,355 | `8c3ce07fc1db323430801249d8b896e18039b168` | IN_GIT | UNREAD |
| `scripts/analyze-correlation.ts` | 47,079 | `ca07ed1b66e8a99797d6449ba3c22cd5476726da` | IN_GIT | READ_BY_WORKER |
| `scripts/analyze-dormancy.ts` | 20,691 | `12990a426226d18ec900a588e0e0f6a2b5ff5731` | IN_GIT | UNREAD |
| `scripts/analyze-halt-causes.ts` | 21,466 | `97a8a74e188c207ef87e02a0495c64807a0431dc` | IN_GIT | READ_BY_ARCHITECT |
| `scripts/append-derive-refresh-log.ts` | 2,899 | `bdf8fe5dd31359d4c2335173258526c1bc63c142` | IN_GIT | UNREAD |
| `scripts/audit-corporate-actions.ts` | 33,828 | `e6d787e973f329597d9bdc9cb469eea04514c325` | IN_GIT | UNREAD |
| `scripts/audit-trial-0014.ts` | 31,502 | `0802c298ede0a905dba6423b3a4a6446eb6172e7` | IN_GIT | READ_BY_WORKER |
| `scripts/audit-universe-and-floorsheet.ts` | 24,504 | `f66046732bf31ee0632a37b2e7b717a0f942eb41` | IN_GIT | UNREAD |
| `scripts/backfill.ts` | 17,133 | `934bbd9b48616b59fa205fe2f494407537d45b23` | IN_GIT | UNREAD |
| `scripts/determine-adjustment.ts` | 115,662 | `5a28f6c6b61e7b8b97e37489be07ee96ab3657b4` | IN_GIT | READ_BY_ARCHITECT / READ_BY_WORKER |
| `scripts/determine-ex-date.ts` | 34,720 | `deedf1af6fccf5fa018f67e7f37505e18547b62a` | IN_GIT | UNREAD |
| `scripts/fetch-calendar.ts` | 38,701 | `83c97e1e3a7e86a2f27a1bbfdf449ffbffd78def` | IN_GIT | READ_BY_ARCHITECT |
| `scripts/fetch-history.ts` | 26,160 | `0a44d396f49e31a4339ee436ccd491bae3a1f5a6` | IN_GIT | UNREAD |
| `scripts/fetch-macro.ts` | 32,433 | `0710b96170f8bbb04c4a6fc2e88ce97aaac2be52` | IN_GIT | UNREAD |
| `scripts/fetch-mirror.ts` | 25,928 | `0ba4aa9855a08ec7461c5985be061bec93b810ad` | IN_GIT | READ_BY_WORKER |
| `scripts/fetch-nav.ts` | 12,362 | `e99d03ee43933377b2f9c600434d40dc47e96f2f` | IN_GIT | UNREAD |
| `scripts/fetch-notices.test.ts` | 1,740 | `0d4e3d904b2cafb693ada05d333d370847873c91` | IN_GIT | UNREAD |
| `scripts/fetch-notices.ts` | 24,956 | `f04bab5cf6e0971ad5bca88ce22943dc86926b12` | IN_GIT | UNREAD |
| `scripts/fetch-prices.test.ts` | 2,018 | `bc319f4f2b7bef56544f0baad8f8197457854387` | IN_GIT | UNREAD |
| `scripts/fetch-prices.ts` | 19,585 | `ba45279640eac4ae6fa33b66d045c0c4ff3b8092` | IN_GIT | UNREAD |
| `scripts/fetch-securities.ts` | 19,586 | `eb295cc70d280234931a61552533229022ddc404` | IN_GIT | READ_BY_WORKER |
| `scripts/find-ex-date-first-match.ts` | 22,572 | `b226353e1613858fedce185b86c4883d7c14d753` | IN_GIT | READ_BY_WORKER |
| `scripts/lib/input-snapshot.ts` | 4,339 | `9c244ac57c01528864a07a44b23fcf91bc96b32c` | IN_GIT | UNREAD |
| `scripts/parse-price-adjusted.ts` | 45,417 | `89202907d9d8a96c93d359c0d765a623418b1d88` | IN_GIT | UNREAD |
| `scripts/phase2-runner.ts` | 14,506 | `b8494522d81997e19fdb9b10690d4d7d3362e441` | IN_GIT | UNREAD |
| `scripts/prospector-cli.ts` | 4,893 | `f595fb322c811e432fa3732f6f678e5997ee69da` | IN_GIT | UNREAD |
| `db/engine/audit/corporate-action-determination.json` | 83,491 | `85faaf856d74b6085b1e2e5ded14a6997c864497` | IN_GIT | UNREAD |
| `db/engine/audit/corporate-action-determination.md` | 7,129 | `52c901b325c1d9e62e77731ded8267313228f516` | IN_GIT | UNREAD |
| `db/engine/audit/cost-tax-cross-check.json` | 4,622 | `35ad0a88a2c63724811a3583df39a40779f76608` | IN_GIT | UNREAD |
| `db/engine/audit/cost-tax-cross-check.md` | 4,087 | `f18c9da4ae9224c2a5dea1efd34dfdb2292f3381` | IN_GIT | READ_BY_ARCHITECT / READ_BY_WORKER |
| `db/engine/audit/floorsheet-audit.json` | 8,512 | `a004029e776526449f77f2318f7ee5995615ba95` | IN_GIT | UNREAD |
| `db/engine/audit/floorsheet-audit.md` | 3,898 | `3028e4792a2a1f699dbe66e17524006a4b5d49fc` | IN_GIT | READ_BY_ARCHITECT / READ_BY_WORKER |
| `db/engine/audit/survivorship-audit.json` | 4,507 | `8ea1975e2fe3bda9b15ce027007cc45e5a600552` | IN_GIT | UNREAD |
| `db/engine/audit/survivorship-audit.md` | 2,471 | `f4f49871377a1be4cbc6aedcbb105aaeca51db47` | IN_GIT | UNREAD |
| `db/engine/phase2-report.json` | 5,592 | `2f2f939d61a3fb8d563dbff3808c6e2169f81560` | IN_GIT | READ_BY_ARCHITECT |
| `db/engine/trials.jsonl` | 4,785 | `32755de61f52b61b115a8dd4fbbb5500dd40d181` | IN_GIT | READ_BY_ARCHITECT |
| `config/bs-ad-map.json` | 22,556 | `a6d809746ad671d9bd504b67defe8377aa07bec6` | IN_GIT | UNREAD |
| `config/README.md` | 4,630 | `daad095ea3db5976d51b3aab1a91f504b1a60508` | IN_GIT | UNREAD |
| `.github/workflows/backfill.yml` | 3,582 | `a63f300ffb956a2bda9fc47733e719d978f32c72` | IN_GIT | UNREAD |
| `.github/workflows/ci.yml` | 336 | `dd23ab8836929afe9b56373c61138fb7655a7c9b` | IN_GIT | UNREAD |
| `.github/workflows/collect.yml` | 1,668 | `132f7d27d65060af2d04001f0aa939241b8dff2a` | IN_GIT | READ_BY_WORKER |
| `.github/workflows/derive.yml` | 2,360 | `be3cca09cae87476bcb00aece56b5344baccc844` | IN_GIT | UNREAD |
| `.github/workflows/history.yml` | 1,413 | `20f4be562538157a39c8fc4bcd83d58e54fb3d08` | IN_GIT | UNREAD |
| `.github/workflows/lockfile.yml` | 583 | `d5c8e5b822a4f2d3b3ffbda12880907770773a0d` | IN_GIT | UNREAD |
| `.github/workflows/migrate.yml` | 1,375 | `e6dfb50cd02fd6e3825cc884c3789574376e6bad` | IN_GIT | UNREAD |
