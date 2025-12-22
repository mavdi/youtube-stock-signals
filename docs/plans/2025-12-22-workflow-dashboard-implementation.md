# Workflow Dashboard Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a real-time visual dashboard showing all running Temporal workflows, their status, and relationships using React Flow.

**Architecture:** Express API server queries Temporal's visibility API and aggregates workflow counts by type. React frontend polls the API and renders an auto-laid-out graph using React Flow + Dagre. Integration tests mock Temporal client; E2E tests use Playwright against a running server.

**Tech Stack:** Express, React, @xyflow/react, @dagrejs/dagre, Vite, Vitest, Playwright, @temporalio/client

---

## Task 1: Install Dependencies

**Files:**
- Modify: `package.json`

**Step 1: Install production dependencies**

Run:
```bash
cd /Users/mavdi/Documents/work/+/alpha/.worktrees/workflow-dashboard
npm install express cors @xyflow/react @dagrejs/dagre react react-dom
```

**Step 2: Install dev dependencies**

Run:
```bash
npm install -D vite @vitejs/plugin-react @types/express @types/cors @testing-library/react jsdom supertest @types/supertest @playwright/test concurrently
```

**Step 3: Install Playwright browsers**

Run:
```bash
npx playwright install chromium
```

**Step 4: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add dashboard dependencies"
```

---

## Task 2: Create API Types

**Files:**
- Create: `src/dashboard/api/types.ts`

**Step 1: Create types file**

```typescript
export interface WorkflowSummary {
  workflowType: string;
  running: number;
  completed: number;
  failed: number;
  avgDurationMs: number | null;
}

export interface WorkflowEdge {
  source: string;
  target: string;
}

export interface SystemOverview {
  workflows: WorkflowSummary[];
  edges: WorkflowEdge[];
  timestamp: string;
}
```

**Step 2: Commit**

```bash
git add src/dashboard/api/types.ts
git commit -m "feat(dashboard): add API types"
```

---

## Task 3: Write Temporal Service Integration Test

**Files:**
- Create: `src/dashboard/api/__tests__/temporal.test.ts`
- Create: `src/dashboard/api/services/temporal.ts`

**Step 1: Create test directory and write failing test**

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TemporalService } from '../services/temporal.js';

// Mock the Temporal client module
vi.mock('@temporalio/client', () => ({
  Connection: {
    connect: vi.fn(),
  },
  Client: vi.fn(),
}));

describe('TemporalService', () => {
  describe('getWorkflowSummaries', () => {
    it('aggregates running workflows by type', async () => {
      const mockExecutions = [
        { workflowType: 'extractVideo', status: { name: 'RUNNING' }, startTime: new Date() },
        { workflowType: 'extractVideo', status: { name: 'RUNNING' }, startTime: new Date() },
        { workflowType: 'scrapeChannel', status: { name: 'RUNNING' }, startTime: new Date() },
      ];

      const service = new TemporalService();
      service.setMockExecutions(mockExecutions);

      const summaries = await service.getWorkflowSummaries();

      const extractVideo = summaries.find(s => s.workflowType === 'extractVideo');
      expect(extractVideo?.running).toBe(2);

      const scrapeChannel = summaries.find(s => s.workflowType === 'scrapeChannel');
      expect(scrapeChannel?.running).toBe(1);
    });

    it('counts completed workflows from last hour', async () => {
      const now = new Date();
      const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
      const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

      const mockExecutions = [
        { workflowType: 'extractVideo', status: { name: 'COMPLETED' }, closeTime: now },
        { workflowType: 'extractVideo', status: { name: 'COMPLETED' }, closeTime: oneHourAgo },
        { workflowType: 'extractVideo', status: { name: 'COMPLETED' }, closeTime: twoHoursAgo },
      ];

      const service = new TemporalService();
      service.setMockExecutions(mockExecutions);

      const summaries = await service.getWorkflowSummaries();
      const extractVideo = summaries.find(s => s.workflowType === 'extractVideo');

      // Only 2 within last hour (now and oneHourAgo boundary)
      expect(extractVideo?.completed).toBe(2);
    });

    it('counts failed workflows from last hour', async () => {
      const now = new Date();

      const mockExecutions = [
        { workflowType: 'extractVideo', status: { name: 'FAILED' }, closeTime: now },
        { workflowType: 'extractVideo', status: { name: 'FAILED' }, closeTime: now },
        { workflowType: 'scrapeChannel', status: { name: 'FAILED' }, closeTime: now },
      ];

      const service = new TemporalService();
      service.setMockExecutions(mockExecutions);

      const summaries = await service.getWorkflowSummaries();

      expect(summaries.find(s => s.workflowType === 'extractVideo')?.failed).toBe(2);
      expect(summaries.find(s => s.workflowType === 'scrapeChannel')?.failed).toBe(1);
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npm test -- src/dashboard/api/__tests__/temporal.test.ts
```

