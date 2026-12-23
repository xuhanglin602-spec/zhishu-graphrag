import React, { useMemo, useState } from 'react';
import type { GraphEdge, GraphNode } from '../types';

interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  highlightNodes?: string[];
  highlightEdges?: GraphEdge[];
  height?: number;
  onSelectNode?: (node: GraphNode) => void;
}

const COMMUNITY_PALETTE = [
  { fill: '#EFF6FF', stroke: '#2563EB', text: '#1E3A8A', badge: '#DBEAFE' },
  { fill: '#ECFEFF', stroke: '#0891B2', text: '#164E63', badge: '#CFFAFE' },
  { fill: '#FFF7ED', stroke: '#C2612E', text: '#7C2D12', badge: '#FFEDD5' },
  { fill: '#F0FDF4', stroke: '#059669', text: '#064E3B', badge: '#DCFCE7' },
  { fill: '#F8FAFC', stroke: '#475569', text: '#0F172A', badge: '#E2E8F0' },
];

export const GraphCanvas: React.FC<GraphCanvasProps> = ({
  nodes,
  edges,
  highlightNodes = [],
  highlightEdges = [],
  height = 380,
  onSelectNode,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [activeCommunity, setActiveCommunity] = useState<string | null>(null);

  const width = 760;

  const { positions, communityColors } = useMemo(() => {
    const comms = Array.from(new Set(nodes.map((n) => n.community || '默认社区')));
    const commColorMap: Record<string, (typeof COMMUNITY_PALETTE)[number]> = {};
    comms.forEach((c, idx) => {
      commColorMap[c] = COMMUNITY_PALETTE[idx % COMMUNITY_PALETTE.length];
    });

    const pos: Record<string, { x: number; y: number }> = {};
    const grouped: Record<string, GraphNode[]> = {};
    nodes.forEach((n) => {
      const key = n.community || '默认社区';
      grouped[key] = grouped[key] || [];
      grouped[key].push(n);
    });

    const commCount = Math.max(1, comms.length);
    const cx = width / 2;
    const cy = height / 2;

    if (nodes.length <= 8) {
      const rx = width * 0.36;
      const ry = height * 0.34;
      nodes.forEach((n, i) => {
        const angle = (2 * Math.PI * i) / Math.max(1, nodes.length) - Math.PI / 2;
        pos[n.id] = {
          x: cx + rx * Math.cos(angle),
          y: cy + ry * Math.sin(angle),
        };
      });
    } else {
      comms.forEach((comm, cIdx) => {
        const group = grouped[comm] || [];
        const clusterAngle = (2 * Math.PI * cIdx) / commCount - Math.PI / 4;
        const clusterRx = width * 0.25;
        const clusterRy = height * 0.23;
        const gx = commCount === 1 ? cx : cx + clusterRx * Math.cos(clusterAngle);
        const gy = commCount === 1 ? cy : cy + clusterRy * Math.sin(clusterAngle);
        const localR = Math.min(115, 58 + group.length * 10);

        group.forEach((n, i) => {
          const a = (2 * Math.PI * i) / Math.max(1, group.length) + cIdx * 0.5;
          pos[n.id] = {
            x: Math.max(70, Math.min(width - 70, gx + localR * Math.cos(a))),
            y: Math.max(46, Math.min(height - 46, gy + localR * 0.72 * Math.sin(a))),
          };
        });
      });
    }

    return { positions: pos, communityColors: commColorMap };
  }, [nodes, height]);

  const highlightNodeSet = useMemo(() => new Set(highlightNodes), [highlightNodes]);
  const highlightEdgeSet = useMemo(
    () => new Set(highlightEdges.map((e) => `${e.source}->${e.target}`)),
    [highlightEdges]
  );

  const activeNode = useMemo(
    () => nodes.find((n) => n.id === (selectedId || hoveredId)) || null,
    [nodes, selectedId, hoveredId]
  );

  if (nodes.length === 0) {
    return (
      <div className="flex items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 py-16 text-sm text-slate-500">
        当前查询暂无匹配的图谱节点
      </div>
    );
  }

  const hasHighlight = highlightNodeSet.size > 0 || activeCommunity !== null;

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {Object.entries(communityColors).map(([comm, pal]) => {
            const isActive = activeCommunity === comm;
            return (
              <button
                key={comm}
                type="button"
                title="点击筛选此社区（再次点击取消）"
                onClick={() => setActiveCommunity(isActive ? null : comm)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium transition ${
                  isActive
                    ? 'ring-2 ring-blue-500 ring-offset-1'
                    : activeCommunity !== null
                    ? 'opacity-45 hover:opacity-80'
                    : 'hover:opacity-90'
                }`}
                style={{ backgroundColor: pal.badge, color: pal.text }}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: pal.stroke }} />
                {comm}
              </button>
            );
          })}
        </div>
        <span className="tabular-nums text-slate-500">
          {nodes.length} 实体 · {edges.length} 关系
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block w-full select-none bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] [background-size:18px_18px]"
        style={{ height }}
      >
        <defs>
          <marker
            id="arrow-default"
            viewBox="0 0 10 10"
            refX="22"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#94a3b8" />
          </marker>
          <marker
            id="arrow-active"
            viewBox="0 0 10 10"
            refX="22"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#2563eb" />
          </marker>
        </defs>

        {/* Edges */}
        {edges.map((e, idx) => {
          const p1 = positions[e.source];
          const p2 = positions[e.target];
          if (!p1 || !p2) return null;
          const srcNode = nodes.find((n) => n.id === e.source);
          const tgtNode = nodes.find((n) => n.id === e.target);
          const inActiveComm =
            activeCommunity === null ||
            (srcNode?.community === activeCommunity && tgtNode?.community === activeCommunity);
          const isHighlighted =
            highlightEdgeSet.has(`${e.source}->${e.target}`) ||
            highlightEdgeSet.has(`${e.target}->${e.source}`) ||
            selectedId === e.source ||
            selectedId === e.target ||
            (activeCommunity !== null && inActiveComm);
          const dimmed = hasHighlight && !isHighlighted && !selectedId;
          const mx = (p1.x + p2.x) / 2;
          const my = (p1.y + p2.y) / 2;

          return (
            <g key={`${e.source}-${e.target}-${idx}`} opacity={dimmed ? 0.22 : 1}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={isHighlighted ? '#2563EB' : '#CBD5E1'}
                strokeWidth={isHighlighted ? 2.2 : 1.3}
                markerEnd={isHighlighted ? 'url(#arrow-active)' : 'url(#arrow-default)'}
              />
              {(isHighlighted || nodes.length <= 10) && (
                <g transform={`translate(${mx}, ${my})`}>
                  <rect
                    x={-Math.min(54, e.relation.length * 6 + 8)}
                    y={-9}
                    width={Math.min(108, e.relation.length * 12 + 16)}
                    height={18}
                    rx={9}
                    fill={isHighlighted ? '#EFF6FF' : '#FFFFFF'}
                    stroke={isHighlighted ? '#93C5FD' : '#E2E8F0'}
                    strokeWidth={0.8}
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={9.5}
                    fill={isHighlighted ? '#1D4ED8' : '#475569'}
                    fontWeight={isHighlighted ? 600 : 500}
                  >
                    {e.relation.length > 9 ? e.relation.slice(0, 9) + '…' : e.relation}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Nodes */}
        {nodes.map((node) => {
          const p = positions[node.id];
          if (!p) return null;
          const pal = communityColors[node.community || '默认社区'] || COMMUNITY_PALETTE[0];
          const isSelected = selectedId === node.id;
          const inActiveComm = activeCommunity === null || (node.community || '默认社区') === activeCommunity;
          const isHighlighted =
            highlightNodeSet.has(node.id) ||
            node.is_seed ||
            (activeCommunity !== null && inActiveComm);
          const dimmed = hasHighlight && !isHighlighted && !isSelected;
          const labelWidth = Math.max(66, Math.min(126, node.id.length * 11 + 20));

          return (
            <g
              key={node.id}
              transform={`translate(${p.x}, ${p.y})`}
              className="cursor-pointer transition-opacity duration-150"
              opacity={dimmed ? 0.3 : 1}
              onClick={() => {
                setSelectedId(node.id === selectedId ? null : node.id);
                onSelectNode?.(node);
              }}
              onMouseEnter={() => setHoveredId(node.id)}
              onMouseLeave={() => setHoveredId(null)}
            >
              {(isSelected || isHighlighted) && (
                <rect
                  x={-labelWidth / 2 - 4}
                  y={-20}
                  width={labelWidth + 8}
                  height={40}
                  rx={12}
                  fill="none"
                  stroke="#2563EB"
                  strokeWidth={1.8}
                  strokeDasharray={isSelected ? undefined : '4 2'}
                  opacity={0.75}
                />
              )}
              <rect
                x={-labelWidth / 2}
                y={-16}
                width={labelWidth}
                height={32}
                rx={9}
                fill={isSelected ? '#1D4ED8' : pal.fill}
                stroke={isSelected ? '#1E40AF' : pal.stroke}
                strokeWidth={isSelected ? 2 : 1.4}
              />
              <text
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={11}
                fontWeight={600}
                fill={isSelected ? '#FFFFFF' : pal.text}
              >
                {node.id.length > 10 ? node.id.slice(0, 10) + '…' : node.id}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Bottom Selected/Hovered Node Inspector */}
      {activeNode && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-blue-50/50 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="rounded bg-blue-600 px-2 py-0.5 font-semibold text-white">
              {activeNode.id}
            </span>
            <span className="rounded bg-white px-2 py-0.5 font-medium text-slate-600 ring-1 ring-slate-200">
              {activeNode.type}
            </span>
            <span className="text-slate-700">{activeNode.summary}</span>
          </div>
          <span className="text-slate-500">社区：{activeNode.community}</span>
        </div>
      )}
    </div>
  );
};
