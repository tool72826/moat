import {
  getDataLakeDb,
  upsertEventLedgerItems,
  upsertMacroExogenousPoints
} from './nepseDataLake.js';

const SYNC_COOLDOWN_MS = 35 * 60 * 1000;
let lastDeepSyncAt = 0;
let inFlightDeepSync: Promise<void> | null = null;

const NEPAL_BASIN_COORDS = [
  { id: 'trishuli_rasuwa', lat: 28.11, lon: 85.29 },
  { id: 'tamakoshi_dolakha', lat: 27.84, lon: 86.21 },
  { id: 'arun_koshi', lat: 27.55, lon: 87.35 },
  { id: 'kaligandaki_myagdi', lat: 28.45, lon: 83.62 },
  { id: 'karnali_chisapani', lat: 28.64, lon: 81.28 },
  { id: 'kathmandu_valley', lat: 27.72, lon: 85.32 }
];

// Nepali & English financial lexicon (Item 41)
const BULLISH_LEXICON = [
  'बढ्यो', 'तेजी', 'मुनाफा', 'बोनस', 'लाभांश', 'हरियो', 'वृद्धि', 'तरलता', 'सुधार', 'सर्किट',
  'surge', 'rally', 'dividend', 'bonus', 'profit', 'approval', 'export', 'accommodative', 'cut', 'surplus', 'breakout'
];
const BEARISH_LEXICON = [
  'गिरावट', 'मन्दी', 'घाटा', 'बन्द', 'पहिरो', 'बाढी', 'कडाइ', 'रातो', 'दबाब', 'ब्याजदर वृद्धि',
  'drop', 'plunge', 'bandh', 'strike', 'flood', 'landslide', 'earthquake', 'tightening', 'hike', 'shortfall', 'crisis', 'halt'
];

export function scoreNepaliEnglishFinanceSentiment(text: string): {
  score: number; // -100 to +100
  label: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  matchedTerms: string[];
} {
  const lower = (text || '').toLowerCase();
  const matched: string[] = [];
  let raw = 0;

  for (const w of BULLISH_LEXICON) {
    if (lower.includes(w)) {
      raw += 18;
      matched.push(w);
    }
  }
  for (const w of BEARISH_LEXICON) {
    if (lower.includes(w)) {
      raw -= 20;
      matched.push(w);
    }
  }

  const clamped = Math.max(-95, Math.min(95, raw));
  return {
    score: clamped,
    label: clamped >= 15 ? 'BULLISH' : clamped <= -15 ? 'BEARISH' : 'NEUTRAL',
    matchedTerms: matched.slice(0, 6)
  };
}

async function fetchJsonSafe(url: string, timeoutMs = 6500): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'User-Agent': 'NepseQuantResearch/1.0'
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchTextSafe(url: string, timeoutMs = 6500): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'NepseQuantResearch/1.0' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/**
 * Item 26: Open-Meteo Historical Archive (ERA5 1940->today) Trailing Basin Calibration
 */
