import {
  AllelicSampleProfileV1,
  AllelicTreeEdgeV1,
} from '../models/allelic-analysis.models';

export interface AllelicMetadataValueSummary {
  value: string;
  count: number;
}

export interface AllelicMetadataFieldSummary {
  field: string;
  memberCount: number;
  missingCount: number;
  distinctValueCount: number;
  unanimousValue: string | null;
  values: AllelicMetadataValueSummary[];
}

export function findMinimalConnectingSubtree(
  profileIds: Iterable<string>,
  edges: AllelicTreeEdgeV1[],
  selectedProfileIds: Iterable<string>,
): Set<string> {
  const allProfileIds = new Set(Array.from(profileIds, String));
  const selected = new Set(Array.from(selectedProfileIds, String).filter(id => allProfileIds.has(id)));
  if (selected.size === 0) return new Set<string>();

  const adjacency = new Map<string, string[]>();
  allProfileIds.forEach(id => adjacency.set(id, []));
  edges.forEach(edge => {
    if (!allProfileIds.has(edge.sourceProfileId) || !allProfileIds.has(edge.targetProfileId)) return;
    adjacency.get(edge.sourceProfileId)?.push(edge.targetProfileId);
    adjacency.get(edge.targetProfileId)?.push(edge.sourceProfileId);
  });
  adjacency.forEach(neighbors => neighbors.sort((left, right) => left.localeCompare(right)));

  const result = new Set<string>();
  const remaining = new Set(selected);
  while (remaining.size > 0) {
    const anchor = Array.from(remaining).sort((left, right) => left.localeCompare(right))[0];
    const parent = new Map<string, string | null>([[anchor, null]]);
    const queue = [anchor];
    while (queue.length > 0) {
      const current = queue.shift()!;
      (adjacency.get(current) ?? []).forEach(neighbor => {
        if (parent.has(neighbor)) return;
        parent.set(neighbor, current);
        queue.push(neighbor);
      });
    }

    const selectedInComponent = Array.from(remaining)
      .filter(id => parent.has(id))
      .sort((left, right) => left.localeCompare(right));
    selectedInComponent.forEach(target => {
      let current: string | null = target;
      while (current !== null) {
        result.add(current);
        current = parent.get(current) ?? null;
      }
      remaining.delete(target);
    });
  }
  return result;
}

export function summarizeAllelicMetadata(
  samples: AllelicSampleProfileV1[],
  memberSampleIds: Iterable<string>,
): AllelicMetadataFieldSummary[] {
  const memberIds = new Set(Array.from(memberSampleIds, String));
  const members = samples.filter(sample => memberIds.has(sample.sampleId));
  const fields = Array.from(new Set(members.flatMap(sample => Object.keys(sample.metadata)))).sort();

  return fields.map(field => {
    const counts = new Map<string, number>();
    let missingCount = 0;
    members.forEach(sample => {
      const value = String(sample.metadata[field] ?? '').trim();
      if (!value) {
        missingCount++;
        return;
      }
      counts.set(value, (counts.get(value) ?? 0) + 1);
    });
    const values = Array.from(counts, ([value, count]) => ({ value, count }))
      .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value));
    return {
      field,
      memberCount: members.length,
      missingCount,
      distinctValueCount: counts.size,
      unanimousValue: counts.size === 1 && missingCount === 0 ? values[0].value : null,
      values,
    };
  });
}
