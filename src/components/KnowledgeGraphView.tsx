import { useEffect, useMemo, useRef, useState } from 'react';
import { GitFork, RefreshCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import type {
  GeminiModelMode,
  KnowledgeGraphData,
  KnowledgeGraphNode,
  ResearchProject,
} from '../types/apotheca.ts';
import { isClientAbortError, readApiJson } from '../utils/apiClient.ts';

interface KnowledgeGraphViewProps {
  project: ResearchProject | null;
  authToken: string | null;
  modelMode: GeminiModelMode;
  onGraphUpdated: (graph: KnowledgeGraphData) => void;
}

const CATEGORY_COLORS: Record<KnowledgeGraphNode['category'], string> = {
  drug: '#1d4ed8',
  disease: '#be123c',
  target: '#047857',
  enzyme: '#d97706',
  receptor: '#0891b2',
  pathway: '#4f46e5',
  adr: '#dc2626',
  trial: '#475569',
};

const CATEGORY_LABELS: Record<KnowledgeGraphNode['category'], string> = {
  drug: 'Drug / Compound',
  disease: 'Disease / Condition',
  target: 'Molecular Target',
  enzyme: 'Metabolic Enzyme',
  receptor: 'Receptor',
  pathway: 'Pathway',
  adr: 'Adverse Reaction',
  trial: 'Clinical Trial',
};

export function KnowledgeGraphView({
  project,
  authToken,
  modelMode,
  onGraphUpdated,
}: KnowledgeGraphViewProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hiddenCategories, setHiddenCategories] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const graph = project?.data.knowledgeGraph ?? null;

  const handleRebuildGraph = async () => {
    if (!project) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/knowledge-graph/build', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ projectId: project.id, modelMode }),
      });
      const json = await readApiJson<{ knowledgeGraph: KnowledgeGraphData }>(
        res,
        'Knowledge graph extraction failed'
      );
      onGraphUpdated(json.knowledgeGraph);
      setSelectedNodeId(null);
    } catch (err) {
      if (!isClientAbortError(err)) {
        setError(err instanceof Error ? err.message : 'Failed to build graph');
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  };

  const visibleNodes = useMemo(() => {
    if (!graph) return [];
    return graph.nodes.filter((n) => !hiddenCategories.has(n.category));
  }, [graph, hiddenCategories]);

  const positionedNodes = useMemo(() => {
    const cx = 420;
    const cy = 240;
    const drugNodes = visibleNodes.filter((n) => n.category === 'drug');
    const otherNodes = visibleNodes.filter((n) => n.category !== 'drug');

    const map = new Map<string, KnowledgeGraphNode & { x: number; y: number }>();

    drugNodes.forEach((n, idx) => {
      const offsetX = drugNodes.length === 1 ? 0 : (idx - (drugNodes.length - 1) / 2) * 140;
      map.set(n.id, { ...n, x: cx + offsetX, y: cy });
    });

    otherNodes.forEach((n, idx) => {
      const angle = (idx / Math.max(1, otherNodes.length)) * Math.PI * 2 - Math.PI / 2;
      const rx = idx % 2 === 0 ? 310 : 215;
      const ry = idx % 2 === 0 ? 185 : 135;
      map.set(n.id, {
        ...n,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      });
    });

    return map;
  }, [visibleNodes]);

  const visibleEdges = useMemo(() => {
    if (!graph) return [];
    return graph.edges.filter(
      (e) => positionedNodes.has(e.source) && positionedNodes.has(e.target)
    );
  }, [graph, positionedNodes]);

  const selectedNode = selectedNodeId ? positionedNodes.get(selectedNodeId) ?? null : null;
  const connectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return visibleEdges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id
    );
  }, [selectedNode, visibleEdges]);

  const toggleCategory = (cat: string) => {
    setHiddenCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  if (!project) {
    return (
      <div className="rounded-2xl border border-[#DCE3ED] bg-white p-10 text-center dark:border-[#233552] dark:bg-[#15233A]">
        <GitFork className="mx-auto h-9 w-9 text-[#6C7D96] dark:text-[#AAB5C4]" />
        <h3 className="mt-3 font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
          Drug Knowledge Graph
        </h3>
        <p className="mx-auto mt-1.5 max-w-xl text-sm text-[#4B5B73] dark:text-[#AAB5C4]">
          Select or execute a research project first to explore interactive links across medications, targets, CYP450 enzymes, receptors, pathways, adverse events, and clinical trials.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
        <div>
          <h2 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
            Interactive Drug Knowledge Graph · {project.medication}
          </h2>
          <p className="text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
            Click any node to inspect targets, metabolic enzymes, ADRs, and supporting database citations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
            aria-label="Zoom out graph"
            className="rounded-xl border border-[#DCE3ED] p-2 text-[#4B5B73] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="font-mono text-xs tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
            aria-label="Zoom in graph"
            className="rounded-xl border border-[#DCE3ED] p-2 text-[#4B5B73] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRebuildGraph}
            disabled={loading}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{graph ? 'Rebuild Graph' : 'Generate Knowledge Graph'}</span>
          </button>
          {loading && (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
            >
              <X className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
          {error}
        </div>
      )}

      {!graph ? (
        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-8 text-center dark:border-[#233552] dark:bg-[#15233A]">
          <p className="text-sm text-[#4B5B73] dark:text-[#AAB5C4]">
            No Knowledge Graph cached for this older project snapshot yet. Click &ldquo;Generate Knowledge Graph&rdquo; above to map entities and evidence edges.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Interactive SVG Network Viewport */}
          <div className="rounded-2xl border border-[#DCE3ED] bg-white p-4 lg:col-span-8 dark:border-[#233552] dark:bg-[#15233A]">
            {/* Category Filter Legend */}
            <div className="mb-3 flex flex-wrap gap-2 border-b border-[#EEF2F7] pb-3 text-[11px] dark:border-[#233552]">
              {(Object.keys(CATEGORY_LABELS) as KnowledgeGraphNode['category'][]).map((cat) => {
                const active = !hiddenCategories.has(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleCategory(cat)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-opacity ${
                      active
                        ? 'border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]'
                        : 'border-[#DCE3ED] opacity-40 dark:border-[#233552]'
                    }`}
                  >
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-xs"
                      style={{ backgroundColor: CATEGORY_COLORS[cat] }}
                    />
                    <span>{CATEGORY_LABELS[cat]}</span>
                  </button>
                );
              })}
            </div>

            <div className="overflow-auto rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#0D1625]">
              <svg
                viewBox="0 0 840 480"
                className="h-[440px] w-full cursor-crosshair select-none"
                style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              >
                <defs>
                  <marker
                    id="kg-arrow"
                    viewBox="0 0 10 10"
                    refX="22"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8" />
                  </marker>
                </defs>

                {/* Edges */}
                {visibleEdges.map((edge, idx) => {
                  const src = positionedNodes.get(edge.source);
                  const tgt = positionedNodes.get(edge.target);
                  if (!src || !tgt) return null;
                  const isHighlighted =
                    selectedNodeId === edge.source || selectedNodeId === edge.target;
                  const mx = (src.x + tgt.x) / 2;
                  const my = (src.y + tgt.y) / 2;
                  return (
                    <g key={`${edge.source}-${edge.target}-${idx}`}>
                      <line
                        x1={src.x}
                        y1={src.y}
                        x2={tgt.x}
                        y2={tgt.y}
                        stroke={isHighlighted ? '#247BFA' : '#cbd5e1'}
                        strokeWidth={isHighlighted ? 2 : 1.1}
                        markerEnd="url(#kg-arrow)"
                      />
                      {isHighlighted && (
                        <text
                          x={mx}
                          y={my - 4}
                          textAnchor="middle"
                          fontSize="9"
                          fill="#247BFA"
                          fontFamily="IBM Plex Mono, monospace"
                        >
                          {edge.relation}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Nodes */}
                {Array.from(positionedNodes.values()).map((node) => {
                  const isSelected = selectedNodeId === node.id;
                  const color = CATEGORY_COLORS[node.category];
                  return (
                    <g
                      key={node.id}
                      onClick={() => setSelectedNodeId(node.id)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={node.x}
                        cy={node.y}
                        r={node.category === 'drug' ? 24 : 16}
                        fill={color}
                        stroke={isSelected ? '#101B2D' : '#ffffff'}
                        strokeWidth={isSelected ? 3 : 2}
                      />
                      <text
                        x={node.x}
                        y={node.y + (node.category === 'drug' ? 37 : 29)}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight={isSelected ? '700' : '600'}
                        fill="currentColor"
                        className="fill-[#101B2D] dark:fill-[#F5F7FA]"
                      >
                        {node.label.length > 26 ? `${node.label.slice(0, 24)}…` : node.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Inspector Panel */}
          <div className="rounded-2xl border border-[#DCE3ED] bg-white p-4 lg:col-span-4 dark:border-[#233552] dark:bg-[#15233A]">
            <h3 className="border-b border-[#EEF2F7] pb-2 text-xs font-semibold uppercase tracking-wide text-[#6C7D96] dark:border-[#233552] dark:text-[#AAB5C4]">
              Entity & Relationship Inspector
            </h3>

            {!selectedNode ? (
              <div className="mt-4 space-y-3 text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                <p>
                  Select a node in the graph to examine its pharmacological role and linked citations.
                </p>
                <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
                  <div>Nodes mapped: {graph.nodes.length}</div>
                  <div>Grounded edges: {graph.edges.length}</div>
                  <div>Updated: {new Date(graph.generatedAt).toLocaleString()}</div>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-4 text-xs">
                <div>
                  <div
                    className="font-mono text-[10px] font-semibold uppercase"
                    style={{ color: CATEGORY_COLORS[selectedNode.category] }}
                  >
                    {CATEGORY_LABELS[selectedNode.category]}
                  </div>
                  <div className="mt-0.5 font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                    {selectedNode.label}
                  </div>
                  <p className="mt-1.5 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {selectedNode.detail}
                  </p>
                </div>

                <div className="border-t border-[#EEF2F7] pt-3 dark:border-[#233552]">
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Connected Relationships ({connectedEdges.length})
                  </div>
                  <div className="mt-2 space-y-2">
                    {connectedEdges.map((edge, idx) => {
                      const otherId =
                        edge.source === selectedNode.id ? edge.target : edge.source;
                      const otherNode = positionedNodes.get(otherId);
                      return (
                        <div
                          key={idx}
                          className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2.5 dark:border-[#233552] dark:bg-[#0D1625]"
                        >
                          <div className="font-mono text-[11px] font-semibold text-[#247BFA] dark:text-[#60A5FA]">
                            {edge.source === selectedNode.id
                              ? `→ ${edge.relation} → ${otherNode?.label || otherId}`
                              : `← ${edge.relation} ← ${otherNode?.label || otherId}`}
                          </div>
                          <div className="mt-1 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                            Basis: {edge.evidenceBasis}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
