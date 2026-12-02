import { Injectable } from '@angular/core';
import {
  CONNECTION_EVIDENCE_LINK_FIELDS,
  ConnectionEvidenceAssessmentContext,
  ConnectionEvidenceConfig,
  ConnectionEvidenceExplanation,
  DEFAULT_CONNECTION_EVIDENCE_CONFIG,
} from './connection-evidence.model';
import { assessConnectionEvidence } from './connection-evidence.rules';

@Injectable({ providedIn: 'root' })
export class ConnectionEvidenceService {
  ensureSessionConfig(session: any): ConnectionEvidenceConfig {
    if (!session.state) session.state = {};
    const existing = session.state.connectionEvidence || {};
    const config: ConnectionEvidenceConfig = {
      ...DEFAULT_CONNECTION_EVIDENCE_CONFIG,
      ...existing,
      schemaVersion: 1,
      ruleSetId: 'microbetrace-balanced-v1',
      maxGeographicDistanceKm: this.nonNegativeNumber(
        existing.maxGeographicDistanceKm,
        DEFAULT_CONNECTION_EVIDENCE_CONFIG.maxGeographicDistanceKm,
      ),
      maxTemporalGapDays: this.nonNegativeNumber(
        existing.maxTemporalGapDays,
        DEFAULT_CONNECTION_EVIDENCE_CONFIG.maxTemporalGapDays,
      ),
    };
    session.state.connectionEvidence = config;
    return config;
  }

  assessLink(link: any, nodes: any[], widgets: any, config: ConnectionEvidenceConfig): ConnectionEvidenceExplanation {
    return assessConnectionEvidence(link, this.buildContext(nodes, widgets, config));
  }

  assessLinks(links: any[], nodes: any[], widgets: any, config: ConnectionEvidenceConfig): void {
    const context = this.buildContext(nodes, widgets, config);
    (links || []).forEach(link => {
      const assessment = assessConnectionEvidence(link, context);
      link.evidence_classification = assessment.classification;
      link.evidence_confidence = assessment.confidence;
      link.evidence_confidence_score = assessment.confidenceScore;
      link.evidence_rule_version = assessment.ruleSetVersion;
    });
  }

  ensureLinkFields(linkFields: string[]): void {
    CONNECTION_EVIDENCE_LINK_FIELDS.forEach(field => {
      if (!linkFields.includes(field)) linkFields.push(field);
    });
  }

  private buildContext(nodes: any[], widgets: any, config: ConnectionEvidenceConfig): ConnectionEvidenceAssessmentContext {
    const nodesById = new Map<string, any>();
    (nodes || []).forEach(node => {
      const id = node?._id ?? node?.id;
      if (id !== undefined && id !== null) nodesById.set(String(id), node);
    });
    const sortMetric = String(widgets?.['link-sort-variable'] || 'distance');
    const defaultMetric = String(widgets?.['default-distance-metric'] || 'distance');
    const requestedMetric = sortMetric.toLowerCase() === 'distance' ? defaultMetric : sortMetric;
    const hasRequestedMetric = requestedMetric.toLowerCase() !== 'none';
    return {
      config,
      nodesById,
      metric: hasRequestedMetric ? requestedMetric : 'distance',
      threshold: Number(widgets?.['link-threshold']),
      latitudeField: widgets?.['map-field-lat'],
      longitudeField: widgets?.['map-field-lon'],
    };
  }

  private nonNegativeNumber(value: unknown, fallback: number): number {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric >= 0 ? numeric : fallback;
  }
}
