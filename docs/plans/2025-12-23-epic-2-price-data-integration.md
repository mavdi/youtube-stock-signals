# Epic 2: Price Data Integration

## Overview

Integrate full OHLCV price data from Tiingo, with historical backfill, daily sync, and efficient lookup APIs for the validation layer.

**Status:** ~20% complete (Tiingo fetch works, storage incomplete)

**Dependencies:** E1 (need tickers from extractions)

---

## E2.1: Price Data Schema

### Problem

Current schema only stores `close`. Need full OHLCV for ML features and flexibility.

### Solution

Drop existing prices table, create new with full OHLCV.

### Schema

```sql
DROP TABLE IF EXISTS prices;

CREATE TABLE IF NOT EXISTS prices (
  ticker TEXT NOT NULL,
  date TEXT NOT NULL,  -- YYYY-MM-DD
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume INTEGER NOT NULL,
  adj_open REAL NOT NULL,
  adj_high REAL NOT NULL,
  adj_low REAL NOT NULL,
  adj_close REAL NOT NULL,
  adj_volume INTEGER NOT NULL,
  div_cash REAL DEFAULT 0,
  split_factor REAL DEFAULT 1,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (ticker, date)
);

CREATE INDEX IF NOT EXISTS idx_prices_date ON prices(date);
CREATE INDEX IF NOT EXISTS idx_prices_ticker ON prices(ticker);
```

### TypeScript Schema

```typescript
export const priceSchema = z.object({
  ticker: z.string().min(1).toUpperCase(),
  date: z.string(),  // YYYY-MM-DD
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number().int(),
  adjOpen: z.number(),
  adjHigh: z.number(),
  adjLow: z.number(),
  adjClose: z.number(),
  adjVolume: z.number().int(),
  divCash: z.number().default(0),
  splitFactor: z.number().default(1),
  fetchedAt: z.string().datetime(),
});

export type Price = z.infer<typeof priceSchema>;
```

### Tiingo Response Mapping

```typescript
interface TiingoPriceResponse {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjOpen: number;
  adjHigh: number;
  adjLow: number;
  adjClose: number;
  adjVolume: number;
  divCash?: number;
  splitFactor?: number;
}

function mapTiingoToPrice(ticker: string, t: TiingoPriceResponse): Price {
  return {
    ticker: ticker.toUpperCase(),
    date: t.date.split('T')[0],  // "2024-01-15T00:00:00+00:00" → "2024-01-15"
    open: t.open,
    high: t.high,
    low: t.low,
    close: t.close,
    volume: t.volume,
    adjOpen: t.adjOpen,
    adjHigh: t.adjHigh,
    adjLow: t.adjLow,
    adjClose: t.adjClose,
    adjVolume: t.adjVolume,
    divCash: t.divCash ?? 0,
    splitFactor: t.splitFactor ?? 1,
    fetchedAt: new Date().toISOString(),
  };
}
```

### Migration

Drop and rebuild (existing data was experimental):

```typescript
function migrateToOhlcvSchema(db: Database.Database): void {
  db.exec('DROP TABLE IF EXISTS prices');
  db.exec(PRICES_SCHEMA);
}
```

### Tests

- Schema has all OHLCV fields
- Price record round-trips correctly (save → get)
- Tiingo response mapped correctly to Price type
- Adjusted values stored and retrievable

---

## E2.2: Price Storage Layer

### Functions

```typescript
interface PriceStorageActivities {
  // Core storage
  savePrices(prices: Price[]): Promise<void>;
  getPrice(ticker: string, date: string): Promise<Price | null>;

  // Window lookup (for validation)
  getPriceWindow(
    ticker: string,
    baseDate: string,
    offsets: number[]
  ): Promise<Map<number, Price | null>>;

  // Weekend/holiday handling
  getClosestPrice(
    ticker: string,
    date: string,
    lookbackDays?: number
  ): Promise<Price | null>;

  // For incremental sync
  getLatestPriceDate(ticker: string): Promise<string | null>;
  getDistinctMentionTickers(): Promise<string[]>;
}
```

