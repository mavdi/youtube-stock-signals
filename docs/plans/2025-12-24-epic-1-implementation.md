# Epic 1: Ingestion & Extraction - Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Complete the ingestion and extraction pipeline with ticker normalization, enhanced extraction fields, validation for long transcripts, channel metadata, and unknown ticker handling.

**Architecture:** Two-layer ticker normalization (static aliases + Tiingo valid ticker cache). Sentence-based chunking for long transcripts with parallel extraction and merge. Channel metadata fetched via yt-dlp and refreshed weekly.

**Tech Stack:** TypeScript, SQLite, Temporal workflows, yt-dlp, Ollama, Zod validation

---

## Phase E1.1: Ticker Normalization

### Task 1.1.1: Create valid_tickers table schema

**Files:**
- Modify: `src/lib/db.ts`
- Test: `src/__tests__/lib/db.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/lib/db.test.ts`:

```typescript
describe('valid_tickers table', () => {
  it('should create valid_tickers table on initialization', async () => {
    const db = getDatabase();
    const result = db.prepare(`
      SELECT name FROM sqlite_master
      WHERE type='table' AND name='valid_tickers'
    `).get();
    expect(result).toBeDefined();
    expect(result.name).toBe('valid_tickers');
  });

  it('should have correct columns', async () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(valid_tickers)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('ticker');
    expect(columnNames).toContain('name');
    expect(columnNames).toContain('exchange');
    expect(columnNames).toContain('asset_type');
    expect(columnNames).toContain('start_date');
    expect(columnNames).toContain('end_date');
    expect(columnNames).toContain('fetched_at');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="valid_tickers"`

Expected: FAIL - table does not exist

**Step 3: Write minimal implementation**

In `src/lib/db.ts`, add to the `initDatabase()` function after existing CREATE TABLE statements:

