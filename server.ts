import "dotenv/config";
import http from "http";
import express from "express";
import path from "path";
import fs from "fs";
import { GoogleGenAI } from "@google/genai";

import { createInteraction, streamInteraction } from "./server/lib/agentClient.ts";
import { createInteraction as createInteractionPerseus, streamInteraction as streamInteractionPerseus } from "./server/lib/agentClientPerseus.ts";
import { MarketSnapshotEngine } from "./server/services/marketSnapshotEngine.ts";
import { DataValidationEngine } from "./server/services/dataValidationEngine.ts";
import { nepseRealDataService } from "./server/services/nepseRealDataService.ts";
import { analyzeFloorsheetAndOrderBook } from "./server/services/floorsheetIntelligenceEngine.ts";
import {
  computeRegimePayloadServer,
  computeCorrelationPayloadServer,
  computeTechnicalSeriesServer,
  type TechnicalTimeFrame
} from "./server/services/quantMathEngine.ts";
import {
  getCompanyDossierServer,
  getMarketNewsFeedServer
} from "./server/services/companyResearchService.ts";
import {
  discoverTickerIntelligence,
  getCorporatePeopleForSymbol,
  vetCommunityYouTubeSubmission
} from "./server/services/corporateIntelligenceEngine.ts";
import {
  getMediaEngineStatus,
  runMediaDiscoveryCycle,
  startMediaDiscoveryScheduler,
  stopMediaDiscoveryScheduler
} from "./server/services/mediaDiscoveryEngine.ts";
import {
  runBacktestServer,
  runWalkForwardServer
} from "./server/services/backtestEngine.ts";
import {
  auditSinglePlaybookServer,
  generateInstitutionalPlaybooksServer
} from "./server/services/institutionalStrategyEngine.ts";
import {
  getDataLakeHealthSummary,
  ingestExternalBatchIntoDataLake,
  initNepseDataLake
} from "./server/services/nepseDataLake.ts";
import { syncAllExternalAndMacroFeeds } from "./server/services/macroAndExogenousConnectors.ts";
import type { PriceAdjustmentMode } from "./src/utils/priceAdjuster.ts";
import {
  getIntelligenceLearningState,
  runIntelligenceLearningCycle,
  computePortfolioFactorRiskServer,
  runPortfolioStressSimulationServer,
  computeShockSensitivityMatrixServer,
  computeWatchlistCorrelationMatrixServer,
  evaluatePreTradeComplianceServer,
  buildContagionGraphServer,
  queryIntelligenceBrainServer,
  buildProcessedMarketBriefingServer,
  getTickerPulseSummaryServer,
  answerMarketGuideQuestionServer,
  computeCommonDataLanguageServer,
  askRiskCopilotServer,
  startIntelligenceLearningScheduler,
  stopIntelligenceLearningScheduler
} from "./server/services/intelligenceCoreEngine.ts";
import {
  getExogenousWorldContext,
  refreshExogenousWorldContext,
  startExogenousContextScheduler,
  stopExogenousContextScheduler
} from "./server/services/exogenousContextEngine.ts";
import {
  getFinderLedgerState,
  runDataFinderSweep,
  startMarketDataFinderScheduler,
  stopMarketDataFinderScheduler
} from "./server/services/marketDataFinderEngine.ts";
import {
  getBroadcastArchiveState,
  generateDailyBroadcastEdition,
  synthesizeAudioForExistingBroadcast,
  deleteBroadcastEdition,
  ensureDailyBroadcastUpToDate,
  startNewsBroadcastScheduler,
  stopNewsBroadcastScheduler
} from "./server/services/newsBroadcastEngine.ts";
import { marketStreamService } from "./server/marketStream.ts";
import {
  getPythonQlibWorkerHealth,
  startPythonQlibWorker,
  stopPythonQlibWorker
} from "./server/services/pythonQlibBridge.ts";

