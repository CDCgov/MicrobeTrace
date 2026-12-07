import { Injectable } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import * as patristic from 'patristic';
import { WorkerModule } from '../workers/workModule';
import type {
  PatristicWorkerRequest,
  PatristicWorkerResponse,
  PatristicEdgeBatchResponse,
  PatristicTreeReadyResponse,
  PatristicNearestNeighborBatchResponse,
  PatristicProgressResponse,
  PatristicErrorResponse,
} from '../workers/patristic-engine.types';
import {
  BOOTSTRAP_DEFAULT_STABILITY_TOLERANCE_PERCENT,
  buildSupportSnapshot,
  isSupportStable,
  mergeSplitCounts,
  normalizeBootstrapReplicateCount,
  supportPercentBySplitKey,
} from '../workers/phylogenetic-bootstrap-utils';
import type {
  PhylogeneticBootstrapBatchResponse,
  PhylogeneticBootstrapComputeOptions,
  PhylogeneticBootstrapComputeResult,
  PhylogeneticBootstrapErrorResponse,
  PhylogeneticBootstrapProgress,
  PhylogeneticBootstrapWorkerRequest,
  PhylogeneticBootstrapWorkerResponse,
} from '../workers/phylogenetic-bootstrap.types';
import type {
  NetworkStatisticsRequest,
  NetworkStatisticsResult,
} from './network-statistics';
import type {
  ClusterPriorityRequest,
  ClusterPrioritySnapshot,
} from './cluster-prioritization.model';
import { tn93DispositionLabel } from '../workers/tn93-pairwise-policy';

interface ComputePatristicOptions {
  origin?: string[];
  distanceOrigin?: string;
  check?: any;
  maxEdges?: number;
  batchSize?: number;
}

interface PatristicVisibleEdgeGuardrails {
  warningThreshold: number;
  recommendedLimit: number;
  emergencyLimit: number;
}

interface PatristicGuardrailResult {
  warningThreshold: number;
  recommendedLimit: number;
  emergencyLimit: number;
  recommendedLimitExceeded: boolean;
  emergencyLimitHit: boolean;
  /** @deprecated Kept for session/performance compatibility. */
  hardLimit: number;
  matchedEdgeCount: number;
  warningHit: boolean;
  /** @deprecated True only when the emergency limit blocks generation. */
  hardLimitHit: boolean;
  threshold: number;
  message: string;
  fallbackApplied?: boolean;
  fallbackLinkCount?: number;
  fallbackType?: 'nearest-neighbor-backbone';
}

interface PatristicMergeResult {
  newLinks: number;
  totalLinks: number;
  leafNames: string[];
  guardrail?: PatristicGuardrailResult;
  fallback?: {
    type: 'nearest-neighbor-backbone';
    newLinks: number;
    totalLinks: number;
    selectedLinks: number;
    epsilon: number;
    timings?: PatristicNearestNeighborBatchResponse['timings'];
  };
}

interface PatristicNearestNeighborMergeResult {
  newLinks: number;
  totalLinks: number;
  leafNames: string[];
  selectedLinks: number;
}

interface PatristicAnalysisEdge {
  sourceIndex: number;
  targetIndex: number;
  value: number;
}

interface PatristicDistanceAnalysisResult {
  edges: PatristicAnalysisEdge[];
  totalPairs: number;
  skipped: boolean;
  method: 'all-pairs' | 'mst';
  skipReason?: string;
}

const DEFAULT_NEWICK_VISIBLE_LINK_WARNING_THRESHOLD = 75000;
const DEFAULT_NEWICK_ALL_LINKS_RECOMMENDED_LIMIT = 100000;
const DEFAULT_NEWICK_VISIBLE_LINK_EMERGENCY_LIMIT = 1000000;
const DEFAULT_NEWICK_THRESHOLD_ANALYSIS_PAIR_LIMIT = 500000;

/**
 * This service delegates all Worker-based computations.
 * It expects a 'session' object with the same structure
 * that CommonService uses (so we can push nodeFields, etc.).
 */
@Injectable({
  providedIn: 'root'
})
export class WorkerComputeService {
  
  constructor(private computer: WorkerModule) {}

  /**
   * Helper that converts a Worker’s events into an RxJS Observable.
   */
  private fromWorker(worker: any): Observable<MessageEvent<any>> {
    return new Observable(observer => {
      // If the worker implements addEventListener, use it.
      if (typeof worker.addEventListener === 'function') {
        const messageHandler = (event: MessageEvent<any>) => observer.next(event);
        const errorHandler = (error: ErrorEvent) => observer.error(error);
        worker.addEventListener('message', messageHandler);
        worker.addEventListener('error', errorHandler);
  
        return () => {
          worker.removeEventListener('message', messageHandler);
          worker.removeEventListener('error', errorHandler);
          worker.terminate();
        };
      } else {
        // Fallback for InlineWorker (or any non-standard worker)
        // Use the onmessage and onerror properties.
        worker.onmessage = (event: MessageEvent<any>) => observer.next(event);
        worker.onerror = (error: ErrorEvent) => observer.error(error);
        
        return () => {
          // If your InlineWorker provides a terminate() method, call it.
          if (typeof worker.terminate === 'function') {
            worker.terminate();
          }
        };
      }
    });
  }

  /**
   * Align sequences using a worker.
   * We push the extra node fields (“_score”, “_padding”, “_cigar”)
   * just like the old CommonService code did.
   */
  public align(session: any, params: any): Promise<any> {
    return new Promise(resolve => {
      if (params.aligner === 'none') {
        return resolve(params.nodes);
      }

      const n = params.nodes.length;
      const referenceLength = params.reference.length;

      const alignWorker = this.computer.getAlignWorker() as unknown as Worker;
      alignWorker.postMessage(params);

      const sub = this.fromWorker(alignWorker).subscribe(response => {
        const decoder = new TextDecoder('utf-8');
        const subset = JSON.parse(decoder.decode(new Uint8Array(response.data.nodes)));

        if (session.debugMode) {
          console.log(
            'Alignment transit time: ',
            (Date.now() - response.data.start).toLocaleString(),
            'ms'
          );
        }

        const start = Date.now();
        let minPadding = Infinity;
        for (let i = 0; i < n; i++) {
          const d = subset[i];
          if (!d._seq) d._seq = '';
          if (minPadding > d._padding) {
            minPadding = d._padding;
          }
        }

        // Pad all sequences
        for (let j = 0; j < n; j++) {
          const d = subset[j];
          d._seq = '-'.repeat(d._padding - minPadding) + d._seq;
          if (d._seq.length > referenceLength) {
            d._seq = d._seq.substring(0, referenceLength);
          } else {
            d._seq = d._seq.padEnd(referenceLength, '-');
          }
        }

        // Just like in old code, push the new nodeFields
        session.data.nodeFields.push('_score', '_padding', '_cigar');

        if (session.debugMode) {
          console.log(
            'Alignment Padding time: ',
            (Date.now() - start).toLocaleString(),
            'ms'
          );
        }

        resolve(subset);

        alignWorker.terminate();
        sub.unsubscribe();
      });
    });
  }

  /**
   * Compute consensus from a set of nodes that have .seq.
   */
  public computeConsensus(session: any, nodes: any[]): Promise<any> {
    return new Promise(resolve => {
      const consensusWorker = this.computer.getConsensusWorker() as unknown as Worker;
      consensusWorker.postMessage({ data: nodes });

      const sub = this.fromWorker(consensusWorker).subscribe(response => {
        if (session.debugMode) {
          console.log(
            'Consensus Transit time: ',
            (Date.now() - response.data.start).toLocaleString(),
            'ms'
          );
        }

        const decoder = new TextDecoder('utf-8');
        const consensus = decoder.decode(new Uint8Array(response.data.consensus));

        resolve(consensus);
        consensusWorker.terminate();
        sub.unsubscribe();
      });
    });
  }

