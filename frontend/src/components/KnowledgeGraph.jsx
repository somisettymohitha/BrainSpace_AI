import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Network, RefreshCw, Sparkles } from 'lucide-react'
import { authFetch } from '../lib/auth'

const PALETTE = [
  '#818cf8',
  '#34d399',
  '#f472b6',
  '#fbbf24',
  '#38bdf8',
  '#a78bfa',
  '#fb7185',
  '#2dd4bf',
]

const W = 820
const H = 480

function computeLayout(nodes, edges) {
  if (!nodes.length) return {}

  const cx = W / 2
  const cy = H / 2
  const radius = Math.min(W, H) * 0.34
  const positions = {}

  nodes.forEach((node, index) => {
    const angle = (2 * Math.PI * index) / nodes.length - Math.PI / 2
    positions[node.id] = {
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
    }
  })

  if (nodes.length === 1) {
    positions[nodes[0].id] = { x: cx, y: cy }
    return positions
  }

  for (let step = 0; step < 120; step += 1) {
    const displacement = {}
    nodes.forEach((node) => {
      displacement[node.id] = { x: 0, y: 0 }
    })

    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i].id
        const b = nodes[j].id
        const dx = positions[a].x - positions[b].x
        const dy = positions[a].y - positions[b].y
        const distance = Math.max(18, Math.hypot(dx, dy))
        const force = 4200 / (distance * distance)
        const fx = (dx / distance) * force
        const fy = (dy / distance) * force
        displacement[a].x += fx
        displacement[a].y += fy
        displacement[b].x -= fx
        displacement[b].y -= fy
      }
    }

    edges.forEach((edge) => {
      if (!positions[edge.source] || !positions[edge.target]) return
      const dx = positions[edge.target].x - positions[edge.source].x
      const dy = positions[edge.target].y - positions[edge.source].y
      const distance = Math.max(1, Math.hypot(dx, dy))
      const ideal = 165 - edge.weight * 60
      const force = (distance - ideal) * 0.04
      const fx = (dx / distance) * force
      const fy = (dy / distance) * force
      displacement[edge.source].x += fx
      displacement[edge.source].y += fy
      displacement[edge.target].x -= fx
      displacement[edge.target].y -= fy
    })

    nodes.forEach((node) => {
      const position = positions[node.id]
      displacement[node.id].x += (cx - position.x) * 0.015
      displacement[node.id].y += (cy - position.y) * 0.015
      position.x = Math.max(
        66,
        Math.min(
          W - 66,
          position.x + Math.max(-18, Math.min(18, displacement[node.id].x))
        )
      )
      position.y = Math.max(
        46,
        Math.min(
          H - 46,
          position.y + Math.max(-18, Math.min(18, displacement[node.id].y))
        )
      )
    })
  }

  return positions
}

async function readResponseData(response) {
  const text = await response.text()
  if (!text) return {}
  try {
    const data = JSON.parse(text)
    return data && typeof data === 'object' ? data : { detail: text }
  } catch {
    return { detail: text }
  }
}

async function fetchKnowledgeGraph() {
  const res = await authFetch('/api/notes/graph')
  const data = await readResponseData(res)
  if (!res.ok) {
    throw new Error(data.detail || 'Could not load knowledge graph.')
  }
  if (!Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
    throw new Error('The server returned an invalid knowledge graph.')
  }
  return data
}