Expected: FAIL with "Cannot find module '../services/temporal.js'"

**Step 3: Create services directory**

```bash
mkdir -p src/dashboard/api/services
```

**Step 4: Write minimal implementation**

Create `src/dashboard/api/services/temporal.ts`:

```typescript
import type { WorkflowSummary } from '../types.js';

interface MockExecution {
  workflowType: string;
  status: { name: string };
  startTime?: Date;
  closeTime?: Date;
}

export class TemporalService {
  private mockExecutions: MockExecution[] = [];

  setMockExecutions(executions: MockExecution[]): void {
    this.mockExecutions = executions;
  }

  async getWorkflowSummaries(): Promise<WorkflowSummary[]> {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const summaryMap = new Map<string, WorkflowSummary>();

    for (const exec of this.mockExecutions) {
      if (!summaryMap.has(exec.workflowType)) {
        summaryMap.set(exec.workflowType, {
          workflowType: exec.workflowType,
          running: 0,
          completed: 0,
          failed: 0,
          avgDurationMs: null,
        });
      }

      const summary = summaryMap.get(exec.workflowType)!;

      if (exec.status.name === 'RUNNING') {
        summary.running++;
      } else if (exec.status.name === 'COMPLETED' && exec.closeTime && exec.closeTime >= oneHourAgo) {
        summary.completed++;
      } else if (exec.status.name === 'FAILED' && exec.closeTime && exec.closeTime >= oneHourAgo) {
        summary.failed++;
      }
    }

    return Array.from(summaryMap.values());
  }
}
```

**Step 5: Run test to verify it passes**

Run:
```bash
npm test -- src/dashboard/api/__tests__/temporal.test.ts
```

Expected: PASS

**Step 6: Commit**

```bash
git add src/dashboard/api/__tests__/temporal.test.ts src/dashboard/api/services/temporal.ts src/dashboard/api/types.ts
git commit -m "feat(dashboard): add Temporal service with workflow aggregation"
```

---

## Task 4: Add Real Temporal Client Integration

**Files:**
- Modify: `src/dashboard/api/services/temporal.ts`
- Modify: `src/dashboard/api/__tests__/temporal.test.ts`

**Step 1: Update test to verify real client mode**

Add to the test file:

```typescript
describe('getWorkflowEdges', () => {
  it('returns workflow relationships', () => {
    const service = new TemporalService();
    const edges = service.getWorkflowEdges();

    expect(edges).toContainEqual({ source: 'scrapeChannels', target: 'scrapeChannel' });
    expect(edges).toContainEqual({ source: 'scrapeChannel', target: 'extractVideo' });
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npm test -- src/dashboard/api/__tests__/temporal.test.ts
```

Expected: FAIL with "getWorkflowEdges is not a function"

**Step 3: Add getWorkflowEdges to implementation**

Add to `src/dashboard/api/services/temporal.ts`:

```typescript
import type { WorkflowSummary, WorkflowEdge } from '../types.js';

// Add after the class declaration, inside the class:

getWorkflowEdges(): WorkflowEdge[] {
  // Static workflow relationships based on our pipeline
  return [
    { source: 'scrapeChannels', target: 'scrapeChannel' },
    { source: 'scrapeChannel', target: 'extractVideo' },
    { source: 'extractVideo', target: 'trackPrices' },
    { source: 'trackPrices', target: 'scoreAccuracy' },
    { source: 'scoreAccuracy', target: 'buildFeatures' },
    { source: 'backfillAll', target: 'backfill' },
  ];
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npm test -- src/dashboard/api/__tests__/temporal.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/dashboard/api/services/temporal.ts src/dashboard/api/__tests__/temporal.test.ts
git commit -m "feat(dashboard): add workflow edges"
```

