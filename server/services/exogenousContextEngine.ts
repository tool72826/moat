import fs from 'fs';
import path from 'path';
import type {
  ExogenousEventCategory,
  ExogenousSeverity,
  ExogenousWorldContextPayload,
  ExogenousWorldEvent,
  RiverBasinHydrologyReading,
  SeismicEventReading,
  StressScenarioPresetId
} from '../../src/types/intelligenceCore.js';
import { nepseRealDataService } from './nepseRealDataService.js';
import { syncAllExternalAndMacroFeeds } from './macroAndExogenousConnectors.js';
import { getLatestPitFeatureBundle } from './nepseDataLake.js';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const EXOGENOUS_CACHE_PATH = path.join(CACHE_DIR, 'exogenous_world_context_v1.json');
const REFRESH_INTERVAL_MS = 30 * 60 * 1000;

interface BasinSpec {
  basinId: string;
  basinName: string;
  regionLabel: string;
  latitude: number;
  longitude: number;
  affectedSectors: string[];
  representativeSymbols: string[];
}

const NEPAL_MONITORED_BASINS: BasinSpec[] = [
  {
    basinId: 'trishuli_rasuwa',
    basinName: 'Trishuli Basin (Rasuwa–Nuwakot)',
    regionLabel: 'Bagmati / Central',
    latitude: 28.11,
    longitude: 85.29,
    affectedSectors: ['Hydropower', 'Non-Life Insurance'],
    representativeSymbols: ['CHCL', 'RHPL', 'SJCL', 'SHPC']
  },
  {
    basinId: 'tamakoshi_dolakha',
    basinName: 'Upper Tamakoshi Basin (Dolakha)',
    regionLabel: 'Bagmati / East-Central',
    latitude: 27.84,
    longitude: 86.21,
    affectedSectors: ['Hydropower', 'Commercial Banks'],
    representativeSymbols: ['UPPER', 'API', 'HIDCL', 'NABIL']
  },
  {
    basinId: 'arun_koshi',
    basinName: 'Arun & Koshi Corridor (Sankhuwasabha)',
    regionLabel: 'Koshi / Eastern Nepal',
    latitude: 27.55,
    longitude: 87.35,
    affectedSectors: ['Hydropower', 'Manufacturing And Processing', 'Non-Life Insurance'],
    representativeSymbols: ['AKPL', 'NHPC', 'SHIVM', 'NICL']
  },
  {
    basinId: 'kaligandaki_myagdi',
    basinName: 'Kaligandaki & Marsyangdi (Gandaki)',
    regionLabel: 'Gandaki / Western Hills',
    latitude: 28.45,
    longitude: 83.62,
    affectedSectors: ['Hydropower', 'Hotels And Tourism'],
    representativeSymbols: ['BPCL', 'KPCL', 'RADHI', 'CGH']
  },
  {
    basinId: 'karnali_chisapani',
    basinName: 'Karnali Basin (Western Corridor)',
    regionLabel: 'Karnali–Sudurpashchim',
    latitude: 28.64,
    longitude: 81.28,
    affectedSectors: ['Hydropower', 'Microfinance', 'Non-Life Insurance'],
    representativeSymbols: ['HDHPC', 'CBBL', 'SICL']
  },
  {
    basinId: 'kathmandu_valley',
    basinName: 'Bagmati / Kathmandu Metro Corridor',
    regionLabel: 'Kathmandu Valley',
    latitude: 27.7172,
    longitude: 85.324,
    affectedSectors: ['Commercial Banks', 'Life Insurance', 'Hotels And Tourism', 'Manufacturing And Processing'],
    representativeSymbols: ['NABIL', 'NICA', 'GBIME', 'SHIVM', 'SOH']
  }
];

