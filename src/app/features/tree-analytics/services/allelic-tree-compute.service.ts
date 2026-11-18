import { Injectable } from '@angular/core';
import { buildAllelicTreeAnalysis } from '../analysis/allelic-analysis';
import {
  AllelicTreeAnalysisV1,
  AllelicTreeBuildOptions,
  AllelicTreeWorkerRequest,
  AllelicTreeWorkerResponse,
} from '../models/allelic-analysis.models';

export interface AllelicTreeBuildProgress {
  stage: string;
  message: string;
}

export interface AllelicTreeBuildHandle {
  jobId: number;
  result: Promise<AllelicTreeAnalysisV1>;
  cancel: () => void;
}

@Injectable({ providedIn: 'root' })
export class AllelicTreeComputeService {
  private nextJobId = 1;

  build(
    text: string,
    options: AllelicTreeBuildOptions,
    onProgress?: (progress: AllelicTreeBuildProgress) => void,
  ): AllelicTreeBuildHandle {
    const jobId = this.nextJobId++;
    if (typeof Worker === 'undefined') {
      let cancelled = false;
      let rejectPromise: (reason?: unknown) => void = () => undefined;
      const result = new Promise<AllelicTreeAnalysisV1>((resolve, reject) => {
        rejectPromise = reject;
        Promise.resolve().then(() => {
          if (cancelled) return;
          onProgress?.({ stage: 'parsing', message: 'Validating samples and loci' });
          const analysis = buildAllelicTreeAnalysis(text, options, (stage, message) => {
            onProgress?.({ stage, message });
          });
          if (!cancelled) resolve(analysis);
        }).catch(reject);
      });
      return {
        jobId,
        result,
        cancel: () => {
          if (cancelled) return;
          cancelled = true;
          rejectPromise(new Error('Allelic tree calculation was cancelled.'));
        },
      };
    }

    const worker = new Worker(new URL('../workers/allelic-tree.worker', import.meta.url), { type: 'module' });
    let settled = false;
    let rejectPromise: (reason?: unknown) => void = () => undefined;
    const cleanup = (): void => {
      worker.terminate();
      worker.onmessage = null;
      worker.onerror = null;
    };
    const result = new Promise<AllelicTreeAnalysisV1>((resolve, reject) => {
      rejectPromise = reject;
      worker.onmessage = ({ data }: MessageEvent<AllelicTreeWorkerResponse>) => {
        if (data.jobId !== jobId) return;
        if (data.type === 'PROGRESS') {
          onProgress?.({ stage: data.stage, message: data.message });
          return;
        }
        settled = true;
        cleanup();
        if (data.type === 'COMPLETE') resolve(data.analysis);
        else reject(new Error(data.message));
      };
      worker.onerror = event => {
        settled = true;
        cleanup();
        reject(new Error(event.message || 'Allelic tree worker failed.'));
      };
      const request: AllelicTreeWorkerRequest = { type: 'BUILD', jobId, text, options };
      worker.postMessage(request);
    });

    return {
      jobId,
      result,
      cancel: () => {
        if (settled) return;
        settled = true;
        const request: AllelicTreeWorkerRequest = { type: 'CANCEL', jobId };
        worker.postMessage(request);
        cleanup();
        rejectPromise(new Error('Allelic tree calculation was cancelled.'));
      },
    };
  }
}
