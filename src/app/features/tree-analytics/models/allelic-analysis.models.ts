export type AllelicDistanceMethod = 'mismatch-count' | 'normalized-mismatch';
export type AllelicTreeLayoutKind = 'rectangular' | 'radial';

export interface AlleleImportConfigurationV1 {
  version: 1;
  sourceFileName: string;
  sampleIdColumn: string;
  locusColumns: string[];
  missingTokens: string[];
}

export interface AllelicDistancePolicyV1 {
  version: 1;
  method: AllelicDistanceMethod;
  minimumComparableLoci?: number;
  minimumComparableFraction?: number;
  noOverlap: 'exclude';
}

export interface AllelicSampleProfileV1 {
  sampleId: string;
  alleles: Array<string | null>;
  calledLoci: number;
  missingLoci: number;
  metadata: Record<string, string>;
}

export interface CollapsedAllelicProfileV1 {
  profileId: string;
  memberSampleIds: string[];
  alleles: Array<string | null>;
  calledLoci: number;
  missingLoci: number;
}

export interface AllelicTreeEdgeV1 {
  edgeId: string;
  sourceProfileId: string;
  targetProfileId: string;
  weight: number;
  mismatches: number;
  comparableLoci: number;
  comparableFraction: number;
}

export interface AllelicTreePositionV1 {
  x: number;
  y: number;
  depth: number;
  component: number;
}

export interface AllelicTreeLayoutV1 {
  kind: AllelicTreeLayoutKind;
  positions: Record<string, AllelicTreePositionV1>;
  displayRoots: string[];
}

export interface AllelicTreeQcV1 {
  sampleCount: number;
  locusCount: number;
  profileCount: number;
  missingCellCount: number;
  missingCellFraction: number;
  comparablePairCount: number;
  excludedPairCount: number;
  noOverlapPairCount: number;
  componentCount: number;
  warnings: string[];
}

export interface AllelicAnalysisProvenanceV1 {
  sourceFileName: string;
  generatedAt: string;
  algorithmName: 'Allelic MST';
  algorithmVersion: '1.0.0';
  collapseRule: 'exact-alleles-and-missingness';
}

export interface AllelicTreeAnalysisV1 {
  version: 1;
  analysisId: string;
  importConfiguration: AlleleImportConfigurationV1;
  distancePolicy: AllelicDistancePolicyV1;
  sampleIds: string[];
  locusIds: string[];
  samples: AllelicSampleProfileV1[];
  profiles: CollapsedAllelicProfileV1[];
  sampleToProfileId: Record<string, string>;
  edges: AllelicTreeEdgeV1[];
  componentCount: number;
  layouts: Record<AllelicTreeLayoutKind, AllelicTreeLayoutV1>;
  qc: AllelicTreeQcV1;
  provenance: AllelicAnalysisProvenanceV1;
}

export interface AllelicTreeCameraV1 {
  centerX: number;
  centerY: number;
  graphUnitsPerPixel: number;
}

export interface AllelicTreeStyleV1 {
  metadataField: string | null;
  showPieCharts: boolean;
  showLegend: boolean;
  showNodeLabels: boolean;
  showBranchLabels: boolean;
  nodeSizeScale: number;
}

export interface AllelicTreeViewStateV1 {
  version: 1;
  layout: AllelicTreeLayoutKind;
  displayRootProfileIds?: string[];
  focusKind?: 'branch' | 'selection' | null;
  focusedProfileId: string | null;
  focusMode: 'dim' | 'hide';
  cameraByLayout: Partial<Record<AllelicTreeLayoutKind, AllelicTreeCameraV1>>;
  style?: AllelicTreeStyleV1;
}

export interface AllelicTreeBuildOptions {
  sourceFileName: string;
  sampleIdColumn: string;
  locusColumns?: string[];
  missingTokens?: string[];
  distancePolicy?: Partial<AllelicDistancePolicyV1>;
  generatedAt?: string;
}

export interface AllelicTreeWorkerBuildRequest {
  type: 'BUILD';
  jobId: number;
  text: string;
  options: AllelicTreeBuildOptions;
}

export interface AllelicTreeWorkerCancelRequest {
  type: 'CANCEL';
  jobId: number;
}

export type AllelicTreeWorkerRequest = AllelicTreeWorkerBuildRequest | AllelicTreeWorkerCancelRequest;

export interface AllelicTreeWorkerProgressResponse {
  type: 'PROGRESS';
  jobId: number;
  stage: 'parsing' | 'collapsing' | 'distances' | 'topology' | 'layout';
  message: string;
}

export interface AllelicTreeWorkerCompleteResponse {
  type: 'COMPLETE';
  jobId: number;
  analysis: AllelicTreeAnalysisV1;
}

export interface AllelicTreeWorkerErrorResponse {
  type: 'ERROR';
  jobId: number;
  message: string;
}

export type AllelicTreeWorkerResponse =
  | AllelicTreeWorkerProgressResponse
  | AllelicTreeWorkerCompleteResponse
  | AllelicTreeWorkerErrorResponse;
