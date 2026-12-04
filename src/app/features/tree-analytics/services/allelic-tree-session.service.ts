import { Injectable } from '@angular/core';
import { CommonService } from '@app/contactTraceCommonServices/common.service';
import { AllelicTreeAnalysisV1, AllelicTreeViewStateV1 } from '../models/allelic-analysis.models';

@Injectable({ providedIn: 'root' })
export class AllelicTreeSessionService {
  constructor(private commonService: CommonService) {}

  getAnalysis(): AllelicTreeAnalysisV1 | null {
    const analysis = this.commonService.session?.analysis?.allelicTree;
    return analysis?.version === 1
      && Array.isArray(analysis.samples)
      && Array.isArray(analysis.profiles)
      && Array.isArray(analysis.edges)
      && analysis.layouts?.rectangular
      && analysis.layouts?.radial
      ? analysis as AllelicTreeAnalysisV1
      : null;
  }

  setAnalysis(analysis: AllelicTreeAnalysisV1 | null): void {
    if (!this.commonService.session.analysis || typeof this.commonService.session.analysis !== 'object') {
      this.commonService.session.analysis = { allelicTree: null, allelicTreeViewState: null };
    }
    this.commonService.session.analysis.allelicTree = analysis;
    if (analysis === null) this.commonService.session.analysis.allelicTreeViewState = null;
  }

  getViewState(): AllelicTreeViewStateV1 | null {
    const value = this.commonService.session?.analysis?.allelicTreeViewState as any;
    if (!value || typeof value !== 'object' || (value.version !== undefined && value.version !== 1)) return null;
    const focusedProfileId = typeof value.focusedProfileId === 'string' ? value.focusedProfileId : null;
    const normalizeCamera = (camera: any) => camera
      && Number.isFinite(Number(camera.centerX))
      && Number.isFinite(Number(camera.centerY))
      && Number.isFinite(Number(camera.graphUnitsPerPixel))
      && Number(camera.graphUnitsPerPixel) > 0
      ? {
        centerX: Number(camera.centerX),
        centerY: Number(camera.centerY),
        graphUnitsPerPixel: Number(camera.graphUnitsPerPixel),
      }
      : undefined;
    const rectangular = normalizeCamera(value.cameraByLayout?.rectangular);
    const radial = normalizeCamera(value.cameraByLayout?.radial);
    const nodeSizeScale = Number(value.style?.nodeSizeScale);
    const normalized: AllelicTreeViewStateV1 = {
      version: 1,
      layout: value.layout === 'radial' ? 'radial' : 'rectangular',
      displayRootProfileIds: Array.isArray(value.displayRootProfileIds)
        ? Array.from(new Set(value.displayRootProfileIds
          .filter((profileId: unknown): profileId is string => typeof profileId === 'string')
          .map((profileId: string) => profileId.trim())
          .filter(Boolean)))
        : undefined,
      focusKind: value.focusKind === 'selection' ? 'selection' : focusedProfileId ? 'branch' : null,
      focusedProfileId,
      focusMode: value.focusMode === 'dim' ? 'dim' : 'hide',
      cameraByLayout: {
        ...(rectangular ? { rectangular } : {}),
        ...(radial ? { radial } : {}),
      },
      style: {
        metadataField: typeof value.style?.metadataField === 'string' && value.style.metadataField.trim()
          ? value.style.metadataField
          : null,
        showPieCharts: value.style?.showPieCharts !== false,
        showLegend: value.style?.showLegend !== false,
        showNodeLabels: value.style?.showNodeLabels !== false,
        showBranchLabels: value.style?.showBranchLabels !== false,
        nodeSizeScale: Number.isFinite(nodeSizeScale)
          ? Math.max(0.6, Math.min(2, nodeSizeScale))
          : 1,
      },
    };
    this.commonService.session.analysis.allelicTreeViewState = normalized;
    return normalized;
  }

  setViewState(viewState: AllelicTreeViewStateV1): void {
    this.commonService.session.analysis.allelicTreeViewState = viewState;
  }

  getSelectedSampleIds(): Set<string> {
    return new Set(
      (this.commonService.session?.data?.nodes ?? [])
        .filter(node => node?.selected === true && node?._id !== undefined)
        .map(node => String(node._id)),
    );
  }

  setSelectedSampleIds(sampleIds: Iterable<string>): void {
    const selectedSampleIds = new Set(Array.from(sampleIds, String));
    (this.commonService.session?.data?.nodes ?? []).forEach(node => {
      node.selected = selectedSampleIds.has(String(node?._id));
    });
    $(document).trigger('node-selected');
  }

  setSelectedProfileIds(profileIds: Iterable<string>): void {
    const analysis = this.getAnalysis();
    if (!analysis) return;
    const selectedProfiles = new Set(Array.from(profileIds, String));
    const selectedSampleIds = new Set<string>();
    selectedProfiles.forEach(profileId => {
      analysis.profiles.find(profile => profile.profileId === profileId)?.memberSampleIds
        .forEach(sampleId => selectedSampleIds.add(sampleId));
    });
    this.setSelectedSampleIds(selectedSampleIds);
  }

  getSelectedProfileIds(): Set<string> {
    const analysis = this.getAnalysis();
    if (!analysis) return new Set<string>();
    const selectedSampleIds = this.getSelectedSampleIds();
    return new Set(
      Array.from(selectedSampleIds)
        .map(sampleId => analysis.sampleToProfileId[sampleId])
        .filter(Boolean),
    );
  }
}