  /**
   * Compute ambiguity counts. Also push "_ambiguity" into nodeFields
   * like the old code did.
   */
  public computeAmbiguityCounts(session: any): Promise<void> {
    return new Promise<void>(resolve => {
      const nodes = session.data.nodes;
      const subset = nodes.filter((d: any) => d.seq);
      const subsetLength = subset.length;

      const ambiguityWorker = this.computer.getAmbiguityCountsWorker() as unknown as Worker;
      ambiguityWorker.postMessage(subset);

      const sub = this.fromWorker(ambiguityWorker).subscribe(response => {
        if (session.debugMode) {
          console.log(
            'Ambiguity Count Transit time: ',
            (Date.now() - response.data.start).toLocaleString(),
            'ms'
          );
        }
        const start = Date.now();
        const dists = new Float32Array(response.data.counts);

        // Assign each node’s ._ambiguity
        for (let j = 0; j < subsetLength; j++) {
          nodes[subset[j].index]._ambiguity = dists[j];
        }
        // In old code, we also do: session.data.nodeFields.push('_ambiguity');
        session.data.nodeFields.push('_ambiguity');

        if (session.debugMode) {
          console.log(
            'Ambiguity Count Merge time: ',
            (Date.now() - start).toLocaleString(),
            'ms'
          );
        }

        resolve();
        ambiguityWorker.terminate();
        sub.unsubscribe();
      });
    });
  }

  /**
   * Compute consensus distances. Also push "_diff" field.
   */
  public computeConsensusDistances(session: any): Promise<void> {
    return new Promise<void>(resolve => {
      const start = Date.now();
      const nodes = session.data.nodes;
      const subset: any[] = [];

      // Build subset array
      for (let i = 0; i < nodes.length; i++) {
        subset.push({ index: i, seq: nodes[i].seq || '' });
      }

      const consensusWorker = this.computer.getConsensusWorker() as unknown as Worker;
      consensusWorker.postMessage({
        data: {
          consensus: session.data['consensus'] || null, // or pass actual consensus if you have it
          subset: subset,
          start: start
        }
      });

      const sub = this.fromWorker(consensusWorker).subscribe(response => {
        const dists = new Uint16Array(response.data.dists);
        if (session.debugMode) {
          console.log(
            'Consensus Difference Transit time: ',
            (Date.now() - response.data.start).toLocaleString(),
            'ms'
          );
        }
        const mergeStart = Date.now();
        for (let j = 0; j < subset.length; j++) {
          nodes[subset[j].index]._diff = dists[j];
        }
        // old code: session.data.nodeFields.push('_diff');
        session.data.nodeFields.push('_diff');

        if (session.debugMode) {
          console.log(
            'Consensus Difference Merge time: ',
            (Date.now() - mergeStart).toLocaleString(),
            'ms'
          );
        }
        resolve();
        consensusWorker.terminate();
        sub.unsubscribe();
      });
    });
  }

  /**
   * Compute links using default-distance-metric. 
   * The old code used subset plus calls addLink on session.
   * So we do the same: we loop through the pairs and call session.addLink(...) for each distance.
   */
 /**
   * Compute links using a worker.
   * Note: We now pass an addLink callback so that we can call
   * the original addLink logic from CommonService.
   */
 public computeLinks(
    session: any,
    subset: any[],
    addLink: (link: any, check: any) => number
  ): Promise<any> {
    return new Promise(resolve => {
      let k = 0;
      const metric = session.style.widgets['default-distance-metric'];
      const linksWorker = this.computer.getLinksWorker() as unknown as Worker;
      linksWorker.postMessage({
        nodes: subset,
        metric: metric,
        strategy: session.style.widgets["ambiguity-resolution-strategy"],
        threshold: session.style.widgets["ambiguity-threshold"],
        minimumOverlap: session.style.widgets["tn93-minimum-overlap"]
      });

      const sub = this.fromWorker(linksWorker).subscribe((response: MessageEvent<any>) => {
        // Choose the proper typed array based on metric
        const dists = metric.toLowerCase() === 'snps'
          ? new Uint16Array(response.data.links)
          : new Float32Array(response.data.links);
        const isTn93 = metric.toLowerCase() === 'tn93';
        const tn93Overlaps = isTn93 && response.data.tn93Overlaps
          ? new Uint32Array(response.data.tn93Overlaps)
          : null;
        const tn93ResolvableAmbiguities = isTn93 && response.data.tn93ResolvableAmbiguities
          ? new Uint32Array(response.data.tn93ResolvableAmbiguities)
          : null;
        const tn93AmbiguityFractions = isTn93 && response.data.tn93AmbiguityFractions
          ? new Float32Array(response.data.tn93AmbiguityFractions)
          : null;
        const tn93Dispositions = isTn93 && response.data.tn93Dispositions
          ? new Uint8Array(response.data.tn93Dispositions)
          : null;

        if (isTn93) {
          [
            'tn93_overlap',
            'tn93_resolvable_ambiguities',
            'tn93_resolvable_ambiguity_fraction',
            'tn93_ambiguity_disposition',
            'tn93_minimum_overlap'
          ].forEach(field => {
            if (!session.data.linkFields.includes(field)) {
              session.data.linkFields.push(field);
            }
          });
          session.meta.tn93PairwiseDiagnostics = {
            minimumOverlap: response.data.tn93MinimumOverlap,
            excludedByMinimumOverlap: response.data.tn93ExcludedByMinimumOverlap || 0,
            pairCount: dists.length
          };
        }

        if (session.debugMode) {
          console.log(
            'Links Transit time: ',
            (Date.now() - response.data.start).toLocaleString(),
            'ms'
          );
        }
        const start = Date.now();
        const checkFlag = session.files.length > 1;
        let l = 0;
        // For each pair (i,j) with i > j, add a link using the provided addLink callback.
        for (let i = 0; i < subset.length; i++) {
          const sourceID = subset[i]._id;
          for (let j = 0; j < i; j++) {
            const pairIndex = l++;
            const distance = dists[pairIndex];
            if (!Number.isFinite(distance)) {
              continue;
            }
            const diagnostics = isTn93 ? {
              tn93_overlap: tn93Overlaps?.[pairIndex] ?? null,
              tn93_resolvable_ambiguities: tn93ResolvableAmbiguities?.[pairIndex] ?? null,
              tn93_resolvable_ambiguity_fraction: tn93AmbiguityFractions?.[pairIndex] ?? null,
              tn93_ambiguity_disposition: tn93Dispositions
                ? tn93DispositionLabel(tn93Dispositions[pairIndex])
                : null,
              tn93_minimum_overlap: response.data.tn93MinimumOverlap ?? null
            } : {};
            k += addLink({
              source: sourceID,
              target: subset[j]._id,
              distance,
              origin: ['Genetic Distance'],
              distanceOrigin: 'Genetic Distance',
              hasDistance: true,
              directed: false,
              ...diagnostics
            }, checkFlag);
          }
        }
        if (session.debugMode) {
          console.log(
            'Links Merge time: ',
            (Date.now() - start).toLocaleString(),
            'ms'
          );
        }
        resolve(k);
        linksWorker.terminate();
        sub.unsubscribe();
      });
    });
  }

