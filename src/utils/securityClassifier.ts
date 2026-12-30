import type { AssetClass, NepseSector, NepseStock } from '../data/nepseData';

export interface ClassificationInput {
  symbol: string;
  name?: string;
  rawSector?: string;
  ltp?: number;
  isin?: string;
  /** From master.json instrument_type (authoritative over regex heuristics) */
  instrumentType?: string;
  instrument_type?: string;
  /** From ShareHub / master.json (share_class === 'promoter' or isPromoter === true) */
  isPromoter?: boolean;
  shareClass?: string;
  share_class?: string;
}

export interface ClassifiedSecurity {
  assetClass: AssetClass;
  sector: NepseSector;
}

// Known NEPSE Mutual Fund tickers whose official company/capital display names sometimes reference the parent bank/capital
const KNOWN_MUTUAL_FUND_SYMBOLS = new Set([
  'SEF',
  'SEF2',
  'SAEF',
  'SAEF2',
  'NBF2',
  'NBF3',
  'CMF1',
  'CMF2',
  'NIBLSF',
  'NIBSF2',
  'NIBLGF',
  'NIBLSTF',
  'NIBLPF',
  'SIGS2',
  'SIGS3',
  'NICBF',
  'NICFC',
  'NICGF',
  'NICGF2',
  'NICSF',
  'SFMF',
  'SBCF',
  'SFEF',
  'LUK',
  'LUF',
  'LVF2',
  'LSH12',
  'NADDF',
  'SLCF',
  'KEF',
  'KSLY',
  'KDBY',
  'KSY',
  'PSF',
  'PSIS',
  'MMF1',
  'MNMF1',
  'GIBF1',
  'GBIMESY2',
  'H8020',
  'HLICF',
  'NMBHF1',
  'NMBHF2',
  'NMB50',
  'NMBSBFE',
  'NSIF2',
  'NFCF',
  'NI31',
  'C30MF',
  'CSY',
  'CSBY',
  'GSY',
  'GSYM',
  'RSY',
  'RSY2',
  'NSY',
  'SAGF',
  'SFF',
  'RBBF40',
  'RMF1',
  'RMF2',
  'ELIS',
  'MSIP',
  'SLK',
  'SSIS',
  'GLHMF',
  'PRSF'
]);

const DEBENTURE_SYMBOL_REGEX =
  /^(?:[A-Z]+(?:BD|BLD|FD|ILD|BID|BZD|IZBD|RAD|UR|BR)\d{2,4}(?:\/\d{2,4})?|[A-Z]+(?:D|B)\d{2,4}(?:\/\d{2,4})?[A-Z]*|NRBBR\d{2,4}[A-Z]*)$/i;

const DEBENTURE_NAME_REGEX =
  /(?:debenture|rinpatra|\bbond\b|\bdeb\.?\b|\d+(?:\.\d+)?%\s*.*(?:20\d{2}|8\d|9\d))/i;

const MUTUAL_FUND_NAME_REGEX =
  /(?:mutual\s*fund|equity\s*fund|balanced\s*fund|flexi\s*(?:cap\s*)?fund|growth\s*fund|debt\s*fund|index\s*fund|large\s*cap\s*fund|stable\s*fund|value\s*fund|select\s*fund|hybrid\s*fund|bachat\s*fund|focus\s*\d+|yojana|investment\s*scheme|\bkosh\b|80-20|horizon\s*\d+|systematic\s*investment)/i;

const MUTUAL_FUND_SYMBOL_REGEX =
  /^(?:[A-Z0-9]+(?:MF|BF|CF|SF|VF|HF|GF|LF|EF)\d*|[A-Z]+SY\d*|LSH\d+|H8020|NI31|RBBF\d+|NMB\d{2})$/i;