---

## Task 5: Write API Route Integration Test

**Files:**
- Create: `src/dashboard/api/__tests__/routes.test.ts`
- Create: `src/dashboard/api/routes/workflows.ts`
- Create: `src/dashboard/api/server.ts`

**Step 1: Write failing integration test**

Create `src/dashboard/api/__tests__/routes.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server.js';
import { TemporalService } from '../services/temporal.js';

describe('GET /api/workflows/summary', () => {
  it('returns workflow summary with correct shape', async () => {
    const mockService = new TemporalService();
    mockService.setMockExecutions([
      { workflowType: 'extractVideo', status: { name: 'RUNNING' }, startTime: new Date() },
      { workflowType: 'scrapeChannel', status: { name: 'COMPLETED' }, closeTime: new Date() },
    ]);

    const app = createApp(mockService);
    const response = await request(app).get('/api/workflows/summary');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      workflows: expect.arrayContaining([
        expect.objectContaining({
          workflowType: expect.any(String),
          running: expect.any(Number),
          completed: expect.any(Number),
          failed: expect.any(Number),
        }),
      ]),
      edges: expect.arrayContaining([
        expect.objectContaining({
          source: expect.any(String),
          target: expect.any(String),
        }),
      ]),
      timestamp: expect.any(String),
    });
  });

  it('returns 500 on service error', async () => {
    const mockService = new TemporalService();
    vi.spyOn(mockService, 'getWorkflowSummaries').mockRejectedValue(new Error('Connection failed'));

    const app = createApp(mockService);
    const response = await request(app).get('/api/workflows/summary');

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({
      error: expect.any(String),
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npm test -- src/dashboard/api/__tests__/routes.test.ts
```

Expected: FAIL with "Cannot find module '../server.js'"

**Step 3: Create routes directory**

```bash
mkdir -p src/dashboard/api/routes
```

**Step 4: Create workflows route**

Create `src/dashboard/api/routes/workflows.ts`:

```typescript
import { Router } from 'express';
import type { TemporalService } from '../services/temporal.js';
import type { SystemOverview } from '../types.js';

export function createWorkflowsRouter(temporalService: TemporalService): Router {
  const router = Router();

  router.get('/summary', async (_req, res) => {
    try {
      const workflows = await temporalService.getWorkflowSummaries();
      const edges = temporalService.getWorkflowEdges();

      const response: SystemOverview = {
        workflows,
        edges,
        timestamp: new Date().toISOString(),
      };

      res.json(response);
    } catch (error) {
      console.error('Error fetching workflow summary:', error);
      res.status(500).json({ error: 'Failed to fetch workflow summary' });
    }
  });

  return router;
}
```

**Step 5: Create server**

Create `src/dashboard/api/server.ts`:

```typescript
import express, { type Express } from 'express';
import cors from 'cors';
import { createWorkflowsRouter } from './routes/workflows.js';
import type { TemporalService } from './services/temporal.js';

export function createApp(temporalService: TemporalService): Express {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.use('/api/workflows', createWorkflowsRouter(temporalService));

  return app;
}
```

**Step 6: Run test to verify it passes**

Run:
```bash
npm test -- src/dashboard/api/__tests__/routes.test.ts
```

Expected: PASS

**Step 7: Commit**

```bash
git add src/dashboard/api/__tests__/routes.test.ts src/dashboard/api/routes/workflows.ts src/dashboard/api/server.ts
git commit -m "feat(dashboard): add Express API server with /api/workflows/summary"
```

---

## Task 6: Create Vite Config for Dashboard Web

**Files:**
- Create: `src/dashboard/web/vite.config.ts`
- Create: `src/dashboard/web/index.html`

**Step 1: Create web directory**

```bash
mkdir -p src/dashboard/web
```

**Step 2: Create Vite config**

Create `src/dashboard/web/vite.config.ts`:

```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  root: 'src/dashboard/web',
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
  build: {
    outDir: '../../../dist/dashboard/web',
  },
});
```

**Step 3: Create index.html**

Create `src/dashboard/web/index.html`:

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Workflow Dashboard</title>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body, #root { width: 100%; height: 100%; }
      body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/main.tsx"></script>
  </body>
</html>
```

**Step 4: Commit**

```bash
git add src/dashboard/web/vite.config.ts src/dashboard/web/index.html
git commit -m "feat(dashboard): add Vite config and HTML template"
```

---

## Task 7: Create React App Shell

**Files:**
- Create: `src/dashboard/web/main.tsx`
- Create: `src/dashboard/web/App.tsx`
- Create: `src/dashboard/web/App.css`

**Step 1: Create main.tsx**

Create `src/dashboard/web/main.tsx`:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './App.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

**Step 2: Create App.tsx**

Create `src/dashboard/web/App.tsx`:

```tsx
import { ReactFlowProvider } from '@xyflow/react';
import WorkflowGraph from './components/WorkflowGraph';

export default function App() {
  return (
    <ReactFlowProvider>
      <div style={{ width: '100vw', height: '100vh' }}>
        <WorkflowGraph />
      </div>
    </ReactFlowProvider>
  );
}
```

**Step 3: Create App.css**

Create `src/dashboard/web/App.css`:

```css
.workflow-node {
  padding: 12px 16px;
  border-radius: 8px;
  background: white;
  border: 2px solid #e2e8f0;
  min-width: 180px;
  font-size: 13px;
}

.workflow-node--running {
  border-color: #3b82f6;
  animation: pulse 2s infinite;
}

.workflow-node--has-failures {
  border-color: #ef4444;
}

.workflow-node__header {
  font-weight: 600;
  margin-bottom: 8px;
  color: #1e293b;
}

.workflow-node__stats {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.stat {
  font-size: 12px;
  color: #64748b;
}

.stat--running {
  color: #3b82f6;
}

.stat--completed {
  color: #22c55e;
}

.stat--failed {
  color: #ef4444;
}

@keyframes pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(59, 130, 246, 0.4); }
  50% { box-shadow: 0 0 0 8px rgba(59, 130, 246, 0); }
}
```

**Step 4: Commit**

```bash
git add src/dashboard/web/main.tsx src/dashboard/web/App.tsx src/dashboard/web/App.css
git commit -m "feat(dashboard): add React app shell with styles"
```

---

## Task 8: Create WorkflowNode Component

**Files:**
- Create: `src/dashboard/web/components/WorkflowNode.tsx`

**Step 1: Create components directory**

```bash
mkdir -p src/dashboard/web/components
```

**Step 2: Create WorkflowNode component**

Create `src/dashboard/web/components/WorkflowNode.tsx`:

```tsx
import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';

export interface WorkflowNodeData {
  workflowType: string;
  running: number;
  completed: number;
  failed: number;
}

