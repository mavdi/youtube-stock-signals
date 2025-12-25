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

export const FIX_JSON_PROMPT = `Your previous response was not valid JSON.

Respond with ONLY a valid JSON array, no other text:
- If stocks with sentiment found: [{"ticker": "AAPL", "sentiment": "bullish", "confidence": 0.8, "reasoning": "explanation"}]
- If no stocks found: []

JSON response:`;