export default function KnowledgeGraph({ onSelectNote }) {
  const [graph, setGraph] = useState({
    mode: 'keyword-fallback',
    nodes: [],
    edges: [],
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [minWeight, setMinWeight] = useState(0.15)
  const [activeId, setActiveId] = useState(null)

  const applyGraph = useCallback((data) => {
    setGraph(data)
    if (data.nodes.length) {
      setActiveId((previous) =>
        data.nodes.some((node) => node.id === previous)
          ? previous
          : data.nodes[0].id
      )
    } else {
      setActiveId(null)
    }
  }, [])

  const loadGraph = useCallback(async () => {
    try {
      const data = await fetchKnowledgeGraph()
      applyGraph(data)
    } catch (err) {
      setError(err.message || 'Could not load knowledge graph.')
    } finally {
      setLoading(false)
    }
  }, [applyGraph])

  const refreshGraph = useCallback(() => {
    setLoading(true)
    setError('')
    void loadGraph()
  }, [loadGraph])

  useEffect(() => {
    let cancelled = false
    fetchKnowledgeGraph()
      .then((data) => {
        if (!cancelled) applyGraph(data)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || 'Could not load knowledge graph.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [applyGraph])

  const categoryColors = useMemo(() => {
    const colors = {}
    const categories = Array.from(
      new Set(graph.nodes.map((node) => node.category))
    ).sort()
    categories.forEach((category, index) => {
      colors[category] = PALETTE[index % PALETTE.length]
    })
    return colors
  }, [graph.nodes])

  const visibleEdges = useMemo(
    () => graph.edges.filter((edge) => edge.weight >= minWeight),
    [graph.edges, minWeight]
  )

  const positions = useMemo(
    () => computeLayout(graph.nodes, visibleEdges),
    [graph.nodes, visibleEdges]
  )

  const activeNode = useMemo(
    () => graph.nodes.find((node) => node.id === activeId) || null,
    [graph.nodes, activeId]
  )

  const neighborMap = useMemo(() => {
    const neighbors = new Map()
    visibleEdges.forEach((edge) => {
      if (edge.source === activeId) neighbors.set(edge.target, edge)
      else if (edge.target === activeId) neighbors.set(edge.source, edge)
    })
    return neighbors
  }, [visibleEdges, activeId])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-80 text-slate-400 gap-2 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Mapping note connections...</span>
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-200">
        <p>{error}</p>
        <button
          type="button"
          onClick={refreshGraph}
          className="mt-3 rounded-lg border border-rose-400/40 px-3 py-1.5 text-xs hover:bg-rose-500/10 cursor-pointer"
        >
          Retry
        </button>
      </div>
    )
  }

  if (!graph.nodes.length) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-10 text-center space-y-2">
        <Network className="w-8 h-8 text-indigo-400 mx-auto" />
        <h3 className="text-sm font-medium text-white">
          No notes to visualize yet
        </h3>
        <p className="text-xs text-slate-400">
          Add a couple of notes with shared tags or topics to see your knowledge
          graph light up.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-xs text-indigo-200">
            <Sparkles className="w-3 h-3" />
            {graph.mode === 'hybrid-embedding'
              ? 'Semantic Embeddings'
              : 'Keyword & Tag Links'}
          </span>
          <span className="text-xs text-slate-400">
            {graph.nodes.length} notes · {visibleEdges.length} links
          </span>
        </div>

        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>Link threshold: {Math.round(minWeight * 100)}%</span>
            <input
              type="range"
              min="0.1"
              max="0.85"
              step="0.05"
              value={minWeight}
              onChange={(e) => setMinWeight(Number(e.target.value))}
              className="w-24 accent-indigo-500"
            />
          </label>
          <button
            type="button"
            onClick={refreshGraph}
            className="rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 rounded-2xl border border-slate-800 bg-slate-950/90 overflow-hidden">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-[440px] block"
            role="img"
            aria-label="Interactive graph of related notes"
          >
            {visibleEdges.map((edge) => {
              const from = positions[edge.source]
              const to = positions[edge.target]
              if (!from || !to) return null
              const isLinked =
                edge.source === activeId || edge.target === activeId
              return (
                <line
                  key={`${edge.source}-${edge.target}`}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={isLinked ? '#818cf8' : '#334155'}
                  strokeWidth={isLinked ? 2 + edge.weight * 2.5 : 1.2}
                  strokeOpacity={
                    activeId !== null ? (isLinked ? 0.95 : 0.18) : 0.55
                  }
                />
              )
            })}

            {graph.nodes.map((node) => {
              const position = positions[node.id]
              if (!position) return null
              const isSelected = node.id === activeId
              const isNeighbor = neighborMap.has(node.id)
              const dimmed =
                activeId !== null && !isSelected && !isNeighbor
              const color = categoryColors[node.category] || '#818cf8'
              const shortTitle =
                node.title.length > 22
                  ? `${node.title.slice(0, 20)}…`
                  : node.title

              return (
                <g
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Select note ${node.title}`}
                  onClick={() => setActiveId(node.id)}
                  onMouseEnter={() => setActiveId(node.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setActiveId(node.id)
                    }
                  }}
                  style={{ cursor: 'pointer', opacity: dimmed ? 0.28 : 1 }}
                >
                  {isSelected && (
                    <circle
                      cx={position.x}
                      cy={position.y}
                      r={24}
                      fill={color}
                      fillOpacity={0.18}
                      stroke={color}
                      strokeWidth={1.5}
                    />
                  )}
                  <circle
                    cx={position.x}
                    cy={position.y}
                    r={isSelected ? 15 : 11}
                    fill={color}
                    stroke="#020617"
                    strokeWidth={2}
                  />
                  <text
                    x={position.x}
                    y={position.y + (isSelected ? 30 : 25)}
                    textAnchor="middle"
                    fill="#e2e8f0"
                    fontSize={11}
                    fontWeight={isSelected ? 600 : 400}
                  >
                    {shortTitle}
                  </text>
                </g>
              )
            })}
          </svg>

          <div className="flex flex-wrap gap-3 border-t border-slate-800 px-4 py-2.5 text-[11px] text-slate-400">
            {Object.entries(categoryColors).map(([category, color]) => (
              <span
                key={category}
                className="inline-flex items-center gap-1.5"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: color }}
                />
                <span>{category}</span>
              </span>
            ))}
          </div>
        </div>

        <aside className="lg:col-span-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
          {activeNode ? (
            <>
              <div className="space-y-1">
                <span className="text-[11px] font-medium uppercase tracking-wider text-indigo-300">
                  {activeNode.category}
                </span>
                <h3 className="text-base font-semibold text-white">
                  {activeNode.title}
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {activeNode.summary}
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(activeNode.tags || []).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-300"
                  >
                    #{tag}
                  </span>
                ))}
              </div>

              <div className="space-y-2 border-t border-slate-800 pt-3">
                <h4 className="text-xs font-medium text-slate-400">
                  Connected Notes ({neighborMap.size})
                </h4>
                {neighborMap.size === 0 ? (
                  <p className="text-xs text-slate-500">
                    No links above {Math.round(minWeight * 100)}%. Lower the
                    slider to reveal weaker links.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {Array.from(neighborMap.entries())
                      .sort((a, b) => b[1].weight - a[1].weight)
                      .map(([neighborId, edge]) => {
                        const neighbor = graph.nodes.find(
                          (node) => node.id === neighborId
                        )
                        if (!neighbor) return null
                        return (
                          <button
                            key={neighborId}
                            type="button"
                            onClick={() => setActiveId(neighborId)}
                            className="w-full text-left rounded-xl border border-slate-800 bg-slate-950/70 hover:border-indigo-500/40 px-3 py-2 cursor-pointer transition"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-white truncate">
                                {neighbor.title}
                              </span>
                              <span className="text-[11px] text-indigo-300 shrink-0">
                                {Math.round(edge.weight * 100)}%
                              </span>
                            </div>
                            {edge.shared_tags?.length > 0 && (
                              <p className="text-[10px] text-slate-400 mt-0.5">
                                Shared:{' '}
                                {edge.shared_tags
                                  .map((tag) => `#${tag}`)
                                  .join(' ')}
                              </p>
                            )}
                          </button>
                        )
                      })}
                  </div>
                )}
              </div>

              {onSelectNote && (
                <button
                  type="button"
                  onClick={() => onSelectNote(activeNode.id)}
                  className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2 text-xs font-medium text-white cursor-pointer"
                >
                  Open Note in Editor
                </button>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-400">
              Select a node to inspect connections.
            </p>
          )}
        </aside>
      </div>
    </div>
  )
}