function WorkflowNode({ data }: NodeProps<{ data: WorkflowNodeData }>) {
  const nodeData = data as unknown as WorkflowNodeData;
  const isRunning = nodeData.running > 0;
  const hasFailed = nodeData.failed > 0;

  const className = [
    'workflow-node',
    isRunning && 'workflow-node--running',
    hasFailed && 'workflow-node--has-failures',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={className} data-testid={`workflow-node-${nodeData.workflowType}`}>
      <Handle type="target" position={Position.Top} />
      <div className="workflow-node__header">{nodeData.workflowType}</div>
      <div className="workflow-node__stats">
        {nodeData.running > 0 && (
          <span className="stat stat--running">▶ {nodeData.running} running</span>
        )}
        <span className="stat stat--completed">✓ {nodeData.completed} completed (1h)</span>
        {nodeData.failed > 0 && (
          <span className="stat stat--failed">✗ {nodeData.failed} failed (1h)</span>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(WorkflowNode);
```

**Step 3: Commit**

```bash
git add src/dashboard/web/components/WorkflowNode.tsx
git commit -m "feat(dashboard): add WorkflowNode component"
```

---

## Task 9: Create Layout Utility

**Files:**
- Create: `src/dashboard/web/lib/layout.ts`

**Step 1: Create lib directory**

```bash
mkdir -p src/dashboard/web/lib
```

**Step 2: Create layout utility**

Create `src/dashboard/web/lib/layout.ts`:

```typescript
import Dagre from '@dagrejs/dagre';
import type { Node, Edge } from '@xyflow/react';

export function getLayoutedElements(
  nodes: Node[],
  edges: Edge[],
  direction: 'TB' | 'LR' = 'TB'
): { nodes: Node[]; edges: Edge[] } {
  const g = new Dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: direction, nodesep: 80, ranksep: 100 });

  nodes.forEach((node) => {
    g.setNode(node.id, { width: 180, height: 100 });
  });

  edges.forEach((edge) => {
    g.setEdge(edge.source, edge.target);
  });

  Dagre.layout(g);

  return {
    nodes: nodes.map((node) => {
      const position = g.node(node.id);
      // Shift anchor from center to top-left
      const x = position.x - 90;
      const y = position.y - 50;
      return { ...node, position: { x, y } };
    }),
    edges,
  };
}
```

**Step 3: Commit**

```bash
git add src/dashboard/web/lib/layout.ts
git commit -m "feat(dashboard): add Dagre layout utility"
```

---

## Task 10: Create useWorkflowSummary Hook

**Files:**
- Create: `src/dashboard/web/hooks/useWorkflowSummary.ts`

**Step 1: Create hooks directory**

```bash
mkdir -p src/dashboard/web/hooks
```

**Step 2: Create the hook**

Create `src/dashboard/web/hooks/useWorkflowSummary.ts`:

```typescript
import { useState, useEffect, useCallback } from 'react';

export interface WorkflowSummary {
  workflowType: string;
  running: number;
  completed: number;
  failed: number;
  avgDurationMs: number | null;
}

export interface WorkflowEdge {
  source: string;
  target: string;
}

export interface SystemOverview {
  workflows: WorkflowSummary[];
  edges: WorkflowEdge[];
  timestamp: string;
}

export function useWorkflowSummary(pollInterval = 3000) {
  const [data, setData] = useState<SystemOverview | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    try {
      const response = await fetch('/api/workflows/summary');
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const json = await response.json();
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, pollInterval);
    return () => clearInterval(interval);
  }, [fetchData, pollInterval]);

  return { data, error, loading, refetch: fetchData };
}
```

**Step 3: Commit**

```bash
git add src/dashboard/web/hooks/useWorkflowSummary.ts
git commit -m "feat(dashboard): add useWorkflowSummary polling hook"
```

---

## Task 11: Create WorkflowGraph Component

**Files:**
- Create: `src/dashboard/web/components/WorkflowGraph.tsx`

**Step 1: Create the component**

Create `src/dashboard/web/components/WorkflowGraph.tsx`:

```tsx
import { useMemo, useEffect, useCallback } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import WorkflowNode from './WorkflowNode';
import { useWorkflowSummary } from '../hooks/useWorkflowSummary';
import { getLayoutedElements } from '../lib/layout';

const nodeTypes = { workflow: WorkflowNode };