### Implementation

```typescript
// Save prices with upsert
const savePricesStmt = db.prepare(`
  INSERT INTO prices (
    ticker, date, open, high, low, close, volume,
    adj_open, adj_high, adj_low, adj_close, adj_volume,
    div_cash, split_factor, fetched_at
  )
  VALUES (
    @ticker, @date, @open, @high, @low, @close, @volume,
    @adjOpen, @adjHigh, @adjLow, @adjClose, @adjVolume,
    @divCash, @splitFactor, @fetchedAt
  )
  ON CONFLICT(ticker, date) DO UPDATE SET
    open = @open, high = @high, low = @low, close = @close,
    volume = @volume, adj_open = @adjOpen, adj_high = @adjHigh,
    adj_low = @adjLow, adj_close = @adjClose, adj_volume = @adjVolume,
    div_cash = @divCash, split_factor = @splitFactor, fetched_at = @fetchedAt
`);

async function savePrices(prices: Price[]): Promise<void> {
  const insertMany = db.transaction((items: Price[]) => {
    for (const price of items) {
      savePricesStmt.run(price);
    }
  });
  insertMany(prices);
}

// Get closest price (for weekends/holidays)
const getClosestPriceStmt = db.prepare<[string, string, number]>(`
  SELECT * FROM prices
  WHERE ticker = ?
    AND date <= ?
    AND date >= date(?, '-' || ? || ' days')
  ORDER BY date DESC
  LIMIT 1
`);

async function getClosestPrice(
  ticker: string,
  date: string,
  lookbackDays: number = 5
): Promise<Price | null> {
  const row = getClosestPriceStmt.get(ticker, date, date, lookbackDays);
  return row ? rowToPrice(row) : null;
}

// Get latest price date for ticker
const getLatestPriceDateStmt = db.prepare<[string]>(`
  SELECT MAX(date) as latest FROM prices WHERE ticker = ?
`);

async function getLatestPriceDate(ticker: string): Promise<string | null> {
  const row = getLatestPriceDateStmt.get(ticker) as { latest: string | null };
  return row?.latest ?? null;
}

// Get all unique tickers from mentions
const getDistinctMentionTickersStmt = db.prepare(`
  SELECT DISTINCT ticker FROM mentions
`);

async function getDistinctMentionTickers(): Promise<string[]> {
  const rows = getDistinctMentionTickersStmt.all() as { ticker: string }[];
  return rows.map(r => r.ticker);
}
```

### Tests

- `savePrices` upserts correctly (no duplicates on re-run)
- `getPrice` returns full OHLCV record
- `getClosestPrice("AAPL", "2024-12-25")` returns Dec 24 (Christmas)
- `getLatestPriceDate` returns most recent date in DB for ticker
- `getDistinctMentionTickers` returns unique list

---

## E2.3: Historical Backfill

### Purpose

Populate price history for tracked tickers. Backfill depth matches video backfill depth.

### Activity

```typescript
interface BackfillResult {
  ticker: string;
  fetched: number;
  startDate: string;
  endDate: string;
}

async function backfillPricesForTicker(
  ticker: string,
  startDate: string,
  endDate: string
): Promise<BackfillResult> {
  // Check existing data
  const latestInDb = await getLatestPriceDate(ticker);

  // Adjust start date if we have partial data
  const effectiveStart = latestInDb
    ? addDays(latestInDb, 1)
    : startDate;

  if (effectiveStart > endDate) {
    // Already up to date
    return { ticker, fetched: 0, startDate: effectiveStart, endDate };
  }

  // Fetch from Tiingo
  const prices = await fetchPriceRange(ticker, effectiveStart, endDate);

  // Save to DB
  if (prices.length > 0) {
    await savePrices(prices);
  }

  return {
    ticker,
    fetched: prices.length,
    startDate: effectiveStart,
    endDate
  };
}
```

### Workflow

