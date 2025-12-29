import { ValidTickerInput } from './tickers.js';

const TIINGO_TICKERS_URL = 'https://apimedia.tiingo.com/docs/tiingo/daily/supported_tickers.zip';

/**
 * Parse Tiingo supported tickers CSV into ticker objects.
 */
export function parseTiingoTickersCsv(csvContent: string): ValidTickerInput[] {
  const lines = csvContent.trim().split('\n');
  if (lines.length === 0) return [];

  const header = lines[0].split(',');

  const tickerIdx = header.indexOf('ticker');
  const exchangeIdx = header.indexOf('exchange');
  const assetTypeIdx = header.indexOf('assetType');
  const startDateIdx = header.indexOf('startDate');
  const endDateIdx = header.indexOf('endDate');

  const tickers: ValidTickerInput[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue; // Skip empty lines

    const values = line.split(',');
    if (values.length < header.length) continue;

    const ticker = values[tickerIdx]?.trim();
    if (!ticker) continue;

    const endDate = values[endDateIdx]?.trim();

    tickers.push({
      ticker: ticker.toUpperCase(),
      name: null, // Tiingo CSV doesn't include name
      exchange: values[exchangeIdx]?.trim() || null,
      assetType: values[assetTypeIdx]?.trim() || null,
      startDate: values[startDateIdx]?.trim() || null,
      endDate: endDate && endDate.length > 0 ? endDate : null,
    });
  }

  return tickers;
}

/**
 * Fetch supported tickers from Tiingo.
 * Downloads ZIP file, extracts CSV, parses into ticker objects.
 */
export async function fetchTiingoSupportedTickers(): Promise<ValidTickerInput[]> {
  const AdmZip = (await import('adm-zip')).default;

  // Fetch ZIP file
  const response = await fetch(TIINGO_TICKERS_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch Tiingo tickers: ${response.status} ${response.statusText}`);
  }

  const buffer = await response.arrayBuffer();
  const zip = new AdmZip(Buffer.from(buffer));

  // Find CSV file in ZIP
  const entries = zip.getEntries();
  const csvEntry = entries.find(e => e.entryName.endsWith('.csv'));
  if (!csvEntry) {
    throw new Error('No CSV file found in Tiingo tickers ZIP');
  }

  const csvContent = csvEntry.getData().toString('utf-8');
  return parseTiingoTickersCsv(csvContent);
}