export default function WorkflowGraph() {
  const { data, error, loading } = useWorkflowSummary(3000);
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  const updateLayout = useCallback(() => {
    if (!data) return;

    const newNodes: Node[] = data.workflows.map((wf) => ({
      id: wf.workflowType,
      type: 'workflow',
      position: { x: 0, y: 0 },
      data: {
        workflowType: wf.workflowType,
        running: wf.running,
        completed: wf.completed,
        failed: wf.failed,
      },
    }));

    const newEdges: Edge[] = data.edges
      .filter(
        (e) =>
          data.workflows.some((w) => w.workflowType === e.source) &&
          data.workflows.some((w) => w.workflowType === e.target)
      )
      .map((e) => ({
        id: `${e.source}-${e.target}`,
        source: e.source,
        target: e.target,
        animated: true,
      }));

    const layouted = getLayoutedElements(newNodes, newEdges, 'TB');
    setNodes(layouted.nodes);
    setEdges(layouted.edges);
  }, [data, setNodes, setEdges]);

  useEffect(() => {
    updateLayout();
  }, [updateLayout]);

  if (loading && !data) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
        Loading...
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'red' }}>
        Error: {error.message}
      </div>
    );
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodeTypes={nodeTypes}
      fitView
      fitViewOptions={{ padding: 0.2 }}
    >
      <Background />
      <Controls />
    </ReactFlow>
  );
}
```

**Step 2: Commit**

```bash
git add src/dashboard/web/components/WorkflowGraph.tsx
git commit -m "feat(dashboard): add WorkflowGraph component with React Flow"
```

---

## Task 12: Add npm Scripts

**Files:**
- Modify: `package.json`

**Step 1: Add dashboard scripts to package.json**

Add these scripts to the "scripts" section:

```json
"dashboard:api": "tsx src/dashboard/api/start.ts",
"dashboard:web": "vite --config src/dashboard/web/vite.config.ts",
"dashboard:dev": "concurrently \"npm run dashboard:api\" \"npm run dashboard:web\"",
"test:dashboard": "vitest run src/dashboard",
"test:e2e": "playwright test"
```

**Step 2: Create API start script**

Create `src/dashboard/api/start.ts`:

```typescript
import { createApp } from './server.js';
import { TemporalService } from './services/temporal.js';

const port = process.env.DASHBOARD_API_PORT || 3001;
const temporalService = new TemporalService();

const app = createApp(temporalService);

app.listen(port, () => {
  console.log(`Dashboard API running on http://localhost:${port}`);
});
```

**Step 3: Commit**

```bash
git add package.json src/dashboard/api/start.ts
git commit -m "feat(dashboard): add npm scripts for dashboard"
```

---

## Task 13: Add Real Temporal Client Connection

**Files:**
- Modify: `src/dashboard/api/services/temporal.ts`

**Step 1: Update TemporalService to connect to real Temporal**

Replace `src/dashboard/api/services/temporal.ts`:

```typescript
import { Connection, Client } from '@temporalio/client';
import type { WorkflowSummary, WorkflowEdge } from '../types.js';

interface MockExecution {
  workflowType: string;
  status: { name: string };
  startTime?: Date;
  closeTime?: Date;
}

export class TemporalService {
  private client: Client | null = null;
  private mockExecutions: MockExecution[] | null = null;

  setMockExecutions(executions: MockExecution[]): void {
    this.mockExecutions = executions;
  }

  private async getClient(): Promise<Client> {
    if (this.client) return this.client;

    const connection = await Connection.connect({
      address: process.env.TEMPORAL_ADDRESS || 'localhost:7233',
    });

    this.client = new Client({
      connection,
      namespace: process.env.TEMPORAL_NAMESPACE || 'default',
    });

    return this.client;
  }

  async getWorkflowSummaries(): Promise<WorkflowSummary[]> {
    // Use mock data if set (for testing)
    if (this.mockExecutions) {
      return this.aggregateExecutions(this.mockExecutions);
    }

    try {
      const client = await this.getClient();
      const executions: MockExecution[] = [];

      // Query running workflows
      for await (const workflow of client.workflow.list({
        query: 'ExecutionStatus="Running"',
      })) {
        executions.push({
          workflowType: workflow.workflowType || 'unknown',
          status: { name: 'RUNNING' },
          startTime: workflow.startTime,
        });
      }

      // Query completed in last hour
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      for await (const workflow of client.workflow.list({
        query: `ExecutionStatus="Completed" AND CloseTime > "${oneHourAgo}"`,
      })) {
        executions.push({
          workflowType: workflow.workflowType || 'unknown',
          status: { name: 'COMPLETED' },
          closeTime: workflow.closeTime,
        });
      }

      // Query failed in last hour
      for await (const workflow of client.workflow.list({
        query: `ExecutionStatus="Failed" AND CloseTime > "${oneHourAgo}"`,
      })) {
        executions.push({
          workflowType: workflow.workflowType || 'unknown',
          status: { name: 'FAILED' },
          closeTime: workflow.closeTime,
        });
      }

      return this.aggregateExecutions(executions);
    } catch (error) {
      console.error('Error fetching from Temporal:', error);
      // Return empty array if Temporal is not available
      return [];
    }
  }