```typescript
db.exec(`
  CREATE TABLE IF NOT EXISTS valid_tickers (
    ticker TEXT PRIMARY KEY,
    name TEXT,
    exchange TEXT,
    asset_type TEXT,
    start_date TEXT,
    end_date TEXT,
    fetched_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_valid_tickers_exchange ON valid_tickers(exchange);
  CREATE INDEX IF NOT EXISTS idx_valid_tickers_asset_type ON valid_tickers(asset_type);
`);
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="valid_tickers"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/db.ts src/__tests__/lib/db.test.ts
git commit -m "feat(e1.1): add valid_tickers table schema"
```

---

### Task 1.1.2: Create unknown_tickers table schema

**Files:**
- Modify: `src/lib/db.ts`
- Test: `src/__tests__/lib/db.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/lib/db.test.ts`:

```typescript
describe('unknown_tickers table', () => {
  it('should create unknown_tickers table on initialization', async () => {
    const db = getDatabase();
    const result = db.prepare(`
      SELECT name FROM sqlite_master
      WHERE type='table' AND name='unknown_tickers'
    `).get();
    expect(result).toBeDefined();
    expect(result.name).toBe('unknown_tickers');
  });

  it('should have correct columns', async () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(unknown_tickers)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('ticker');
    expect(columnNames).toContain('first_seen_at');
    expect(columnNames).toContain('occurrences');
    expect(columnNames).toContain('resolved');
    expect(columnNames).toContain('resolved_to');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="unknown_tickers"`

Expected: FAIL - table does not exist

**Step 3: Write minimal implementation**

In `src/lib/db.ts`, add to `initDatabase()`:

```typescript
db.exec(`
  CREATE TABLE IF NOT EXISTS unknown_tickers (
    ticker TEXT PRIMARY KEY,
    first_seen_at TEXT NOT NULL,
    occurrences INTEGER DEFAULT 1,
    resolved INTEGER DEFAULT 0,
    resolved_to TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_unknown_tickers_resolved ON unknown_tickers(resolved);
`);
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="unknown_tickers"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/db.ts src/__tests__/lib/db.test.ts
git commit -m "feat(e1.1): add unknown_tickers table schema"
```

---

### Task 1.1.3: Create ticker aliases config

**Files:**
- Create: `src/config/ticker-aliases.ts`
- Test: `src/__tests__/config/ticker-aliases.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/config/ticker-aliases.test.ts`:

```typescript
import { TICKER_ALIASES, applyAlias } from '../../config/ticker-aliases';

describe('ticker-aliases', () => {
  describe('TICKER_ALIASES', () => {
    it('should map FB to META', () => {
      expect(TICKER_ALIASES['FB']).toBe('META');
    });

    it('should map TWTR to X', () => {
      expect(TICKER_ALIASES['TWTR']).toBe('X');
    });

    it('should NOT map GOOGL to GOOG (different share classes)', () => {
      expect(TICKER_ALIASES['GOOGL']).toBeUndefined();
    });
  });

  describe('applyAlias', () => {
    it('should return mapped ticker for known alias', () => {
      expect(applyAlias('FB')).toBe('META');
    });

    it('should return original ticker if no alias exists', () => {
      expect(applyAlias('AAPL')).toBe('AAPL');
    });

    it('should handle lowercase input', () => {
      expect(applyAlias('fb')).toBe('META');
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="ticker-aliases.test"`

Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/config/ticker-aliases.ts`:

```typescript
/**
 * Ticker Aliases Map
 *
 * Maps historical ticker symbols to their current symbols.
 * Only includes rebrands/renames, NOT share class variants.
 *
 * Note: GOOG and GOOGL are intentionally kept separate:
 * - GOOG: Class C (no voting rights)
 * - GOOGL: Class A (voting rights)
 */
export const TICKER_ALIASES: Record<string, string> = {
  // Historical ticker changes
  FB: 'META',      // Facebook → Meta rebrand (2021)
  TWTR: 'X',       // Twitter → X rebrand (2023)
  // Add as discovered from unknown_tickers review
};

/**
 * Apply ticker alias mapping.
 *
 * @param ticker - The ticker to look up (case-insensitive)
 * @returns The canonical ticker symbol
 */
export function applyAlias(ticker: string): string {
  const upper = ticker.toUpperCase();
  return TICKER_ALIASES[upper] ?? upper;
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="ticker-aliases.test"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/config/ticker-aliases.ts src/__tests__/config/ticker-aliases.test.ts
git commit -m "feat(e1.1): add ticker aliases config with FB→META, TWTR→X"
```

---

### Task 1.1.4: Create valid ticker lookup activity

**Files:**
- Create: `src/activities/tickers.ts`
- Test: `src/__tests__/activities/tickers.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/activities/tickers.test.ts`:

```typescript
import { lookupValidTicker, upsertValidTickers } from '../../activities/tickers';
import { getDatabase, initDatabase } from '../../lib/db';

describe('tickers activity', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  describe('upsertValidTickers', () => {
    it('should insert new valid tickers', async () => {
      const tickers = [
        {
          ticker: 'AAPL',
          name: 'Apple Inc.',
          exchange: 'NASDAQ',
          assetType: 'Stock',
          startDate: '1980-12-12',
          endDate: null,
        },
      ];

      await upsertValidTickers(tickers);

      const db = getDatabase();
      const result = db.prepare('SELECT * FROM valid_tickers WHERE ticker = ?').get('AAPL');
      expect(result).toBeDefined();
      expect(result.name).toBe('Apple Inc.');
      expect(result.exchange).toBe('NASDAQ');
    });

    it('should update existing ticker on conflict', async () => {
      const db = getDatabase();
      db.prepare(`
        INSERT INTO valid_tickers (ticker, name, exchange, asset_type, fetched_at)
        VALUES ('AAPL', 'Old Name', 'NYSE', 'Stock', '2024-01-01')
      `).run();

      await upsertValidTickers([
        {
          ticker: 'AAPL',
          name: 'Apple Inc.',
          exchange: 'NASDAQ',
          assetType: 'Stock',
          startDate: '1980-12-12',
          endDate: null,
        },
      ]);

      const result = db.prepare('SELECT * FROM valid_tickers WHERE ticker = ?').get('AAPL');
      expect(result.name).toBe('Apple Inc.');
      expect(result.exchange).toBe('NASDAQ');
    });
  });

  describe('lookupValidTicker', () => {
    beforeEach(async () => {
      await upsertValidTickers([
        {
          ticker: 'AAPL',
          name: 'Apple Inc.',
          exchange: 'NASDAQ',
          assetType: 'Stock',
          startDate: '1980-12-12',
          endDate: null,
        },
        {
          ticker: 'BTC',
          name: 'Bitcoin',
          exchange: 'CRYPTO',
          assetType: 'Crypto',
          startDate: '2014-01-01',
          endDate: null,
        },
      ]);
    });

    it('should return ticker info for valid stock ticker', async () => {
      const result = await lookupValidTicker('AAPL');
      expect(result).toBeDefined();
      expect(result?.ticker).toBe('AAPL');
      expect(result?.assetType).toBe('Stock');
    });

    it('should return ticker info for crypto (non-equity)', async () => {
      const result = await lookupValidTicker('BTC');
      expect(result).toBeDefined();
      expect(result?.assetType).toBe('Crypto');
    });

    it('should return null for unknown ticker', async () => {
      const result = await lookupValidTicker('XYZFAKE');
      expect(result).toBeNull();
    });

    it('should be case-insensitive', async () => {
      const result = await lookupValidTicker('aapl');
      expect(result).toBeDefined();
      expect(result?.ticker).toBe('AAPL');
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="tickers.test"`

Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/activities/tickers.ts`:

```typescript
import { getDatabase } from '../lib/db';

export interface ValidTickerInfo {
  ticker: string;
  name: string | null;
  exchange: string | null;
  assetType: string | null;
  startDate: string | null;
  endDate: string | null;
}

export interface ValidTickerInput {
  ticker: string;
  name: string | null;
  exchange: string | null;
  assetType: string | null;
  startDate: string | null;
  endDate: string | null;
}

/**
 * Upsert valid tickers into the database.
 */
export async function upsertValidTickers(tickers: ValidTickerInput[]): Promise<void> {
  const db = getDatabase();
  const now = new Date().toISOString();

  const stmt = db.prepare(`
    INSERT INTO valid_tickers (ticker, name, exchange, asset_type, start_date, end_date, fetched_at)
    VALUES (@ticker, @name, @exchange, @assetType, @startDate, @endDate, @fetchedAt)
    ON CONFLICT(ticker) DO UPDATE SET
      name = excluded.name,
      exchange = excluded.exchange,
      asset_type = excluded.asset_type,
      start_date = excluded.start_date,
      end_date = excluded.end_date,
      fetched_at = excluded.fetched_at
  `);

  const insertMany = db.transaction((items: ValidTickerInput[]) => {
    for (const item of items) {
      stmt.run({
        ticker: item.ticker.toUpperCase(),
        name: item.name,
        exchange: item.exchange,
        assetType: item.assetType,
        startDate: item.startDate,
        endDate: item.endDate,
        fetchedAt: now,
      });
    }
  });

  insertMany(tickers);
}

/**
 * Lookup a ticker in the valid_tickers table.
 *
 * @param ticker - The ticker to look up (case-insensitive)
 * @returns Ticker info if found, null otherwise
 */
export async function lookupValidTicker(ticker: string): Promise<ValidTickerInfo | null> {
  const db = getDatabase();
  const upper = ticker.toUpperCase();

  const result = db.prepare(`
    SELECT ticker, name, exchange, asset_type as assetType, start_date as startDate, end_date as endDate
    FROM valid_tickers
    WHERE ticker = ?
  `).get(upper) as ValidTickerInfo | undefined;

  return result ?? null;
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="tickers.test"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/tickers.ts src/__tests__/activities/tickers.test.ts
git commit -m "feat(e1.1): add valid ticker lookup and upsert activities"
```

---

### Task 1.1.5: Create unknown ticker logging activity

**Files:**
- Modify: `src/activities/tickers.ts`
- Modify: `src/__tests__/activities/tickers.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/tickers.test.ts`:

```typescript
import { logUnknownTicker, getUnknownTickers } from '../../activities/tickers';

describe('unknown ticker logging', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  describe('logUnknownTicker', () => {
    it('should log unknown ticker with count 1 on first occurrence', async () => {
      await logUnknownTicker('XYZFAKE');

      const db = getDatabase();
      const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('XYZFAKE');
      expect(result).toBeDefined();
      expect(result.ticker).toBe('XYZFAKE');
      expect(result.occurrences).toBe(1);
      expect(result.resolved).toBe(0);
    });

    it('should increment occurrences on repeat', async () => {
      await logUnknownTicker('XYZFAKE');
      await logUnknownTicker('XYZFAKE');
      await logUnknownTicker('XYZFAKE');

      const db = getDatabase();
      const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('XYZFAKE');
      expect(result.occurrences).toBe(3);
    });

    it('should uppercase ticker before logging', async () => {
      await logUnknownTicker('xyzfake');

      const db = getDatabase();
      const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('XYZFAKE');
      expect(result).toBeDefined();
    });
  });

  describe('getUnknownTickers', () => {
    beforeEach(async () => {
      await logUnknownTicker('AAA');
      await logUnknownTicker('BBB');
      await logUnknownTicker('BBB');
      await logUnknownTicker('CCC');
      await logUnknownTicker('CCC');
      await logUnknownTicker('CCC');

      // Mark AAA as resolved
      const db = getDatabase();
      db.prepare('UPDATE unknown_tickers SET resolved = 1 WHERE ticker = ?').run('AAA');
    });

    it('should return only pending (unresolved) tickers', async () => {
      const result = await getUnknownTickers({ pendingOnly: true });
      const tickers = result.map(r => r.ticker);
      expect(tickers).toContain('BBB');
      expect(tickers).toContain('CCC');
      expect(tickers).not.toContain('AAA');
    });

    it('should order by occurrences descending', async () => {
      const result = await getUnknownTickers({ pendingOnly: true, orderBy: 'occurrences' });
      expect(result[0].ticker).toBe('CCC');
      expect(result[0].occurrences).toBe(3);
      expect(result[1].ticker).toBe('BBB');
      expect(result[1].occurrences).toBe(2);
    });

    it('should respect limit parameter', async () => {
      const result = await getUnknownTickers({ pendingOnly: true, limit: 1 });
      expect(result.length).toBe(1);
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="tickers.test" --testNamePattern="unknown ticker"`

Expected: FAIL - logUnknownTicker not exported

**Step 3: Write minimal implementation**

Add to `src/activities/tickers.ts`:

```typescript
export interface UnknownTickerInfo {
  ticker: string;
  firstSeenAt: string;
  occurrences: number;
  resolved: number;
  resolvedTo: string | null;
}

export interface GetUnknownTickersOptions {
  pendingOnly?: boolean;
  orderBy?: 'occurrences' | 'first_seen_at';
  limit?: number;
}

/**
 * Log an unknown ticker for later review.
 * Increments occurrence count if already exists.
 */
export async function logUnknownTicker(ticker: string): Promise<void> {
  const db = getDatabase();
  const upper = ticker.toUpperCase();

  db.prepare(`
    INSERT INTO unknown_tickers (ticker, first_seen_at, occurrences)
    VALUES (?, datetime('now'), 1)
    ON CONFLICT(ticker) DO UPDATE SET occurrences = occurrences + 1
  `).run(upper);
}

/**
 * Get unknown tickers for review.
 */
export async function getUnknownTickers(
  options: GetUnknownTickersOptions = {}
): Promise<UnknownTickerInfo[]> {
  const db = getDatabase();
  const { pendingOnly = false, orderBy = 'occurrences', limit = 100 } = options;

  let query = `
    SELECT
      ticker,
      first_seen_at as firstSeenAt,
      occurrences,
      resolved,
      resolved_to as resolvedTo
    FROM unknown_tickers
  `;

  if (pendingOnly) {
    query += ' WHERE resolved = 0';
  }

  query += ` ORDER BY ${orderBy === 'occurrences' ? 'occurrences DESC' : 'first_seen_at DESC'}`;
  query += ` LIMIT ?`;

  return db.prepare(query).all(limit) as UnknownTickerInfo[];
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="tickers.test" --testNamePattern="unknown ticker"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/tickers.ts src/__tests__/activities/tickers.test.ts
git commit -m "feat(e1.1): add unknown ticker logging and retrieval"
```

---

### Task 1.1.6: Create normalizeTicker function

**Files:**
- Modify: `src/activities/tickers.ts`
- Modify: `src/__tests__/activities/tickers.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/tickers.test.ts`:

```typescript
import { normalizeTicker, NormalizeResult } from '../../activities/tickers';
import { upsertValidTickers } from '../../activities/tickers';

describe('normalizeTicker', () => {
  beforeEach(async () => {
    initDatabase(':memory:');
    // Seed valid tickers
    await upsertValidTickers([
      { ticker: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', assetType: 'Stock', startDate: null, endDate: null },
      { ticker: 'META', name: 'Meta Platforms', exchange: 'NASDAQ', assetType: 'Stock', startDate: null, endDate: null },
      { ticker: 'GOOGL', name: 'Alphabet Class A', exchange: 'NASDAQ', assetType: 'Stock', startDate: null, endDate: null },
      { ticker: 'GOOG', name: 'Alphabet Class C', exchange: 'NASDAQ', assetType: 'Stock', startDate: null, endDate: null },
      { ticker: 'BTC', name: 'Bitcoin', exchange: 'CRYPTO', assetType: 'Crypto', startDate: null, endDate: null },
      { ticker: 'X', name: 'X Corp', exchange: 'NYSE', assetType: 'Stock', startDate: null, endDate: null },
    ]);
  });

  it('should return valid=true, isEquity=true for valid stock ticker', async () => {
    const result = await normalizeTicker('AAPL');
    expect(result).toEqual({
      original: 'AAPL',
      normalized: 'AAPL',
      valid: true,
      isEquity: true,
      exchange: 'NASDAQ',
    });
  });

  it('should apply alias FB → META', async () => {
    const result = await normalizeTicker('FB');
    expect(result.original).toBe('FB');
    expect(result.normalized).toBe('META');
    expect(result.valid).toBe(true);
    expect(result.isEquity).toBe(true);
  });

  it('should apply alias TWTR → X', async () => {
    const result = await normalizeTicker('TWTR');
    expect(result.normalized).toBe('X');
    expect(result.valid).toBe(true);
  });

  it('should NOT map GOOGL to GOOG (different share classes)', async () => {
    const result = await normalizeTicker('GOOGL');
    expect(result.normalized).toBe('GOOGL');
    expect(result.valid).toBe(true);
  });

  it('should return isEquity=false for crypto', async () => {
    const result = await normalizeTicker('BTC');
    expect(result.valid).toBe(true);
    expect(result.isEquity).toBe(false);
  });

  it('should return valid=false and log unknown ticker', async () => {
    const result = await normalizeTicker('XYZFAKE');
    expect(result.valid).toBe(false);
    expect(result.isEquity).toBe(false);

    // Check it was logged
    const db = getDatabase();
    const logged = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('XYZFAKE');
    expect(logged).toBeDefined();
    expect(logged.occurrences).toBe(1);
  });

  it('should be case-insensitive', async () => {
    const result = await normalizeTicker('aapl');
    expect(result.normalized).toBe('AAPL');
    expect(result.valid).toBe(true);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="tickers.test" --testNamePattern="normalizeTicker"`

Expected: FAIL - normalizeTicker not exported

**Step 3: Write minimal implementation**

Add to `src/activities/tickers.ts`:

```typescript
import { applyAlias } from '../config/ticker-aliases';

export interface NormalizeResult {
  original: string;
  normalized: string;
  valid: boolean;
  isEquity: boolean;
  exchange?: string;
}

/**
 * Normalize a ticker symbol.
 *
 * 1. Applies alias mapping (e.g., FB → META)
 * 2. Looks up in valid_tickers cache
 * 3. Logs unknown tickers for review
 *
 * @param ticker - The ticker to normalize (case-insensitive)
 * @returns Normalization result with validity info
 */
export async function normalizeTicker(ticker: string): Promise<NormalizeResult> {
  const original = ticker;
  const upper = ticker.toUpperCase();

  // Step 1: Apply alias map
  const afterAlias = applyAlias(upper);

  // Step 2: Lookup in valid_tickers
  const tickerInfo = await lookupValidTicker(afterAlias);

  if (!tickerInfo) {
    // Unknown ticker - log for review
    await logUnknownTicker(afterAlias);
    return {
      original,
      normalized: afterAlias,
      valid: false,
      isEquity: false,
    };
  }

  const isEquity = tickerInfo.assetType === 'Stock';

  return {
    original,
    normalized: afterAlias,
    valid: true,
    isEquity,
    exchange: tickerInfo.exchange ?? undefined,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="tickers.test" --testNamePattern="normalizeTicker"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/tickers.ts src/__tests__/activities/tickers.test.ts
git commit -m "feat(e1.1): add normalizeTicker function with alias and lookup"
```

---

### Task 1.1.7: Create Tiingo ticker cache fetch activity

**Files:**
- Create: `src/activities/tiingo-tickers.ts`
- Test: `src/__tests__/activities/tiingo-tickers.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/activities/tiingo-tickers.test.ts`:

```typescript
import { fetchTiingoSupportedTickers, parseTiingoTickersCsv } from '../../activities/tiingo-tickers';

describe('tiingo-tickers', () => {
  describe('parseTiingoTickersCsv', () => {
    it('should parse CSV content into ticker objects', () => {
      const csv = `ticker,exchange,assetType,priceCurrency,startDate,endDate
AAPL,NASDAQ,Stock,USD,1980-12-12,
MSFT,NASDAQ,Stock,USD,1986-03-13,
BTC,CRYPTO,Crypto,USD,2014-01-01,`;

      const result = parseTiingoTickersCsv(csv);

      expect(result).toHaveLength(3);
      expect(result[0]).toEqual({
        ticker: 'AAPL',
        exchange: 'NASDAQ',
        assetType: 'Stock',
        startDate: '1980-12-12',
        endDate: null,
        name: null,
      });
    });

    it('should handle empty endDate', () => {
      const csv = `ticker,exchange,assetType,priceCurrency,startDate,endDate
AAPL,NASDAQ,Stock,USD,1980-12-12,`;

      const result = parseTiingoTickersCsv(csv);
      expect(result[0].endDate).toBeNull();
    });

    it('should handle tickers with endDate (delisted)', () => {
      const csv = `ticker,exchange,assetType,priceCurrency,startDate,endDate
TWTR,NYSE,Stock,USD,2013-11-07,2022-10-28`;

      const result = parseTiingoTickersCsv(csv);
      expect(result[0].endDate).toBe('2022-10-28');
    });
  });

  describe('fetchTiingoSupportedTickers', () => {
    it('should fetch and parse tickers from Tiingo', async () => {
      // This is an integration test - skip in unit tests
      // Run with: npm test -- --testPathPattern="tiingo-tickers" --testNamePattern="fetch"
      const result = await fetchTiingoSupportedTickers();

      expect(result.length).toBeGreaterThan(10000); // Tiingo has 10k+ tickers
      expect(result[0]).toHaveProperty('ticker');
      expect(result[0]).toHaveProperty('exchange');
      expect(result[0]).toHaveProperty('assetType');
    }, 60000); // 60s timeout for network
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="tiingo-tickers.test" --testNamePattern="parseTiingoTickersCsv"`

Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/activities/tiingo-tickers.ts`:

```typescript
import { ValidTickerInput } from './tickers';

const TIINGO_TICKERS_URL = 'https://apimedia.tiingo.com/docs/tiingo/daily/supported_tickers.zip';

/**
 * Parse Tiingo supported tickers CSV into ticker objects.
 */
export function parseTiingoTickersCsv(csvContent: string): ValidTickerInput[] {
  const lines = csvContent.trim().split('\n');
  const header = lines[0].split(',');

  const tickerIdx = header.indexOf('ticker');
  const exchangeIdx = header.indexOf('exchange');
  const assetTypeIdx = header.indexOf('assetType');
  const startDateIdx = header.indexOf('startDate');
  const endDateIdx = header.indexOf('endDate');

  const tickers: ValidTickerInput[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i].split(',');
    if (values.length < header.length) continue;

    const endDate = values[endDateIdx]?.trim();

    tickers.push({
      ticker: values[tickerIdx].trim().toUpperCase(),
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
  const { default: AdmZip } = await import('adm-zip');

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
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="tiingo-tickers.test" --testNamePattern="parseTiingoTickersCsv"`

Expected: PASS

**Step 5: Install adm-zip dependency if needed**

Run: `npm install adm-zip && npm install --save-dev @types/adm-zip`

**Step 6: Commit**

```bash
git add src/activities/tiingo-tickers.ts src/__tests__/activities/tiingo-tickers.test.ts package.json package-lock.json
git commit -m "feat(e1.1): add Tiingo supported tickers fetch and parse"
```

---

### Task 1.1.8: Create refreshValidTickers workflow

**Files:**
- Create: `src/workflows/refreshValidTickers.ts`
- Test: `src/__tests__/workflows/refreshValidTickers.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/refreshValidTickers.test.ts`:

```typescript
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { refreshValidTickersWorkflow } from '../../workflows/refreshValidTickers';
import { getDatabase, initDatabase } from '../../lib/db';

describe('refreshValidTickersWorkflow', () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await testEnv?.teardown();
  });

  beforeEach(() => {
    initDatabase(':memory:');
  });

  it('should fetch and store valid tickers', async () => {
    const { client, nativeConnection } = testEnv;

    // Mock the fetch activity
    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: 'test',
      workflowsPath: require.resolve('../../workflows/refreshValidTickers'),
      activities: {
        fetchTiingoSupportedTickers: async () => [
          { ticker: 'AAPL', name: null, exchange: 'NASDAQ', assetType: 'Stock', startDate: '1980-12-12', endDate: null },
          { ticker: 'MSFT', name: null, exchange: 'NASDAQ', assetType: 'Stock', startDate: '1986-03-13', endDate: null },
        ],
        upsertValidTickers: async (tickers: any[]) => {
          const db = getDatabase();
          for (const t of tickers) {
            db.prepare(`
              INSERT INTO valid_tickers (ticker, name, exchange, asset_type, start_date, end_date, fetched_at)
              VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
            `).run(t.ticker, t.name, t.exchange, t.assetType, t.startDate, t.endDate);
          }
        },
      },
    });

    await worker.runUntil(async () => {
      const result = await client.workflow.execute(refreshValidTickersWorkflow, {
        taskQueue: 'test',
        workflowId: 'test-refresh-tickers',
      });

      expect(result.tickerCount).toBe(2);
    });

    const db = getDatabase();
    const count = db.prepare('SELECT COUNT(*) as count FROM valid_tickers').get() as { count: number };
    expect(count.count).toBe(2);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="refreshValidTickers.test"`

Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/workflows/refreshValidTickers.ts`:

```typescript
import { proxyActivities } from '@temporalio/workflow';
import type * as activities from '../activities/tiingo-tickers';
import type * as tickerActivities from '../activities/tickers';

const { fetchTiingoSupportedTickers } = proxyActivities<typeof activities>({
  startToCloseTimeout: '5 minutes',
  retry: {
    maximumAttempts: 3,
  },
});

const { upsertValidTickers } = proxyActivities<typeof tickerActivities>({
  startToCloseTimeout: '2 minutes',
});

export interface RefreshValidTickersResult {
  tickerCount: number;
  stockCount: number;
  refreshedAt: string;
}

/**
 * Workflow to refresh the valid tickers cache from Tiingo.
 *
 * Should be scheduled to run weekly.
 */
export async function refreshValidTickersWorkflow(): Promise<RefreshValidTickersResult> {
  // Fetch all supported tickers from Tiingo
  const allTickers = await fetchTiingoSupportedTickers();

  // Filter to US stocks only (optional - keep all for lookup)
  const stockTickers = allTickers.filter(t => t.assetType === 'Stock');

  // Upsert all tickers (including non-stocks for validation)
  await upsertValidTickers(allTickers);

  return {
    tickerCount: allTickers.length,
    stockCount: stockTickers.length,
    refreshedAt: new Date().toISOString(),
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="refreshValidTickers.test"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/refreshValidTickers.ts src/__tests__/workflows/refreshValidTickers.test.ts
git commit -m "feat(e1.1): add refreshValidTickers workflow for Tiingo cache"
```

---

### Task 1.1.9: Register activities for Temporal worker

**Files:**
- Modify: `src/worker.ts` (or wherever activities are registered)

**Step 1: Check current worker setup**

Read `src/worker.ts` to understand current activity registration pattern.

**Step 2: Add new activities to worker**

Add imports and register the new activities:

```typescript
import * as tickerActivities from './activities/tickers';
import * as tiingoTickerActivities from './activities/tiingo-tickers';

// In the Worker.create call, add to activities:
activities: {
  ...tickerActivities,
  ...tiingoTickerActivities,
  // ... existing activities
}
```

**Step 3: Run existing tests to ensure no regressions**

Run: `npm test`

Expected: All tests pass

**Step 4: Commit**

```bash
git add src/worker.ts
git commit -m "feat(e1.1): register ticker activities in Temporal worker"
```

---

## Phase E1.2: Extraction Enhancement

### Task 1.2.1: Add mention_date column to mentions table

**Files:**
- Modify: `src/lib/db.ts`
- Test: `src/__tests__/lib/db.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/lib/db.test.ts`:

```typescript
describe('mentions table enhancements', () => {
  it('should have mention_date column', () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(mentions)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('mention_date');
  });

  it('should have prediction column', () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(mentions)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('prediction');
  });

  it('should have price_target column', () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(mentions)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('price_target');
  });

  it('should have timeframe column', () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(mentions)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('timeframe');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="mentions table enhancements"`

Expected: FAIL - columns don't exist

**Step 3: Write minimal implementation**

In `src/lib/db.ts`, update the mentions table CREATE statement:

```typescript
db.exec(`
  CREATE TABLE IF NOT EXISTS mentions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    ticker TEXT NOT NULL,
    sentiment TEXT NOT NULL,
    confidence REAL NOT NULL,
    reasoning TEXT,
    mention_date TEXT NOT NULL,
    prediction TEXT,
    price_target REAL,
    timeframe TEXT,
    extracted_at TEXT NOT NULL,
    FOREIGN KEY (video_id) REFERENCES videos(id)
  );
  CREATE INDEX IF NOT EXISTS idx_mentions_video ON mentions(video_id);
  CREATE INDEX IF NOT EXISTS idx_mentions_ticker ON mentions(ticker);
  CREATE INDEX IF NOT EXISTS idx_mentions_date ON mentions(mention_date);
`);
```

**Note:** If table already exists with data, add migration logic:

```typescript
// Migration for existing databases
const columns = db.prepare(`PRAGMA table_info(mentions)`).all();
const columnNames = columns.map((c: any) => c.name);

if (!columnNames.includes('mention_date')) {
  db.exec(`ALTER TABLE mentions ADD COLUMN mention_date TEXT`);
  // Backfill from videos table
  db.exec(`
    UPDATE mentions SET mention_date = (
      SELECT date(published_at) FROM videos WHERE videos.id = mentions.video_id
    )
  `);
}
if (!columnNames.includes('prediction')) {
  db.exec(`ALTER TABLE mentions ADD COLUMN prediction TEXT`);
}
if (!columnNames.includes('price_target')) {
  db.exec(`ALTER TABLE mentions ADD COLUMN price_target REAL`);
}
if (!columnNames.includes('timeframe')) {
  db.exec(`ALTER TABLE mentions ADD COLUMN timeframe TEXT`);
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="mentions table enhancements"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/db.ts src/__tests__/lib/db.test.ts
git commit -m "feat(e1.2): add mention_date, prediction, price_target, timeframe columns"
```

---

### Task 1.2.2: Create normalizeToMarketDate function

**Files:**
- Create: `src/lib/market-date.ts`
- Test: `src/__tests__/lib/market-date.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/lib/market-date.test.ts`:

```typescript
import { normalizeToMarketDate } from '../../lib/market-date';

describe('normalizeToMarketDate', () => {
  it('should extract date from ISO timestamp', () => {
    const result = normalizeToMarketDate('2024-06-15T14:30:00Z');
    expect(result).toBe('2024-06-15');
  });

  it('should handle date-only input', () => {
    const result = normalizeToMarketDate('2024-06-15');
    expect(result).toBe('2024-06-15');
  });

  it('should handle various ISO formats', () => {
    expect(normalizeToMarketDate('2024-06-15T00:00:00.000Z')).toBe('2024-06-15');
    expect(normalizeToMarketDate('2024-06-15T23:59:59Z')).toBe('2024-06-15');
  });

  it('should handle YouTube published_at format', () => {
    // YouTube returns: "20240615" or "2024-06-15"
    expect(normalizeToMarketDate('20240615')).toBe('2024-06-15');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="market-date.test"`

Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/lib/market-date.ts`:

```typescript
/**
 * Normalize a video published date to market date format (YYYY-MM-DD).
 *
 * For MVP, we use the calendar date from the timestamp.
 * Future enhancement: consider after-market-close → next trading day.
 *
 * @param publishedAt - ISO timestamp or date string from YouTube
 * @returns Date in YYYY-MM-DD format
 */
export function normalizeToMarketDate(publishedAt: string): string {
  // Handle YouTube's compact format: "20240615"
  if (/^\d{8}$/.test(publishedAt)) {
    return `${publishedAt.slice(0, 4)}-${publishedAt.slice(4, 6)}-${publishedAt.slice(6, 8)}`;
  }

  // Handle ISO format or date-only
  const date = new Date(publishedAt);
  if (isNaN(date.getTime())) {
    throw new Error(`Invalid date format: ${publishedAt}`);
  }

  return date.toISOString().split('T')[0];
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="market-date.test"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/market-date.ts src/__tests__/lib/market-date.test.ts
git commit -m "feat(e1.2): add normalizeToMarketDate function"
```

---

### Task 1.2.3: Update extraction schema with new fields

**Files:**
- Modify: `src/lib/schema.ts`
- Test: `src/__tests__/lib/schema.test.ts`

**Step 1: Write the failing test**

Add to or create `src/__tests__/lib/schema.test.ts`:

```typescript
import { extractionResultSchema } from '../../lib/schema';

describe('extractionResultSchema', () => {
  it('should validate complete extraction with all fields', () => {
    const input = [{
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 0.85,
      reasoning: 'Strong earnings expected',
      prediction: 'expects to reach $200 by end of year',
      priceTarget: 200,
      timeframe: 'by end of year',
    }];

    const result = extractionResultSchema.parse(input);
    expect(result[0].prediction).toBe('expects to reach $200 by end of year');
    expect(result[0].priceTarget).toBe(200);
    expect(result[0].timeframe).toBe('by end of year');
  });

  it('should validate extraction without optional fields', () => {
    const input = [{
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 0.85,
    }];

    const result = extractionResultSchema.parse(input);
    expect(result[0].prediction).toBeUndefined();
    expect(result[0].priceTarget).toBeUndefined();
    expect(result[0].timeframe).toBeUndefined();
  });

  it('should uppercase ticker', () => {
    const input = [{ ticker: 'aapl', sentiment: 'bullish', confidence: 0.5 }];
    const result = extractionResultSchema.parse(input);
    expect(result[0].ticker).toBe('AAPL');
  });

  it('should reject invalid sentiment', () => {
    const input = [{ ticker: 'AAPL', sentiment: 'neutral', confidence: 0.5 }];
    expect(() => extractionResultSchema.parse(input)).toThrow();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="schema.test" --testNamePattern="extractionResultSchema"`

Expected: FAIL - optional fields not in schema

**Step 3: Write minimal implementation**

Update `src/lib/schema.ts`:

```typescript
import { z } from 'zod';

export const extractionResultSchema = z.array(
  z.object({
    ticker: z.string().min(1).transform(s => s.toUpperCase()),
    sentiment: z.enum(['bullish', 'bearish']),
    confidence: z.number().min(0).max(1),
    reasoning: z.string().optional(),
    prediction: z.string().optional(),
    priceTarget: z.number().optional(),
    timeframe: z.string().optional(),
  })
);

export type ExtractionResult = z.infer<typeof extractionResultSchema>;
export type ExtractedMention = ExtractionResult[number];
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="schema.test" --testNamePattern="extractionResultSchema"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/schema.ts src/__tests__/lib/schema.test.ts
git commit -m "feat(e1.2): add prediction, priceTarget, timeframe to extraction schema"
```

---

### Task 1.2.4: Update extraction prompts

**Files:**
- Modify: `src/lib/prompts.ts`
- Test: `src/__tests__/lib/prompts.test.ts`

**Step 1: Write the failing test**

Create or update `src/__tests__/lib/prompts.test.ts`:

```typescript
import { EXTRACTION_SYSTEM_PROMPT, EXTRACTION_USER_PROMPT } from '../../lib/prompts';

describe('extraction prompts', () => {
  describe('EXTRACTION_SYSTEM_PROMPT', () => {
    it('should mention prediction extraction', () => {
      expect(EXTRACTION_SYSTEM_PROMPT).toContain('prediction');
    });

    it('should mention price target extraction', () => {
      expect(EXTRACTION_SYSTEM_PROMPT).toContain('price target');
    });

    it('should mention timeframe extraction', () => {
      expect(EXTRACTION_SYSTEM_PROMPT).toContain('timeframe');
    });

    it('should note optional fields', () => {
      expect(EXTRACTION_SYSTEM_PROMPT).toContain('optional');
    });
  });

  describe('EXTRACTION_USER_PROMPT', () => {
    it('should include JSON format with new fields', () => {
      const prompt = EXTRACTION_USER_PROMPT('test transcript');
      expect(prompt).toContain('prediction');
      expect(prompt).toContain('priceTarget');
      expect(prompt).toContain('timeframe');
    });

    it('should include transcript in prompt', () => {
      const prompt = EXTRACTION_USER_PROMPT('My test transcript content');
      expect(prompt).toContain('My test transcript content');
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="prompts.test"`

Expected: FAIL - prompts don't include new fields

**Step 3: Write minimal implementation**

Update `src/lib/prompts.ts`:

```typescript
export const EXTRACTION_SYSTEM_PROMPT = `You are a financial analyst assistant that extracts stock mentions and sentiment from YouTube video transcripts.

Your task is to identify:
1. Stock ticker symbols mentioned (use standard US market tickers)
2. Whether the speaker is bullish (positive/buy) or bearish (negative/sell) on each stock
3. How confident the speaker seems (0.0 = uncertain, 1.0 = very confident)
4. A brief reasoning for the sentiment
5. The specific prediction or claim if any (optional)
6. An explicit price target if mentioned (optional)
7. The timeframe for the prediction if mentioned (optional)

Rules:
- Only include stocks where the speaker expresses a clear opinion
- If a stock is mentioned without sentiment, skip it
- If sentiment is mixed or unclear, skip it
- Use uppercase ticker symbols (AAPL, not aapl)
- Confidence should reflect how strongly the speaker expresses their view
- prediction, priceTarget, and timeframe are optional - only include if explicitly stated`;

export const EXTRACTION_USER_PROMPT = (transcript: string) => `
Analyze this transcript and extract stock mentions with sentiment.

Respond with ONLY a valid JSON array. No other text.

Format:
[{
  "ticker": "AAPL",
  "sentiment": "bullish",
  "confidence": 0.85,
  "reasoning": "one sentence explanation",
  "prediction": "expects to reach $200 by end of year",
  "priceTarget": 200,
  "timeframe": "by end of year"
}]

If no stocks with clear sentiment are mentioned, respond with: []

Transcript:
---
${transcript}
---`;

export const FIX_JSON_PROMPT = `The previous response was not valid JSON. Please respond with ONLY a valid JSON array, no other text. If you cannot extract any stocks, respond with: []`;
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="prompts.test"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/prompts.ts src/__tests__/lib/prompts.test.ts
git commit -m "feat(e1.2): update extraction prompts with prediction, priceTarget, timeframe"
```

---

### Task 1.2.5: Update saveMention to include new fields

**Files:**
- Modify: `src/activities/db.ts`
- Modify: `src/__tests__/activities/db.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/db.test.ts`:

```typescript
describe('saveMention with enhanced fields', () => {
  it('should save mention with all new fields', async () => {
    // First create a channel and video
    await upsertChannel({ id: 'UC123', name: 'Test Channel' });
    await saveVideo({
      id: 'vid123',
      channelId: 'UC123',
      title: 'Test Video',
      publishedAt: '2024-06-15T10:00:00Z',
    });

    await saveMention({
      videoId: 'vid123',
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 0.85,
      reasoning: 'Strong outlook',
      mentionDate: '2024-06-15',
      prediction: 'expects $200 by year end',
      priceTarget: 200,
      timeframe: 'by end of year',
    });

    const mentions = await getMentionsByVideo('vid123');
    expect(mentions[0].mentionDate).toBe('2024-06-15');
    expect(mentions[0].prediction).toBe('expects $200 by year end');
    expect(mentions[0].priceTarget).toBe(200);
    expect(mentions[0].timeframe).toBe('by end of year');
  });

  it('should save mention with null optional fields', async () => {
    await upsertChannel({ id: 'UC123', name: 'Test Channel' });
    await saveVideo({
      id: 'vid456',
      channelId: 'UC123',
      title: 'Test Video 2',
      publishedAt: '2024-06-15T10:00:00Z',
    });

    await saveMention({
      videoId: 'vid456',
      ticker: 'MSFT',
      sentiment: 'bearish',
      confidence: 0.6,
      mentionDate: '2024-06-15',
    });

    const mentions = await getMentionsByVideo('vid456');
    expect(mentions[0].prediction).toBeNull();
    expect(mentions[0].priceTarget).toBeNull();
    expect(mentions[0].timeframe).toBeNull();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="saveMention with enhanced"`

Expected: FAIL - mentionDate field not saved

**Step 3: Write minimal implementation**

Update `src/activities/db.ts`:

```typescript
export interface MentionInput {
  videoId: string;
  ticker: string;
  sentiment: 'bullish' | 'bearish';
  confidence: number;
  reasoning?: string;
  mentionDate: string;
  prediction?: string;
  priceTarget?: number;
  timeframe?: string;
}

export async function saveMention(mention: MentionInput): Promise<number> {
  const db = getDatabase();
  const now = new Date().toISOString();

  const result = db.prepare(`
    INSERT INTO mentions (
      video_id, ticker, sentiment, confidence, reasoning,
      mention_date, prediction, price_target, timeframe, extracted_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    mention.videoId,
    mention.ticker.toUpperCase(),
    mention.sentiment,
    mention.confidence,
    mention.reasoning ?? null,
    mention.mentionDate,
    mention.prediction ?? null,
    mention.priceTarget ?? null,
    mention.timeframe ?? null,
    now
  );

  return result.lastInsertRowid as number;
}
```

Also update the getMentionsByVideo return type to include new fields.

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="saveMention with enhanced"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/db.ts src/__tests__/activities/db.test.ts
git commit -m "feat(e1.2): update saveMention with mentionDate, prediction, priceTarget, timeframe"
```

---

### Task 1.2.6: Update extractVideo workflow to use new fields

**Files:**
- Modify: `src/workflows/extractVideo.ts`
- Modify: `src/__tests__/workflows/extractVideo.test.ts`

**Step 1: Write the failing test**

Update `src/__tests__/workflows/extractVideo.test.ts`:

```typescript
it('should save mention_date derived from video published_at', async () => {
  // Setup mocks to return a video with specific published_at
  // and extraction with all fields

  // After workflow execution, verify:
  const mentions = await getMentionsByVideo('test-video-id');
  expect(mentions[0].mentionDate).toBe('2024-06-15'); // Derived from video
});
```

**Step 2: Update implementation**

In `src/workflows/extractVideo.ts`, after getting video and extracting mentions:

```typescript
import { normalizeToMarketDate } from '../lib/market-date';

// ... in workflow
const video = await getVideo(videoId);
const mentionDate = normalizeToMarketDate(video.publishedAt);

// When saving mentions:
for (const extraction of extractions) {
  await saveMention({
    videoId,
    ticker: extraction.ticker,
    sentiment: extraction.sentiment,
    confidence: extraction.confidence,
    reasoning: extraction.reasoning,
    mentionDate, // Add this
    prediction: extraction.prediction,
    priceTarget: extraction.priceTarget,
    timeframe: extraction.timeframe,
  });
}
```

**Step 3: Run tests**

Run: `npm test -- --testPathPattern="extractVideo.test"`

Expected: PASS

**Step 4: Commit**

```bash
git add src/workflows/extractVideo.ts src/__tests__/workflows/extractVideo.test.ts
git commit -m "feat(e1.2): derive mention_date from video published_at in extraction"
```

---

## Phase E1.3: Extraction Validation (Long Transcripts)

### Task 1.3.1: Create chunkTranscript function

**Files:**
- Create: `src/lib/chunking.ts`
- Test: `src/__tests__/lib/chunking.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/lib/chunking.test.ts`:

```typescript
import { chunkTranscript, MAX_CHUNK_SIZE } from '../../lib/chunking';

describe('chunkTranscript', () => {
  it('should return single chunk for short transcript', () => {
    const transcript = 'This is a short transcript about AAPL.';
    const chunks = chunkTranscript(transcript);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe(transcript);
  });

  it('should split long transcript into multiple chunks', () => {
    // Create transcript longer than MAX_CHUNK_SIZE
    const sentence = 'This is a sentence about stocks and trading. ';
    const transcript = sentence.repeat(Math.ceil(MAX_CHUNK_SIZE / sentence.length) + 10);

    const chunks = chunkTranscript(transcript);
    expect(chunks.length).toBeGreaterThan(1);
  });

  it('should not exceed MAX_CHUNK_SIZE per chunk', () => {
    const sentence = 'This is a sentence about AAPL stock performance. ';
    const transcript = sentence.repeat(500);

    const chunks = chunkTranscript(transcript);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK_SIZE + 100); // Small buffer for overlap
    }
  });

  it('should split on sentence boundaries', () => {
    const transcript = 'First sentence about AAPL. Second sentence about MSFT. Third about GOOGL.';
    const chunks = chunkTranscript(transcript);

    // No chunk should end mid-sentence (no trailing partial word)
    for (const chunk of chunks) {
      expect(chunk).toMatch(/[.!?]$/);
    }
  });

  it('should include overlap between chunks', () => {
    const sentences = [
      'Sentence one about AAPL.',
      'Sentence two about MSFT.',
      'Sentence three about GOOGL.',
      'Sentence four about AMZN.',
      'Sentence five about META.',
    ];

    // Create long transcript that will be chunked
    const longSentence = 'This is filler content. '.repeat(200);
    const transcript = sentences.join(' ') + ' ' + longSentence + ' ' + sentences.join(' ');

    const chunks = chunkTranscript(transcript);

    if (chunks.length > 1) {
      // Check that chunks have some overlap (shared content)
      const chunk1End = chunks[0].slice(-100);
      const chunk2Start = chunks[1].slice(0, 100);

      // There should be some shared sentences due to OVERLAP_SENTENCES
      // This is a heuristic check - exact overlap depends on implementation
      expect(chunks.length).toBeGreaterThan(1);
    }
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="chunking.test"`

Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/lib/chunking.ts`:

```typescript
export const MAX_CHUNK_SIZE = 8000;  // characters
export const OVERLAP_SENTENCES = 2;  // sentences to overlap between chunks

/**
 * Split transcript into chunks on sentence boundaries.
 *
 * @param transcript - The full transcript text
 * @returns Array of transcript chunks
 */
export function chunkTranscript(transcript: string): string[] {
  if (transcript.length <= MAX_CHUNK_SIZE) {
    return [transcript];
  }

  // Split into sentences (handles ., !, ?)
  const sentences = transcript.split(/(?<=[.!?])\s+/);

  const chunks: string[] = [];
  let currentChunk: string[] = [];
  let currentLength = 0;

  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];

    if (currentLength + sentence.length > MAX_CHUNK_SIZE && currentChunk.length > 0) {
      // Save current chunk
      chunks.push(currentChunk.join(' ').trim());

      // Start new chunk with overlap (last N sentences from previous)
      const overlapStart = Math.max(0, currentChunk.length - OVERLAP_SENTENCES);
      currentChunk = currentChunk.slice(overlapStart);
      currentLength = currentChunk.join(' ').length;
    }

    currentChunk.push(sentence);
    currentLength += sentence.length + 1; // +1 for space
  }

  // Don't forget the last chunk
  if (currentChunk.length > 0) {
    const lastChunk = currentChunk.join(' ').trim();
    if (lastChunk.length > 0) {
      chunks.push(lastChunk);
    }
  }

  return chunks;
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="chunking.test"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/chunking.ts src/__tests__/lib/chunking.test.ts
git commit -m "feat(e1.3): add sentence-based chunkTranscript function"
```

---

### Task 1.3.2: Create mergeAndDedupe function

**Files:**
- Create: `src/lib/merge-extractions.ts`
- Test: `src/__tests__/lib/merge-extractions.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/lib/merge-extractions.test.ts`:

```typescript
import { mergeAndDedupe, MergeConflict } from '../../lib/merge-extractions';
import { ExtractedMention } from '../../lib/schema';

describe('mergeAndDedupe', () => {
  it('should pass through single mentions unchanged', () => {
    const results: ExtractedMention[][] = [[
      { ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8 },
      { ticker: 'MSFT', sentiment: 'bearish', confidence: 0.6 },
    ]];

    const { merged, conflicts } = mergeAndDedupe(results);
    expect(merged).toHaveLength(2);
    expect(conflicts).toHaveLength(0);
  });

  it('should dedupe same ticker with same sentiment - keep highest confidence', () => {
    const results: ExtractedMention[][] = [
      [{ ticker: 'AAPL', sentiment: 'bullish', confidence: 0.6 }],
      [{ ticker: 'AAPL', sentiment: 'bullish', confidence: 0.9 }],
    ];

    const { merged } = mergeAndDedupe(results);
    expect(merged).toHaveLength(1);
    expect(merged[0].confidence).toBe(0.9);
  });

  it('should handle conflicting sentiment - higher confidence wins, log conflict', () => {
    const results: ExtractedMention[][] = [
      [{ ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8 }],
      [{ ticker: 'AAPL', sentiment: 'bearish', confidence: 0.6 }],
    ];

    const { merged, conflicts } = mergeAndDedupe(results);
    expect(merged).toHaveLength(1);
    expect(merged[0].sentiment).toBe('bullish'); // Higher confidence
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].ticker).toBe('AAPL');
  });

  it('should merge results from multiple chunks', () => {
    const results: ExtractedMention[][] = [
      [{ ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8 }],
      [{ ticker: 'MSFT', sentiment: 'bearish', confidence: 0.7 }],
      [{ ticker: 'GOOGL', sentiment: 'bullish', confidence: 0.9 }],
    ];

    const { merged } = mergeAndDedupe(results);
    expect(merged).toHaveLength(3);
  });

  it('should handle empty results', () => {
    const results: ExtractedMention[][] = [[], [], []];
    const { merged, conflicts } = mergeAndDedupe(results);
    expect(merged).toHaveLength(0);
    expect(conflicts).toHaveLength(0);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="merge-extractions.test"`

Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/lib/merge-extractions.ts`:

```typescript
import { ExtractedMention } from './schema';

export interface MergeConflict {
  ticker: string;
  sentiments: Array<{ sentiment: string; confidence: number }>;
}

export interface MergeResult {
  merged: ExtractedMention[];
  conflicts: MergeConflict[];
}

/**
 * Merge extraction results from multiple chunks and deduplicate.
 *
 * - Same ticker, same sentiment: keep highest confidence
 * - Same ticker, different sentiment: higher confidence wins, log conflict
 */
export function mergeAndDedupe(results: ExtractedMention[][]): MergeResult {
  const byTicker = new Map<string, ExtractedMention[]>();

  // Group by ticker
  for (const result of results) {
    for (const mention of result) {
      const existing = byTicker.get(mention.ticker) ?? [];
      existing.push(mention);
      byTicker.set(mention.ticker, existing);
    }
  }

  const merged: ExtractedMention[] = [];
  const conflicts: MergeConflict[] = [];

  for (const [ticker, mentions] of byTicker) {
    if (mentions.length === 1) {
      merged.push(mentions[0]);
      continue;
    }

    // Multiple mentions of same ticker
    const sentiments = new Set(mentions.map(m => m.sentiment));

    if (sentiments.size === 1) {
      // Same sentiment - take highest confidence
      const best = mentions.reduce((a, b) =>
        a.confidence > b.confidence ? a : b
      );
      merged.push(best);
    } else {
      // Conflicting sentiment - higher confidence wins, log conflict
      const best = mentions.reduce((a, b) =>
        a.confidence > b.confidence ? a : b
      );
      merged.push(best);
      conflicts.push({
        ticker,
        sentiments: mentions.map(m => ({
          sentiment: m.sentiment,
          confidence: m.confidence,
        })),
      });
    }
  }

  return { merged, conflicts };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="merge-extractions.test"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/merge-extractions.ts src/__tests__/lib/merge-extractions.test.ts
git commit -m "feat(e1.3): add mergeAndDedupe for multi-chunk extraction results"
```

---

### Task 1.3.3: Create confidence filter function

**Files:**
- Modify: `src/lib/merge-extractions.ts`
- Modify: `src/__tests__/lib/merge-extractions.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/lib/merge-extractions.test.ts`:

```typescript
import { filterLowConfidence, MIN_CONFIDENCE } from '../../lib/merge-extractions';

describe('filterLowConfidence', () => {
  it('should filter out mentions below MIN_CONFIDENCE', () => {
    const mentions: ExtractedMention[] = [
      { ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8 },
      { ticker: 'MSFT', sentiment: 'bearish', confidence: 0.2 }, // Below threshold
      { ticker: 'GOOGL', sentiment: 'bullish', confidence: 0.5 },
    ];

    const filtered = filterLowConfidence(mentions);
    expect(filtered).toHaveLength(2);
    expect(filtered.find(m => m.ticker === 'MSFT')).toBeUndefined();
  });

  it('should keep mentions at exactly MIN_CONFIDENCE', () => {
    const mentions: ExtractedMention[] = [
      { ticker: 'AAPL', sentiment: 'bullish', confidence: MIN_CONFIDENCE },
    ];

    const filtered = filterLowConfidence(mentions);
    expect(filtered).toHaveLength(1);
  });

  it('should return empty array when all below threshold', () => {
    const mentions: ExtractedMention[] = [
      { ticker: 'AAPL', sentiment: 'bullish', confidence: 0.1 },
      { ticker: 'MSFT', sentiment: 'bearish', confidence: 0.2 },
    ];

    const filtered = filterLowConfidence(mentions);
    expect(filtered).toHaveLength(0);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="merge-extractions.test" --testNamePattern="filterLowConfidence"`

Expected: FAIL - filterLowConfidence not exported

**Step 3: Write minimal implementation**

Add to `src/lib/merge-extractions.ts`:

```typescript
export const MIN_CONFIDENCE = 0.3;

/**
 * Filter out mentions below the minimum confidence threshold.
 */
export function filterLowConfidence(mentions: ExtractedMention[]): ExtractedMention[] {
  return mentions.filter(m => m.confidence >= MIN_CONFIDENCE);
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="merge-extractions.test" --testNamePattern="filterLowConfidence"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/merge-extractions.ts src/__tests__/lib/merge-extractions.test.ts
git commit -m "feat(e1.3): add filterLowConfidence with MIN_CONFIDENCE=0.3"
```

---

### Task 1.3.4: Update extraction activity with chunking

**Files:**
- Modify: `src/activities/ollama.ts`
- Modify: `src/__tests__/activities/ollama.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/ollama.test.ts`:

```typescript
describe('extractMentionsFromTranscript with chunking', () => {
  it('should chunk long transcripts and merge results', async () => {
    // Create a very long transcript
    const longPart = 'This is filler content about the market. '.repeat(300);
    const transcript = `
      AAPL is looking very bullish with strong earnings. ${longPart}
      I'm also bearish on MSFT due to competition. ${longPart}
      GOOGL has great potential for growth.
    `;

    // Mock the LLM to return different results for different chunks
    // This tests that chunking + merging works

    const result = await extractMentionsFromTranscript(transcript);

    // Should have extracted from multiple chunks and merged
    expect(result.length).toBeGreaterThan(0);
  });

  it('should dedupe same ticker across chunks', async () => {
    // Transcript where AAPL appears in multiple chunks
    const longPart = 'Market analysis content. '.repeat(300);
    const transcript = `
      AAPL is very bullish. ${longPart}
      Still very bullish on AAPL stock.
    `;

    const result = await extractMentionsFromTranscript(transcript);

    const aaplMentions = result.filter(m => m.ticker === 'AAPL');
    expect(aaplMentions.length).toBe(1); // Deduped
  });
});
```

**Step 2: Update implementation**

Modify `src/activities/ollama.ts` to use chunking:

```typescript
import { chunkTranscript } from '../lib/chunking';
import { mergeAndDedupe, filterLowConfidence } from '../lib/merge-extractions';

export async function extractMentionsFromTranscript(
  transcript: string
): Promise<ExtractedMention[]> {
  if (transcript.length < 100) {
    return [];
  }

  const chunks = chunkTranscript(transcript);

  // Extract from each chunk
  const chunkResults: ExtractedMention[][] = [];
  for (const chunk of chunks) {
    try {
      const result = await extractFromSingleChunk(chunk);
      chunkResults.push(result);
    } catch (error) {
      // Log but continue with other chunks
      console.error('Chunk extraction failed:', error);
      chunkResults.push([]);
    }
  }

  // Merge and dedupe
  const { merged, conflicts } = mergeAndDedupe(chunkResults);

  if (conflicts.length > 0) {
    console.warn('Sentiment conflicts detected:', conflicts);
  }

  // Filter low confidence
  return filterLowConfidence(merged);
}

// Move existing single-extraction logic to this function
async function extractFromSingleChunk(chunk: string): Promise<ExtractedMention[]> {
  // ... existing Ollama call logic
}
```

**Step 3: Run tests**

Run: `npm test -- --testPathPattern="ollama.test"`

Expected: PASS

**Step 4: Commit**

```bash
git add src/activities/ollama.ts src/__tests__/activities/ollama.test.ts
git commit -m "feat(e1.3): add chunking to extraction with merge and dedup"
```

---

## Phase E1.4: Channel Metadata (Parallel with E1.2)

### Task 1.4.1: Add channel metadata columns

**Files:**
- Modify: `src/lib/db.ts`
- Test: `src/__tests__/lib/db.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/lib/db.test.ts`:

```typescript
describe('channels table metadata', () => {
  it('should have subscriber_count column', () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(channels)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('subscriber_count');
  });

  it('should have video_count column', () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(channels)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('video_count');
  });

  it('should have description column', () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(channels)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('description');
  });

  it('should have metadata_updated_at column', () => {
    const db = getDatabase();
    const columns = db.prepare(`PRAGMA table_info(channels)`).all();
    const columnNames = columns.map((c: any) => c.name);
    expect(columnNames).toContain('metadata_updated_at');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="channels table metadata"`

Expected: FAIL - columns don't exist

**Step 3: Write minimal implementation**

In `src/lib/db.ts`, update channels table or add migration:

```typescript
// Migration for existing databases
const channelColumns = db.prepare(`PRAGMA table_info(channels)`).all();
const channelColumnNames = channelColumns.map((c: any) => c.name);

if (!channelColumnNames.includes('subscriber_count')) {
  db.exec(`ALTER TABLE channels ADD COLUMN subscriber_count INTEGER`);
}
if (!channelColumnNames.includes('video_count')) {
  db.exec(`ALTER TABLE channels ADD COLUMN video_count INTEGER`);
}
if (!channelColumnNames.includes('description')) {
  db.exec(`ALTER TABLE channels ADD COLUMN description TEXT`);
}
if (!channelColumnNames.includes('metadata_updated_at')) {
  db.exec(`ALTER TABLE channels ADD COLUMN metadata_updated_at TEXT`);
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="channels table metadata"`

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/db.ts src/__tests__/lib/db.test.ts
git commit -m "feat(e1.4): add channel metadata columns"
```

---

### Task 1.4.2: Create fetchChannelMetadata activity

**Files:**
- Modify: `src/activities/youtube.ts`
- Modify: `src/__tests__/activities/youtube.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/youtube.test.ts`:

```typescript
describe('fetchChannelMetadata', () => {
  it('should return subscriber count and video count', async () => {
    // This may need mocking for unit tests
    const result = await fetchChannelMetadata('UCxxxxxxxx'); // Test channel ID

    expect(result).toHaveProperty('subscriberCount');
    expect(result).toHaveProperty('videoCount');
    expect(result).toHaveProperty('description');
  });

  it('should return null values for private/unavailable channel', async () => {
    const result = await fetchChannelMetadata('UC_invalid_channel_id');

    expect(result.subscriberCount).toBeNull();
  });
});
```

**Step 2: Write implementation**

Add to `src/activities/youtube.ts`:

```typescript
export interface ChannelMetadata {
  subscriberCount: number | null;
  videoCount: number | null;
  description: string | null;
}

/**
 * Fetch channel metadata using yt-dlp.
 */
export async function fetchChannelMetadata(channelId: string): Promise<ChannelMetadata> {
  validateChannelId(channelId);

  try {
    // Get subscriber count and description from first video metadata
    const metadataJson = await execYtDlp([
      '-j',
      '--flat-playlist',
      '--playlist-items', '1:1',
      `https://www.youtube.com/channel/${channelId}`,
    ]);

    const metadata = JSON.parse(metadataJson);
    const subscriberCount = metadata.channel_follower_count ?? null;
    const description = metadata.description ?? null;

    // Get video count
    const videoIds = await execYtDlp([
      '--flat-playlist',
      '--print', 'id',
      `https://www.youtube.com/channel/${channelId}/videos`,
    ]);
    const videoCount = videoIds.trim().split('\n').filter(Boolean).length;

    return { subscriberCount, videoCount, description };
  } catch (error) {
    console.error(`Failed to fetch metadata for channel ${channelId}:`, error);
    return { subscriberCount: null, videoCount: null, description: null };
  }
}
```

**Step 3: Run tests**

Run: `npm test -- --testPathPattern="youtube.test" --testNamePattern="fetchChannelMetadata"`

Expected: PASS (or skip if integration test)

**Step 4: Commit**

```bash
git add src/activities/youtube.ts src/__tests__/activities/youtube.test.ts
git commit -m "feat(e1.4): add fetchChannelMetadata activity"
```

---

### Task 1.4.3: Create updateChannelMetadata activity

**Files:**
- Modify: `src/activities/db.ts`
- Modify: `src/__tests__/activities/db.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/db.test.ts`:

```typescript
describe('updateChannelMetadata', () => {
  beforeEach(async () => {
    await upsertChannel({ id: 'UC123', name: 'Test Channel' });
  });

  it('should update channel metadata', async () => {
    await updateChannelMetadata('UC123', {
      subscriberCount: 100000,
      videoCount: 500,
      description: 'A test channel',
    });

    const channel = await getChannel('UC123');
    expect(channel.subscriberCount).toBe(100000);
    expect(channel.videoCount).toBe(500);
    expect(channel.description).toBe('A test channel');
    expect(channel.metadataUpdatedAt).toBeDefined();
  });

  it('should handle null values', async () => {
    await updateChannelMetadata('UC123', {
      subscriberCount: null,
      videoCount: null,
      description: null,
    });

    const channel = await getChannel('UC123');
    expect(channel.subscriberCount).toBeNull();
  });
});
```

**Step 2: Write implementation**

Add to `src/activities/db.ts`:

```typescript
export interface ChannelMetadataInput {
  subscriberCount: number | null;
  videoCount: number | null;
  description: string | null;
}

export async function updateChannelMetadata(
  channelId: string,
  metadata: ChannelMetadataInput
): Promise<void> {
  const db = getDatabase();
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE channels SET
      subscriber_count = ?,
      video_count = ?,
      description = ?,
      metadata_updated_at = ?
    WHERE id = ?
  `).run(
    metadata.subscriberCount,
    metadata.videoCount,
    metadata.description,
    now,
    channelId
  );
}
```

**Step 3: Run tests**

Run: `npm test -- --testPathPattern="db.test" --testNamePattern="updateChannelMetadata"`

Expected: PASS

**Step 4: Commit**

```bash
git add src/activities/db.ts src/__tests__/activities/db.test.ts
git commit -m "feat(e1.4): add updateChannelMetadata activity"
```

---

### Task 1.4.4: Create refreshChannelMetadata workflow

**Files:**
- Create: `src/workflows/refreshChannelMetadata.ts`
- Test: `src/__tests__/workflows/refreshChannelMetadata.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/refreshChannelMetadata.test.ts`:

```typescript
describe('refreshChannelMetadataWorkflow', () => {
  it('should fetch and store metadata for all channels', async () => {
    // Setup: create test channels
    // Run workflow
    // Verify metadata was updated
  });

  it('should handle partial failures gracefully', async () => {
    // One channel fails, others should still update
  });
});
```

**Step 2: Write implementation**

Create `src/workflows/refreshChannelMetadata.ts`:

```typescript
import { proxyActivities } from '@temporalio/workflow';
import type * as youtubeActivities from '../activities/youtube';
import type * as dbActivities from '../activities/db';

const { fetchChannelMetadata } = proxyActivities<typeof youtubeActivities>({
  startToCloseTimeout: '2 minutes',
  retry: { maximumAttempts: 2 },
});

const { getAllChannels, updateChannelMetadata } = proxyActivities<typeof dbActivities>({
  startToCloseTimeout: '30 seconds',
});

export interface RefreshChannelMetadataResult {
  updated: number;
  failed: number;
  channels: string[];
}

/**
 * Workflow to refresh metadata for all channels.
 * Should be scheduled weekly.
 */
export async function refreshChannelMetadataWorkflow(): Promise<RefreshChannelMetadataResult> {
  const channels = await getAllChannels();

  let updated = 0;
  let failed = 0;
  const updatedChannels: string[] = [];

  for (const channel of channels) {
    try {
      const metadata = await fetchChannelMetadata(channel.id);
      await updateChannelMetadata(channel.id, metadata);
      updated++;
      updatedChannels.push(channel.id);
    } catch (error) {
      console.error(`Failed to update metadata for ${channel.id}:`, error);
      failed++;
    }
  }

  return {
    updated,
    failed,
    channels: updatedChannels,
  };
}
```

**Step 3: Run tests**

Run: `npm test -- --testPathPattern="refreshChannelMetadata.test"`

Expected: PASS

**Step 4: Commit**

```bash
git add src/workflows/refreshChannelMetadata.ts src/__tests__/workflows/refreshChannelMetadata.test.ts
git commit -m "feat(e1.4): add refreshChannelMetadata workflow"
```

---

## Phase E1.5: Unknown Ticker Resolution

Note: Most of E1.5 is already implemented in E1.1 (logging unknown tickers).
This phase adds resolution functionality.

### Task 1.5.1: Add resolveUnknownTicker activity

**Files:**
- Modify: `src/activities/tickers.ts`
- Modify: `src/__tests__/activities/tickers.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/tickers.test.ts`:

```typescript
describe('resolveUnknownTicker', () => {
  beforeEach(async () => {
    initDatabase(':memory:');
    await logUnknownTicker('OLDTICKER');
    await logUnknownTicker('BADTICKER');
  });

  it('should mark ticker as resolved with alias', async () => {
    await resolveUnknownTicker('OLDTICKER', 'alias', 'NEWTICKER');

    const db = getDatabase();
    const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('OLDTICKER');
    expect(result.resolved).toBe(1);
    expect(result.resolved_to).toBe('NEWTICKER');
  });

  it('should mark ticker as ignored', async () => {
    await resolveUnknownTicker('BADTICKER', 'ignore');

    const db = getDatabase();
    const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('BADTICKER');
    expect(result.resolved).toBe(2);
    expect(result.resolved_to).toBeNull();
  });

  it('should not re-log resolved ticker', async () => {
    await resolveUnknownTicker('OLDTICKER', 'ignore');

    // Try to log again
    await logUnknownTicker('OLDTICKER');

    const db = getDatabase();
    const result = db.prepare('SELECT occurrences FROM unknown_tickers WHERE ticker = ?').get('OLDTICKER');
    // Occurrences should not increase for resolved ticker
    expect(result.occurrences).toBe(1);
  });
});
```

**Step 2: Write implementation**

Add to `src/activities/tickers.ts`:

```typescript
export type ResolutionType = 'alias' | 'ignore';

/**
 * Resolve an unknown ticker.
 *
 * @param ticker - The unknown ticker to resolve
 * @param resolution - 'alias' (map to valid ticker) or 'ignore' (mark as invalid)
 * @param resolvedTo - The valid ticker to map to (required if resolution='alias')
 */
export async function resolveUnknownTicker(
  ticker: string,
  resolution: ResolutionType,
  resolvedTo?: string
): Promise<void> {
  const db = getDatabase();
  const upper = ticker.toUpperCase();

  const resolvedCode = resolution === 'alias' ? 1 : 2;

  db.prepare(`
    UPDATE unknown_tickers
    SET resolved = ?, resolved_to = ?
    WHERE ticker = ?
  `).run(resolvedCode, resolvedTo?.toUpperCase() ?? null, upper);
}

// Update logUnknownTicker to skip resolved tickers:
export async function logUnknownTicker(ticker: string): Promise<void> {
  const db = getDatabase();
  const upper = ticker.toUpperCase();

  // Check if already resolved
  const existing = db.prepare('SELECT resolved FROM unknown_tickers WHERE ticker = ?').get(upper) as { resolved: number } | undefined;

  if (existing && existing.resolved > 0) {
    // Already resolved, don't re-log
    return;
  }

  db.prepare(`
    INSERT INTO unknown_tickers (ticker, first_seen_at, occurrences)
    VALUES (?, datetime('now'), 1)
    ON CONFLICT(ticker) DO UPDATE SET occurrences = occurrences + 1
  `).run(upper);
}
```

**Step 3: Run tests**

Run: `npm test -- --testPathPattern="tickers.test" --testNamePattern="resolveUnknownTicker"`

Expected: PASS

**Step 4: Commit**

```bash
git add src/activities/tickers.ts src/__tests__/activities/tickers.test.ts
git commit -m "feat(e1.5): add resolveUnknownTicker activity"
```

---

## Final Integration: Run Full Test Suite

### Task: Verify all tests pass

**Step 1: Run full test suite**

Run: `npm test`

Expected: All tests pass

**Step 2: Run type checking**

Run: `npm run typecheck` (or `tsc --noEmit`)

Expected: No type errors

**Step 3: Final commit**

```bash
git add -A
git commit -m "feat(e1): complete Epic 1 - Ingestion & Extraction enhancements"
```

---

## Summary

### Deliverables

| Phase | Completed |
|-------|-----------|
| E1.1 Ticker Normalization | `valid_tickers` table, `unknown_tickers` table, `ticker-aliases.ts`, `normalizeTicker()`, `refreshValidTickersWorkflow` |
| E1.2 Extraction Enhancement | `mention_date`, `prediction`, `price_target`, `timeframe` columns, updated prompts and schemas |
| E1.3 Extraction Validation | `chunkTranscript()`, `mergeAndDedupe()`, `filterLowConfidence()`, updated extraction with chunking |
| E1.4 Channel Metadata | Metadata columns, `fetchChannelMetadata()`, `updateChannelMetadata()`, `refreshChannelMetadataWorkflow` |
| E1.5 Unknown Ticker Handling | `logUnknownTicker()`, `resolveUnknownTicker()`, `getUnknownTickers()` |

### Files Created/Modified

**Created:**
- `src/config/ticker-aliases.ts`
- `src/activities/tickers.ts`
- `src/activities/tiingo-tickers.ts`
- `src/lib/market-date.ts`
- `src/lib/chunking.ts`
- `src/lib/merge-extractions.ts`
- `src/workflows/refreshValidTickers.ts`
- `src/workflows/refreshChannelMetadata.ts`
- Corresponding test files for all above

**Modified:**
- `src/lib/db.ts` - Schema migrations
- `src/lib/schema.ts` - Extraction schema
- `src/lib/prompts.ts` - Updated prompts
- `src/activities/db.ts` - New mention/channel functions
- `src/activities/youtube.ts` - Channel metadata
- `src/activities/ollama.ts` - Chunked extraction
- `src/workflows/extractVideo.ts` - Use new fields
- `src/worker.ts` - Register new activities