let cachedPayload: ExogenousWorldContextPayload | null = null;
let inFlightSync: Promise<ExogenousWorldContextPayload> | null = null;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function readDiskCache(): ExogenousWorldContextPayload | null {
  if (cachedPayload) return cachedPayload;
  try {
    if (fs.existsSync(EXOGENOUS_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(EXOGENOUS_CACHE_PATH, 'utf-8')) as ExogenousWorldContextPayload;
      if (parsed && Array.isArray(parsed.basins) && Array.isArray(parsed.events)) {
        cachedPayload = parsed;
        return parsed;
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
  return null;
}

function writeDiskCache(payload: ExogenousWorldContextPayload): void {
  cachedPayload = payload;
  try {
    ensureCacheDir();
    fs.writeFileSync(EXOGENOUS_CACHE_PATH, JSON.stringify(payload), 'utf-8');
  } catch (err) {
    console.warn('[ExogenousContext] Failed to persist cache:', err);
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 8000): Promise<any> {
  const res = await fetch(url, {
    headers: {
      'Accept': 'application/json',
      'User-Agent': 'nepse-intelligence-core/1.0'
    },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
  }
  return res.json();
}

function normalizeMultiLocResponse(raw: any): any[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') return [raw];
  return [];
}

function getNepalSeasonContext(now = new Date()): {
  isDrySeason: boolean;
  isMonsoonSeason: boolean;
  seasonLabel: string;
} {
  const month = now.getUTCMonth() + 1; // 1-12
  const isMonsoonSeason = month >= 6 && month <= 9;
  const isDrySeason = month === 12 || month <= 4;
  const seasonLabel = isMonsoonSeason
    ? 'Active Monsoon High-Flow Season'
    : isDrySeason
    ? 'Dry Winter Low-Flow Hydrology Season'
    : 'Shoulder Hydrological Transition Window';
  return { isDrySeason, isMonsoonSeason, seasonLabel };
}

async function fetchBasinWeatherAndFlood(): Promise<{
  basins: RiverBasinHydrologyReading[];
  weatherOk: boolean;
  floodOk: boolean;
}> {
  const lats = NEPAL_MONITORED_BASINS.map((b) => b.latitude).join(',');
  const lons = NEPAL_MONITORED_BASINS.map((b) => b.longitude).join(',');

  const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&daily=precipitation_sum,temperature_2m_max&timezone=Asia%2FKathmandu&forecast_days=7`;
  const floodUrl = `https://flood-api.open-meteo.com/v1/flood?latitude=${lats}&longitude=${lons}&daily=river_discharge&past_days=30&forecast_days=7`;

  const [weatherRes, floodRes] = await Promise.allSettled([
    fetchJsonWithTimeout(weatherUrl, 8500),
    fetchJsonWithTimeout(floodUrl, 8500)
  ]);

  const weatherOk = weatherRes.status === 'fulfilled';
  const floodOk = floodRes.status === 'fulfilled';
  const weatherArr = weatherOk ? normalizeMultiLocResponse(weatherRes.value) : [];
  const floodArr = floodOk ? normalizeMultiLocResponse(floodRes.value) : [];

  const basins: RiverBasinHydrologyReading[] = NEPAL_MONITORED_BASINS.map((spec, idx) => {
    const wItem = weatherArr[idx]?.daily || {};
    const fItem = floodArr[idx]?.daily || {};

    const precipArr: number[] = Array.isArray(wItem.precipitation_sum)
      ? wItem.precipitation_sum.map((v: any) => (typeof v === 'number' && Number.isFinite(v) ? v : 0))
      : [];
    const tempArr: number[] = Array.isArray(wItem.temperature_2m_max)
      ? wItem.temperature_2m_max.map((v: any) => (typeof v === 'number' && Number.isFinite(v) ? v : 22))
      : [];
    const dischargeRaw: number[] = Array.isArray(fItem.river_discharge)
      ? fItem.river_discharge.filter((v: any) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
      : [];

    const rain7d = round1(precipArr.reduce((acc, v) => acc + v, 0));
    const maxDailyRain = round1(precipArr.length > 0 ? Math.max(...precipArr) : 0);
    const tempMaxC = round1(tempArr.length > 0 ? Math.max(...tempArr) : 22);

    // Past ~30 days vs upcoming 7d forecast discharge
    const baselineSlice = dischargeRaw.length > 10 ? dischargeRaw.slice(0, dischargeRaw.length - 7) : dischargeRaw;
    const forecastSlice = dischargeRaw.length >= 7 ? dischargeRaw.slice(-7) : dischargeRaw;

    const baselineMean =
      baselineSlice.length > 0 ? baselineSlice.reduce((a, b) => a + b, 0) / baselineSlice.length : 0;
    const forecastMean =
      forecastSlice.length > 0 ? forecastSlice.reduce((a, b) => a + b, 0) / forecastSlice.length : baselineMean;

    const currentDischarge = round1(forecastMean);
    const baselineDischarge = round1(baselineMean);
    const anomalyPct =
      baselineMean > 0.5
        ? round1(((forecastMean - baselineMean) / baselineMean) * 100)
        : 0;

    let hydrologyRegime: RiverBasinHydrologyReading['hydrologyRegime'] = 'NORMAL_FLOW';
    if (maxDailyRain >= 75 || rain7d >= 220 || anomalyPct >= 55) {
      hydrologyRegime = 'FLOOD_ALERT';
    } else if (anomalyPct <= -22 || (baselineMean > 0 && currentDischarge < baselineMean * 0.78)) {
      hydrologyRegime = 'DROUGHT_DEFICIT';
    } else if (anomalyPct >= 15 && rain7d >= 25 && maxDailyRain < 60) {
      hydrologyRegime = 'SURPLUS_GENERATION';
    }

    const summaryNote =
      hydrologyRegime === 'FLOOD_ALERT'
        ? `${spec.basinName} faces elevated flood/landslide runoff risk (${rain7d} mm 7D rain, discharge ${anomalyPct >= 0 ? '+' : ''}${anomalyPct}% vs 30D baseline).`
        : hydrologyRegime === 'DROUGHT_DEFICIT'
        ? `${spec.basinName} shows river flow ${Math.abs(anomalyPct).toFixed(1)}% below trailing 30D baseline (${currentDischarge} m³/s), curbing run-of-river generation.`
        : hydrologyRegime === 'SURPLUS_GENERATION'
        ? `${spec.basinName} exhibits healthy non-flood inflow (${currentDischarge} m³/s, +${anomalyPct}%), supporting run-of-river plant factors.`
        : `${spec.basinName} water discharge (${currentDischarge} m³/s) and 7D rainfall (${rain7d} mm) sit within normal seasonal operating bounds.`;

    return {
      basinId: spec.basinId,
      basinName: spec.basinName,
      regionLabel: spec.regionLabel,
      latitude: spec.latitude,
      longitude: spec.longitude,
      riverDischargeM3s: currentDischarge,
      baselineDischargeM3s: baselineDischarge,
      dischargeAnomalyPct: anomalyPct,
      rain7dForecastMm: rain7d,
      maxDailyRainMm: maxDailyRain,
      tempMaxC,
      hydrologyRegime,
      affectedSectors: spec.affectedSectors,
      representativeSymbols: spec.representativeSymbols,
      summaryNote
    };
  });

  return { basins, weatherOk, floodOk };
}

async function fetchUsgsSeismicEvents(): Promise<{ events: SeismicEventReading[]; ok: boolean }> {
  try {
    const startDate = new Date(Date.now() - 21 * 86_400_000).toISOString().slice(0, 10);
    const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${startDate}&minlatitude=26.0&maxlatitude=30.6&minlongitude=80.0&maxlongitude=89.0&minmagnitude=3.2&orderby=time`;
    const data = await fetchJsonWithTimeout(url, 8000);
    const features: any[] = Array.isArray(data?.features) ? data.features : [];
    const parsed: SeismicEventReading[] = features.slice(0, 12).map((f: any) => {
      const mag = Number(f?.properties?.mag || 0);
      const coords = Array.isArray(f?.geometry?.coordinates) ? f.geometry.coordinates : [85.3, 27.7, 10];
      const severity: ExogenousSeverity =
        mag >= 5.8 ? 'SEVERE' : mag >= 4.8 ? 'HIGH' : mag >= 4.0 ? 'MODERATE' : 'LOW';
      return {
        id: String(f?.id || `eq_${Math.random().toString(36).slice(2)}`),
        title: String(f?.properties?.title || `M${mag.toFixed(1)} Earthquake near Nepal`),
        place: String(f?.properties?.place || 'Nepal Himalayan Belt'),
        magnitude: round1(mag),
        depthKm: round1(Number(coords[2] || 10)),
        latitude: round2(Number(coords[1] || 27.7)),
        longitude: round2(Number(coords[0] || 85.3)),
        occurredAt: f?.properties?.time ? new Date(Number(f.properties.time)).toISOString() : new Date().toISOString(),
        severity
      };
    });
    return { events: parsed, ok: true };
  } catch (err) {
    console.warn('[ExogenousContext] USGS seismic fetch warning:', (err as Error)?.message || err);
    return { events: [], ok: false };
  }
}

async function fetchNasaAndReliefWebDisasters(): Promise<{
  eonetOk: boolean;
  reliefWebOk: boolean;
  disasterEvents: ExogenousWorldEvent[];
}> {
  const disasterEvents: ExogenousWorldEvent[] = [];

  const [eonetRes, rwRes] = await Promise.allSettled([
    fetchJsonWithTimeout('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=60', 8000),
    fetchJsonWithTimeout(
      'https://api.reliefweb.int/v1/disasters?appname=nepse-intelligence-core&filter[field]=country.iso3&filter[value]=npl&limit=8&preset=latest',
      8000
    )
  ]);

  let eonetOk = false;
  if (eonetRes.status === 'fulfilled') {
    eonetOk = true;
    const rawEvents: any[] = Array.isArray(eonetRes.value?.events) ? eonetRes.value.events : [];
    for (const ev of rawEvents) {
      const geom = Array.isArray(ev?.geometry) ? ev.geometry[ev.geometry.length - 1] : null;
      const coords = Array.isArray(geom?.coordinates) ? geom.coordinates : null;
      if (!coords || coords.length < 2) continue;
      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      // Nepal and immediate watershed catchment boundary
      if (lat < 25.5 || lat > 31.0 || lon < 79.5 || lon > 89.2) continue;

      const catTitle = String(ev?.categories?.[0]?.title || 'Natural Hazard');
      const isHydro = /flood|storm|landslide|water/i.test(catTitle + ' ' + ev.title);
      disasterEvents.push({
        id: `eonet_${ev.id}`,
        category: 'FLOOD_LANDSLIDE',
        title: String(ev.title || `Active ${catTitle} in Nepal Region`),
        regionOrBasin: `Nepal Catchment (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`,
        severity: /severe|flood|landslide/i.test(catTitle + ' ' + ev.title) ? 'HIGH' : 'MODERATE',
        normalizedShockScore: isHydro ? -42 : -28,
        directionImpact: 'ADVERSE',
        effectiveWindow: 'Active Observation',
        sourceName: 'NASA EONET Earth Observatory',
        affectedSectors: ['Hydropower', 'Non-Life Insurance', 'Manufacturing And Processing'],
        affectedSymbols: ['UPPER', 'CHCL', 'SICL', 'NICL', 'SHIVM'],
        plainSummary: `NASA EONET tracks an active ${catTitle.toLowerCase()} near Nepal coordinates (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E) affecting regional infrastructure and supply corridors.`,
        whyItMatters:
          'Active physical hazards increase civil-works maintenance risk for run-of-river power plants, road logistics delays, and non-life property insurance claims.',
        metricLabel: 'Hazard Category',
        metricValue: catTitle,
        publishedAt: String(geom?.date || new Date().toISOString())
      });
    }
  }

  let reliefWebOk = false;
  if (rwRes.status === 'fulfilled') {
    reliefWebOk = true;
    const rwItems: any[] = Array.isArray(rwRes.value?.data) ? rwRes.value.data : [];
    for (const item of rwItems.slice(0, 4)) {
      const fields = item?.fields || {};
      const title = String(fields.name || 'Nepal Hazard Bulletin');
      const status = String(fields.status || 'ongoing');
      const disasterDate = String(fields.date?.created || new Date().toISOString());
      const isOngoing = /ongoing|alert/i.test(status);
      if (!isOngoing) continue;

      disasterEvents.push({
        id: `rw_${item.id}`,
        category: /earthquake|seismic/i.test(title) ? 'SEISMIC_DISASTER' : 'FLOOD_LANDSLIDE',
        title,
        regionOrBasin: 'Nepal National Monitoring',
        severity: /flood|landslide|earthquake/i.test(title) ? 'HIGH' : 'MODERATE',
        normalizedShockScore: -35,
        directionImpact: 'ADVERSE',
        effectiveWindow: `Status: ${status}`,
        sourceName: 'UN OCHA ReliefWeb Nepal',
        affectedSectors: ['Non-Life Insurance', 'Hydropower', 'Hotels And Tourism'],
        affectedSymbols: ['SICL', 'NICL', 'PRIN', 'UPPER', 'CHCL'],
        plainSummary: `ReliefWeb lists ${title} under active monitoring (${status}), highlighting potential disruption to regional logistics, insured property, and river-basin projects.`,
        whyItMatters:
          'Sustained severe weather or hazard alerts directly influence Non-Life Insurance claim ratios and infrastructure project timelines on NEPSE.',
        metricLabel: 'Alert Status',
        metricValue: status.toUpperCase(),
        publishedAt: disasterDate
      });
    }
  }

  return { eonetOk, reliefWebOk, disasterEvents };
}

function buildMacroAndCalendarEvents(
  macro: Awaited<ReturnType<typeof nepseRealDataService.getMacroAndRegulatory>>
): { events: ExogenousWorldEvent[]; ok: boolean } {
  const events: ExogenousWorldEvent[] = [];
  const now = new Date();
  const season = getNepalSeasonContext(now);

  // Extract top NRB regulatory & monetary policy releases
  for (const doc of (macro.nrbDocuments || []).slice(0, 3)) {
    const titleLower = doc.title.toLowerCase();
    const isTight = /tight|hike|inflation|limit|cap|margin/i.test(titleLower);
    const isAccom = /eas|cut|surplus|liquidity|refinanc|growth/i.test(titleLower);
    events.push({
      id: `nrb_${Buffer.from(doc.title).toString('base64').slice(0, 12)}`,
      category: 'MACRO_POLICY',
      title: doc.title,
      regionOrBasin: 'Nepal Rastra Bank (Kathmandu)',
      severity: isTight || isAccom ? 'HIGH' : 'MODERATE',
      normalizedShockScore: isTight ? -32 : isAccom ? 32 : 8,
      directionImpact: isTight ? 'ADVERSE' : isAccom ? 'FAVORABLE' : 'WATCH',
      effectiveWindow: doc.date || now.toISOString().slice(0, 10),
      sourceName: 'Nepal Rastra Bank (NRB)',
      affectedSectors: ['Commercial Banks', 'Development Banks', 'Finance', 'Microfinance', 'Hydropower'],
      affectedSymbols: ['NABIL', 'NICA', 'GBIME', 'EBL', 'UPPER'],
      plainSummary: `NRB published "${doc.title}" (${doc.category || 'Monetary & Banking Directive'}), shaping commercial bank deposit rates, CD-ratio headroom, and share-backed lending sentiment.`,
      whyItMatters:
        'Commercial banks and leveraged sectors make up the core weight of NEPSE; any shift in NRB liquidity policy directly changes borrowing costs and investor risk appetite.',
      metricLabel: 'Directive Category',
      metricValue: doc.category || 'NRB Policy',
      publishedAt: doc.date || now.toISOString()
    });
  }

  // Extract official Exchange Notices / AGM / Book Close / Dividend calendar events
  const calItems = [...(macro.exchangeNotices || []), ...(macro.disclosures || [])].slice(0, 4);
  for (const item of calItems) {
    const titleSyms = (item.title.match(/\b[A-Z]{3,6}\b/g) || []).filter(
      (t) => t !== 'NEPSE' && t !== 'SEBON' && t !== 'NRB'
    );
    const matchedSyms = Array.from(
      new Set([...(item.symbol ? [item.symbol.toUpperCase()] : []), ...titleSyms])
    ).slice(0, 4);
    const isBullishCat = /dividend|bonus|agm|profit|listing/i.test(item.title);
    events.push({
      id: `cal_${Buffer.from(item.title).toString('base64').slice(0, 12)}`,
      category: 'CORPORATE_CALENDAR',
      title: item.title,
      regionOrBasin: 'NEPSE Official Corporate Calendar',
      severity: isBullishCat ? 'MODERATE' : 'LOW',
      normalizedShockScore: isBullishCat ? 24 : 5,
      directionImpact: isBullishCat ? 'FAVORABLE' : 'WATCH',
      effectiveWindow: item.publishedAt || now.toISOString().slice(0, 10),
      sourceName: item.source || 'NEPSE Official Notices',
      affectedSectors: ['Commercial Banks', 'Hydropower', 'Life Insurance'],
      affectedSymbols: matchedSyms.length > 0 ? matchedSyms : ['NABIL', 'NLIC', 'UPPER'],
      plainSummary: `Official NEPSE disclosure: "${item.title}" recorded on ${item.publishedAt || 'recent session'}, flagging upcoming book-close, AGM, or compliance action.`,
      whyItMatters:
        'Book-close windows, bonus share adjustments, and AGM resolutions frequently drive pre-event volume spikes and post-adjustment price repricing on NEPSE.',
      metricLabel: 'Filing Type',
      metricValue: item.category || 'Disclosure',
      publishedAt: item.publishedAt || now.toISOString()
    });
  }

  // Nepal seasonal hydrology & fiscal cycle context
  events.push({
    id: `nepal_season_macro_${now.getUTCFullYear()}_${now.getUTCMonth() + 1}`,
    category: 'WEATHER_HYDROLOGY',
    title: season.seasonLabel,
    regionOrBasin: 'All Nepal River Basins',
    severity: season.isDrySeason || season.isMonsoonSeason ? 'MODERATE' : 'LOW',
    normalizedShockScore: season.isDrySeason ? -18 : season.isMonsoonSeason ? -10 : 12,
    directionImpact: season.isDrySeason ? 'ADVERSE' : 'WATCH',
    effectiveWindow: 'Seasonal Window',
    sourceName: 'Nepal Hydrology & Fiscal Calendar',
    affectedSectors: ['Hydropower', 'Non-Life Insurance', 'Manufacturing And Processing'],
    affectedSymbols: ['UPPER', 'CHCL', 'AKPL', 'BPCL', 'SICL'],
    plainSummary: season.isDrySeason
      ? 'Dry-season river levels lower Nepal run-of-river electricity output compared to wet monsoon peaks, focusing attention on PPA tariff realizations and water discharge.'
      : season.isMonsoonSeason
      ? 'Monsoon precipitation elevates power generation across run-of-river plants while raising localized flood and transmission landslide watch.'
      : 'Transitional flow conditions bridge snowmelt and monsoon onset across central and eastern Himalayan river basins.',
    whyItMatters:
      'Because most listed NEPSE hydropower firms operate run-of-river stations, quarterly EBITDA swings closely track seasonal snowmelt and monsoon discharge.',
    metricLabel: 'Hydrology Phase',
    metricValue: season.isDrySeason ? 'Low-Flow Season' : season.isMonsoonSeason ? 'Peak Monsoon' : 'Transition',
    publishedAt: now.toISOString()
  });

  return { events, ok: true };
}

function buildSectorHazardIndex(params: {
  basins: RiverBasinHydrologyReading[];
  seismicEvents: SeismicEventReading[];
  events: ExogenousWorldEvent[];
  macroStance: 'ACCOMMODATIVE' | 'NEUTRAL' | 'TIGHTENING';
}): {
  sectorHazardIndex: ExogenousWorldContextPayload['sectorHazardIndex'];
  recommendedClimatePreset: StressScenarioPresetId;
} {
  const floodBasins = params.basins.filter((b) => b.hydrologyRegime === 'FLOOD_ALERT').length;
  const droughtBasins = params.basins.filter((b) => b.hydrologyRegime === 'DROUGHT_DEFICIT').length;
  const maxRain7d = Math.max(0, ...params.basins.map((b) => b.rain7dForecastMm));
  const avgAnomaly =
    params.basins.length > 0
      ? params.basins.reduce((a, b) => a + b.dischargeAnomalyPct, 0) / params.basins.length
      : 0;
  const maxQuakeMag = Math.max(0, ...params.seismicEvents.map((e) => e.magnitude));
  const activeDisasterCount = params.events.filter(
    (e) => e.category === 'FLOOD_LANDSLIDE' || e.category === 'SEISMIC_DISASTER'
  ).length;
  const pitBundle = getLatestPitFeatureBundle();
  const ndrrmaIncidents = pitBundle.macroByKey['NDRRMA_ACTIVE_INCIDENT_COUNT']?.value ?? 0;
  const hazePm25 = pitBundle.macroByKey['NEPAL_PM25_HAZE_INDEX']?.value ?? 28;
  const wildfireHotspots = pitBundle.macroByKey['NEPAL_WILDFIRE_HOTSPOTS_3D']?.value ?? 0;
  const gdeltTone = pitBundle.macroByKey['GDELT_NEPAL_SENTIMENT_SCORE']?.value ?? 0;

  const baseFloodHazard = clamp(
    Math.round(floodBasins * 22 + (maxRain7d / 250) * 35 + activeDisasterCount * 8 + Math.min(18, ndrrmaIncidents * 0.8)),
    10,
    95
  );
  const baseDroughtHazard = clamp(
    Math.round(droughtBasins * 24 + (avgAnomaly < -10 ? Math.abs(avgAnomaly) * 0.9 : 8) + (wildfireHotspots > 5 || hazePm25 > 65 ? 8 : 0)),
    10,
    95
  );
  const baseSeismicHazard = clamp(Math.round(maxQuakeMag >= 5.0 ? 78 : maxQuakeMag >= 4.2 ? 48 : 22), 15, 95);
  const geoTransitionDelta = gdeltTone < -20 ? 8 : gdeltTone > 15 ? -5 : 0;
  const rateTransitionBase = clamp(
    (params.macroStance === 'TIGHTENING' ? 72 : params.macroStance === 'ACCOMMODATIVE' ? 28 : 48) + geoTransitionDelta,
    18,
    95
  );

  const hydroRisk = clamp(Math.round(Math.max(baseFloodHazard * 0.85, baseDroughtHazard * 0.95) + baseSeismicHazard * 0.35), 25, 96);
  const insurancePhysical = clamp(Math.round(baseFloodHazard * 0.75 + baseSeismicHazard * 0.65), 20, 94);

  const sectorHazardIndex: ExogenousWorldContextPayload['sectorHazardIndex'] = {
    'Hydropower': {
      physicalClimateRisk: hydroRisk,
      hydrologyRisk: clamp(Math.round(Math.max(baseDroughtHazard, baseFloodHazard)), 25, 96),
      disasterRisk: clamp(Math.round(baseFloodHazard * 0.6 + baseSeismicHazard * 0.55), 20, 92),
      transitionPolicyRisk: clamp(Math.round(rateTransitionBase * 0.85), 20, 90),
      netClimateBiasScore: clamp(
        Math.round(
          params.basins.some((b) => b.hydrologyRegime === 'SURPLUS_GENERATION') && floodBasins === 0 && droughtBasins === 0
            ? 24
            : -Math.max(baseFloodHazard, baseDroughtHazard) * 0.55
        ),
        -90,
        90
      )
    },
    'Non-Life Insurance': {
      physicalClimateRisk: insurancePhysical,
      hydrologyRisk: clamp(Math.round(baseFloodHazard * 0.7), 15, 90),
      disasterRisk: clamp(Math.round(baseSeismicHazard * 0.75 + baseFloodHazard * 0.55), 22, 95),
      transitionPolicyRisk: 38,
      netClimateBiasScore: clamp(Math.round(-(baseFloodHazard * 0.45 + (maxQuakeMag >= 4.5 ? 25 : 8))), -90, 90)
    },
    'Life Insurance': {
      physicalClimateRisk: clamp(Math.round(baseSeismicHazard * 0.45 + 18), 15, 75),
      hydrologyRisk: 18,
      disasterRisk: clamp(Math.round(baseSeismicHazard * 0.5), 15, 80),
      transitionPolicyRisk: clamp(Math.round(rateTransitionBase * 0.65), 20, 85),
      netClimateBiasScore: -10
    },
    'Commercial Banks': {
      physicalClimateRisk: clamp(Math.round(baseFloodHazard * 0.32 + baseSeismicHazard * 0.35 + 15), 18, 72),
      hydrologyRisk: clamp(Math.round(hydroRisk * 0.38), 15, 65),
      disasterRisk: clamp(Math.round(baseSeismicHazard * 0.35), 15, 70),
      transitionPolicyRisk: clamp(rateTransitionBase, 25, 95),
      netClimateBiasScore: params.macroStance === 'ACCOMMODATIVE' ? 18 : params.macroStance === 'TIGHTENING' ? -28 : 0
    },
    'Development Banks': {
      physicalClimateRisk: clamp(Math.round(baseFloodHazard * 0.38 + baseSeismicHazard * 0.35 + 18), 20, 75),
      hydrologyRisk: 28,
      disasterRisk: clamp(Math.round(baseSeismicHazard * 0.4), 18, 72),
      transitionPolicyRisk: clamp(rateTransitionBase + 6, 28, 96),
      netClimateBiasScore: params.macroStance === 'ACCOMMODATIVE' ? 15 : -20
    },
    'Finance': {
      physicalClimateRisk: clamp(Math.round(baseFloodHazard * 0.35 + 20), 18, 72),
      hydrologyRisk: 24,
      disasterRisk: clamp(Math.round(baseSeismicHazard * 0.35), 18, 70),
      transitionPolicyRisk: clamp(rateTransitionBase + 8, 30, 96),
      netClimateBiasScore: params.macroStance === 'ACCOMMODATIVE' ? 14 : -24
    },
    'Microfinance': {
      physicalClimateRisk: clamp(Math.round(baseFloodHazard * 0.55 + baseDroughtHazard * 0.35 + 22), 24, 88),
      hydrologyRisk: clamp(Math.round(baseFloodHazard * 0.45), 20, 80),
      disasterRisk: clamp(Math.round(baseSeismicHazard * 0.45 + baseFloodHazard * 0.45), 22, 85),
      transitionPolicyRisk: clamp(rateTransitionBase + 10, 30, 96),
      netClimateBiasScore: -clamp(Math.round(baseFloodHazard * 0.35 + (params.macroStance === 'TIGHTENING' ? 22 : 5)), 5, 80)
    },
    'Hotels And Tourism': {
      physicalClimateRisk: clamp(Math.round(baseFloodHazard * 0.65 + baseSeismicHazard * 0.55 + 15), 22, 92),
      hydrologyRisk: clamp(Math.round(baseFloodHazard * 0.55), 18, 85),
      disasterRisk: clamp(Math.round(baseSeismicHazard * 0.6 + baseFloodHazard * 0.45), 20, 90),
      transitionPolicyRisk: 42,
      netClimateBiasScore: clamp(Math.round(-baseFloodHazard * 0.45), -85, 45)
    },
    'Manufacturing And Processing': {
      physicalClimateRisk: clamp(Math.round(baseFloodHazard * 0.5 + baseSeismicHazard * 0.45 + 18), 20, 85),
      hydrologyRisk: clamp(Math.round(hydroRisk * 0.42), 18, 75),
      disasterRisk: clamp(Math.round(baseSeismicHazard * 0.5 + baseFloodHazard * 0.35), 20, 85),
      transitionPolicyRisk: clamp(Math.round(rateTransitionBase * 0.75 + 14), 25, 88),
      netClimateBiasScore: clamp(Math.round(-baseFloodHazard * 0.32), -75, 40)
    }
  };

  let recommendedClimatePreset: StressScenarioPresetId = 'DRY_HYDROLOGY_DROUGHT';
  if (maxQuakeMag >= 5.0) {
    recommendedClimatePreset = 'SEISMIC_INFRASTRUCTURE_SHOCK';
  } else if (floodBasins > 0 || maxRain7d >= 110) {
    recommendedClimatePreset = 'SEVERE_MONSOON_FLOOD';
  } else if (droughtBasins > 0 || getNepalSeasonContext().isDrySeason) {
    recommendedClimatePreset = 'DRY_HYDROLOGY_DROUGHT';
  }

  return { sectorHazardIndex, recommendedClimatePreset };
}

export async function refreshExogenousWorldContext(force = false): Promise<ExogenousWorldContextPayload> {
  if (!force) {
    const existing = readDiskCache();
    if (existing) {
      const ageMs = Date.now() - Date.parse(existing.fetchedAt);
      if (!Number.isNaN(ageMs) && ageMs < REFRESH_INTERVAL_MS && existing.basins.length > 0) {
        return existing;
      }
    }
  }

  if (inFlightSync) return inFlightSync;

  inFlightSync = (async (): Promise<ExogenousWorldContextPayload> => {
    void syncAllExternalAndMacroFeeds(force);
    const [hydroRes, seismicRes, disasterRes, macro] = await Promise.all([
      fetchBasinWeatherAndFlood(),
      fetchUsgsSeismicEvents(),
      fetchNasaAndReliefWebDisasters(),
      nepseRealDataService.getMacroAndRegulatory()
    ]);

    const macroEvents = buildMacroAndCalendarEvents(macro);

    // Synthesize actionable Basin Hydrology ExogenousWorldEvents
    const hydroEvents: ExogenousWorldEvent[] = hydroRes.basins
      .filter((b) => b.hydrologyRegime !== 'NORMAL_FLOW' || b.rain7dForecastMm >= 40)
      .slice(0, 4)
      .map((b) => {
        const isFlood = b.hydrologyRegime === 'FLOOD_ALERT';
        const isDrought = b.hydrologyRegime === 'DROUGHT_DEFICIT';
        const isSurplus = b.hydrologyRegime === 'SURPLUS_GENERATION';
        return {
          id: `hydro_${b.basinId}_${new Date().toISOString().slice(0, 10)}`,
          category: isFlood ? 'FLOOD_LANDSLIDE' : 'WEATHER_HYDROLOGY',
          title: isFlood
            ? `Flood & Heavy Runoff Watch: ${b.basinName}`
            : isDrought
            ? `Low-Flow Hydrology Alert: ${b.basinName}`
            : isSurplus
            ? `Healthy Generation Inflow: ${b.basinName}`
            : `7-Day Rainfall Watch: ${b.basinName}`,
          regionOrBasin: b.basinName,
          severity: isFlood ? 'HIGH' : isDrought ? 'MODERATE' : 'LOW',
          normalizedShockScore: isFlood ? -48 : isDrought ? -36 : isSurplus ? 34 : 5,
          directionImpact: isFlood || isDrought ? 'ADVERSE' : isSurplus ? 'FAVORABLE' : 'WATCH',
          effectiveWindow: 'Next 7 Days',
          sourceName: 'Open-Meteo Weather & GloFAS Hydrology',
          affectedSectors: b.affectedSectors,
          affectedSymbols: b.representativeSymbols,
          plainSummary: b.summaryNote,
          whyItMatters: isFlood
            ? 'Excessive runoff can force headworks sediment flushing or damage transmission lines, raising temporary outage and insurance claim risk.'
            : isDrought
            ? 'Run-of-river power plants earn lower energy revenue when river discharge falls significantly below normal seasonal volume.'
            : 'Steady non-flood river discharge lifts turbine utilization and quarterly cash generation across listed hydro issuers.',
          metricLabel: 'Discharge vs 30D Avg',
          metricValue: `${b.riverDischargeM3s} m³/s (${b.dischargeAnomalyPct >= 0 ? '+' : ''}${b.dischargeAnomalyPct}%) · ${b.rain7dForecastMm} mm 7D rain`,
          publishedAt: new Date().toISOString()
        };
      });

    const quakeEvents: ExogenousWorldEvent[] = seismicRes.events
      .filter((q) => q.magnitude >= 3.8)
      .slice(0, 3)
      .map((q) => ({
        id: `quake_${q.id}`,
        category: 'SEISMIC_DISASTER',
        title: `M${q.magnitude.toFixed(1)} Seismic Event — ${q.place}`,
        regionOrBasin: q.place,
        severity: q.severity,
        normalizedShockScore: q.magnitude >= 5.2 ? -65 : q.magnitude >= 4.4 ? -32 : -14,
        directionImpact: 'ADVERSE',
        effectiveWindow: q.occurredAt.slice(0, 10),
        sourceName: 'USGS Earthquake Hazards Program',
        affectedSectors: ['Non-Life Insurance', 'Hydropower', 'Hotels And Tourism', 'Manufacturing And Processing'],
        affectedSymbols: ['SICL', 'NICL', 'PRIN', 'UPPER', 'SHIVM'],
        plainSummary: `USGS detected a magnitude ${q.magnitude.toFixed(1)} tremor at ${q.depthKm} km depth (${q.place}).`,
        whyItMatters:
          'Moderate-to-strong Himalayan seismic activity directly impacts non-life insurer loss provisioning, hydro tunnel inspections, and tourism sentiment.',
        metricLabel: 'Magnitude & Depth',
        metricValue: `M${q.magnitude.toFixed(1)} · ${q.depthKm} km depth`,
        publishedAt: q.occurredAt
      }));

    const allEvents: ExogenousWorldEvent[] = [
      ...hydroEvents,
      ...quakeEvents,
      ...disasterRes.disasterEvents,
      ...macroEvents.events
    ].slice(0, 16);

    const nrbText = (macro.nrbDocuments || []).map((d) => d.title.toLowerCase()).join(' ');
    const macroStance: 'ACCOMMODATIVE' | 'NEUTRAL' | 'TIGHTENING' =
      /tight|hike|inflation|cap/.test(nrbText)
        ? 'TIGHTENING'
        : /eas|surplus|liquidity|cut/.test(nrbText)
        ? 'ACCOMMODATIVE'
        : 'NEUTRAL';

    const { sectorHazardIndex, recommendedClimatePreset } = buildSectorHazardIndex({
      basins: hydroRes.basins,
      seismicEvents: seismicRes.events,
      events: allEvents,
      macroStance
    });

    const floodAlerts = hydroRes.basins.filter((b) => b.hydrologyRegime === 'FLOOD_ALERT').length;
    const droughtAlerts = hydroRes.basins.filter((b) => b.hydrologyRegime === 'DROUGHT_DEFICIT').length;
    const maxQuake = seismicRes.events[0];

    const climateHeadline =
      floodAlerts > 0
        ? `Monsoon/Flood Watch active across ${floodAlerts} monitored Nepal river basin(s); Hydro & Non-Life Insurance risk elevated`
        : droughtAlerts > 0
        ? `Below-normal river discharge tracked across ${droughtAlerts} Nepal hydro basin(s), testing run-of-river plant load factors`
        : maxQuake && maxQuake.magnitude >= 4.5
        ? `Recent M${maxQuake.magnitude.toFixed(1)} Nepal tremor places infrastructure & non-life insurance exposure on watch`
        : `Normal hydrological & physical conditions across ${hydroRes.basins.length} Nepal basins with active NRB & corporate calendar monitoring`;

    const isAllFailed = !hydroRes.weatherOk && !hydroRes.floodOk && !seismicRes.ok;
    const prevCache = readDiskCache();
    if (isAllFailed && prevCache) {
      return {
        ...prevCache,
        isStaleFallback: true
      };
    }

    const payload: ExogenousWorldContextPayload = {
      fetchedAt: new Date().toISOString(),
      isStaleFallback: !hydroRes.weatherOk && !hydroRes.floodOk,
      feedHealth: {
        openMeteoWeatherOk: hydroRes.weatherOk,
        openMeteoFloodOk: hydroRes.floodOk,
        usgsSeismicOk: seismicRes.ok,
        nasaEonetOk: disasterRes.eonetOk,
        reliefWebOk: disasterRes.reliefWebOk,
        nrbCalendarOk: macroEvents.ok
      },
      basins: hydroRes.basins,
      recentSeismicEvents: seismicRes.events,
      events: allEvents,
      sectorHazardIndex,
      recommendedClimatePreset,
      climateHeadline
    };

    writeDiskCache(payload);
    return payload;
  })();

  try {
    return await inFlightSync;
  } finally {
    inFlightSync = null;
  }
}

export async function getExogenousWorldContext(): Promise<ExogenousWorldContextPayload> {
  return refreshExogenousWorldContext(false);
}

export function startExogenousContextScheduler(): void {
  if (schedulerTimer || startupTimer) return;
  startupTimer = setTimeout(() => {
    startupTimer = null;
    void refreshExogenousWorldContext(false).catch((err) => {
      console.warn('[ExogenousContext] Warmup sync deferred:', err?.message || err);
    });
  }, 5000);

  schedulerTimer = setInterval(() => {
    void refreshExogenousWorldContext(true).catch((err) => {
      console.warn('[ExogenousContext] Scheduled sync failed:', err?.message || err);
    });
  }, REFRESH_INTERVAL_MS);
}

export function stopExogenousContextScheduler(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
