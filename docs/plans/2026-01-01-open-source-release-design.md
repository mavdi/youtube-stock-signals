# Open Source Release Design: youtube-stock-signals

## Overview

Prepare the Alpha project for public release as `youtube-stock-signals` - an experiment testing whether YouTube financial channel predictions contain tradeable signals.

## Decisions

| Decision | Choice |
|----------|--------|
| Project name | `youtube-stock-signals` |
| README tone | Neutral/academic |
| README length | Single comprehensive file (~150 lines) |
| Images | Add feature distributions + new hero chart |
| Hero chart | Hit rate vs 50% baseline |
| Channel names | Keep for transparency |
| Author section | Remove (git history provides attribution) |
| Scope | Full preparation + new public GitHub repo |

## Repository Setup

**New GitHub Repository:**
- Name: `youtube-stock-signals`
- Visibility: Public
- Description: "Experiment testing whether YouTube financial channel predictions contain tradeable signals. Result: no statistically significant edge found."
- Added as new remote `public` alongside existing `origin`

**Files to Update:**
- `package.json`: Change name to `youtube-stock-signals`, add repository field
- `README.md`: Complete rewrite
- `LICENSE`: Verify MIT license present
- Create `CONTRIBUTING.md`

**Security Verification (Completed):**
- `.env` never committed to git history
- No hardcoded API keys in source
- `.gitignore` properly configured

## README Structure

```
# youtube-stock-signals

One-line description

## Summary
- Hero chart (hit rate vs 50% baseline)
- 2-3 sentences: what was tested, what was found

## Hypothesis
The question being tested

## Methodology
- Data pipeline diagram
- Dataset stats
- Validation approach

## Results
- Overall hit rates table
- Time-split validation table
- Channel performance table
- Charts (4 total)

## Conclusions
Neutral bullet points

## Technical Stack
Brief list

## Project Structure
Directory tree

## Setup & Running
Prerequisites, install, run

## License
MIT
```

**Tone:**
- Neutral, factual, no value judgments
- No self-congratulatory language ("rigorous", "proper")
- No lecturing ("this demonstrates", "why this matters")
- Just observations and data

## Hero Chart

**Chart: Hit Rate vs 50% Baseline**
- Type: Horizontal bar chart
- Reference line: 50% (random chance)
- Data points:
  - Overall: 48.9%
  - Bullish: 46.3%
  - Bearish: 55.2%

**Implementation:**
- Script: `scripts/generate_baseline_chart.py`
- Output: `docs/images/00_hit_rate_baseline.png`
- Style: Consistent with existing charts

## CONTRIBUTING.md

Minimal (~30 lines):
- State this is a completed experiment
- Bug reports welcome
- PRs welcome for docs, bugs, analysis improvements
- Instructions for running tests and linting

## Package.json Updates

```json
{
  "name": "youtube-stock-signals",
  "description": "Experiment testing whether YouTube financial channel predictions contain tradeable signals",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/<username>/youtube-stock-signals.git"
  },
  "license": "MIT"
}
```

## Implementation Steps

1. Create hero chart script and generate image
2. Rewrite README.md with neutral tone
3. Create CONTRIBUTING.md
4. Verify/create LICENSE file
5. Update package.json
6. Create public GitHub repo via `gh repo create`
7. Add as remote and push