export function normalizeBaseSector(raw: string | undefined): NepseSector {
  const s = (raw || '').trim();
  const map: Record<string, NepseSector> = {
    'Commercial Banks': 'Commercial Banks',
    'Commercial Bank': 'Commercial Banks',
    'Development Banks': 'Development Banks',
    'Development Bank': 'Development Banks',
    'Development Bank Limited': 'Development Banks',
    Finance: 'Finance',
    Hydropower: 'Hydropower',
    'Hydro Power': 'Hydropower',
    Microfinance: 'Microfinance',
    'Life Insurance': 'Life Insurance',
    'Non-Life Insurance': 'Non-Life Insurance',
    'Non Life Insurance': 'Non-Life Insurance',
    'Manufacturing And Processing': 'Manufacturing & Processing',
    'Manufacturing & Processing': 'Manufacturing & Processing',
    'Hotels And Tourism': 'Hotels & Tourism',
    'Hotels & Tourism': 'Hotels & Tourism',
    Investment: 'Investment',
    'Mutual Fund': 'Mutual Funds',
    'Mutual Funds': 'Mutual Funds',
    Debentures: 'Debentures',
    'Corporate Debenture': 'Debentures',
    'Corporate Debentures': 'Debentures',
    'Government Bond': 'Debentures',
    'Government Bonds': 'Debentures',
    Trading: 'Trading',
    Tradings: 'Trading',
    'Promotor Share': 'Others',
    'Promoter Share': 'Others',
    Others: 'Others'
  };

  if (map[s]) return map[s];

  const lower = s.toLowerCase();
  if (lower.includes('debenture') || lower.includes('bond') || lower.includes('rinpatra')) {
    return 'Debentures';
  }
  if (lower.includes('mutual') || lower.includes('fund')) {
    return 'Mutual Funds';
  }
  if (lower.includes('commercial bank')) return 'Commercial Banks';
  if (lower.includes('development bank')) return 'Development Banks';
  if (lower.includes('microfinance') || lower.includes('laghubitta')) return 'Microfinance';
  if (lower.includes('finance')) return 'Finance';
  if (lower.includes('hydro')) return 'Hydropower';
  if (lower.includes('non-life') || lower.includes('non life')) return 'Non-Life Insurance';
  if (lower.includes('life insurance')) return 'Life Insurance';
  if (lower.includes('manufacturing')) return 'Manufacturing & Processing';
  if (lower.includes('hotel') || lower.includes('tourism')) return 'Hotels & Tourism';
  if (lower.includes('invest')) return 'Investment';
  if (lower.includes('trad')) return 'Trading';
  return 'Others';
}

/**
 * Resolves normalized equity sector from rawSector with name-based fallback
 * only when rawSector is absent or mapped to 'Others'.
 */
function resolveEquitySector(rawSector: string, name: string): NepseSector {
  let sector = normalizeBaseSector(rawSector);
  if (sector === 'Others' && name) {
    if (/laghubitta|microfinance/i.test(name)) sector = 'Microfinance';
    else if (/hydropower|hydro\s*power|urja|jalavidhyut|jalvidhyut/i.test(name)) sector = 'Hydropower';
    else if (/bikash\s*bank|bikas\s*bank|development\s*bank/i.test(name)) sector = 'Development Banks';
    else if (/life\s*insurance/i.test(name)) sector = 'Life Insurance';
    else if (/insurance/i.test(name) && !/life/i.test(name)) sector = 'Non-Life Insurance';
    else if (/finance\s*(?:co|company|ltd|limited)/i.test(name)) sector = 'Finance';
    else if (/hotel|resort|cable\s*car|tourism|chandragiri/i.test(name)) sector = 'Hotels & Tourism';
    else if (/cement|bottlers|distillery|sugar|unilever|lubricant|spinning/i.test(name)) sector = 'Manufacturing & Processing';
    else if (/investment|nifra|hidcl|cit|hathway|emerging/i.test(name)) sector = 'Investment';
  }
  return sector === 'Mutual Funds' || sector === 'Debentures' ? 'Others' : sector;
}

/**
 * Classifies a NEPSE-listed security into its true AssetClass ('Equity' | 'Mutual Fund' | 'Debenture')
 * and normalized NepseSector.
 *
 * Precedence:
 * 1. master.json instrument_type and isPromoter / share_class (authoritative).
 * 2. Debenture & Bond sector/name/symbol/ISIN patterns.
 * 3. Mutual Fund sector/known-set/name/symbol patterns (no LTP/NAV price heuristic).
 * 4. Normalized equity sector fallback.
 */