  private aggregateExecutions(executions: MockExecution[]): WorkflowSummary[] {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const summaryMap = new Map<string, WorkflowSummary>();

    for (const exec of executions) {
      if (!summaryMap.has(exec.workflowType)) {
        summaryMap.set(exec.workflowType, {
          workflowType: exec.workflowType,
          running: 0,
          completed: 0,
          failed: 0,
          avgDurationMs: null,
        });
      }

      const summary = summaryMap.get(exec.workflowType)!;

      if (exec.status.name === 'RUNNING') {
        summary.running++;
      } else if (exec.status.name === 'COMPLETED' && exec.closeTime && exec.closeTime >= oneHourAgo) {
        summary.completed++;
      } else if (exec.status.name === 'FAILED' && exec.closeTime && exec.closeTime >= oneHourAgo) {
        summary.failed++;
      }
    }

    return Array.from(summaryMap.values());
  }

  getWorkflowEdges(): WorkflowEdge[] {
    return [
      { source: 'scrapeChannels', target: 'scrapeChannel' },
      { source: 'scrapeChannel', target: 'extractVideo' },
      { source: 'extractVideo', target: 'trackPrices' },
      { source: 'trackPrices', target: 'scoreAccuracy' },
      { source: 'scoreAccuracy', target: 'buildFeatures' },
      { source: 'backfillAll', target: 'backfill' },
    ];
  }
}
```

**Step 2: Verify tests still pass**

Run:
```bash
npm test -- src/dashboard/api/__tests__/temporal.test.ts
```

Expected: PASS

**Step 3: Commit**

```bash
git add src/dashboard/api/services/temporal.ts
git commit -m "feat(dashboard): add real Temporal client connection"
```

---

## Task 14: Create Playwright Config

**Files:**
- Create: `playwright.config.ts`

**Step 1: Create Playwright config**

Create `playwright.config.ts`:

```typescript
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './src/dashboard/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'npm run dashboard:api',
      url: 'http://localhost:3001/api/workflows/summary',
      reuseExistingServer: !process.env.CI,
      timeout: 30000,
    },
    {
      command: 'npm run dashboard:web',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 30000,
    },
  ],
});
```

**Step 2: Commit**

```bash
git add playwright.config.ts
git commit -m "chore: add Playwright config for E2E tests"
```

---

## Task 15: Write E2E Test - Dashboard Loads

**Files:**
- Create: `src/dashboard/e2e/dashboard.spec.ts`

**Step 1: Create E2E test directory**

```bash
mkdir -p src/dashboard/e2e
```

**Step 2: Write E2E test**

Create `src/dashboard/e2e/dashboard.spec.ts`:

```typescript
import { test, expect } from '@playwright/test';