  /**
   * Rebuild old getDM logic. 
   * If session.data['newick'], parse. Otherwise build matrix from session.temp.matrix.
   */
  public getDM(session: any): Promise<any> {
    return new Promise(resolve => {
      const start = Date.now();
      let dm: any;

      if (session.data['newick']) {
        const treeObj = patristic.parseNewick(session.data['newick']);
        dm = treeObj.toMatrix();
      } else {
        let labels = session.data.nodes.map((d: any) => d._id).sort();
        const metric = session.style.widgets['link-sort-variable'];
        const n = labels.length;
        dm = new Array(n);

        for (let i = 0; i < n; i++) {
          dm[i] = new Array(n);
          dm[i][i] = 0;
          const source = labels[i];
          const row = session.temp.matrix[source];
          if (!row) {
            console.error(`Incompletely populated temp.matrix! Could not find: ${source}`);
            continue;
          }
          for (let j = 0; j < i; j++) {
            const link = row[labels[j]];
            if (link) {
              dm[i][j] = dm[j][i] = link[metric];
            } else {
              dm[i][j] = dm[j][i] = null;
            }
          }
        }
      }

      if (session.debugMode) {
        console.log(
          'DM Compute time: ',
          (Date.now() - start).toLocaleString(),
          'ms'
        );
      }
      resolve(dm);
    });
  }

  /**
   * Compute an NJ/UPGMA tree. 
   * We do the same patristic-based approach from the old code. 
   */
  public computeTree(session: any): Promise<any> {
    return new Promise(resolve => {
      if (session.temp.treeObj) {
        // If we already have a treeObj, just use it
        return resolve(session.temp.treeObj.toNewick());
      } else if (session.data['newick']) {
        // If we already have a newick string
        return resolve(session.data['newick']);
      } else {
        // Otherwise, build from DM
        this.getDM(session).then(dm => {
          const treeWorker = this.computer.getTreeWorker() as unknown as Worker;
          treeWorker.postMessage({
            labels: session.data.nodes.map((a: any) => a._id),
            matrix: dm,
            round: session.style.widgets["tree-round"]
          });

          const sub = this.fromWorker(treeWorker).subscribe(response => {
            const decoder = new TextDecoder('utf-8');
            const treeObjJSON = decoder.decode(new Uint8Array(response.data.tree));
            const treeString = patristic.parseJSON(treeObjJSON).toNewick();

            if (session.debugMode) {
              console.log(
                'Tree Transit time: ',
                (Date.now() - response.data.start).toLocaleString(),
                'ms'
              );
            }

            resolve(treeString);
            treeWorker.terminate();
            sub.unsubscribe();
          });
        });
      }
    });
  }

  /**
   * Compute directionality, flipping links if needed. 
   */
  public computeDirectionality(session: any): Promise<void> {
    return new Promise<void>(resolve => {
      const directionalityWorker = this.computer.getDirectionalityWorker() as unknown as Worker;
      directionalityWorker.postMessage({
        links: session.data.links,
        tree: session.temp.tree
      });

      const sub = this.fromWorker(directionalityWorker).subscribe(response => {
        const flips = new Uint8Array(response.data.output);

        if (session.debugMode) {
          console.log(
            'Directionality Transit time: ',
            (Date.now() - response.data.start).toLocaleString(),
            'ms'
          );
        }

        const start = Date.now();
        for (let i = 0; i < flips.length; i++) {
          if (flips[i]) {
            const fliplink = session.data.links[i];
            const fliptemp = fliplink.source;
            fliplink.source = fliplink.target;
            fliplink.target = fliptemp;
            fliplink.directed = true;
          }
        }

        if (session.debugMode) {
          console.log(
            'Directionality Integration time: ',
            (Date.now() - start).toLocaleString(),
            'ms'
          );
        }
        resolve();
        directionalityWorker.terminate();
        sub.unsubscribe();
      });
    });
  }

  /**
   * Compute MST, storing an nn:true property on any MST edges, like old code.
   */
  public computeMST(session: any, temp: any): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const mstWorker = this.computer.getMSTWorker() as unknown as Worker;
      mstWorker.postMessage({
        links: session.data.links,
        matrix: temp.matrix,
        epsilon: session.style.widgets["filtering-epsilon"],
        metric: session.style.widgets['link-sort-variable']
      });