```typescript
interface BackfillReport {
  startDate: string;
  endDate: string;
  tickers: BackfillResult[];
  totalFetched: number;
  totalFailed: number;
}

async function backfillPricesWorkflow(
  tickers: string[],
  startDate: string,
  endDate: string,
  delayBetweenTickersMs: number = 100  // Rate limiting
): Promise<BackfillReport> {
  const results: BackfillResult[] = [];
  let failed = 0;

  for (const ticker of tickers) {
    try {
      const result = await backfillPricesForTicker(ticker, startDate, endDate);
      results.push(result);

      // Rate limit to avoid Tiingo throttling
      await sleep(delayBetweenTickersMs);
    } catch (error) {
      console.error(`Failed to backfill ${ticker}:`, error);
      failed++;
    }
  }

  return {
    startDate,
    endDate,
    tickers: results,
    totalFetched: results.reduce((sum, r) => sum + r.fetched, 0),
    totalFailed: failed
  };
}
```

### Integration with Video Backfill

After video extraction discovers new tickers:

```typescript
async function onNewTickersDiscovered(tickers: string[], videoBackfillStart: string): Promise<void> {
  const today = getTodayDate();
  await backfillPricesWorkflow(tickers, videoBackfillStart, today);
}
```

### Tests

- Backfill for new ticker fetches full range
- Backfill for existing ticker only fetches delta (incremental)
- Backfill with invalid ticker logs warning, continues
- Rate limiting delay respected between tickers
- Empty ticker list returns empty report

---

## E2.4: Daily Sync Workflow

### Purpose

Keep prices up-to-date for all tracked tickers plus baseline indices.

### Configuration

```typescript
// src/config/baseline-tickers.ts
export const BASELINE_TICKERS = [
  'SPY',   // S&P 500 - market benchmark
  'VXX',   // VIX futures ETN - volatility proxy
  'QQQ',   // Nasdaq 100 - tech-heavy index
];

// Easy to expand later:
// 'XLK',  // Technology sector
// 'XLF',  // Financial sector
// 'XLE',  // Energy sector
// etc.
```

### Workflow

```typescript
interface DailySyncReport {
  date: string;
  tickersRequested: number;
  tickersFetched: number;
  tickersFailed: string[];
}

async function dailyPriceSyncWorkflow(): Promise<DailySyncReport> {
  const today = getTodayDate();

  // Skip weekends
  const dayOfWeek = new Date(today).getDay();
  if (dayOfWeek === 0 || dayOfWeek === 6) {
    return {
      date: today,
      tickersRequested: 0,
      tickersFetched: 0,
      tickersFailed: []
    };
  }

  // Get all tickers we need prices for
  const mentionTickers = await getDistinctMentionTickers();
  const allTickers = [...new Set([...BASELINE_TICKERS, ...mentionTickers])];

  // Fetch prices
  const prices = await fetchDailyPrices(allTickers, today);
  const fetchedTickers = new Set(prices.map(p => p.ticker));

  // Save to DB
  if (prices.length > 0) {
    await savePrices(prices);
  }

  // Identify failures
  const failed = allTickers.filter(t => !fetchedTickers.has(t));

  return {
    date: today,
    tickersRequested: allTickers.length,
    tickersFetched: prices.length,
    tickersFailed: failed
  };
}
```

### Schedule

Temporal cron schedule:

```typescript
// Run at 5pm ET (22:00 UTC) on weekdays
const schedule = {
  spec: {
    cronExpressions: ['0 22 * * 1-5']  // Mon-Fri at 22:00 UTC
  }
};

// Or using intervals for simpler testing:
const schedule = {
  spec: {
    intervals: [{ every: '24h' }]
  },
  startAt: getNextMarketClose()  // 5pm ET
};
```

### Tests

- Sync fetches all mention tickers + baselines
- Deduplicates ticker list
- Handles partial failures (some tickers fail, others succeed)
- Skips weekends
- Failed tickers logged in report

---

## E2.5: Price Lookup API

### Purpose

Efficient functions for validation layer to get prices at specific dates and windows.

### Functions