test.describe('Workflow Dashboard', () => {
  test('loads and displays workflow graph', async ({ page }) => {
    await page.goto('/');

    // Wait for React Flow to render
    await expect(page.locator('.react-flow')).toBeVisible();

    // Should have controls
    await expect(page.locator('.react-flow__controls')).toBeVisible();
  });

  test('shows loading state initially', async ({ page }) => {
    // Intercept API to delay response
    await page.route('/api/workflows/summary', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          workflows: [],
          edges: [],
          timestamp: new Date().toISOString(),
        }),
      });
    });

    await page.goto('/');
    await expect(page.getByText('Loading...')).toBeVisible();
  });

  test('displays workflow nodes from API', async ({ page }) => {
    // Mock API response
    await page.route('/api/workflows/summary', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          workflows: [
            { workflowType: 'scrapeChannels', running: 1, completed: 5, failed: 0, avgDurationMs: null },
            { workflowType: 'extractVideo', running: 3, completed: 20, failed: 2, avgDurationMs: null },
          ],
          edges: [
            { source: 'scrapeChannels', target: 'extractVideo' },
          ],
          timestamp: new Date().toISOString(),
        }),
      });
    });

    await page.goto('/');

    // Wait for nodes to appear
    await expect(page.locator('[data-testid="workflow-node-scrapeChannels"]')).toBeVisible();
    await expect(page.locator('[data-testid="workflow-node-extractVideo"]')).toBeVisible();

    // Check running counts
    await expect(page.locator('[data-testid="workflow-node-scrapeChannels"]')).toContainText('1 running');
    await expect(page.locator('[data-testid="workflow-node-extractVideo"]')).toContainText('3 running');
  });

  test('shows error state on API failure', async ({ page }) => {
    await page.route('/api/workflows/summary', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Server error' }),
      });
    });

    await page.goto('/');

    await expect(page.getByText(/Error:/)).toBeVisible();
  });

  test('updates nodes when API returns new data', async ({ page }) => {
    let callCount = 0;

    await page.route('/api/workflows/summary', async (route) => {
      callCount++;
      const running = callCount === 1 ? 1 : 5;

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          workflows: [
            { workflowType: 'extractVideo', running, completed: 10, failed: 0, avgDurationMs: null },
          ],
          edges: [],
          timestamp: new Date().toISOString(),
        }),
      });
    });

    await page.goto('/');

    // First load shows 1 running
    await expect(page.locator('[data-testid="workflow-node-extractVideo"]')).toContainText('1 running');

    // Wait for poll (3 seconds) and check update
    await page.waitForTimeout(4000);
    await expect(page.locator('[data-testid="workflow-node-extractVideo"]')).toContainText('5 running');
  });
});
```

**Step 3: Run E2E test to verify it works**

Run:
```bash
npx playwright test
```

Note: This may fail initially if the app isn't fully wired up. Debug as needed.

**Step 4: Commit**

```bash
git add src/dashboard/e2e/dashboard.spec.ts
git commit -m "test: add E2E tests for workflow dashboard"
```

---

## Task 16: Update vitest.config.ts for Dashboard Tests

**Files:**
- Modify: `vitest.config.ts`

**Step 1: Update vitest config to include dashboard tests**

Replace `vitest.config.ts`:

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts', 'src/dashboard/api/__tests__/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});
```

**Step 2: Run all tests**

Run:
```bash
npm run build && npm test
```

Expected: All tests pass

**Step 3: Commit**

```bash
git add vitest.config.ts
git commit -m "chore: include dashboard API tests in vitest config"
```

---

## Task 17: Final Integration Test

**Step 1: Build the project**

Run:
```bash
npm run build
```

Expected: No errors

**Step 2: Run all tests**

Run:
```bash
npm test
```

Expected: All tests pass

**Step 3: Run E2E tests**

Run:
```bash
npm run test:e2e
```

Expected: All E2E tests pass

**Step 4: Manual verification**

Run:
```bash
npm run dashboard:dev
```

Open http://localhost:5173 in browser. Verify:
- Graph renders with nodes
- Nodes show running/completed/failed counts
- Graph auto-updates every 3 seconds

**Step 5: Final commit**

```bash
git add -A
git commit -m "feat(dashboard): complete workflow visualization dashboard"
```

---

## Summary

**Files created:**
- `src/dashboard/api/types.ts` - TypeScript interfaces
- `src/dashboard/api/services/temporal.ts` - Temporal client wrapper
- `src/dashboard/api/routes/workflows.ts` - Express route
- `src/dashboard/api/server.ts` - Express app factory
- `src/dashboard/api/start.ts` - Server entry point
- `src/dashboard/api/__tests__/temporal.test.ts` - Service integration tests
- `src/dashboard/api/__tests__/routes.test.ts` - API integration tests
- `src/dashboard/web/vite.config.ts` - Vite configuration
- `src/dashboard/web/index.html` - HTML template
- `src/dashboard/web/main.tsx` - React entry point
- `src/dashboard/web/App.tsx` - Root component
- `src/dashboard/web/App.css` - Styles
- `src/dashboard/web/components/WorkflowNode.tsx` - Node component
- `src/dashboard/web/components/WorkflowGraph.tsx` - Graph component
- `src/dashboard/web/hooks/useWorkflowSummary.ts` - Polling hook
- `src/dashboard/web/lib/layout.ts` - Dagre layout utility
- `src/dashboard/e2e/dashboard.spec.ts` - Playwright E2E tests
- `playwright.config.ts` - Playwright configuration

**Files modified:**
- `package.json` - Added dependencies and scripts
- `vitest.config.ts` - Include dashboard tests
