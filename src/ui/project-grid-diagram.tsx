/**
 * A small picture of the project grid: the families' lines at their offsets and angles with their
 * names, where a wrong or missing line is easier to spot than in the table. Geometry in
 * `gridDiagramOf`; colors from the theme.
 */
import { memo, useMemo } from 'react'
import { GRID_DIAGRAM, type GridDiagramFamily, gridDiagramOf } from './project-levels-grid-model'

export const ProjectGridDiagram = memo(function ProjectGridDiagram({
  families,
}: {
  families: readonly GridDiagramFamily[]
}) {
  const diagram = useMemo(() => gridDiagramOf(families), [families])
  if (!diagram) return null
  return (
    <div className="rounded-md border border-border bg-background p-1">
      <svg
        role="img"
        aria-label="Diagram of the project grid"
        data-testid="project-grid-diagram"
        viewBox={`0 0 ${diagram.width} ${diagram.height}`}
        className="block h-auto w-full"
        style={{ maxWidth: diagram.width }}
      >
        {diagram.lines.map((line) => (
          <g key={line.name} data-grid-diagram-line={line.name}>
            <title>{line.name}</title>
            <line
              x1={line.x1}
              y1={line.y1}
              x2={line.x2}
              y2={line.y2}
              className="stroke-muted-foreground"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
            {line.labelShown && (
              <>
                <circle
                  cx={line.labelX}
                  cy={line.labelY}
                  r={GRID_DIAGRAM.bubbleRadiusPx}
                  className="fill-background stroke-muted-foreground"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={line.labelX}
                  y={line.labelY}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="fill-foreground text-[8px]"
                >
                  {line.name}
                </text>
              </>
            )}
          </g>
        ))}
      </svg>
    </div>
  )
})
