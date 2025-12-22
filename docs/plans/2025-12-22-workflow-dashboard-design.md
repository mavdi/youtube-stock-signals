# Workflow Dashboard Design

## Overview

A real-time visual dashboard showing all running Temporal workflows, their status, and relationships. Built with React Flow for visualization and Express for the API layer.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     React Dashboard                          │
│  ┌─────────────────────────────────────────────────────┐    │
│  │              React Flow Canvas                       │    │
│  │   ┌──────────┐    ┌──────────┐    ┌──────────┐     │    │
│  │   │ scrape   │───▶│ extract  │───▶│ track    │     │    │
│  │   │ Channels │    │ Video    │    │ Prices   │     │    │
│  │   │ (3 run)  │    │ (12 run) │    │ (1 run)  │     │    │
│  │   └──────────┘    └──────────┘    └──────────┘     │    │
│  └─────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────┘
                              │
                              │ polls every 2-5s
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    Express API Server                        │
│         /api/workflows/summary                               │
└─────────────────────────────────────────────────────────────┘
                              │
                              │ Temporal Client
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    Temporal Server                           │
│         listWorkflowExecutions()                            │
└─────────────────────────────────────────────────────────────┘
```

## Data Model

### API Endpoint

`GET /api/workflows/summary`

### Response Shape

```typescript
interface WorkflowSummary {
  workflowType: string;        // "scrapeChannels", "extractVideo", etc.
  running: number;             // count of running instances
  completed: number;           // completed in last hour
  failed: number;              // failed in last hour
  avgDurationMs: number | null;
}

interface SystemOverview {
  workflows: WorkflowSummary[];
  edges: Array<{
    source: string;
    target: string;
  }>;
  timestamp: string;
}
```

### Example Response

```json
{
  "workflows": [
    { "workflowType": "scrapeChannels", "running": 1, "completed": 0, "failed": 0, "avgDurationMs": null },
    { "workflowType": "scrapeChannel", "running": 3, "completed": 45, "failed": 2, "avgDurationMs": 12400 },
    { "workflowType": "extractVideo", "running": 8, "completed": 120, "failed": 5, "avgDurationMs": 8200 },
    { "workflowType": "trackPrices", "running": 0, "completed": 1, "failed": 0, "avgDurationMs": 45000 },
    { "workflowType": "scoreAccuracy", "running": 0, "completed": 1, "failed": 0, "avgDurationMs": 3200 },
    { "workflowType": "buildFeatures", "running": 1, "completed": 0, "failed": 0, "avgDurationMs": null }
  ],
  "edges": [
    { "source": "scrapeChannels", "target": "scrapeChannel" },
    { "source": "scrapeChannel", "target": "extractVideo" },
    { "source": "extractVideo", "target": "trackPrices" },
    { "source": "trackPrices", "target": "scoreAccuracy" },
    { "source": "scoreAccuracy", "target": "buildFeatures" }
  ],
  "timestamp": "2025-12-22T10:30:00Z"
}
```

## Workflow Graph

```
scrapeChannels ──▶ scrapeChannel ──▶ extractVideo
                                          │
                                          ▼
buildFeatures ◀── scoreAccuracy ◀── trackPrices
```

## Node Visualization

### Node Layout

```
┌────────────────────────────────┐
│  ● scrapeChannels              │
│────────────────────────────────│
│  ▶ 3 running                   │
│  ✓ 45 completed (1h)           │
│  ✗ 2 failed (1h)               │
└────────────────────────────────┘
```

### Status Colors

| State | Node border | Indicator |
|-------|-------------|-----------|
| Has running | Blue border + subtle pulse | `▶ N running` in blue |
| All idle | Gray border | No running indicator |
| Has failures | Red accent | `✗ N failed` in red |
| Healthy | Green accent | `✓ N completed` in green |

### Edge Styling

| Connection type | Style |
|-----------------|-------|
| Parent → Child workflow | Solid arrow |
| Sequential dependency | Dashed arrow |

## Project Structure

```
src/
├── dashboard/
│   ├── api/
│   │   ├── server.ts
│   │   ├── routes/
│   │   │   └── workflows.ts
│   │   ├── services/
│   │   │   └── temporal.ts
│   │   └── __tests__/
│   │       └── workflows.test.ts
│   │
│   ├── web/
│   │   ├── index.html
│   │   ├── main.tsx
│   │   ├── App.tsx
│   │   ├── components/
│   │   │   ├── WorkflowGraph.tsx
│   │   │   ├── WorkflowNode.tsx
│   │   │   └── __tests__/
│   │   │       └── WorkflowGraph.test.tsx
│   │   ├── hooks/
│   │   │   └── useWorkflowSummary.ts
│   │   └── lib/
│   │       └── layout.ts
│   │
│   └── e2e/
│       └── dashboard.spec.ts
```

## Dependencies

```json
{
  "dependencies": {
    "express": "^4.18.2",
    "@xyflow/react": "^12.0.0",
    "@dagrejs/dagre": "^1.1.2",
    "react": "^18.2.0",
    "react-dom": "^18.2.0"
  },
  "devDependencies": {
    "vite": "^5.0.0",
    "@vitejs/plugin-react": "^4.2.0",
    "@testing-library/react": "^14.0.0",
    "supertest": "^6.3.0"
  }
}
```

## Scripts

```json
{
  "scripts": {
    "dashboard:api": "tsx src/dashboard/api/server.ts",
    "dashboard:web": "vite src/dashboard/web",
    "dashboard:dev": "concurrently \"npm run dashboard:api\" \"npm run dashboard:web\"",
    "test:dashboard": "vitest src/dashboard",
    "test:e2e:dashboard": "playwright test src/dashboard/e2e"
  }
}
```

## Testing Strategy

### Integration Tests (Vitest)

- API returns correct shape from mocked Temporal client
- API aggregates workflow counts correctly
- API handles Temporal errors gracefully
- React Flow renders correct nodes from API response

### E2E Tests (Playwright)

- Dashboard loads, shows workflow nodes
- Nodes display correct running/completed/failed counts
- Nodes update when polling returns new data

## Future Enhancements

- Click node to drill-down into individual workflow instances
- WebSocket for real-time updates (replace polling)
- State machine visualization when workflows evolve
