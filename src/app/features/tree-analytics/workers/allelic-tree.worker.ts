/// <reference lib="webworker" />

import { buildAllelicTreeAnalysis } from '../analysis/allelic-analysis';
import {
  AllelicTreeWorkerRequest,
  AllelicTreeWorkerResponse,
} from '../models/allelic-analysis.models';

const cancelledJobs = new Set<number>();

function post(response: AllelicTreeWorkerResponse): void {
  postMessage(response);
}

addEventListener('message', ({ data }: MessageEvent<AllelicTreeWorkerRequest>) => {
  if (data.type === 'CANCEL') {
    cancelledJobs.add(data.jobId);
    return;
  }

  const { jobId } = data;
  cancelledJobs.delete(jobId);
  try {
    post({ type: 'PROGRESS', jobId, stage: 'parsing', message: 'Validating samples and loci' });
    if (cancelledJobs.has(jobId)) return;
    const analysis = buildAllelicTreeAnalysis(data.text, data.options, (stage, message) => {
      post({ type: 'PROGRESS', jobId, stage, message });
    });
    if (cancelledJobs.has(jobId)) return;
    post({ type: 'COMPLETE', jobId, analysis });
  } catch (error) {
    post({
      type: 'ERROR',
      jobId,
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    cancelledJobs.delete(jobId);
  }
});