```typescript
interface PriceAtResult {
  price: number;      // adjClose
  actualDate: string; // May differ from requested if weekend/holiday
}

interface WindowPrices {
  [offset: number]: PriceAtResult | null;
}

interface PricesWithBaseline {
  ticker: WindowPrices;
  baseline: WindowPrices;
}
```

### Implementation

```typescript
// Get price at specific date (handles weekends/holidays)
async function getPriceAt(
  ticker: string,
  date: string
): Promise<PriceAtResult | null> {
  // Try exact date first
  let price = await getPrice(ticker, date);

  if (!price) {
    // Fall back to closest trading day (up to 5 days back)
    price = await getClosestPrice(ticker, date, 5);
  }

  if (!price) return null;

  return {
    price: price.adjClose,
    actualDate: price.date
  };
}

// Get prices at multiple windows from base date
async function getPricesAtWindows(
  ticker: string,
  baseDate: string,
  windows: number[]  // [0, 7, 30, 90, 180]
): Promise<WindowPrices> {
  const results: WindowPrices = {};

  for (const offset of windows) {
    const targetDate = addDays(baseDate, offset);
    results[offset] = await getPriceAt(ticker, targetDate);
  }

  return results;
}

// Get prices with market baseline for excess return calculation
async function getPricesWithBaseline(
  ticker: string,
  baseDate: string,
  windows: number[],
  baseline: string = 'SPY'
): Promise<PricesWithBaseline> {
  const [tickerPrices, baselinePrices] = await Promise.all([
    getPricesAtWindows(ticker, baseDate, windows),
    getPricesAtWindows(baseline, baseDate, windows)
  ]);

  return { ticker: tickerPrices, baseline: baselinePrices };
}

// Calculate which windows are mature (enough time has passed)
function getValidatableWindows(
  predictionDate: string,
  windows: number[]
): number[] {
  const today = new Date();
  const prediction = new Date(predictionDate);
  const daysSince = Math.floor(
    (today.getTime() - prediction.getTime()) / (1000 * 60 * 60 * 24)
  );

  return windows.filter(w => daysSince >= w);
}
```

### Usage Example

```typescript
// Validation flow for a prediction
const WINDOWS = [0, 7, 30, 90, 180];

async function validatePrediction(
  ticker: string,
  predictionDate: string
): Promise<ValidationResult> {
  // Which windows can we validate?
  const matureWindows = getValidatableWindows(predictionDate, WINDOWS);

  if (matureWindows.length === 0) {
    return { status: 'pending', windows: {} };
  }

  // Get prices for ticker and baseline
  const prices = await getPricesWithBaseline(
    ticker,
    predictionDate,
    matureWindows
  );

  // Calculate returns and excess returns
  const windowResults = {};
  for (const w of matureWindows) {
    const tickerPrice = prices.ticker[w];
    const baselinePrice = prices.baseline[w];
    const tickerPriceAtZero = prices.ticker[0];
    const baselinePriceAtZero = prices.baseline[0];

    if (tickerPrice && baselinePrice && tickerPriceAtZero && baselinePriceAtZero) {
      const tickerReturn = (tickerPrice.price - tickerPriceAtZero.price) / tickerPriceAtZero.price;
      const baselineReturn = (baselinePrice.price - baselinePriceAtZero.price) / baselinePriceAtZero.price;
      const excessReturn = tickerReturn - baselineReturn;

      windowResults[w] = { tickerReturn, baselineReturn, excessReturn };
    }
  }

  return { status: 'validated', windows: windowResults };
}
```

### Tests

- `getPriceAt("AAPL", "2024-12-24")` returns price and actual date
- `getPriceAt("AAPL", "2024-12-25")` returns Dec 24 (Christmas fallback)
- `getPriceAt("AAPL", "2024-12-28")` returns Dec 27 (Friday for Saturday)
- `getPricesAtWindows` returns map of offset → price
- `getPricesWithBaseline` returns both ticker and SPY prices
- `getValidatableWindows` for 40-day-old prediction returns [0, 7, 30]
- `getValidatableWindows` for 5-day-old prediction returns [0]

---

## E2.6: Edge Cases

### Weekend/Holiday Handling

