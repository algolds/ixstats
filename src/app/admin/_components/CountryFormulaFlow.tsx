"use client";

import React from "react";
import {
  ReactFlow,
  Background,
  Controls,
  Panel,
  Handle,
  Position,
  type NodeProps,
  type Node,
  type Edge,
  type OnNodesChange,
  type OnEdgesChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";

/** Each node's colour; `diminishingReturns` etc. are the ids in country-inspector-nodes. */
const NODE_TONES: Record<string, string> = {
  baseline: "border-blue/40 hover:border-blue bg-blue/3",
  settings: "border-yellow/40 hover:border-yellow bg-yellow/3",
  storyteller: "border-indigo/40 hover:border-indigo bg-indigo/3",
  popGrowth: "border-teal/40 hover:border-teal bg-teal/3",
  gdpGrowth: "border-purple/40 hover:border-purple bg-purple/3",
  diminishingReturns: "border-yellow/40 hover:border-yellow bg-yellow/3",
  tierCap: "border-pink/40 hover:border-pink bg-pink/3",
  progression: "border-orange/40 hover:border-orange bg-orange/3",
  directModifiers: "border-red/40 hover:border-red bg-red/3",
  output: "border-green/40 hover:border-green bg-green/3",
  vitality: "border-green/40 hover:border-green bg-green/3",
  wellbeing: "border-teal/40 hover:border-teal bg-teal/3",
  efficiency: "border-purple/40 hover:border-purple bg-purple/3",
  diplomatic: "border-indigo/40 hover:border-indigo bg-indigo/3",
};

const HANDLE_SIDES: Record<string, Position> = {
  left: Position.Left,
  right: Position.Right,
  top: Position.Top,
  bottom: Position.Bottom,
};

/** One node's connection points on the given sides. */
const handles = (type: "source" | "target", sides: string[]) =>
  sides.map((side) => (
    <Handle
      key={side}
      type={type}
      id={side}
      position={HANDLE_SIDES[side] ?? Position.Left}
      className="border-background !bg-tint !h-2.5 !w-2.5 border"
    />
  ));

// Custom React Flow node
function CalcNode({ data, selected }: NodeProps) {
  const category = (data.category as string) || "baseline";
  const inputs = (data.inputs as string[]) || [];
  const outputs = (data.outputs as string[]) || [];

  return (
    <div
      className={cn(
        "rounded-row duration-fast relative min-w-[210px] border p-4 text-left transition-[color,background-color,border-color,box-shadow,opacity,scale,translate]",
        NODE_TONES[category] ?? "border-separator bg-surface",
        selected && "border-tint ring-tint/30 scale-105 ring-1"
      )}
    >
      {handles("target", inputs)}

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-label-secondary text-caption">{data.title as string}</span>
          {selected && (
            <Badge
              className="bg-tint-fill text-tint h-3.5 border-0 px-1 select-none"
              variant="secondary"
            >
              Selected
            </Badge>
          )}
        </div>
        <div className="text-label text-headline truncate">{data.mainValue as string}</div>
        <div className="text-label-secondary text-footnote truncate">{data.subValue as string}</div>
      </div>

      {handles("source", outputs)}
    </div>
  );
}

const nodeTypes = {
  calcNode: CalcNode,
};

interface CountryFormulaFlowProps {
  nodes: Node[];
  edges: Edge[];
  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onNodeClick: (event: React.MouseEvent, node: Node) => void;
}

function CountryFormulaFlow({
  nodes,
  edges,
  onNodesChange,
  onEdgesChange,
  onNodeClick,
}: CountryFormulaFlowProps) {
  return (
    <div className="border-separator bg-surface rounded-row relative h-[480px] w-full overflow-hidden border">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={nodeTypes}
        onNodeClick={onNodeClick}
        fitView
        fitViewOptions={{ padding: 0.15 }}
        nodesDraggable={true}
        nodesConnectable={false}
        zoomOnDoubleClick={false}
        selectNodesOnDrag={false}
        minZoom={0.5}
        maxZoom={1.5}
      >
        <Background color="var(--color-separator-opaque)" gap={16} size={1} />
        <Controls
          showInteractive={false}
          className="bg-surface-elevated border-separator text-label border"
        />
        <Panel
          position="top-left"
          className="bg-background border-separator text-label-secondary rounded-control text-footnote border px-3 py-2 select-none"
        >
          <span className="text-indigo mr-1 font-semibold">Formula map:</span>
          Click nodes to inspect formulas and values in the details panel below.
        </Panel>
      </ReactFlow>
    </div>
  );
}
export default CountryFormulaFlow;