      const sub = this.fromWorker(mstWorker).subscribe(response => {
        if (response.data === "Error") {
          return reject('MST washed out');
        }
        const output = new Uint8Array(response.data.links);
        if (session.debugMode) {
          console.log(
            'MST Transit time: ',
            (Date.now() - response.data.start).toLocaleString(),
            'ms'
          );
        }
        const start = Date.now();
        for (let i = 0; i < session.data.links.length; i++) {
          session.data.links[i].nn = output[i] ? true : false;
        }
        if (session.debugMode) {
          console.log(
            'MST Merge time: ',
            (Date.now() - start).toLocaleString(),
            'ms'
          );
        }
        resolve();
        mstWorker.terminate();
        sub.unsubscribe();
      });
    });
  }

  /**
   * Compute NN, storing nn:true on the nearest neighbor edges.
   */
  public computeNN(session: any, temp: any): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const nnWorker = this.computer.getNNWorker() as unknown as Worker;
      nnWorker.postMessage({
        links: session.data.links,
        matrix: temp.matrix,  // use temp.matrix (not session.temp)
        epsilon: session.style.widgets["filtering-epsilon"],
        metric: session.style.widgets["link-sort-variable"]
      });
  
      const sub = this.fromWorker(nnWorker).subscribe((response: MessageEvent<any>) => {
        if (response.data === 'Error') {
          return reject('Nearest Neighbor washed out');
        }
        const output = new Uint8Array(response.data.links);
  
        if (session.debugMode) {
          console.log(
            'NN Transit time: ',
            (Date.now() - response.data.start).toLocaleString(),
            'ms'
          );
        }
        const start = Date.now();
        // Loop over all links in session.data.links and update the nn property.
        for (let i = 0; i < session.data.links.length; i++) {
          session.data.links[i].nn = output[i] ? true : false;
        }
        if (session.debugMode) {
          console.log(
            'NN Merge time: ',
            (Date.now() - start).toLocaleString(),
            'ms'
          );
        }
        resolve();
        nnWorker.terminate();
        sub.unsubscribe();
      });
    });
  }

  // --- Phylogenetic Bootstrap Worker Pool -----------------------------------

  private phylogeneticBootstrapJobId = 0;
  private phylogeneticBootstrapWorkers: Worker[] = [];
  private phylogeneticBootstrapCancel: (() => void) | null = null;

  private terminatePhylogeneticBootstrapWorkers(): void {
    this.phylogeneticBootstrapWorkers.forEach(worker => {
      try {
        worker.terminate();
      } catch {
        // Ignore cleanup errors from already-terminated workers.
      }
    });
    this.phylogeneticBootstrapWorkers = [];
  }

  private chooseBootstrapWorkerCount(requestedReplicates: number, batchSize: number, workerCount?: number): number {
    const requestedWorkers = Math.round(Number(workerCount));
    if (Number.isFinite(requestedWorkers) && requestedWorkers > 0) {
      return Math.min(Math.ceil(requestedReplicates / batchSize), Math.max(1, requestedWorkers));
    }

    const hardwareConcurrency = typeof navigator !== 'undefined'
      ? Number(navigator.hardwareConcurrency || 0)
      : 0;
    const defaultWorkers = Number.isFinite(hardwareConcurrency) && hardwareConcurrency > 1
      ? Math.min(4, hardwareConcurrency - 1)
      : 2;

    return Math.min(Math.ceil(requestedReplicates / batchSize), Math.max(1, defaultWorkers));
  }

  public cancelPhylogeneticBootstrapJob(): void {
    const jobId = this.phylogeneticBootstrapJobId;
    this.phylogeneticBootstrapWorkers.forEach(worker => {
      try {
        worker.postMessage({ type: 'CANCEL', jobId } as PhylogeneticBootstrapWorkerRequest);
      } catch {
        // The worker may already be gone.
      }
    });

    if (this.phylogeneticBootstrapCancel) {
      this.phylogeneticBootstrapCancel();
    } else {
      this.terminatePhylogeneticBootstrapWorkers();
    }
  }

  public computePhylogeneticBootstrap(
    options: PhylogeneticBootstrapComputeOptions,
  ): Promise<PhylogeneticBootstrapComputeResult> {
    this.cancelPhylogeneticBootstrapJob();

    const labels = Array.isArray(options.labels) ? options.labels.map(label => String(label)) : [];
    const sequences = Array.isArray(options.sequences) ? options.sequences.map(sequence => String(sequence).toUpperCase()) : [];
    const baseSplitKeys = Array.isArray(options.baseSplitKeys) ? [...options.baseSplitKeys] : [];
    const requestedReplicates = normalizeBootstrapReplicateCount(options.replicates);
    const batchSize = Math.max(1, Math.min(50, Math.round(Number(options.batchSize) || 10)));
    const stabilityWindow = Math.max(1, Math.round(Number(options.stabilityWindow) || 100));
    const stabilityTolerancePercent = Number.isFinite(Number(options.stabilityTolerancePercent))
      ? Math.max(0, Number(options.stabilityTolerancePercent))
      : BOOTSTRAP_DEFAULT_STABILITY_TOLERANCE_PERCENT;

    if (labels.length !== sequences.length) {
      return Promise.reject(new Error('Bootstrap labels and sequences must have the same length.'));
    }
    if (labels.length < 3) {
      return Promise.reject(new Error('Bootstrap requires at least 3 taxa.'));
    }
    if (!baseSplitKeys.length) {
      return Promise.reject(new Error('The current tree has no internal splits that can receive bootstrap support.'));
    }

    const splitCounts: Record<string, number> = {};
    baseSplitKeys.forEach(key => { splitCounts[key] = 0; });

    const jobId = ++this.phylogeneticBootstrapJobId;
    const workerTotal = this.chooseBootstrapWorkerCount(requestedReplicates, batchSize, options.workerCount);
    const workers = Array.from({ length: workerTotal }, () => this.computer.getPhylogeneticBootstrapWorker());
    this.phylogeneticBootstrapWorkers = workers;

    return new Promise<PhylogeneticBootstrapComputeResult>((resolve, reject) => {
      let nextBatchId = 0;
      let remainingReplicates = requestedReplicates;
      let activeBatches = 0;
      let completedReplicates = 0;
      let settled = false;
      const snapshots: Array<{ replicates: number; support: Record<string, number> }> = [];

      const reportProgress = (stable: boolean, stoppedEarly: boolean): void => {
        const progress: PhylogeneticBootstrapProgress = {
          completedReplicates,
          requestedReplicates,
          progressPercent: Math.min(100, (completedReplicates / requestedReplicates) * 100),
          stoppedEarly,
          stable,
        };
        options.onProgress?.(progress);
      };

      const cleanup = (): void => {
        this.phylogeneticBootstrapCancel = null;
        this.terminatePhylogeneticBootstrapWorkers();
      };

      const finish = (stable: boolean, stoppedEarly: boolean): void => {
        if (settled) return;
        settled = true;
        const supportBySplitKey = supportPercentBySplitKey(baseSplitKeys, splitCounts, completedReplicates);
        cleanup();
        resolve({
          requestedReplicates,
          completedReplicates,
          stoppedEarly,
          stable,
          splitCounts: { ...splitCounts },
          supportBySplitKey,
        });
      };

      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };

      this.phylogeneticBootstrapCancel = () => fail(new Error('Bootstrap calculation cancelled.'));

      const maybeStopWhenStable = (): boolean => {
        if (!options.stopWhenStable || completedReplicates < stabilityWindow) {
          return false;
        }

        const currentSupport = buildSupportSnapshot(baseSplitKeys, splitCounts, completedReplicates);
        const previous = snapshots
          .filter(snapshot => snapshot.replicates > 0 && snapshot.replicates <= completedReplicates - stabilityWindow)
          .sort((a, b) => b.replicates - a.replicates)[0];

        snapshots.push({ replicates: completedReplicates, support: currentSupport });
        if (!previous) {
          return false;
        }

        return isSupportStable(baseSplitKeys, previous.support, currentSupport, stabilityTolerancePercent);
      };

      const dispatchNext = (worker: Worker): void => {
        if (settled || remainingReplicates <= 0) {
          if (!settled && activeBatches === 0 && completedReplicates >= requestedReplicates) {
            reportProgress(false, false);
            finish(false, false);
          }
          return;
        }

        const replicates = Math.min(batchSize, remainingReplicates);
        remainingReplicates -= replicates;
        activeBatches++;
        const batchId = ++nextBatchId;
        const seed = (Date.now() + jobId * 1000003 + batchId * 9176 + Math.floor(Math.random() * 0xffffffff)) >>> 0;

        worker.postMessage({
          type: 'RUN_BATCH',
          jobId,
          batchId,
          labels,
          sequences,
          baseSplitKeys,
          replicates,
          seed,
        } as PhylogeneticBootstrapWorkerRequest);
      };

      const handleBatchComplete = (worker: Worker, msg: PhylogeneticBootstrapBatchResponse): void => {
        activeBatches--;
        completedReplicates += msg.replicates;
        mergeSplitCounts(splitCounts, msg.splitCounts, baseSplitKeys);

        const stable = maybeStopWhenStable();
        const stoppedEarly = stable && completedReplicates < requestedReplicates;
        reportProgress(stable, stoppedEarly);

        if (stable) {
          finish(true, stoppedEarly);
          return;
        }

        if (remainingReplicates <= 0 && activeBatches === 0) {
          finish(false, false);
          return;
        }

        dispatchNext(worker);
      };

      const handleWorkerMessage = (worker: Worker, event: MessageEvent<PhylogeneticBootstrapWorkerResponse>): void => {
        const msg = event.data;
        if (!msg || msg.jobId !== jobId || settled) return;

        if (msg.type === 'ERROR') {
          const error = msg as PhylogeneticBootstrapErrorResponse;
          fail(new Error(error.message));
          return;
        }

        handleBatchComplete(worker, msg);
      };

      workers.forEach(worker => {
        worker.addEventListener('message', (event: MessageEvent<PhylogeneticBootstrapWorkerResponse>) => {
          handleWorkerMessage(worker, event);
        });
        worker.addEventListener('error', (error: ErrorEvent) => {
          fail(new Error(error.message || 'Phylogenetic bootstrap worker failed.'));
        });
      });

      reportProgress(false, false);
      workers.forEach(dispatchNext);
    });
  }

  public computeNetworkStatistics(request: NetworkStatisticsRequest): Promise<NetworkStatisticsResult> {
    return new Promise<NetworkStatisticsResult>((resolve, reject) => {
      const statisticsWorker = this.computer.getNetworkStatisticsWorker() as unknown as Worker;
      statisticsWorker.postMessage(request);

      const sub = this.fromWorker(statisticsWorker).subscribe({
        next: (response: MessageEvent<any>) => {
          try {
            const decoder = new TextDecoder('utf-8');
            const result = JSON.parse(decoder.decode(new Uint8Array(response.data.networkStatistics)));
            resolve(result);
          } catch (error) {
            reject(error);
          } finally {
            statisticsWorker.terminate();
            sub.unsubscribe();
          }
        },
        error: (error) => {
          reject(error);
          statisticsWorker.terminate();
          sub.unsubscribe();
        }
      });
    });
  }

  public computeClusterPriorities(request: ClusterPriorityRequest): Promise<ClusterPrioritySnapshot> {
    return new Promise<ClusterPrioritySnapshot>((resolve, reject) => {
      const worker = this.computer.getClusterPrioritizationWorker() as unknown as Worker;
      worker.postMessage(request);

      const sub = this.fromWorker(worker).subscribe({
        next: (response: MessageEvent<any>) => {
          try {
            const decoder = new TextDecoder('utf-8');
            const result = JSON.parse(decoder.decode(new Uint8Array(response.data.clusterPrioritization)));
            resolve(result);
          } catch (error) {
            reject(error);
          } finally {
            worker.terminate();
            sub.unsubscribe();
          }
        },
        error: (error) => {
          reject(error);
          worker.terminate();
          sub.unsubscribe();
        },
      });
    });
  }

  // ─── Patristic Distance Engine ───────────────────────────────────────────

  /** Currently active patristic job ID for cancellation. */
  private patristicJobId = 0;
  /** Leaf names from the last initialized tree (set by TREE_READY). */
  private patristicLeafNames: string[] = [];
  private patristicNewickString = '';
  private patristicGeneratedMaxThreshold = -Infinity;
  private patristicOrigin: string[] = ['Newick Tree'];
  private patristicDistanceOrigin = 'Newick Tree';
  private patristicTreeInitCount = 0;
  private patristicGuardrailFallbackThresholds = new Set<string>();

  private normalizePatristicNewickCacheKey(newickString: string): string {
    return typeof newickString === 'string' ? newickString.trim() : '';
  }

  private hasCachedPatristicTree(newickString: string): boolean {
    return this.patristicLeafNames.length > 0
      && this.normalizePatristicNewickCacheKey(newickString)
        === this.normalizePatristicNewickCacheKey(this.patristicNewickString);
  }

  private recordPatristicPerformance(session: any, patch: any): void {
    if (!session?.meta) return;
    if (!session.meta.performance) {
      session.meta.performance = {};
    }

    const current = session.meta.performance.patristic || {};
    session.meta.performance.patristic = {
      ...current,
      ...patch,
      treeInitCount: this.patristicTreeInitCount,
      updatedAt: Date.now(),
    };
  }

  private treeReadyTelemetry(treeReady: PatristicTreeReadyResponse): any {
    return {
      leafCount: treeReady.leafCount,
      nodeCount: treeReady.nodeCount,
      maxDistance: treeReady.maxDistance,
      maxRootDepth: treeReady.maxRootDepth,
      timings: treeReady.timings,
    };
  }

  private getPatristicVisibleEdgeGuardrails(session?: any): PatristicVisibleEdgeGuardrails {
    const overrides = session?.meta?.guardrails || {};
    const overrideWarning = Number(overrides.newickVisibleLinkWarningThreshold);
    const overrideRecommendedLimit = Number(
      overrides.newickAllLinksRecommendedLimit ?? overrides.newickVisibleLinkHardLimit
    );
    const overrideEmergencyLimit = Number(overrides.newickVisibleLinkEmergencyLimit);
    const recommendedLimit = Number.isFinite(overrideRecommendedLimit) && overrideRecommendedLimit > 0
      ? Math.floor(overrideRecommendedLimit)
      : DEFAULT_NEWICK_ALL_LINKS_RECOMMENDED_LIMIT;
    const emergencyLimit = Number.isFinite(overrideEmergencyLimit) && overrideEmergencyLimit > recommendedLimit
      ? Math.floor(overrideEmergencyLimit)
      : Math.max(DEFAULT_NEWICK_VISIBLE_LINK_EMERGENCY_LIMIT, recommendedLimit + 1);
    const warningThreshold = Number.isFinite(overrideWarning) && overrideWarning > 0
      ? Math.floor(overrideWarning)
      : DEFAULT_NEWICK_VISIBLE_LINK_WARNING_THRESHOLD;

    return {
      recommendedLimit,
      emergencyLimit,
      warningThreshold: Math.min(warningThreshold, recommendedLimit),
    };
  }

  private formatCount(value: number): string {
    return Math.floor(value).toLocaleString();
  }

  private buildPatristicGuardrailResult(
    threshold: number,
    matchedEdgeCount: number,
    guardrails: PatristicVisibleEdgeGuardrails,
    emergencyLimitHit: boolean,
  ): PatristicGuardrailResult | undefined {
    const recommendedLimitExceeded = matchedEdgeCount > guardrails.recommendedLimit;
    const warningHit = emergencyLimitHit || recommendedLimitExceeded || matchedEdgeCount >= guardrails.warningThreshold;
    if (!warningHit) return undefined;

    const message = emergencyLimitHit
      ? `Newick threshold ${threshold} exceeded the ${this.formatCount(guardrails.emergencyLimit)} emergency browser limit. MicrobeTrace did not add the additional Newick links for this threshold; lower the threshold or subset the tree before rendering.`
      : recommendedLimitExceeded
        ? `Newick threshold ${threshold} produced ${this.formatCount(matchedEdgeCount)} links. Overview and Detailed remain available, but showing all links exceeds the recommended ${this.formatCount(guardrails.recommendedLimit)}-link display limit and may respond more slowly.`
        : `Newick threshold ${threshold} produced ${this.formatCount(matchedEdgeCount)} links, which may render slowly in the browser.`;

    return {
      warningThreshold: guardrails.warningThreshold,
      recommendedLimit: guardrails.recommendedLimit,
      emergencyLimit: guardrails.emergencyLimit,
      recommendedLimitExceeded,
      emergencyLimitHit,
      hardLimit: guardrails.recommendedLimit,
      matchedEdgeCount,
      warningHit,
      hardLimitHit: emergencyLimitHit,
      threshold,
      message,
    };
  }

  private clearPatristicGuardrailWarnings(session: any, thresholdToKeep?: number): void {
    if (!session || !Array.isArray(session.warnings)) return;

    session.warnings = session.warnings.filter((warning: any) => {
      if (warning?.type !== 'newick-visible-link-guardrail') {
        return true;
      }

      return thresholdToKeep !== undefined && Number(warning.threshold) === Number(thresholdToKeep);
    });
  }

  private recordPatristicGuardrailWarning(session: any, guardrail?: PatristicGuardrailResult): void {
    // Recommended-limit guidance is rendered locally by the 2D Link detail
    // control. Reserve the global warning banner for a generation failure.
    if (!session || !guardrail?.message || !guardrail.emergencyLimitHit) {
      this.clearPatristicGuardrailWarnings(session);
      return;
    }

    if (!Array.isArray(session.warnings)) {
      session.warnings = [];
    }

    const id = `newick-visible-link-guardrail-${guardrail.threshold}-${guardrail.emergencyLimit}`;
    const existingIndex = session.warnings.findIndex((warning: any) => warning?.id === id);
    const warning = {
      id,
      type: 'newick-visible-link-guardrail',
      severity: guardrail.emergencyLimitHit ? 'error' : 'warning',
      message: guardrail.message,
      threshold: guardrail.threshold,
      matchedEdgeCount: guardrail.matchedEdgeCount,
      warningThreshold: guardrail.warningThreshold,
      hardLimit: guardrail.hardLimit,
      hardLimitHit: guardrail.hardLimitHit,
      recommendedLimit: guardrail.recommendedLimit,
      recommendedLimitExceeded: guardrail.recommendedLimitExceeded,
      emergencyLimit: guardrail.emergencyLimit,
      emergencyLimitHit: guardrail.emergencyLimitHit,
      fallbackApplied: guardrail.fallbackApplied,
      fallbackLinkCount: guardrail.fallbackLinkCount,
      fallbackType: guardrail.fallbackType,
      updatedAt: Date.now(),
    };

    if (existingIndex >= 0) {
      session.warnings[existingIndex] = warning;
    } else {
      session.warnings.push(warning);
    }
  }

  private getPatristicNearestNeighborEpsilon(session?: any): number {
    const rawEpsilon = Number(session?.style?.widgets?.["filtering-epsilon"]);
    return Number.isFinite(rawEpsilon) ? Math.pow(10, rawEpsilon) : 0;
  }

  private buildPatristicGuardrailFallbackKey(
    threshold: number,
    distanceOrigin: string,
    hardLimit: number
  ): string {
    return `${distanceOrigin}|${threshold}|${hardLimit}`;
  }

  private linkHasDistanceOrigin(link: any, distanceOrigin: string): boolean {
    if (!link?.hasDistance) {
      return false;
    }

    if (link.distanceOrigin === distanceOrigin) {
      return true;
    }

    return Array.isArray(link.distanceOrigins) && link.distanceOrigins.includes(distanceOrigin);
  }

  private hasExistingPatristicDistanceLinks(session: any, distanceOrigin: string): boolean {
    return Array.isArray(session?.data?.links)
      && session.data.links.some((link: any) => this.linkHasDistanceOrigin(link, distanceOrigin));
  }

  private async mergePatristicNearestNeighborBackbone(
    addLink: (link: any, check: any) => number,
    filterXSS: (s: string) => string,
    session?: any,
    options: ComputePatristicOptions = {}
  ): Promise<NonNullable<PatristicMergeResult['fallback']>> {
    const leafNames = this.patristicLeafNames.map(filterXSS);
    const origin = options.origin?.length ? options.origin : this.patristicOrigin;
    const distanceOrigin = options.distanceOrigin || this.patristicDistanceOrigin;
    const check = options.check ?? true;
    const epsilon = this.getPatristicNearestNeighborEpsilon(session);

    return new Promise((resolve, reject) => {
      let newLinks = 0;
      let totalLinks = 0;
      let selectedLinks = 0;
      let finalTimings: PatristicNearestNeighborBatchResponse['timings'] | undefined;

      this.buildPatristicNearestNeighborEdges(epsilon, options.batchSize).subscribe({
        next: (batch) => {
          const n = batch.sources.length;
          for (let k = 0; k < n; k++) {
            newLinks += addLink({
              source: leafNames[batch.sources[k]],
              target: leafNames[batch.targets[k]],
              origin: [...origin],
              distance: batch.distances[k],
              distanceOrigin,
              hasDistance: true,
              nn: true,
            }, check);
            totalLinks++;
            selectedLinks++;
          }
          if (batch.done) {
            finalTimings = batch.timings;
          }
        },
        error: (err) => reject(err),
        complete: () => {
          resolve({
            type: 'nearest-neighbor-backbone',
            newLinks,
            totalLinks,
            selectedLinks,
            epsilon,
            timings: finalTimings,
          });
        },
      });
    });
  }

  private getPatristicThresholdAnalysisPairLimit(session?: any): number {
    const overrideLimit = Number(session?.meta?.guardrails?.newickThresholdAnalysisPairLimit);
    return Number.isFinite(overrideLimit) && overrideLimit > 0
      ? Math.floor(overrideLimit)
      : DEFAULT_NEWICK_THRESHOLD_ANALYSIS_PAIR_LIMIT;
  }

  /**
   * Initialize the patristic engine with a Newick string.
   * This preprocesses the tree (flatten, LCA build) in the worker.
   * The preprocessing is cached in the worker across threshold changes.
   *
   * @returns Promise that resolves with tree metadata when ready.
   */
  public initPatristicTree(newickString: string): Promise<PatristicTreeReadyResponse> {
    return new Promise((resolve, reject) => {
      const worker = this.computer.getPatristicWorker();
      const jobId = ++this.patristicJobId;

      const handler = (event: MessageEvent<PatristicWorkerResponse>) => {
        const msg = event.data;
        if (msg.jobId !== jobId) return;

        switch (msg.type) {
          case 'TREE_READY':
            this.patristicLeafNames = msg.leafNames;
            this.patristicNewickString = newickString;
            this.patristicGeneratedMaxThreshold = -Infinity;
            this.patristicGuardrailFallbackThresholds.clear();
            this.patristicTreeInitCount++;
            worker.removeEventListener('message', handler);
            resolve(msg);
            break;
          case 'ERROR':
            worker.removeEventListener('message', handler);
            reject(new Error(msg.message));
            break;
          // Ignore PROGRESS for now
        }
      };

      worker.addEventListener('message', handler);
      worker.postMessage({
        type: 'INIT_TREE',
        jobId,
        newickString,
      } as PatristicWorkerRequest);
    });
  }

  /**
   * Request thresholded patristic edges from the worker.
   * The tree must have been initialized via initPatristicTree() first.
   *
   * Streams edge batches as an Observable. Each batch contains:
   * - sources: Uint32Array of leaf indices
   * - targets: Uint32Array of leaf indices
   * - distances: Float32Array of patristic distances
   * - done: boolean indicating if this is the last batch
   *
   * Use getPatristicLeafNames() to map leaf indices to node IDs.
   *
   * @param threshold - Maximum patristic distance to include
   * @param maxEdges - Optional cap on total edges
   * @param batchSize - Edges per batch (default 10000)
   * @returns Observable of edge batches
   */
  public buildPatristicEdges(
    threshold: number,
    maxEdges?: number,
    batchSize?: number
  ): Observable<PatristicEdgeBatchResponse> {
    const subject = new Subject<PatristicEdgeBatchResponse>();
    const worker = this.computer.getPatristicWorker();
    const jobId = ++this.patristicJobId;

    const handler = (event: MessageEvent<PatristicWorkerResponse>) => {
      const msg = event.data;
      if (msg.jobId !== jobId) return;

      switch (msg.type) {
        case 'EDGE_BATCH':
          subject.next(msg);
          if (msg.done) {
            worker.removeEventListener('message', handler);
            subject.complete();
          }
          break;
        case 'ERROR':
          worker.removeEventListener('message', handler);
          subject.error(new Error(msg.message));
          break;
        // Ignore PROGRESS for now (can be added to a separate subject)
      }
    };

    worker.addEventListener('message', handler);
    worker.postMessage({
      type: 'BUILD_EDGES',
      jobId,
      threshold,
      maxEdges,
      batchSize,
    } as PatristicWorkerRequest);

    return subject.asObservable();
  }

  private buildPatristicMstEdges(): Observable<PatristicEdgeBatchResponse> {
    const subject = new Subject<PatristicEdgeBatchResponse>();
    const worker = this.computer.getPatristicWorker();
    const jobId = ++this.patristicJobId;

    const handler = (event: MessageEvent<PatristicWorkerResponse>) => {
      const msg = event.data;
      if (msg.jobId !== jobId) return;

      if (msg.type === 'EDGE_BATCH') {
        subject.next(msg);
        if (msg.done) {
          worker.removeEventListener('message', handler);
          subject.complete();
        }
      } else if (msg.type === 'ERROR') {
        worker.removeEventListener('message', handler);
        subject.error(new Error(msg.message));
      }
    };

    worker.addEventListener('message', handler);
    worker.postMessage({ type: 'BUILD_MST_EDGES', jobId } as PatristicWorkerRequest);
    return subject.asObservable();
  }

  public buildPatristicNearestNeighborEdges(
    epsilon: number,
    batchSize?: number
  ): Observable<PatristicNearestNeighborBatchResponse> {
    const subject = new Subject<PatristicNearestNeighborBatchResponse>();
    const worker = this.computer.getPatristicWorker();
    const jobId = ++this.patristicJobId;

    const handler = (event: MessageEvent<PatristicWorkerResponse>) => {
      const msg = event.data;
      if (msg.jobId !== jobId) return;

      switch (msg.type) {
        case 'NN_EDGE_BATCH':
          subject.next(msg);
          if (msg.done) {
            worker.removeEventListener('message', handler);
            subject.complete();
          }
          break;
        case 'ERROR':
          worker.removeEventListener('message', handler);
          subject.error(new Error(msg.message));
          break;
        // Ignore PROGRESS for now
      }
    };

    worker.addEventListener('message', handler);
    worker.postMessage({
      type: 'BUILD_NEAREST_NEIGHBOR_EDGES',
      jobId,
      epsilon,
      batchSize,
    } as PatristicWorkerRequest);

    return subject.asObservable();
  }

  public setPatristicMetadata(origin?: string[], distanceOrigin?: string): void {
    if (origin?.length) {
      this.patristicOrigin = [...origin];
    }
    if (distanceOrigin) {
      this.patristicDistanceOrigin = distanceOrigin;
    }
  }

  private async mergePatristicEdges(
    threshold: number,
    addLink: (link: any, check: any) => number,
    filterXSS: (s: string) => string,
    session?: any,
    options: ComputePatristicOptions = {}
  ): Promise<PatristicMergeResult> {
    const leafNames = this.patristicLeafNames.map(filterXSS);
    const origin = options.origin?.length ? options.origin : this.patristicOrigin;
    const distanceOrigin = options.distanceOrigin || this.patristicDistanceOrigin;
    const check = options.check ?? true;
    const edgeStart = Date.now();
    const guardrails = this.getPatristicVisibleEdgeGuardrails(session);
    const usingEmergencyLimit = options.maxEdges === undefined;
    const effectiveMaxEdges = usingEmergencyLimit ? guardrails.emergencyLimit + 1 : options.maxEdges;

    return new Promise((resolve, reject) => {
      let newLinks = 0;
      let totalLinks = 0;
      let finalTimings: PatristicEdgeBatchResponse['timings'] | undefined;
      const pendingLinks: any[] = [];

      this.buildPatristicEdges(threshold, effectiveMaxEdges, options.batchSize).subscribe({
        next: (batch) => {
          const n = batch.sources.length;
          for (let k = 0; k < n; k++) {
            const sourceIdx = batch.sources[k];
            const targetIdx = batch.targets[k];
            pendingLinks.push({
              source: leafNames[sourceIdx],
              target: leafNames[targetIdx],
              origin: [...origin],
              distance: batch.distances[k],
              distanceOrigin,
              hasDistance: true,
            });
          }
          if (batch.done) {
            finalTimings = batch.timings;
          }
        },
        error: (err) => reject(err),
        complete: async () => {
          const matchedEdgeCount = finalTimings?.emittedEdgeCount ?? pendingLinks.length;
          const emergencyLimitHit =
            (usingEmergencyLimit && Boolean(finalTimings?.maxEdgesHit)) ||
            matchedEdgeCount > guardrails.emergencyLimit;
          let guardrail = this.buildPatristicGuardrailResult(
            threshold,
            matchedEdgeCount,
            guardrails,
            emergencyLimitHit,
          );
          let fallback: PatristicMergeResult['fallback'];

          if (!emergencyLimitHit) {
            for (const link of pendingLinks) {
              newLinks += addLink(link, check);
              totalLinks++;
            }
            this.patristicGeneratedMaxThreshold = Math.max(
              this.patristicGeneratedMaxThreshold,
              threshold
            );
          } else if (!this.hasExistingPatristicDistanceLinks(session, distanceOrigin)) {
            try {
              fallback = await this.mergePatristicNearestNeighborBackbone(
                addLink,
                filterXSS,
                session,
                options
              );
              newLinks = fallback.newLinks;
              totalLinks = fallback.totalLinks;
              this.patristicGuardrailFallbackThresholds.add(
                this.buildPatristicGuardrailFallbackKey(threshold, distanceOrigin, guardrails.emergencyLimit)
              );

              if (guardrail) {
                guardrail = {
                  ...guardrail,
                  fallbackApplied: true,
                  fallbackLinkCount: fallback.totalLinks,
                  fallbackType: fallback.type,
                  message: `${guardrail.message} MicrobeTrace rendered a nearest-neighbor tree backbone instead so the 2D network is not blank.`,
                };
              }
            } catch (fallbackError) {
              reject(fallbackError);
              return;
            }
          }

          this.recordPatristicGuardrailWarning(session, guardrail);

          if (session?.debugMode) {
            console.log(
              'Patristic edge generation + merge time:',
              (Date.now() - edgeStart).toLocaleString(),
              'ms',
              `(${totalLinks} edges added below threshold ${threshold}${fallback ? ' via nearest-neighbor fallback' : ''})`
            );
          }
          this.recordPatristicPerformance(session, {
            edgeGeneration: {
              threshold,
              newLinks,
              totalLinks,
              matchedEdgeCount,
              mergeMs: Date.now() - edgeStart,
              timings: finalTimings,
              guardrail,
              fallback,
            },
          });
          resolve({ newLinks, totalLinks, leafNames, guardrail, fallback });
        },
      });
    });
  }

  /**
   * Convenience method: Initialize tree and build edges in one call.
   * Returns all qualifying edges as flat arrays once complete.
   *
   * This is the main integration point for files-plugin.component.ts.
   *
   * @param newickString - Newick format tree string
   * @param threshold - Maximum patristic distance to include
   * @param addLink - Callback to add each link to session (CommonService.addLink)
   * @param filterXSS - Callback to sanitize leaf names
   * @param session - Session object for debug logging
   * @returns Promise resolving to { newLinks, totalLinks, leafNames }
   */
  public async computePatristicEdges(
    newickString: string,
    threshold: number,
    addLink: (link: any, check: any) => number,
    filterXSS: (s: string) => string,
    session?: any,
    options: ComputePatristicOptions = {}
  ): Promise<PatristicMergeResult & { treeReady: PatristicTreeReadyResponse }> {
    const start = Date.now();
    this.setPatristicMetadata(options.origin, options.distanceOrigin);

    // Step 1: Initialize tree (flatten + LCA)
    const treeReady = await this.initPatristicTree(newickString);
    this.recordPatristicPerformance(session, {
      treeReady: this.treeReadyTelemetry(treeReady),
    });

    if (session?.debugMode) {
      console.log(
        'Patristic tree preprocessing time:',
        (Date.now() - start).toLocaleString(),
        'ms',
        `(${treeReady.leafCount} leaves, ${treeReady.nodeCount} nodes)`
      );
    }

    // Step 2: Stream thresholded edges
    const merged = await this.mergePatristicEdges(
      threshold,
      addLink,
      filterXSS,
      session,
      { ...options, check: options.check ?? false }
    );
    return { ...merged, treeReady };
  }

  public async computePatristicNearestNeighborEdges(
    newickString: string,
    addLink: (link: any, check: any) => number,
    filterXSS: (s: string) => string,
    session: any,
    temp: any,
    options: ComputePatristicOptions = {}
  ): Promise<PatristicNearestNeighborMergeResult & { treeReady?: PatristicTreeReadyResponse }> {
    if (!newickString) {
      return {
        newLinks: 0,
        totalLinks: 0,
        selectedLinks: 0,
        leafNames: [],
      };
    }

    const start = Date.now();
    this.setPatristicMetadata(options.origin, options.distanceOrigin);

    let treeReady: PatristicTreeReadyResponse | undefined;
    if (!this.hasCachedPatristicTree(newickString)) {
      treeReady = await this.initPatristicTree(newickString);
      this.recordPatristicPerformance(session, {
        treeReady: this.treeReadyTelemetry(treeReady),
      });
    }

    const leafNames = this.patristicLeafNames.map(filterXSS);
    const origin = options.origin?.length ? options.origin : this.patristicOrigin;
    const distanceOrigin = options.distanceOrigin || this.patristicDistanceOrigin;
    const check = options.check ?? true;
    const rawEpsilon = Number(session?.style?.widgets?.["filtering-epsilon"]);
    const epsilon = Number.isFinite(rawEpsilon) ? Math.pow(10, rawEpsilon) : 0;

    for (const link of session?.data?.links || []) {
      link.nn = false;
    }

    return new Promise((resolve, reject) => {
      let newLinks = 0;
      let totalLinks = 0;
      let selectedLinks = 0;
      let finalTimings: PatristicNearestNeighborBatchResponse['timings'] | undefined;

      this.buildPatristicNearestNeighborEdges(epsilon, options.batchSize).subscribe({
        next: (batch) => {
          const n = batch.sources.length;
          for (let k = 0; k < n; k++) {
            const source = leafNames[batch.sources[k]];
            const target = leafNames[batch.targets[k]];
            const link = {
              source,
              target,
              origin: [...origin],
              distance: batch.distances[k],
              distanceOrigin,
              hasDistance: true,
            };
            newLinks += addLink(link, check);
            totalLinks++;
            selectedLinks++;

            const normalizedLink =
              temp?.matrix?.[source]?.[target] ??
              temp?.matrix?.[target]?.[source];
            if (normalizedLink) {
              normalizedLink.nn = true;
            }
          }
          if (batch.done) {
            finalTimings = batch.timings;
          }
        },
        error: (err) => reject(err),
        complete: () => {
          if (session?.debugMode) {
            console.log(
              'Patristic nearest-neighbor generation + merge time:',
              (Date.now() - start).toLocaleString(),
              'ms',
              `(${selectedLinks} selected Newick edges)`
            );
          }
          this.recordPatristicPerformance(session, {
            nearestNeighbor: {
              epsilon,
              newLinks,
              totalLinks,
              selectedLinks,
              mergeMs: Date.now() - start,
              timings: finalTimings,
            },
          });
          resolve({ newLinks, totalLinks, selectedLinks, leafNames, treeReady });
        },
      });
    });
  }

  public async ensurePatristicEdgesForThreshold(
    threshold: number,
    addLink: (link: any, check: any) => number,
    filterXSS: (s: string) => string,
    session?: any,
    options: ComputePatristicOptions & { newickString?: string } = {}
  ): Promise<PatristicMergeResult | null> {
    const newickString = options.newickString || this.patristicNewickString;
    if (!newickString || !Number.isFinite(threshold) || threshold < 0) {
      return null;
    }

    this.setPatristicMetadata(options.origin, options.distanceOrigin);
    const distanceOrigin = options.distanceOrigin || this.patristicDistanceOrigin;
    const guardrails = this.getPatristicVisibleEdgeGuardrails(session);
    const fallbackKey = this.buildPatristicGuardrailFallbackKey(
      threshold,
      distanceOrigin,
      guardrails.emergencyLimit
    );

    if (!this.hasCachedPatristicTree(newickString)) {
      const treeReady = await this.initPatristicTree(newickString);
      this.recordPatristicPerformance(session, {
        treeReady: this.treeReadyTelemetry(treeReady),
      });
    }

    if (
      this.patristicGuardrailFallbackThresholds.has(fallbackKey) &&
      this.hasExistingPatristicDistanceLinks(session, distanceOrigin)
    ) {
      return {
        newLinks: 0,
        totalLinks: 0,
        leafNames: this.patristicLeafNames.map(filterXSS),
      };
    }

    if (threshold <= this.patristicGeneratedMaxThreshold) {
      this.clearPatristicGuardrailWarnings(session, threshold);
      return {
        newLinks: 0,
        totalLinks: 0,
        leafNames: this.patristicLeafNames.map(filterXSS),
      };
    }

    return this.mergePatristicEdges(
      threshold,
      addLink,
      filterXSS,
      session,
      { ...options, check: options.check ?? true }
    );
  }

  public collectPatristicDistanceAnalysisEdges(
    session?: any,
    options: { maxPairs?: number; batchSize?: number } = {}
  ): Promise<PatristicDistanceAnalysisResult> {
    const leafCount = this.patristicLeafNames.length;
    const totalPairs = (leafCount * (leafCount - 1)) / 2;
    const maxPairs = Number.isFinite(Number(options.maxPairs))
      ? Number(options.maxPairs)
      : this.getPatristicThresholdAnalysisPairLimit(session);

    if (!leafCount || totalPairs <= 0) {
      return Promise.resolve({ edges: [], totalPairs, skipped: false, method: 'all-pairs' });
    }

    if (totalPairs > maxPairs) {
      return new Promise((resolve, reject) => {
        const edges: PatristicAnalysisEdge[] = [];
        this.buildPatristicMstEdges().subscribe({
          next: (batch) => {
            for (let k = 0; k < batch.sources.length; k++) {
              edges.push({
                sourceIndex: batch.sources[k],
                targetIndex: batch.targets[k],
                value: batch.distances[k],
              });
            }
          },
          error: (err) => reject(err),
          complete: () => resolve({ edges, totalPairs, skipped: false, method: 'mst' }),
        });
      });
    }

    return new Promise((resolve, reject) => {
      const edges: PatristicAnalysisEdge[] = [];

      this.buildPatristicEdges(Number.POSITIVE_INFINITY, totalPairs + 1, options.batchSize).subscribe({
        next: (batch) => {
          const n = batch.sources.length;
          for (let k = 0; k < n; k++) {
            edges.push({
              sourceIndex: batch.sources[k],
              targetIndex: batch.targets[k],
              value: batch.distances[k],
            });
          }
        },
        error: (err) => reject(err),
        complete: () => resolve({ edges, totalPairs, skipped: false, method: 'all-pairs' }),
      });
    });
  }

  public async findMaxRenderablePatristicThresholdIndex(
    thresholds: number[],
    session?: any,
  ): Promise<{ index: number; hardLimit: number }> {
    const hardLimit = this.getPatristicVisibleEdgeGuardrails(session).recommendedLimit;
    let low = 0;
    let high = thresholds.length - 1;
    let index = -1;

    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const edgeCount = await new Promise<number>((resolve, reject) => {
        let count = 0;
        this.buildPatristicEdges(thresholds[middle], hardLimit + 1).subscribe({
          next: (batch) => { count += batch.sources.length; },
          error: reject,
          complete: () => resolve(count),
        });
      });

      if (edgeCount <= hardLimit) {
        index = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }

    return { index, hardLimit };
  }

  /**
   * Cancel any active patristic computation.
   */
  public cancelPatristicJob(): void {
    const worker = this.computer.getPatristicWorker();
    worker.postMessage({
      type: 'CANCEL',
      jobId: this.patristicJobId,
    } as PatristicWorkerRequest);
  }

  /**
   * Get leaf names from the last initialized patristic tree.
   * Useful for mapping leaf indices in edge batches to node IDs.
   */
  public getPatristicLeafNames(): string[] {
    return this.patristicLeafNames;
  }

  /**
   * Terminate the patristic worker entirely.
   * Call when loading a new session or cleaning up.
   */
  public terminatePatristicWorker(): void {
    this.computer.terminatePatristicWorker();
    this.patristicLeafNames = [];
    this.patristicNewickString = '';
    this.patristicGeneratedMaxThreshold = -Infinity;
    this.patristicGuardrailFallbackThresholds.clear();
    this.patristicTreeInitCount = 0;
  }
}