async function syncOpenMeteoHistoricalArchive(): Promise<void> {
  const endDate = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const startDate = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
  const lats = NEPAL_BASIN_COORDS.map((b) => b.lat).join(',');
  const lons = NEPAL_BASIN_COORDS.map((b) => b.lon).join(',');

  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lats}&longitude=${lons}&start_date=${startDate}&end_date=${endDate}&daily=precipitation_sum,temperature_2m_mean&timezone=Asia%2FKathmandu`;
  const data = await fetchJsonSafe(url, 8000);
  if (!data) return;

  const arr = Array.isArray(data) ? data : [data];
  const pts: Parameters<typeof upsertMacroExogenousPoints>[0] = [];

  NEPAL_BASIN_COORDS.forEach((basin, idx) => {
    const daily = arr[idx]?.daily;
    if (!daily || !Array.isArray(daily.time)) return;
    const times: string[] = daily.time;
    const rains: number[] = Array.isArray(daily.precipitation_sum) ? daily.precipitation_sum : [];
    const temps: number[] = Array.isArray(daily.temperature_2m_mean) ? daily.temperature_2m_mean : [];

    // Store compact weekly-sampled + latest 30d daily precipitation & temp points in SQLite
    const tailStart = Math.max(0, times.length - 30);
    for (let i = 0; i < times.length; i++) {
      if (i < tailStart && i % 7 !== 0) continue;
      const dt = times[i];
      if (!dt) continue;
      if (typeof rains[i] === 'number' && Number.isFinite(rains[i])) {
        pts.push({
          seriesKey: `BASIN_PRECIP_MM_${basin.id.toUpperCase()}`,
          regionOrSector: 'Hydropower',
          effectiveDate: dt,
          knownAt: dt,
          valueNum: Math.round(rains[i] * 10) / 10,
          unit: 'mm',
          source: 'Open-Meteo ERA5 Archive'
        });
      }
      if (typeof temps[i] === 'number' && Number.isFinite(temps[i])) {
        pts.push({
          seriesKey: `BASIN_TEMP_C_${basin.id.toUpperCase()}`,
          regionOrSector: 'Hydropower',
          effectiveDate: dt,
          knownAt: dt,
          valueNum: Math.round(temps[i] * 10) / 10,
          unit: 'C',
          source: 'Open-Meteo ERA5 Archive'
        });
      }
    }
  });

  if (pts.length > 0) upsertMacroExogenousPoints(pts);
}

/**
 * Item 25: Keyless Global Cross-Assets (NIFTY 50, Brent Crude, US 10Y, DXY, VIX, USD/INR) + Optional FRED
 */
async function syncGlobalCrossAssets(): Promise<void> {
  const symbols: Array<{ ticker: string; seriesKey: string; unit: string }> = [
    { ticker: '^NSEI', seriesKey: 'GLOBAL_NIFTY_50', unit: 'Index' },
    { ticker: 'CL=F', seriesKey: 'GLOBAL_BRENT_WTI_CRUDE', unit: 'USD/bbl' },
    { ticker: '^TNX', seriesKey: 'GLOBAL_US_10Y_YIELD', unit: '%' },
    { ticker: 'DX-Y.NYB', seriesKey: 'GLOBAL_DXY_DOLLAR_INDEX', unit: 'Index' },
    { ticker: '^VIX', seriesKey: 'GLOBAL_CBOE_VIX', unit: 'Vol' },
    { ticker: 'INR=X', seriesKey: 'GLOBAL_USD_INR', unit: 'INR' }
  ];

  const points: Parameters<typeof upsertMacroExogenousPoints>[0] = [];

  await Promise.all(
    symbols.map(async (item) => {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.ticker)}?range=3mo&interval=1d`;
      const json = await fetchJsonSafe(url, 6000);
      const result = json?.chart?.result?.[0];
      const ts: number[] = Array.isArray(result?.timestamp) ? result.timestamp : [];
      const closes: number[] = Array.isArray(result?.indicators?.quote?.[0]?.close)
        ? result.indicators.quote[0].close
        : [];
      for (let i = Math.max(0, ts.length - 30); i < ts.length; i++) {
        const val = closes[i];
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
          const dt = new Date(ts[i] * 1000).toISOString().slice(0, 10);
          points.push({
            seriesKey: item.seriesKey,
            regionOrSector: 'GLOBAL_MACRO',
            effectiveDate: dt,
            knownAt: dt,
            valueNum: Math.round(val * 100) / 100,
            unit: item.unit,
            source: 'Yahoo Market Chart'
          });
        }
      }
    })
  );

  // Optional FRED API Key connector (India 10Y yield & US Fed Funds)
  const fredKey = process.env.FRED_API_KEY?.trim();
  if (fredKey) {
    const fredSeries = [
      { id: 'INDIRLTLT01STM', key: 'GLOBAL_INDIA_10Y_YIELD', unit: '%' },
      { id: 'DFF', key: 'GLOBAL_US_FED_FUNDS_RATE', unit: '%' }
    ];
    await Promise.all(
      fredSeries.map(async (fs) => {
        const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${fs.id}&api_key=${encodeURIComponent(fredKey)}&file_type=json&sort_order=desc&limit=12`;
        const data = await fetchJsonSafe(url, 6000);
        const obs: any[] = Array.isArray(data?.observations) ? data.observations : [];
        for (const o of obs) {
          const v = Number(o?.value);
          if (o?.date && Number.isFinite(v)) {
            points.push({
              seriesKey: fs.key,
              regionOrSector: 'GLOBAL_MACRO',
              effectiveDate: o.date,
              knownAt: o.date,
              valueNum: Math.round(v * 100) / 100,
              unit: fs.unit,
              source: 'FRED'
            });
          }
        }
      })
    );
  }

  if (points.length > 0) upsertMacroExogenousPoints(points);
}

/**
 * Items 29, 30, 31: NDRRMA Bipad Nepal Disasters, NASA FIRMS Wildfire / Open-Meteo PM2.5 Haze
 */
async function syncNepalHazardsAndHaze(): Promise<void> {
  const events: Parameters<typeof upsertEventLedgerItems>[0] = [];
  const points: Parameters<typeof upsertMacroExogenousPoints>[0] = [];
  const today = new Date().toISOString().slice(0, 10);

  // 1. NDRRMA Bipad Portal (Keyless public Nepal disaster incident API)
  const bipad = await fetchJsonSafe('https://bipadportal.gov.np/api/v1/incident/?format=json&limit=20', 6500);
  if (Array.isArray(bipad?.results)) {
    let hazardCount = 0;
    for (const inc of bipad.results.slice(0, 10)) {
      const title = String(inc?.title || 'Nepal Hazard Incident');
      const dt = String(inc?.incidentOn || today).slice(0, 10);
      const isMajor = /flood|landslide|earthquake|fire|epidemic|dengue/i.test(title);
      if (isMajor) hazardCount++;
      events.push({
        eventId: `bipad_${inc?.id || dt}_${hazardCount}`,
        eventDate: dt,
        knownAt: dt,
        category: 'DISASTER_HEALTH',
        title,
        impactScore: isMajor ? -35 : -15,
        affectedSectors: ['Hydropower', 'Non-Life Insurance', 'Hotels And Tourism'],
        source: 'NDRRMA Bipad Portal'
      });
    }
    points.push({
      seriesKey: 'NDRRMA_ACTIVE_INCIDENT_COUNT',
      regionOrSector: 'Non-Life Insurance',
      effectiveDate: today,
      knownAt: today,
      valueNum: hazardCount,
      unit: 'Incidents',
      source: 'NDRRMA Bipad Portal'
    });
  }

  // 2. NASA FIRMS VIIRS (Keyed) or Open-Meteo Air Quality PM2.5 Haze Proxy (Keyless)
  const firmsKey = process.env.NASA_FIRMS_MAP_KEY?.trim();
  if (firmsKey) {
    const csv = await fetchTextSafe(
      `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(firmsKey)}/VIIRS_SNPP_NRT/80.0,26.3,88.2,30.5/3`,
      6500
    );
    if (csv) {
      const lines = csv.trim().split('\n').length - 1;
      points.push({
        seriesKey: 'NEPAL_WILDFIRE_HOTSPOTS_3D',
        regionOrSector: 'Hotels And Tourism',
        effectiveDate: today,
        knownAt: today,
        valueNum: Math.max(0, lines),
        unit: 'Hotspots',
        source: 'NASA FIRMS VIIRS'
      });
    }
  } else {
    const aq = await fetchJsonSafe(
      'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=27.7172&longitude=85.324&hourly=pm2_5,aerosol_optical_depth&forecast_days=1',
      6000
    );
    const pmArr: number[] = Array.isArray(aq?.hourly?.pm2_5) ? aq.hourly.pm2_5.filter((v: any) => typeof v === 'number') : [];
    if (pmArr.length > 0) {
      const avgPm = pmArr.reduce((a, b) => a + b, 0) / pmArr.length;
      points.push({
        seriesKey: 'NEPAL_PM25_HAZE_INDEX',
        regionOrSector: 'Hotels And Tourism',
        effectiveDate: today,
        knownAt: today,
        valueNum: Math.round(avgPm * 10) / 10,
        unit: 'ug/m3',
        source: 'Open-Meteo Air Quality'
      });
    }
  }

  if (events.length > 0) upsertEventLedgerItems(events);
  if (points.length > 0) upsertMacroExogenousPoints(points);
}

/**
 * Items 33-39 & 40-41: GDELT DOC 2.0 Nepal Political/Geopolitical Intensity + Google Trends RSS Attention
 */
async function syncGdeltAndGoogleTrends(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const points: Parameters<typeof upsertMacroExogenousPoints>[0] = [];
  const events: Parameters<typeof upsertEventLedgerItems>[0] = [];

  // 1. GDELT DOC 2.0 Nepal strike/bandh/policy/bilateral monitor
  const gdeltUrl =
    'https://api.gdeltproject.org/api/v2/doc/doc?query=(Nepal%20AND%20(NEPSE%20OR%20NRB%20OR%20bandh%20OR%20strike%20OR%20election%20OR%20hydropower%20OR%20India%20OR%20China))&mode=ArtList&maxrecords=18&format=json';
  const gdelt = await fetchJsonSafe(gdeltUrl, 6500);
  if (Array.isArray(gdelt?.articles)) {
    let scoreSum = 0;
    let cnt = 0;
    for (const art of gdelt.articles.slice(0, 12)) {
      const title = String(art?.title || '').trim();
      if (!title) continue;
      const sent = scoreNepaliEnglishFinanceSentiment(title);
      scoreSum += sent.score;
      cnt++;
      if (Math.abs(sent.score) >= 20) {
        const dtRaw = String(art?.seendate || '');
        const dt =
          /^\d{8}/.test(dtRaw)
            ? `${dtRaw.slice(0, 4)}-${dtRaw.slice(4, 6)}-${dtRaw.slice(6, 8)}`
            : today;
        events.push({
          eventId: `gdelt_${Buffer.from(title).toString('base64').slice(0, 18)}`,
          eventDate: dt,
          knownAt: dt,
          category: /india|china|border|power export/i.test(title)
            ? 'BILATERAL_INDIA_CHINA'
            : /bandh|strike|protest/i.test(title)
            ? 'BANDH_STRIKE'
            : 'NRB_POLICY',
          title,
          impactScore: sent.score,
          affectedSectors: ['Commercial Banks', 'Hydropower'],
          source: 'GDELT DOC 2.0'
        });
      }
    }
    if (cnt > 0) {
      points.push({
        seriesKey: 'GDELT_NEPAL_SENTIMENT_SCORE',
        regionOrSector: 'MARKET',
        effectiveDate: today,
        knownAt: today,
        valueNum: Math.round((scoreSum / cnt) * 10) / 10,
        unit: 'Sentiment Score',
        source: 'GDELT DOC 2.0'
      });
    }
  }

  // 2. Google Trends Nepal Daily RSS Attention Proxy (Item 40)
  const trendsXml = await fetchTextSafe('https://trends.google.com/trending/rss?geo=NP', 5500);
  if (trendsXml) {
    const financeMatches = (trendsXml.match(/nepse|ipo|share|bank|nrb|gold|hydro|meroshare|cdsc/gi) || []).length;
    points.push({
      seriesKey: 'GOOGLE_TRENDS_NP_FINANCE_ATTENTION',
      regionOrSector: 'MARKET',
      effectiveDate: today,
      knownAt: today,
      valueNum: Math.min(100, 20 + financeMatches * 14),
      unit: 'Attention Index',
      source: 'Google Trends NP'
    });
  }

  // 3. CDSC Live Page Reachability / Demat Counter Check (Item 9)
  const cdscHtml = await fetchTextSafe('https://cdsc.com.np/', 6000);
  if (cdscHtml) {
    const m = cdscHtml.match(/demat[^0-9]{0,25}([0-9,]{6,9})/i);
    if (m) {
      const rawNum = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(rawNum) && rawNum > 1_000_000) {
        points.push({
          seriesKey: 'CDSC_TOTAL_DEMAT_LAKHS',
          regionOrSector: 'MARKET',
          effectiveDate: today,
          knownAt: today,
          valueNum: Math.round((rawNum / 100_000) * 100) / 100,
          unit: 'Lakh Accounts',
          source: 'CDSC Live Portal'
        });
      }
    }
  }

  if (events.length > 0) upsertEventLedgerItems(events);
  if (points.length > 0) upsertMacroExogenousPoints(points);
}

/**
 * Trigger coordinated non-blocking external & archive sync
 */
export async function syncAllExternalAndMacroFeeds(force = false): Promise<void> {
  if (!force && Date.now() - lastDeepSyncAt < SYNC_COOLDOWN_MS) return;
  if (inFlightDeepSync) return inFlightDeepSync;

  inFlightDeepSync = (async () => {
    try {
      getDataLakeDb();
      await Promise.allSettled([
        syncOpenMeteoHistoricalArchive(),
        syncGlobalCrossAssets(),
        syncNepalHazardsAndHaze(),
        syncGdeltAndGoogleTrends()
      ]);
      lastDeepSyncAt = Date.now();
    } catch (err) {
      console.warn('[MacroConnectors] Sync warning:', (err as Error)?.message || err);
    } finally {
      inFlightDeepSync = null;
    }
  })();

  return inFlightDeepSync;
}