```typescript
// Get closest trading day (look backward by default)
async function getClosestTradingDay(
  date: string,
  direction: 'backward' | 'forward' = 'backward',
  maxDays: number = 5
): Promise<string | null> {
  // Use SPY as reference - if SPY has data, it was a trading day
  const step = direction === 'backward' ? -1 : 1;

  for (let i = 0; i <= maxDays; i++) {
    const checkDate = addDays(date, i * step);
    const spyPrice = await getPrice('SPY', checkDate);
    if (spyPrice) {
      return checkDate;
    }
  }

  return null;
}

// Check if a date is a trading day
async function isTradingDay(date: string): Promise<boolean> {
  const spyPrice = await getPrice('SPY', date);
  return spyPrice !== null;
}
```

### US Market Holidays (Reference)

Major holidays when US markets are closed:
- New Year's Day (Jan 1)
- Martin Luther King Jr. Day (3rd Monday in Jan)
- Presidents Day (3rd Monday in Feb)
- Good Friday (Friday before Easter)
- Memorial Day (Last Monday in May)
- Juneteenth (Jun 19)
- Independence Day (Jul 4)
- Labor Day (1st Monday in Sep)
- Thanksgiving Day (4th Thursday in Nov)
- Christmas Day (Dec 25)

**Note:** We don't maintain a holiday list. Instead, we use SPY data presence as source of truth for trading days.

### Missing Price Data

| Scenario | Handling |
|----------|----------|
| Price not in DB | Return null, validation skips, retries later |
| Weekend date requested | Fall back to previous Friday |
| Holiday date requested | Fall back to previous trading day |
| Ticker delisted | Return null for dates after delisting |
| New ticker, no history | Backfill triggered, available next run |

### Tiingo API Errors

```typescript
async function fetchWithRetry(
  ticker: string,
  startDate: string,
  endDate: string,
  maxRetries: number = 3
): Promise<Price[]> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fetchPriceRange(ticker, startDate, endDate);
    } catch (error) {
      if (attempt === maxRetries) {
        console.error(`Failed to fetch ${ticker} after ${maxRetries} attempts:`, error);
        return [];
      }
      // Exponential backoff
      await sleep(1000 * Math.pow(2, attempt));
    }
  }
  return [];
}
```

### Tests

- Weekend date falls back to Friday
- 3-day weekend (e.g., MLK Day) falls back correctly
- Missing price returns null (not error)
- Delisted ticker returns null for post-delisting dates
- API retry with exponential backoff works
- SPY always backfilled to serve as trading day reference

---

## Summary

| Phase | Key Deliverables |
|-------|------------------|
| E2.1 | Full OHLCV schema, migration (drop/rebuild) |
| E2.2 | `savePrices`, `getPrice`, `getClosestPrice`, `getLatestPriceDate` |
| E2.3 | `backfillPricesForTicker`, `backfillPricesWorkflow` |
| E2.4 | `dailyPriceSyncWorkflow`, baseline tickers config, cron schedule |
| E2.5 | `getPriceAt`, `getPricesAtWindows`, `getPricesWithBaseline`, `getValidatableWindows` |
| E2.6 | Weekend/holiday handling, missing price handling, retry logic |

## Key Decisions

- **Full OHLCV** stored, use `adjClose` for calculations
- **Price backfill depth** matches video backfill depth
- **Unified validation flow**: validate mature windows immediately, daily workflow catches rest
- **Baseline tickers** configurable: SPY, VXX, QQQ as defaults
- **Missing price** = skip validation, retry later (not an error)
- **Trading day detection** uses SPY data presence as source of truth

## Execution Order

1. E2.1 first - schema change (drop and rebuild)
2. E2.2 second - storage layer functions
3. E2.3 third - backfill capability
4. E2.4 fourth - daily sync workflow
5. E2.5 fifth - lookup API for validation layer
6. E2.6 integrated throughout - edge case handling

## Dependencies on E1

- `getDistinctMentionTickers()` queries mentions table (populated by E1)
- Backfill triggered when new tickers discovered in extraction (E1)