function loadAgentFiles(dir: string, basePath: string): Array<{type: string, content: string, target: string}> {
  let files: Array<{type: string, content: string, target: string}> = [];
  if (!fs.existsSync(dir)) return files;

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const targetPath = path.posix.join(basePath, entry.name);
    if (entry.isDirectory()) {
      files = files.concat(loadAgentFiles(fullPath, targetPath));
    } else {
      files.push({
        type: "inline",
        content: fs.readFileSync(fullPath, "utf-8"),
        target: targetPath
      });
    }
  }
  return files;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));

  initNepseDataLake();

  // Trigger non-blocking background cache check & upstream NEPSE + exogenous PIT sync on startup
  void nepseRealDataService.ensureInitialized().catch((err) => {
    console.warn("[NepseRealData] Background warmup deferred:", err?.message || err);
  });
  void syncAllExternalAndMacroFeeds(false).catch((err) => {
    console.warn("[MacroConnectors] Initial sync deferred:", err?.message || err);
  });

  app.post("/api/tts", async (req, res) => {
    try {
      const { text, style, voiceName } = req.body ?? {};
      const trimmedText = typeof text === "string" ? text.trim().slice(0, 4000) : "";
      if (!trimmedText) {
        return res.status(400).json({ error: "Missing text for speech synthesis." });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is not configured on the server." });
      }

      const allowedVoices = new Set(["Puck", "Charon", "Kore", "Fenrir", "Zephyr"]);
      const selectedVoice =
        typeof voiceName === "string" && allowedVoices.has(voiceName) ? voiceName : "Kore";
      const selectedStyle =
        typeof style === "string" && style.trim().length > 0
          ? style.trim()
          : "Clear, authoritative financial news anchor";

      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash-lite-tts",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: trimmedText,
                speechMetadata: {
                  style: selectedStyle,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedVoice },
            },
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p: any) => Boolean(p?.inlineData?.data));
      const base64Audio = audioPart?.inlineData?.data;
      const rawMimeType = (audioPart?.inlineData?.mimeType || "").toLowerCase();

      if (!base64Audio) {
        return res.status(502).json({ error: "TTS model returned no audio content." });
      }

      const decodedBuffer = Buffer.from(base64Audio, "base64");
      const hasRiffHeader =
        decodedBuffer.length >= 12 &&
        decodedBuffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        decodedBuffer.subarray(8, 12).toString("ascii") === "WAVE";

      let audioBuffer: Buffer;
      let mimeType: string;

      if (hasRiffHeader) {
        audioBuffer = decodedBuffer;
        mimeType = "audio/wav";
      } else if (!rawMimeType || rawMimeType.includes("l16") || rawMimeType.includes("pcm")) {
        const sampleRate = 24000;
        const numChannels = 1;
        const wavHeader = Buffer.alloc(44);
        wavHeader.write("RIFF", 0);
        wavHeader.writeUInt32LE(36 + decodedBuffer.length, 4);
        wavHeader.write("WAVE", 8);
        wavHeader.write("fmt ", 12);
        wavHeader.writeUInt32LE(16, 16);
        wavHeader.writeUInt16LE(1, 20);
        wavHeader.writeUInt16LE(numChannels, 22);
        wavHeader.writeUInt32LE(sampleRate, 24);
        wavHeader.writeUInt32LE(sampleRate * numChannels * 2, 28);
        wavHeader.writeUInt16LE(numChannels * 2, 32);
        wavHeader.writeUInt16LE(16, 34);
        wavHeader.write("data", 36);
        wavHeader.writeUInt32LE(decodedBuffer.length, 40);

        audioBuffer = Buffer.concat([wavHeader, decodedBuffer]);
        mimeType = "audio/wav";
      } else {
        audioBuffer = decodedBuffer;
        mimeType = audioPart?.inlineData?.mimeType || "audio/wav";
      }

      res.setHeader("Content-Type", mimeType);
      res.setHeader("Cache-Control", "no-store");
      return res.send(audioBuffer);
    } catch (error: any) {
      console.error("[TTS] Error:", error);
      return res.status(500).json({ error: error?.message || "TTS generation failed" });
    }
  });

  app.post("/api/brain/query", async (req, res) => {
    try {
      const { query, sourceTicker, targetTicker } = req.body;
      if (!query) {
        return res.status(400).json({ error: "Missing query parameter." });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is not configured on the server." });
      }

      const [snapshot, fsPayload, macro] = await Promise.all([
        MarketSnapshotEngine.getCurrentSnapshot(),
        nepseRealDataService.getFloorsheetPayload({
          symbol: sourceTicker ? String(sourceTicker) : undefined,
          limit: 300
        }),
        nepseRealDataService.getMacroAndRegulatory()
      ]);

      const focusSym = sourceTicker ? String(sourceTicker).trim().toUpperCase() : '';
      const targetSym = targetTicker ? String(targetTicker).trim().toUpperCase() : '';
      const focusStock = focusSym ? snapshot.stocks.find((s) => s.symbol === focusSym) : null;
      const targetStock = targetSym ? snapshot.stocks.find((s) => s.symbol === targetSym) : null;
      const topMarketMovers = [...snapshot.stocks]
        .sort((a, b) => b.turnover - a.turnover)
        .slice(0, 6)
        .map((s) => `${s.symbol} (${s.sector}, LTP रू ${s.ltp.toFixed(1)}, Chg ${s.changePercent >= 0 ? '+' : ''}${s.changePercent.toFixed(2)}%, Turn रू ${(s.turnover / 10000000).toFixed(2)} Cr)`)
        .join('; ');
      const recentPrintsSample = fsPayload.trades
        .slice(0, 8)
        .map((t) => `#${t.tradeId} ${t.symbol} B#${t.buyerBroker}->S#${t.sellerBroker} ${t.quantity}sh @ रू ${t.rate}`)
        .join(' | ');
      const usdFx = macro.forexRates?.find((r) => r.iso3 === 'USD');

      const ai = new GoogleGenAI({ 
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build'
          }
        }
      });

      const prompt = `You are the Central Brain of Nepse Stonk, an institutional financial intelligence engine for the Nepal Stock Exchange (NEPSE).
The user is querying corporate relationships, cross-holdings, Board of Directors (BOD) ties, business contracts, joint ventures, or broker flow movements.

User Query: "${query}"
${sourceTicker ? `Context Entity A: ${sourceTicker}` : ''}
${targetTicker ? `Context Entity B: ${targetTicker}` : ''}

LIVE SYNCHRONIZED NEPSE MARKET CONTEXT (${snapshot.date}):
- NEPSE Index: ${snapshot.marketSummary.nepseIndex.toFixed(2)} (${snapshot.marketSummary.nepseChangePercent >= 0 ? '+' : ''}${snapshot.marketSummary.nepseChangePercent.toFixed(2)}%), Sensitive: ${snapshot.marketSummary.sensitiveIndex.toFixed(2)}, Status: ${snapshot.marketSummary.marketStatus}
- Session Turnover: NPR ${snapshot.marketSummary.turnoverArba.toFixed(2)} Arba | Listed Equities: ${snapshot.stocks.length}${usdFx ? ` | NRB USD/NPR Sell: ${usdFx.sell.toFixed(2)}` : ''}
${focusStock ? `- Context Entity A Snapshot (${focusStock.symbol}): ${focusStock.name} | Sector: ${focusStock.sector} | LTP रू ${focusStock.ltp.toFixed(2)} (${focusStock.changePercent >= 0 ? '+' : ''}${focusStock.changePercent.toFixed(2)}%) | P/E ${focusStock.peRatio.toFixed(1)}x | EPS रू ${focusStock.eps.toFixed(2)} | Cap रू ${focusStock.marketCapCrores.toFixed(1)} Cr` : ''}
${targetStock ? `- Context Entity B Snapshot (${targetStock.symbol}): ${targetStock.name} | Sector: ${targetStock.sector} | LTP रू ${targetStock.ltp.toFixed(2)} | Cap रू ${targetStock.marketCapCrores.toFixed(1)} Cr` : ''}
- Top Turnover Leaders: ${topMarketMovers || 'N/A'}
- Recent Floorsheet Prints (${fsPayload.totalTradesInSession} total in sample): ${recentPrintsSample || 'None recorded'}

Analyze verified NEPSE and Nepal corporate records (CIT, EPF, NEA, Chaudhary Group, IME Group, commercial banks, hydro developers, cement/distillery issuers, and licensed NEPSE brokers) grounded in the live session figures above.

CRITICAL: Return your response strictly as a JSON object matching this schema:
{
  "summary": "Detailed, verified natural language explanation answering the connection and relationship with evidentiary context.",
  "relationshipTypes": ["bod", "ownership", "contract", "broker_flow"],
  "path": [
    { "entity": "...", "type": "stock", "role": "..." }
  ],
  "directConnections": [
    { "from": "...", "to": "...", "relationship": "...", "evidence": "..." }
  ],
  "confidenceScore": 95,
  "actionableInsights": [
    "...", "..."
  ]
}
Return ONLY valid JSON.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: "application/json"
        }
      });

      const text = response.text || "{}";
      let parsedData = null;
      try {
        parsedData = JSON.parse(text);
      } catch {
        const match = text.match(/\{[\s\S]*\}/);
        if (match) parsedData = JSON.parse(match[0]);
      }

      res.json(parsedData || {
        summary: text,
        relationshipTypes: ["ownership", "bod"],
        confidenceScore: 85,
        actionableInsights: ["Verified relationship chain retrieved."]
      });
    } catch (error: any) {
      console.error("[Central Brain] Query Error:", error);
      res.status(500).json({ error: error.message || "Central Brain query failed." });
    }
  });

  // Real-Time Upstream Sync & Local Cache Endpoints
  app.get("/api/market/status", (_req, res) => {
    res.json(nepseRealDataService.getStatus());
  });

  app.post("/api/market/sync", async (_req, res) => {
    try {
      const status = await nepseRealDataService.syncAll(true);
      res.json({ success: !status.lastError, status });
    } catch (e: any) {
      console.error("[Market API] sync error:", e);
      res.status(500).json({ error: e?.message || "Manual sync failed." });
    }
  });

  app.get("/api/market/snapshots", async (_req, res) => {
    try {
      const summaries = await MarketSnapshotEngine.getAllSnapshotSummaries();
      const status = nepseRealDataService.getStatus();
      res.json({
        totalEras: summaries.length,
        asOfDate: status.activeDate || summaries[0]?.date || null,
        snapshots: summaries
      });
    } catch (e: any) {
      console.error("[Market API] snapshots error:", e);
      res.status(500).json({ error: e.message || "Failed to load snapshots." });
    }
  });

  app.get("/api/market/snapshot", async (req, res) => {
    try {
      const date = req.query.date as string | undefined;
      if (!date) {
        await nepseRealDataService.ensureInitialized();
        res.json(marketStreamService.getSnapshotPayload());
        return;
      }
      const snapshot = await MarketSnapshotEngine.getSnapshotByDate(date);
      res.json(snapshot);
    } catch (e: any) {
      console.error("[Market API] snapshot error:", e);
      res.status(500).json({ error: e.message || "Failed to load snapshot." });
    }
  });

  app.get("/api/market/snapshot/current", async (_req, res) => {
    try {
      const current = await MarketSnapshotEngine.getCurrentSnapshot();
      res.json(current);
    } catch (e: any) {
      console.error("[Market API] current snapshot error:", e);
      res.status(500).json({ error: e.message || "Failed to load current snapshot." });
    }
  });

  app.get("/api/market/histories/30d", async (_req, res) => {
    try {
      const histories = await nepseRealDataService.getAll30DayHistories();
      res.json({
        asOfDate: nepseRealDataService.getStatus().activeDate,
        histories
      });
    } catch (e: any) {
      console.error("[Market API] histories/30d error:", e);
      res.status(500).json({ error: e.message || "Failed to load 30-day histories." });
    }
  });

  app.get("/api/market/histories/regime", async (_req, res) => {
    try {
      const histories = await nepseRealDataService.getAllRegimeHistories(75);
      res.json({
        asOfDate: nepseRealDataService.getStatus().activeDate,
        histories
      });
    } catch (e: any) {
      console.error("[Market API] histories/regime error:", e);
      res.status(500).json({ error: e.message || "Failed to load 75-day regime histories." });
    }
  });

  app.get("/api/market/stock/:symbol", async (req, res) => {
    try {
      const symbol = String(req.params.symbol || "").trim().toUpperCase();
      if (!symbol) {
        return res.status(400).json({ error: "Missing stock symbol." });
      }
      const includeLive = req.query.live === "true";
      const detail = await nepseRealDataService.getStockDetail(symbol, includeLive);
      res.json(detail);
    } catch (e: any) {
      console.error("[Market API] stock detail error:", e);
      res.status(500).json({ error: e.message || "Failed to load stock historical detail." });
    }
  });


  app.get("/api/market/orderbook/:symbol", async (req, res) => {
    try {
      const symbol = String(req.params.symbol || "").trim().toUpperCase();
      if (!symbol) {
        return res.status(400).json({ error: "Missing stock symbol." });
      }
      const orderBook = await nepseRealDataService.getOrderBook(symbol);
      res.json(orderBook);
    } catch (e: any) {
      console.error("[Market API] orderbook error:", e);
      res.status(500).json({ error: e?.message || "Failed to load official order book." });
    }
  });

  app.get("/api/market/subindices", async (_req, res) => {
    try {
      const payload = await nepseRealDataService.getSubIndices();
      res.json(payload);
    } catch (e: any) {
      console.error("[Market API] subindices error:", e);
      res.status(500).json({ error: e?.message || "Failed to load NEPSE sub-indices." });
    }
  });

  app.get("/api/market/floorsheet", async (req, res) => {
    try {
      const date = req.query.date ? String(req.query.date) : undefined;
      const symbol = req.query.symbol ? String(req.query.symbol) : undefined;
      const broker = req.query.broker ? Number(req.query.broker) : undefined;
      const all = req.query.all === "true" || req.query.limit === undefined || Number(req.query.limit) === 0;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
      const live = req.query.live === "true";
      const payload = await nepseRealDataService.getFloorsheetPayload({
        date,
        symbol,
        broker,
        limit,
        all,
        live
      });
      res.json(payload);
    } catch (e: any) {
      console.error("[Market API] floorsheet error:", e);
      res.status(500).json({ error: e.message || "Failed to load floorsheet." });
    }
  });

  app.get("/api/market/floorsheet/analysis", async (req, res) => {
    try {
      const date = req.query.date ? String(req.query.date) : undefined;
      const symbol = req.query.symbol ? String(req.query.symbol) : undefined;
      const broker = req.query.broker && req.query.broker !== "ALL" ? Number(req.query.broker) : undefined;
      const focusSymbol = req.query.focusSymbol ? String(req.query.focusSymbol) : undefined;
      const lookbackDays = req.query.days ? Number(req.query.days) : undefined;
      const analysis = await analyzeFloorsheetAndOrderBook({
        date,
        symbol,
        broker,
        focusSymbol,
        lookbackDays
      });
      res.json(analysis);
    } catch (e: any) {
      console.error("[Market API] floorsheet analysis error:", e);
      res.status(500).json({ error: e.message || "Failed to analyze floorsheet and order books." });
    }
  });

  app.get("/api/market/macro-regulatory", async (_req, res) => {
    try {
      const payload = await nepseRealDataService.getMacroAndRegulatory();
      res.json(payload);
    } catch (e: any) {
      console.error("[Market API] macro-regulatory error:", e);
      res.status(500).json({ error: e.message || "Failed to load NRB & regulatory feeds." });
    }
  });

  app.get("/api/market/index-history", async (_req, res) => {
    try {
      const payload = await nepseRealDataService.getNepseIndexSeries();
      res.json(payload);
    } catch (e: any) {
      console.error("[Market API] index-history error:", e);
      res.status(500).json({ error: e.message || "Failed to load NEPSE index history." });
    }
  });

  app.get("/api/market/benchmark/nepse", async (req, res) => {
    try {
      const days = req.query.days ? Number(req.query.days) : 400;
      const payload = await nepseRealDataService.getNepseDailyBenchmark(days);
      res.json(payload);
    } catch (e: any) {
      console.error("[Market API] benchmark error:", e);
      res.status(500).json({ error: e.message || "Failed to load NEPSE daily benchmark." });
    }
  });

  app.get("/api/market/validate", async (_req, res) => {
    try {
      const audit = await MarketSnapshotEngine.runFullValidationAudit();
      res.json({
        service: "NEPSE Real-Time Data Validation Engine",
        auditTimestamp: new Date().toISOString(),
        ...audit
      });
    } catch (e: any) {
      console.error("[Market API] validation error:", e);
      res.status(500).json({ error: e.message || "Validation audit failed." });
    }
  });

  // Dedicated Backend TypeScript Quantitative Math APIs
  app.get("/api/math/regime/:symbol", async (req, res) => {
    try {
      const symbol = String(req.params.symbol || "").trim().toUpperCase();
      if (!symbol) {
        return res.status(400).json({ error: "Missing stock symbol." });
      }
      const payload = await computeRegimePayloadServer(symbol);
      res.json(payload);
    } catch (e: any) {
      console.error("[Math API] regime error:", e);
      res.status(500).json({ error: e?.message || "Failed to compute regime mathematical model." });
    }
  });

  app.post("/api/math/correlation", async (req, res) => {
    try {
      const targetSymbol = String(req.body?.targetSymbol || "").trim().toUpperCase();
      const peers = Array.isArray(req.body?.peers)
        ? req.body.peers.map((p: unknown) => String(p || "").trim().toUpperCase()).filter(Boolean)
        : [];
      if (!targetSymbol) {
        return res.status(400).json({ error: "Missing targetSymbol." });
      }
      const payload = await computeCorrelationPayloadServer(targetSymbol, peers);
      res.json(payload);
    } catch (e: any) {
      console.error("[Math API] correlation error:", e);
      res.status(500).json({ error: e?.message || "Failed to compute correlation matrix." });
    }
  });

  app.get("/api/math/technical/:symbol", async (req, res) => {
    try {
      const symbol = String(req.params.symbol || "").trim().toUpperCase();
      if (!symbol) {
        return res.status(400).json({ error: "Missing stock symbol." });
      }
      const tfRaw = String(req.query.timeframe || "1D");
      const allowedTf: TechnicalTimeFrame[] = ["5M", "1H", "4H", "1D", "1W", "1M_MONTH"];
      const timeframe = (allowedTf.includes(tfRaw as TechnicalTimeFrame) ? tfRaw : "1D") as TechnicalTimeFrame;

      const modeRaw = String(req.query.mode || "adjusted");
      const allowedModes: PriceAdjustmentMode[] = ["adjusted", "total_return", "unadjusted"];
      const adjustmentMode = (allowedModes.includes(modeRaw as PriceAdjustmentMode)
        ? modeRaw
        : "adjusted") as PriceAdjustmentMode;

      const compareSymbol = req.query.compare ? String(req.query.compare).trim().toUpperCase() : null;
      const includeLive = req.query.live === "true";

      const payload = await computeTechnicalSeriesServer({
        symbol,
        timeframe,
        adjustmentMode,
        compareSymbol,
        includeLive
      });
      res.json(payload);
    } catch (e: any) {
      console.error("[Math API] technical error:", e);
      res.status(500).json({ error: e?.message || "Failed to compute technical chart series." });
    }
  });

  // Backtest & Walk-Forward Strategy Engine APIs
  app.post("/api/math/backtest", async (req, res) => {
    try {
      const blueprint = req.body?.blueprint || req.body;
      if (!blueprint || !blueprint.symbol) {
        return res.status(400).json({ error: "Missing strategy blueprint or symbol." });
      }
      const payload = await runBacktestServer(blueprint);
      res.json(payload);
    } catch (e: any) {
      console.error("[Math API] backtest error:", e);
      res.status(500).json({ error: e?.message || "Backtest simulation failed." });
    }
  });

  app.post("/api/math/walk-forward", async (req, res) => {
    try {
      const blueprint = req.body?.blueprint;
      const wfoConfig = req.body?.wfoConfig;
      if (!blueprint || !blueprint.symbol || !wfoConfig) {
        return res.status(400).json({ error: "Missing blueprint or walk-forward configuration." });
      }
      const payload = await runWalkForwardServer(blueprint, wfoConfig);
      res.json(payload);
    } catch (e: any) {
      console.error("[Math API] walk-forward error:", e);
      res.status(500).json({ error: e?.message || "Walk-Forward optimization failed." });
    }
  });

  // Web-Grounded Company Dossiers (Future Projects, Current Situation, Outlet News)
  app.get("/api/research/dossier/:symbol", async (req, res) => {
    try {
      const symbol = String(req.params.symbol || "").trim().toUpperCase();
      if (!symbol) {
        return res.status(400).json({ error: "Missing stock symbol." });
      }
      const forceRefresh = req.query.refresh === "true";
      const dossier = await getCompanyDossierServer(symbol, forceRefresh);
      res.json(dossier);
    } catch (e: any) {
      console.error("[Research API] dossier error:", e);
      res.status(500).json({ error: e?.message || "Failed to synthesize company dossier." });
    }
  });

  // In-App Financial News Stream (Zero Outbound URLs, Outlet Citations Only)
  app.get("/api/news/feed", async (req, res) => {
    try {
      const symbol = req.query.symbol ? String(req.query.symbol).trim().toUpperCase() : undefined;
      const forceRefresh = req.query.refresh === "true";
      const payload = forceRefresh && !symbol
        ? (await runMediaDiscoveryCycle("MANUAL")).feed
        : await getMarketNewsFeedServer({ symbol, forceRefresh });
      res.json({
        ...payload,
        engineStatus: payload.engineStatus || getMediaEngineStatus()
      });
    } catch (e: any) {
      console.error("[News API] feed error:", e);
      res.status(500).json({ error: e?.message || "Failed to load NEPSE news stream." });
    }
  });

  // Autonomous 30-Minute Discovery & Verification Engine Status & Manual Sweep
  app.get("/api/research/engine-status", (_req, res) => {
    res.json(getMediaEngineStatus());
  });

  app.post("/api/research/engine-run", async (_req, res) => {
    try {
      const result = await runMediaDiscoveryCycle("MANUAL");
      res.json(result);
    } catch (e: any) {
      console.error("[Research API] engine-run error:", e);
      res.status(500).json({ error: e?.message || "Discovery engine sweep failed." });
    }
  });

  // On-Demand YouTube Vetting, AGM Video Summarizer & Notice Discovery
  app.post("/api/research/vet-media", async (req, res) => {
    try {
      const rawSymbol = req.body?.symbol ? String(req.body.symbol).trim().toUpperCase() : "";
      const forceRefresh = req.body?.refresh !== false;
      if (!rawSymbol) {
        const feed = await getMarketNewsFeedServer({ forceRefresh });
        return res.json({
          ...feed,
          engineStatus: getMediaEngineStatus()
        });
      }
      const bundle = await discoverTickerIntelligence(rawSymbol, forceRefresh);
      res.json(bundle);
    } catch (e: any) {
      console.error("[Research API] vet-media error:", e);
      res.status(500).json({ error: e?.message || "Failed to vet corporate media stream." });
    }
  });

  // Strict NEPSE & Finance Compliance Gate for User-Linked YouTube Videos
  app.post("/api/research/videos/vet-submission", async (req, res) => {
    try {
      const youtubeUrl = String(req.body?.youtubeUrl || "").trim();
      const acceptedDisclaimer = Boolean(req.body?.acceptedDisclaimer);
      const userNote = typeof req.body?.userNote === "string" ? req.body.userNote.trim().slice(0, 400) : "";
      const tickerHints = Array.isArray(req.body?.tickerHints)
        ? req.body.tickerHints.map((t: unknown) => String(t || "").trim().toUpperCase()).filter(Boolean).slice(0, 8)
        : [];

      if (!youtubeUrl) {
        return res.status(400).json({ error: "Missing youtubeUrl parameter." });
      }

      const result = await vetCommunityYouTubeSubmission({
        youtubeUrl,
        tickerHints,
        userNote,
        acceptedDisclaimer
      });
      res.json(result);
    } catch (e: any) {
      console.error("[Research API] vet-submission error:", e);
      res.status(500).json({ error: e?.message || "Failed to vet submitted YouTube video." });
    }
  });

  // Corporate Leadership, Promoters & Cross-Company Board Interlocks
  app.get("/api/research/people/:symbol", async (req, res) => {
    try {
      const symbol = String(req.params.symbol || "").trim().toUpperCase();
      if (!symbol) {
        return res.status(400).json({ error: "Missing stock symbol." });
      }
      const forceRefresh = req.query.refresh === "true";
      const payload = await getCorporatePeopleForSymbol(symbol, forceRefresh);
      res.json(payload);
    } catch (e: any) {
      console.error("[Research API] people error:", e);
      res.status(500).json({ error: e?.message || "Failed to resolve corporate leadership profiles." });
    }
  });

  // NEPSE Market Intelligence Core (Continuous Learning, Risk Matrix, Stress Lab, Compliance & Contagion)
  app.get("/api/intelligence/state", async (req, res) => {
    try {
      const rawH = String(req.query.horizon || "5D").toUpperCase();
      const horizon = rawH === "1D" || rawH === "20D" ? rawH : "5D";
      const state = await getIntelligenceLearningState(horizon);
      res.json(state);
    } catch (e: any) {
      console.error("[Intelligence API] state error:", e);
      res.status(500).json({ error: e?.message || "Failed to load intelligence learning state." });
    }
  });

  app.post("/api/intelligence/learn", async (req, res) => {
    try {
      const rawH = String(req.body?.horizon || "5D").toUpperCase();
      const horizon = rawH === "1D" || rawH === "20D" ? rawH : "5D";
      const state = await runIntelligenceLearningCycle(horizon, "MANUAL");
      res.json(state);
    } catch (e: any) {
      console.error("[Intelligence API] learn error:", e);
      res.status(500).json({ error: e?.message || "Failed to run calibration cycle." });
    }
  });

  app.post("/api/intelligence/risk", async (req, res) => {
    try {
      const portfolio = req.body?.portfolio || req.body;
      const lookbackDays = Number(req.body?.lookbackDays || 130);
      if (!portfolio || !Array.isArray(portfolio.positions)) {
        return res.status(400).json({ error: "Missing portfolio positions payload." });
      }
      const payload = await computePortfolioFactorRiskServer(portfolio, lookbackDays);
      res.json(payload);
    } catch (e: any) {
      console.error("[Intelligence API] risk error:", e);
      res.status(500).json({ error: e?.message || "Failed to compute portfolio factor risk." });
    }
  });

  app.post("/api/intelligence/stress", async (req, res) => {
    try {
      const body = req.body;
      if (!body || !body.portfolio) {
        return res.status(400).json({ error: "Missing portfolio payload for stress simulation." });
      }
      const payload = await runPortfolioStressSimulationServer(body);
      res.json(payload);
    } catch (e: any) {
      console.error("[Intelligence API] stress error:", e);
      res.status(500).json({ error: e?.message || "Failed to execute stress simulation." });
    }
  });

  app.post("/api/intelligence/shock-sensitivity", async (req, res) => {
    try {
      const body = req.body;
      if (!body || !body.portfolio || !Array.isArray(body.portfolio.positions)) {
        return res.status(400).json({ error: "Missing portfolio payload for shock sensitivity heatmap." });
      }
      const payload = await computeShockSensitivityMatrixServer(body);
      res.json(payload);
    } catch (e: any) {
      console.error("[Intelligence API] shock-sensitivity error:", e);
      res.status(500).json({ error: e?.message || "Failed to compute shock sensitivity matrix." });
    }
  });

  app.post("/api/intelligence/correlations", async (req, res) => {
    try {
      const symbols = Array.isArray(req.body?.symbols) ? req.body.symbols : [];
      const lookbackDays = Number(req.body?.lookbackDays || 130);
      const payload = await computeWatchlistCorrelationMatrixServer(symbols, lookbackDays);
      res.json(payload);
    } catch (e: any) {
      console.error("[Intelligence API] correlations error:", e);
      res.status(500).json({ error: e?.message || "Failed to compute watchlist correlation matrix." });
    }
  });

  app.post("/api/intelligence/pretrade", async (req, res) => {
    try {
      const body = req.body;
      if (!body || !body.portfolio || !body.mandate || !body.order?.symbol) {
        return res.status(400).json({ error: "Missing portfolio, mandate, or order details." });
      }
      const payload = await evaluatePreTradeComplianceServer(body);
      res.json(payload);
    } catch (e: any) {
      console.error("[Intelligence API] pretrade error:", e);
      res.status(500).json({ error: e?.message || "Pre-trade compliance evaluation failed." });
    }
  });

  app.post("/api/intelligence/contagion", async (req, res) => {
    try {
      const portfolio = req.body?.portfolio;
      const focusSymbol = req.body?.focusSymbol ? String(req.body.focusSymbol).trim().toUpperCase() : undefined;
      if (!portfolio) {
        return res.status(400).json({ error: "Missing portfolio payload for contagion graph." });
      }
      const payload = await buildContagionGraphServer(portfolio, focusSymbol);
      res.json(payload);
    } catch (e: any) {
      console.error("[Intelligence API] contagion error:", e);
      res.status(500).json({ error: e?.message || "Failed to build contagion graph." });
    }
  });

  app.post("/api/intelligence/brain", async (req, res) => {
    try {
      const query = String(req.body?.query || "").trim();
      const portfolio = req.body?.portfolio;
      const focusSymbol = req.body?.focusSymbol ? String(req.body.focusSymbol).trim().toUpperCase() : undefined;
      if (!query || !portfolio) {
        return res.status(400).json({ error: "Missing query or portfolio payload." });
      }
      const payload = await queryIntelligenceBrainServer({ query, portfolio, focusSymbol });
      res.json(payload);
    } catch (e: any) {
      console.error("[Intelligence API] brain error:", e);
      res.status(500).json({ error: e?.message || "Intelligence Core brain synthesis failed." });
    }
  });

  // Processed Market Pulse Briefings, Plain-English Market Guide & Live Web Data Finder
  app.post("/api/pulse/briefing", async (req, res) => {
    try {
      const portfolio = req.body?.portfolio;
      const focusSymbol = req.body?.focusSymbol ? String(req.body.focusSymbol).trim().toUpperCase() : undefined;
      const rawH = String(req.body?.horizon || "5D").toUpperCase();
      const horizon = rawH === "1D" || rawH === "20D" ? rawH : "5D";
      const watchlistSymbols = Array.isArray(req.body?.watchlistSymbols)
        ? req.body.watchlistSymbols.map((s: unknown) => String(s).trim().toUpperCase()).filter(Boolean)
        : undefined;
      const payload = await buildProcessedMarketBriefingServer({ portfolio, focusSymbol, horizon, watchlistSymbols });
      res.json(payload);
    } catch (e: any) {
      console.error("[MarketPulse API] briefing error:", e);
      res.status(500).json({ error: e?.message || "Failed to load market pulse briefing." });
    }
  });

  app.post("/api/strategy/playbooks", async (req, res) => {
    try {
      const watchlistSymbols = Array.isArray(req.body?.watchlistSymbols)
        ? req.body.watchlistSymbols.map((s: unknown) => String(s).trim().toUpperCase()).filter(Boolean)
        : [];
      const payload = await generateInstitutionalPlaybooksServer(watchlistSymbols);
      res.json(payload);
    } catch (e: any) {
      console.error("[StrategyDesk API] playbooks error:", e);
      res.status(500).json({ error: e?.message || "Failed to compute Institutional Strategy Desk playbooks." });
    }
  });

  app.post("/api/strategy/audit/:playbookId", async (req, res) => {
    try {
      const playbookId = String(req.params.playbookId || "").trim().toUpperCase();
      if (!playbookId) {
        return res.status(400).json({ error: "Missing playbookId parameter." });
      }
      const watchlistSymbols = Array.isArray(req.body?.watchlistSymbols)
        ? req.body.watchlistSymbols.map((s: unknown) => String(s).trim().toUpperCase()).filter(Boolean)
        : [];
      const proof = await auditSinglePlaybookServer(playbookId, watchlistSymbols);
      res.json(proof);
    } catch (e: any) {
      console.error("[StrategyDesk API] audit error:", e);
      res.status(500).json({ error: e?.message || "Failed to execute Section H playbook audit." });
    }
  });

  app.get("/api/datalake/health", (_req, res) => {
    try {
      res.json(getDataLakeHealthSummary());
    } catch (e: any) {
      console.error("[DataLake API] health error:", e);
      res.status(500).json({ error: e?.message || "Failed to query PIT Data Lake health." });
    }
  });

  app.get("/api/ml/health", async (_req, res) => {
    try {
      const health = await getPythonQlibWorkerHealth();
      res.json(health);
    } catch (e: any) {
      console.error("[PythonML API] health error:", e);
      res.status(500).json({ error: e?.message || "Failed to query Python Qlib worker health." });
    }
  });

  app.post("/api/internal/ingest/:kind", (req, res) => {
    try {
      const expectedToken = (process.env.INGEST_ADMIN_TOKEN || "").trim();
      if (expectedToken) {
        const authHeader = String(req.headers.authorization || "");
        const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
        const headerToken = String(req.headers["x-ingest-token"] || bearerToken || "").trim();
        if (headerToken !== expectedToken) {
          return res.status(401).json({ error: "Unauthorized internal ingestion token." });
        }
      }
      const kind = String(req.params.kind || "").trim();
      if (!kind) {
        return res.status(400).json({ error: "Missing ingestion kind parameter." });
      }
      const result = ingestExternalBatchIntoDataLake(kind, req.body);
      res.json(result);
    } catch (e: any) {
      console.error("[DataLake Ingest] error:", e);
      res.status(400).json({ error: e?.message || "Ingestion batch rejected." });
    }
  });

  app.get("/api/pulse/ticker/:symbol", async (req, res) => {
    try {
      const symbol = String(req.params.symbol || "").trim().toUpperCase();
      if (!symbol) {
        return res.status(400).json({ error: "Missing stock symbol." });
      }
      const payload = await getTickerPulseSummaryServer(symbol);
      res.json(payload);
    } catch (e: any) {
      console.error("[MarketPulse API] ticker error:", e);
      res.status(500).json({ error: e?.message || "Failed to load stock market pulse." });
    }
  });

  app.post("/api/pulse/ask", async (req, res) => {
    try {
      const query = String(req.body?.query || "").trim();
      const portfolio = req.body?.portfolio;
      const focusSymbol = req.body?.focusSymbol ? String(req.body.focusSymbol).trim().toUpperCase() : undefined;
      if (!query || !portfolio) {
        return res.status(400).json({ error: "Missing question or portfolio context." });
      }
      const payload = await answerMarketGuideQuestionServer({ query, portfolio, focusSymbol });
      res.json(payload);
    } catch (e: any) {
      console.error("[MarketPulse API] ask error:", e);
      res.status(500).json({ error: e?.message || "Failed to generate Market Guide answer." });
    }
  });

  app.get("/api/finder/discoveries", (req, res) => {
    try {
      const symbol = req.query.symbol ? String(req.query.symbol).trim().toUpperCase() : undefined;
      res.json(getFinderLedgerState(symbol));
    } catch (e: any) {
      console.error("[DataFinder API] discoveries error:", e);
      res.status(500).json({ error: e?.message || "Failed to read verified discoveries." });
    }
  });

  app.post("/api/finder/sweep", async (req, res) => {
    try {
      const symbol = req.body?.symbol ? String(req.body.symbol).trim().toUpperCase() : undefined;
      const query = req.body?.query ? String(req.body.query).trim().slice(0, 140) : undefined;
      const includeWebSearch = req.body?.includeWebSearch !== false;
      const result = await runDataFinderSweep({ symbol, query, includeWebSearch });
      res.json(result);
    } catch (e: any) {
      console.error("[DataFinder API] sweep error:", e);
      res.status(500).json({ error: e?.message || "Live market discovery sweep failed." });
    }
  });

  // Exogenous Nepal Weather, Hydrology, Disaster & Macro Context APIs
  app.get("/api/exogenous/context", async (_req, res) => {
    try {
      const payload = await getExogenousWorldContext();
      res.json(payload);
    } catch (e: any) {
      console.error("[Exogenous API] context error:", e);
      res.status(500).json({ error: e?.message || "Failed to load exogenous world context." });
    }
  });

  app.post("/api/exogenous/refresh", async (_req, res) => {
    try {
      const payload = await refreshExogenousWorldContext(true);
      res.json(payload);
    } catch (e: any) {
      console.error("[Exogenous API] refresh error:", e);
      res.status(500).json({ error: e?.message || "Failed to refresh exogenous feeds." });
    }
  });

  // Aladdin-Inspired Common Data Language & Risk Copilot APIs
  app.post("/api/risk/common-language", async (req, res) => {
    try {
      const portfolio = req.body?.portfolio;
      const lookbackDays = Number(req.body?.lookbackDays || 130);
      if (!portfolio) {
        return res.status(400).json({ error: "Missing portfolio payload." });
      }
      const payload = await computeCommonDataLanguageServer(portfolio, lookbackDays);
      res.json(payload);
    } catch (e: any) {
      console.error("[RiskOS API] common-language error:", e);
      res.status(500).json({ error: e?.message || "Failed to compute Common Data Language risk model." });
    }
  });

  app.post("/api/risk/copilot", async (req, res) => {
    try {
      const query = String(req.body?.query || "").trim();
      const portfolio = req.body?.portfolio;
      const focusSymbol = req.body?.focusSymbol ? String(req.body.focusSymbol).trim().toUpperCase() : undefined;
      const activeStressResult = req.body?.activeStressResult || null;
      if (!query || !portfolio) {
        return res.status(400).json({ error: "Missing risk question or portfolio payload." });
      }
      const payload = await askRiskCopilotServer({
        query,
        portfolio,
        focusSymbol,
        activeStressResult
      });
      res.json(payload);
    } catch (e: any) {
      console.error("[RiskOS API] copilot error:", e);
      res.status(500).json({ error: e?.message || "Risk Copilot failed to synthesize answer." });
    }
  });

  // AI Audio/Video News Broadcast Generator APIs
  app.get("/api/broadcast/list", async (_req, res) => {
    try {
      const state = await getBroadcastArchiveState();
      res.json(state);
    } catch (e: any) {
      console.error("[Broadcast API] list error:", e);
      res.status(500).json({ error: e?.message || "Failed to load broadcast archive." });
    }
  });

  app.post("/api/broadcast/refresh", async (_req, res) => {
    try {
      await ensureDailyBroadcastUpToDate(true);
      const state = await getBroadcastArchiveState();
      res.json(state);
    } catch (e: any) {
      console.error("[Broadcast API] refresh error:", e);
      res.status(500).json({ error: e?.message || "Failed to refresh daily broadcast." });
    }
  });

  app.post("/api/broadcast/generate", async (req, res) => {
    try {
      const payload = await generateDailyBroadcastEdition({
        cadence: req.body?.cadence,
        anchorMode: req.body?.anchorMode,
        voiceName: req.body?.voiceName,
        focusTopic: req.body?.focusTopic,
        synthesizeAudio: req.body?.synthesizeAudio !== false
      });
      res.json(payload);
    } catch (e: any) {
      console.error("[Broadcast API] generate error:", e);
      res.status(500).json({ error: e?.message || "Failed to generate news broadcast." });
    }
  });

  app.post("/api/broadcast/:id/audio", async (req, res) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id) {
        return res.status(400).json({ error: "Missing broadcast ID." });
      }
      const broadcast = await synthesizeAudioForExistingBroadcast(id);
      res.json({ broadcast });
    } catch (e: any) {
      console.error("[Broadcast API] audio error:", e);
      res.status(500).json({ error: e?.message || "Failed to synthesize broadcast audio." });
    }
  });

  app.delete("/api/broadcast/:id", (req, res) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id) {
        return res.status(400).json({ error: "Missing broadcast ID." });
      }
      const deleted = deleteBroadcastEdition(id);
      if (!deleted) {
        return res.status(404).json({ error: "Broadcast edition not found." });
      }
      res.json({ success: true });
    } catch (e: any) {
      console.error("[Broadcast API] delete error:", e);
      res.status(500).json({ error: e?.message || "Failed to delete broadcast." });
    }
  });

  app.post("/api/upload_artifact", express.raw({ type: '*/*', limit: '50mb' }), (req, res) => {
    try {
        const fileName = req.query.name || 'podcast_briefing.wav';
        const localArtifactsDir = path.join(process.cwd(), 'workspace', 'artifacts');
        if (!fs.existsSync(localArtifactsDir)) {
            fs.mkdirSync(localArtifactsDir, { recursive: true });
        }
        fs.writeFileSync(path.join(localArtifactsDir, fileName as string), req.body);
        console.log(`[upload] Successfully saved ${fileName} (${req.body.length} bytes)`);
        res.json({ success: true });
    } catch (e) {
        console.error("[upload] Error:", e);
        res.status(500).json({ error: String(e) });
    }
  });

  app.get("/api/download_jsonl", (req, res) => {
    const ticker = req.query.ticker;
    if (!ticker) {
      return res.status(400).send("Missing ticker");
    }
    
    const runLogsDir = path.join(process.cwd(), 'run_logs');
    if (!fs.existsSync(runLogsDir)) {
      return res.status(404).send("No logs found");
    }
    
    const files = fs.readdirSync(runLogsDir)
      .filter(f => f.startsWith(`run_log_${ticker}_`) && f.endsWith('.jsonl'))
      .sort((a, b) => {
        // extract timestamp
        const aMatch = a.match(/_(\d+)\.jsonl$/);
        const bMatch = b.match(/_(\d+)\.jsonl$/);
        if (aMatch && bMatch) {
          return parseInt(bMatch[1]) - parseInt(aMatch[1]);
        }
        return 0;
      });
      
    if (files.length === 0) {
      return res.status(404).send("No JSONL log found for ticker");
    }
    
    const latestFile = path.join(runLogsDir, files[0]);
    res.download(latestFile);
  });

  app.post("/api/analyze", async (req, res) => {
    try {
      const { ticker, instruction, origin, model } = req.body;
      if (!ticker) {
        return res.status(400).json({ error: "Missing ticker." });
      }

      console.log(`[analyze] Starting analysis for ${ticker} using model ${model || 'default'}`);
      
      const agentFiles = loadAgentFiles(path.join(process.cwd(), "agent"), "/.agents");
      
      const host = req.get('host');
      const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
      const publicUrl = origin || `${protocol}://${host}`;

      let finalInstruction = instruction ? `${instruction}` : `Find and analyze recent quarterly reports, NEPSE financial statements, and public stock disclosures for ${ticker} (Nepal Stock Exchange). Make sure that you are looking for the most up to date documents of the existing quarter or the quarter before (if documents have not been out yet for the existing quarter, look for the last quarter).`;

      const dynamicSchema = `{
  "verdict": {
    "summary": "...",
    "conviction_score": 85,
    "key_takeaways": ["...", "..."]
  },
  "deep_insights": [
    {
      "category": "Risk Assessment",
      "title": "...",
      "description": "...",
      "impact_score": 8
    }
  ],
  "findings": [
    {
      "documentType": "Quarterly Financial Report (Q4/Q3)",
      "keyInsights": ["...", "..."],
      "date": "2024-07-15",
      "sourceUrl": "..."
    }
  ],
  "financial_charts": {
    "stock_price_4m": [
      { "date": "Oct '26", "price": 194.0 }
    ],
    "financial_performance_4q": [
      { "quarter": "Q1 2026", "revenue": 10.5, "net_income": 2.1, "distributions": 0.5 }
    ]
  }
}`;;

      let liveBaselineContext = '';
      try {
        const symUpper = String(ticker).trim().toUpperCase();
        const [snapshot, detail] = await Promise.all([
          MarketSnapshotEngine.getCurrentSnapshot(),
          nepseRealDataService.getStockDetail(symUpper, false)
        ]);
        const quote = snapshot.stocks.find((s) => s.symbol === symUpper);
        const computedPe = quote
          ? (quote.peRatio > 0 ? quote.peRatio : quote.eps > 0 ? quote.ltp / quote.eps : 0)
          : 0;
        const computedPb = quote && quote.bookValue > 0 ? quote.ltp / quote.bookValue : 0;
        if (quote) {
          liveBaselineContext = `\n\nSYNCHRONIZED NEPSE FUNDAMENTAL BASELINE (As of ${snapshot.date}):\n- Security: ${quote.name} (${quote.symbol}) | Sector: ${quote.sector}\n- LTP: NPR ${quote.ltp.toFixed(2)} (${quote.changePercent >= 0 ? '+' : ''}${quote.changePercent.toFixed(2)}%) | 52W Range: NPR ${quote.low52w} - ${quote.high52w}\n- Valuation & Earnings: EPS NPR ${quote.eps.toFixed(2)} | P/E ${computedPe > 0 ? computedPe.toFixed(2) + 'x' : 'N/A'} | P/B ${computedPb > 0 ? computedPb.toFixed(2) + 'x' : 'N/A'} | Book Value NPR ${quote.bookValue.toFixed(2)} | Market Cap NPR ${quote.marketCapCrores.toFixed(2)} Cr\n- Filed Reports in Cache: ${detail.filingDocuments.slice(0, 4).map((f) => `${f.fiscalYear} ${f.quarter} (EPS ${f.eps ?? 'N/A'}, Profit ${f.profit ?? 'N/A'})`).join('; ') || 'None'}\n`;
        }
      } catch (ctxErr) {
        console.warn("[analyze] Context enrichment skipped:", ctxErr);
      }

      const prompt = `Perform a comprehensive document analysis on ${ticker} for Nepse Stonk (Nepal Stock Exchange). ${finalInstruction}${liveBaselineContext}\nCRITICAL INSTRUCTIONS FOR QUANTITATIVE DATA (CHARTS):\nFor stock_price_4m and financial_performance_4q, you MUST use standard open web searches (e.g. Merolagani, Sharesansar, NepseAlpha, Google Finance) WITHOUT the filetype:pdf restriction to get accurate historical prices, distributions, revenue, and net income. Do NOT rely solely on PDF reports for this quantitative data.\nFor stock_price_4m, provide exactly 4 data points representing the past 4 months of stock prices. For each month, give the closing price on the last trading day of the month. Order the array chronologically from the oldest month to the newest month (left to right).\nFor financial_performance_4q, if the ticker is a regular stock, provide net income and revenue for the past four completed quarters. If it is a mutual fund, provide quarterly distributions (dividends/yield per share) for the past four completed quarters. Ensure the array is chronologically ordered from oldest quarter to newest (left to right).\n\nCRITICAL INSTRUCTIONS FOR QUALITATIVE DATA (INSIGHTS & SUMMARIES):\nFor the Executive Summary, Key Takeaways, and Deep Insights, you MUST leverage BOTH the findings extracted from the PDF financial filings AND insights from broader open web searches to create a comprehensive analysis.\n\nCRITICAL: You MUST output the final synthesis report as a raw JSON object wrapped in \`\`\`json ... \`\`\` markdown block in your final text response. The JSON must match the following schema EXACTLY. **HEAVILY PENALIZED:** Do NOT rename keys. Do NOT add extra root-level keys like "macro_risk_analysis". Make sure to populate the "findings" array with exactly the keys "documentType", "keyInsights", "date", and "sourceUrl". For stock_price_4m, use exactly the keys "date" and "price". The "deep_insights" array MUST use exactly the keys "category", "title", "description", and "impact_score":\n${dynamicSchema}\nDo not include multiple sub-agents, just do the analysis yourself based on the retrieved documents and searches.`;

      let response;
      if (model === 'perseus') {
        response = await createInteractionPerseus({
          prompt,
          inlineSources: agentFiles,
          tools: [{ type: "google_search" }]
        });
      } else {
        response = await createInteraction({
          prompt,
          inlineSources: agentFiles,
          tools: [{ type: "google_search" }]
        });
      }

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`[analyze] createInteraction failed: ${response.status} ${errorText}`);
        return res.status(500).json({ error: "Failed to start agent interaction." });
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();
      
      const startTime = Date.now();
      const runLogsDir = path.join(process.cwd(), 'run_logs');
      if (!fs.existsSync(runLogsDir)) {
          fs.mkdirSync(runLogsDir, { recursive: true });
      }

      const runId = Date.now();
      const jsonlLogPath = path.join(runLogsDir, `run_log_${ticker}_${runId}.jsonl`);
      
      let debugLog = `--- Analysis Run for ${ticker} at ${new Date().toISOString()} ---\n\n`;
      const toolExecutions = {};
      let totalTokens = 0;
          
      const stream = model === 'perseus' ? streamInteractionPerseus(response) : streamInteraction(response);
      for await (const event of stream) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
        
        if (event.type === 'complete' && event.interaction) {
            const usage = (event.interaction.usage || event.interaction.usage_metadata) as any;
            if (usage) {
                totalTokens = usage.total_tokens || usage.totalTokenCount || usage.total_token_count || 0;
            }
        }
        
        try {
          fs.appendFileSync(jsonlLogPath, JSON.stringify(event) + '\n', 'utf-8');
        } catch (e) {
          console.error("Failed to write to JSONL log", e);
        }
            
        if (event.type === 'tool_call') {
          const callId = event.callId || `unknown_${Math.random()}`;
          toolExecutions[callId] = {
            name: event.name || 'code_execution_call',
            args: event.arguments,
            startTime: Date.now()
          };
          debugLog += `[${new Date().toISOString()}] [TOOL CALL START] ${event.name || 'code_execution_call'}\n`;
          debugLog += `Call ID: ${callId}\n`;
          debugLog += `Arguments: ${JSON.stringify(event.arguments, null, 2)}\n\n`;
        } else if (event.type === 'tool_result') {
          const callId = event.callId || 'unknown';
          const execution = toolExecutions[callId];
          const duration = execution ? ((Date.now() - execution.startTime) / 1000).toFixed(2) + 's' : 'unknown';
          if (execution) {
            execution.duration = duration;
            execution.result = event.result;
          }
          debugLog += `[${new Date().toISOString()}] [TOOL RESULT END] ${event.name || 'command'}\n`;
          debugLog += `Call ID: ${callId}\n`;
          debugLog += `Duration: ${duration}\n`;
          debugLog += `Result: ${event.result ? String(event.result).substring(0, 500) : ''}...\n\n`;
        } else if (event.type === 'text') {
          debugLog += `[TEXT OUTPUT]\n${event.text}\n\n`;
        } else if (event.type === 'error') {
          debugLog += `[ERROR]\n${event.message}\n\n`;
        }

        if (event.type === 'done' || event.type === 'complete' || event.type === 'error') {
            break;
        }
      }
          
      const totalDurationSecs = ((Date.now() - startTime) / 1000);
      const totalDuration = totalDurationSecs.toFixed(2) + 's';
      
      // Send final reliable stats to client
      res.write(`data: ${JSON.stringify({ type: 'final_stats', duration: totalDurationSecs, tokens: totalTokens, jsonlLogUrl: '/run_logs/' + `run_log_${ticker}_${runId}.jsonl` })}\n\n`);

      let summaryLog = `========================================================\n`;
      summaryLog += `                 RUN SUMMARY FOR ${ticker.toUpperCase()}\n`;
      summaryLog += `                 Total Duration: ${totalDuration}\n`;
      summaryLog += `========================================================\n\n`;
      summaryLog += `1. SUB-AGENT EXECUTIONS:\n`;
      summaryLog += `--------------------------------------------------------\n`;
      
      let allWorked = true;
      Object.values(toolExecutions).forEach((exec: any, idx) => {
          const status = exec.result ? 'Completed' : 'Failed/Timeout';
          if (!exec.result || String(exec.result).includes('error') || String(exec.result).includes('traceback')) allWorked = false;
          summaryLog += `Agent Step ${idx + 1}: ${exec.name}\n`;
          summaryLog += `Status: ${status}\n`;
          summaryLog += `Duration: ${exec.duration || 'unknown'}\n`;
          summaryLog += `Arguments: ${JSON.stringify(exec.args)}\n`;
          const resultStr = exec.result ? String(exec.result) : '';
          summaryLog += `Output Preview: ${resultStr ? resultStr.substring(0, 200).replace(/\n/g, ' ') + '...' : 'None'}\n`;
          summaryLog += `--------------------------------------------------------\n`;
      });
      
      summaryLog += `\n2. OVERALL AGENT STATUS: ${allWorked ? 'SUCCESS' : 'WITH ERRORS'}\n`;
      summaryLog += `\n3. GENERATED MEDIA ARTIFACTS:\n`;
      summaryLog += `Audio Briefing Link: /artifacts/podcast_briefing.wav\n`;
      summaryLog += `\n========================================================\n\n`;
      summaryLog += `RAW EXECUTION LOGS:\n\n`;

      try {
        const logFileName = `run_log_${ticker}_${Date.now()}.txt`;
        const finalLog = summaryLog + debugLog;
        fs.writeFileSync(path.join(runLogsDir, logFileName), finalLog, 'utf-8');
        // Maintain backwards compatibility with the old txt file
        fs.writeFileSync(path.join(process.cwd(), `sub_agents_debug_${ticker}.txt`), finalLog, 'utf-8');
      } catch (e) {
        console.error("Failed to write debug log", e);
      }
          
      res.end();
    } catch (err: any) {
      console.error("[analyze] Error:", err);
      if (!res.headersSent) {
        res.status(500).json({ error: err.message || "Analyze failed" });
      }
    }
  });

  const httpServer = http.createServer(app);
  marketStreamService.attachToServer(app, httpServer);

  const distPath = path.join(process.cwd(), 'dist');
  const indexHtmlExists = fs.existsSync(path.join(distPath, 'index.html'));
  app.use('/artifacts', express.static(path.join(process.cwd(), 'workspace', 'artifacts')));
  app.use('/run_logs', express.static(path.join(process.cwd(), 'run_logs')));
  app.use('/latest_log', express.static(process.cwd()));

  // Ensure any unmatched /api/* request always returns JSON 404 rather than falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  if (process.env.NODE_ENV !== "production" || !indexHtmlExists) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  startPythonQlibWorker();
  marketStreamService.startWorker();
  startMediaDiscoveryScheduler();
  startExogenousContextScheduler();
  startIntelligenceLearningScheduler();
  startMarketDataFinderScheduler();
  startNewsBroadcastScheduler();
  const macroConnectorTimer = setInterval(() => {
    void syncAllExternalAndMacroFeeds(false).catch((err) => {
      console.warn("[MacroConnectors] Scheduled sync warning:", err?.message || err);
    });
  }, 45 * 60 * 1000);

  const shutdown = () => {
    clearInterval(macroConnectorTimer);
    stopNewsBroadcastScheduler();
    stopMarketDataFinderScheduler();
    stopIntelligenceLearningScheduler();
    stopExogenousContextScheduler();
    stopMediaDiscoveryScheduler();
    marketStreamService.stopWorker();
    stopPythonQlibWorker();
    httpServer.close(() => {
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
