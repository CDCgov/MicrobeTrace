import { CommonService } from '@app/contactTraceCommonServices/common.service';
import { AllelicTreeSessionService } from './allelic-tree-session.service';

describe('AllelicTreeSessionService', () => {
  const createService = (viewState: any): { service: AllelicTreeSessionService; commonService: any } => {
    const commonService = {
      session: {
        analysis: { allelicTree: null, allelicTreeViewState: viewState },
        data: { nodes: [] },
      },
    };
    return {
      service: new AllelicTreeSessionService(commonService as CommonService),
      commonService,
    };
  };

  it('migrates the original branch-focused view state', () => {
    const { service } = createService({
      version: 1,
      layout: 'radial',
      focusedProfileId: 'P-1',
      focusMode: 'dim',
      cameraByLayout: {},
    });
    expect(service.getViewState()).toEqual(jasmine.objectContaining({
      version: 1,
      layout: 'radial',
      focusKind: 'branch',
      focusedProfileId: 'P-1',
      focusMode: 'dim',
    }));
  });

  it('drops invalid persisted camera values while keeping valid layouts', () => {
    const { service } = createService({
      version: 1,
      layout: 'rectangular',
      focusKind: 'selection',
      focusedProfileId: null,
      focusMode: 'hide',
      cameraByLayout: {
        rectangular: { centerX: 2, centerY: 3, graphUnitsPerPixel: 0 },
        radial: { centerX: '4', centerY: 5, graphUnitsPerPixel: 6 },
      },
    });
    expect(service.getViewState()?.cameraByLayout).toEqual({
      radial: { centerX: 4, centerY: 5, graphUnitsPerPixel: 6 },
    });
  });

  it('normalizes persisted GrapeTree-inspired styling', () => {
    const { service } = createService({
      version: 1,
      layout: 'rectangular',
      displayRootProfileIds: [' P-2 ', '', 'P-2'],
      style: {
        metadataField: 'region',
        showPieCharts: false,
        showLegend: true,
        showNodeLabels: false,
        showBranchLabels: false,
        nodeSizeScale: 8,
      },
    });
    expect(service.getViewState()?.style).toEqual({
      metadataField: 'region',
      showPieCharts: false,
      showLegend: true,
      showNodeLabels: false,
      showBranchLabels: false,
      nodeSizeScale: 2,
    });
    expect(service.getViewState()?.displayRootProfileIds).toEqual(['P-2']);
  });

  it('ignores unsupported future view-state versions', () => {
    const { service } = createService({ version: 2, layout: 'radial' });
    expect(service.getViewState()).toBeNull();
  });
});
