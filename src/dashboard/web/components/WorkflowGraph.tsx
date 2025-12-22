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