export function classifyNepseSecurity(input: ClassificationInput): ClassifiedSecurity {
  const symbol = String(input.symbol || '').trim().toUpperCase();
  const name = String(input.name || '').trim();
  const rawSector = String(input.rawSector || '').trim();
  const isin = String(input.isin || '').trim().toUpperCase();
  const instrumentType = String(input.instrumentType ?? input.instrument_type ?? '').trim();
  const instrumentTypeLower = instrumentType.toLowerCase();
  const shareClassLower = String(input.shareClass ?? input.share_class ?? '').trim().toLowerCase();
  const isPromoter = input.isPromoter === true || shareClassLower === 'promoter';

  // 1. Read master.json instrument_type and isPromoter / share_class FIRST
  if (isPromoter) {
    return {
      assetClass: 'Equity',
      sector: resolveEquitySector(rawSector, name)
    };
  }

  if (instrumentTypeLower) {
    if (instrumentTypeLower.includes('debenture') || instrumentTypeLower.includes('bond')) {
      return { assetClass: 'Debenture', sector: 'Debentures' };
    }
    if (instrumentTypeLower.includes('mutual fund') || instrumentTypeLower.includes('sip')) {
      return { assetClass: 'Mutual Fund', sector: 'Mutual Funds' };
    }
    if (instrumentTypeLower === 'equity' || instrumentTypeLower.includes('preference')) {
      return { assetClass: 'Equity', sector: resolveEquitySector(rawSector, name) };
    }
  }

  // 2. Fallback: Check ISIN prefix / explicit Debenture & Bond identifiers
  const isDebentureBySector = /debenture|bond|rinpatra/i.test(rawSector);
  const isDebentureByName = DEBENTURE_NAME_REGEX.test(name);
  const isDebentureBySymbol = DEBENTURE_SYMBOL_REGEX.test(symbol);
  const isDebentureByIsin = /^NP(?:D|B|E0*D)/i.test(isin);

  if (isDebentureBySector || isDebentureByName || isDebentureBySymbol || isDebentureByIsin) {
    return {
      assetClass: 'Debenture',
      sector: 'Debentures'
    };
  }

  // 3. Fallback: Check Mutual Fund identifiers (isNavPriceFund removed)
  const isFundBySector = /mutual\s*fund/i.test(rawSector);
  const isFundBySet = KNOWN_MUTUAL_FUND_SYMBOLS.has(symbol);
  const isFundByName = MUTUAL_FUND_NAME_REGEX.test(name);
  const ltp = typeof input.ltp === 'number' && Number.isFinite(input.ltp) ? input.ltp : 0;
  const isFundBySymbolAndNav =
    MUTUAL_FUND_SYMBOL_REGEX.test(symbol) && (ltp === 0 || (ltp > 0 && ltp < 30));

  if (isFundBySector || isFundBySet || isFundByName || isFundBySymbolAndNav) {
    return {
      assetClass: 'Mutual Fund',
      sector: 'Mutual Funds'
    };
  }

  // 4. Regular Equity: determine normalized sector
  const sector = normalizeBaseSector(rawSector);

  if (sector === 'Mutual Funds') {
    return { assetClass: 'Mutual Fund', sector: 'Mutual Funds' };
  }
  if (sector === 'Debentures') {
    return { assetClass: 'Debenture', sector: 'Debentures' };
  }

  return {
    assetClass: 'Equity',
    sector: resolveEquitySector(rawSector, name)
  };
}

export function normalizeAndClassifyStock(stock: NepseStock): NepseStock {
  const { assetClass, sector } = classifyNepseSecurity({
    symbol: stock.symbol,
    name: stock.name,
    rawSector: stock.sector,
    ltp: stock.ltp
  });

  if (stock.sector === sector && stock.assetClass === assetClass) {
    return stock;
  }

  return {
    ...stock,
    sector,
    assetClass,
    description: `${stock.name} (${stock.symbol}) — Listed on Nepal Stock Exchange (${sector}${
      assetClass === 'Equity' ? ' Sector' : ` · ${assetClass}`
    }).`
  };
}

export interface PartitionedAssets {
  equities: NepseStock[];
  mutualFunds: NepseStock[];
  debentures: NepseStock[];
}

export function partitionStocksByAssetClass(stocks: NepseStock[]): PartitionedAssets {
  const equities: NepseStock[] = [];
  const mutualFunds: NepseStock[] = [];
  const debentures: NepseStock[] = [];

  for (const s of stocks) {
    const assetClass =
      s.assetClass ||
      classifyNepseSecurity({
        symbol: s.symbol,
        name: s.name,
        rawSector: s.sector,
        ltp: s.ltp
      }).assetClass;

    if (assetClass === 'Debenture') {
      debentures.push(s);
    } else if (assetClass === 'Mutual Fund') {
      mutualFunds.push(s);
    } else {
      equities.push(s);
    }
  }

  return { equities, mutualFunds, debentures };
}
