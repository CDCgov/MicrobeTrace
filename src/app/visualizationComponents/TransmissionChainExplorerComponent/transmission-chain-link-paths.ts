interface Point {
    x: number;
    y: number;
}

export interface TransmissionChainPath {
    id: string;
    source: Point;
    target: Point;
    width: number;
    sourceHalfWidth?: number;
    sourceHalfHeight?: number;
    targetHalfWidth?: number;
    targetHalfHeight?: number;
}

interface PathSegment {
    path: TransmissionChainPath;
    start: number;
    end: number;
    coordinate: number;
    direction: number;
    room: number;
}

/** Separate parallel runs; crossing connectors are allowed. */
export function getAdjacentTransmissionChainPaths(paths: TransmissionChainPath[], gap = 3): Map<string, { weights: number[]; distances: number[] }> {
    const epsilon = 1e-6;
    const spacing = Number.isFinite(gap) ? Math.max(0, gap) : 3;
    const offsets = new Map(paths.map(path => [path.id, { x: 0, y: 0 }]));
    const pack = (axis: 'x' | 'y'): void => {
        const segments: PathSegment[] = paths.filter(path => path.width > 0).map(path => {
            const { source, target } = path;
            const start = axis === 'x' ? source.y : source.x;
            const end = axis === 'x' ? target.y : target.x;
            return {
                path, start: Math.min(start, end), end: Math.max(start, end),
                coordinate: axis === 'x' ? source.x : target.y,
                direction: axis === 'x' ? Math.sign(target.x - source.x) || 1 : Math.sign(source.y - target.y) || -1,
                room: axis === 'x' ? Math.abs(target.x - source.x) : Math.abs(target.y - source.y)
            };
        }).filter(segment => segment.end - segment.start > epsilon)
            .sort((a, b) => a.room - b.room || a.path.id.localeCompare(b.path.id));
        const occupied: PathSegment[] = [];
        segments.forEach(segment => {
            let coordinate = segment.coordinate;
            // Only parallel runs compete for space. Perpendicular paths can cross.
            const candidates = segment.direction > 0 ? occupied : [...occupied].reverse();
            candidates.forEach(other => {
                if (segment.start >= other.end - epsilon || other.start >= segment.end - epsilon) return;
                const separation = (segment.path.width + other.path.width) / 2 + spacing;
                if (Math.abs(coordinate - other.coordinate) < separation - epsilon) {
                    coordinate = other.coordinate + segment.direction * separation;
                }
            });
            offsets.get(segment.path.id)[axis] = coordinate - segment.coordinate;
            let low = 0;
            let high = occupied.length;
            while (low < high) {
                const mid = (low + high) >>> 1;
                if (occupied[mid].coordinate < coordinate) low = mid + 1;
                else high = mid;
            }
            occupied.splice(low, 0, { ...segment, coordinate });
        });
    };
    pack('x');
    pack('y');

    return new Map(paths.map(path => {
        const { source, target } = path;
        const offset = offsets.get(path.id);
        const dx = target.x - source.x;
        const dy = target.y - source.y;
        const squaredLength = dx * dx + dy * dy;
        if (squaredLength < epsilon) return [path.id, { weights: [0.5], distances: [0] }];
        const length = Math.sqrt(squaredLength);
        const sourceRadius = Math.hypot(path.sourceHalfWidth || 0, path.sourceHalfHeight || 0) + 1;
        const targetRadius = Math.hypot(path.targetHalfWidth || 0, path.targetHalfHeight || 0) + 1;
        const inside = (point: Point, center: Point, halfWidth = 0, halfHeight = 0): boolean =>
            Math.abs(point.x - center.x) <= halfWidth + epsilon && Math.abs(point.y - center.y) <= halfHeight + epsilon;
        const corner = { x: source.x + offset.x, y: target.y + offset.y };
        let bends = [
            { x: corner.x, y: source.y + Math.sign(dy) * Math.min(sourceRadius, Math.abs(corner.y - source.y) / 4) },
            corner,
            { x: target.x - Math.sign(dx) * Math.min(targetRadius, Math.abs(target.x - corner.x) / 4), y: corner.y }
        ];
        // A bend inside a node can make Cytoscape's boundary intersection invalid.
        while (bends.length && inside(bends[0], source, path.sourceHalfWidth, path.sourceHalfHeight)) bends.shift();
        while (bends.length && inside(bends[bends.length - 1], target, path.targetHalfWidth, path.targetHalfHeight)) bends.pop();
        const overshoots = (Math.abs(offset.x) > Math.abs(dx) + epsilon)
            || (Math.abs(offset.y) > Math.abs(dy) + epsilon);
        if (overshoots || !bends.length) {
            // Tight date columns use direct, crossing approaches instead of going
            // past a destination and doubling back or collapsing parallel lanes.
            if (Math.abs(dx) > epsilon && Math.abs(dy) > epsilon) {
                const skew = 0.3 + 0.35 * (1 - Math.exp(-(Math.abs(offset.x) + Math.abs(offset.y)) / length));
                const candidates = [[skew, 1 - skew], [0.1, 0.9], [0.9, 0.1], [0, 1], [1, 0]]
                    .map(([x, y]) => ({ x: source.x + dx * x, y: source.y + dy * y }));
                const approach = candidates.find(point => !inside(point, source, path.sourceHalfWidth, path.sourceHalfHeight)
                    && !inside(point, target, path.targetHalfWidth, path.targetHalfHeight));
                if (approach) bends = [approach];
                else bends = [];
            } else bends = [];
            if (!bends.length) {
                let distance = (-dy * offset.x + dx * offset.y) / length;
                const start = Math.min(0.45, Math.max(0.2, sourceRadius / length));
                const end = Math.max(0.55, Math.min(0.8, 1 - targetRadius / length));
                const makeBends = (): Point[] => [start, end].map(weight => ({
                    x: source.x + dx * weight - dy * distance / length,
                    y: source.y + dy * weight + dx * distance / length
                }));
                bends = makeBends();
                if (inside(bends[0], source, path.sourceHalfWidth, path.sourceHalfHeight)
                    || inside(bends[bends.length - 1], target, path.targetHalfWidth, path.targetHalfHeight)) {
                    distance = (Math.sign(distance) || 1) * (Math.max(sourceRadius, targetRadius) + Math.abs(distance));
                    bends = makeBends();
                }
            }
        }
        // Drop zero-length and redundant collinear segments before rendering.
        const points: Point[] = [];
        for (const point of [source, ...bends, target]) {
            if (points.length && Math.hypot(point.x - points[points.length - 1].x, point.y - points[points.length - 1].y) < epsilon) continue;
            while (points.length >= 2) {
                const a = points[points.length - 2];
                const b = points[points.length - 1];
                if (Math.abs((b.x - a.x) * (point.y - b.y) - (b.y - a.y) * (point.x - b.x)) > epsilon) break;
                points.pop();
            }
            points.push(point);
        }
        bends = points.slice(1, -1);
        // Cytoscape expresses bends as projections onto the source-to-target line.
        const weights = bends.map(point => ((point.x - source.x) * dx + (point.y - source.y) * dy) / squaredLength);
        const distances = bends.map(point => (dx * (point.y - source.y) - dy * (point.x - source.x)) / length);
        return [path.id, { weights: weights.length ? weights : [0.5], distances: distances.length ? distances : [0] }];
    }));
}
