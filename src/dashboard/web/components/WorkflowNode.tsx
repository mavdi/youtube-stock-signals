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
