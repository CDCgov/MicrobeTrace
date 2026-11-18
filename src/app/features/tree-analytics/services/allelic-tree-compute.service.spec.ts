import { AllelicTreeComputeService } from './allelic-tree-compute.service';

describe('AllelicTreeComputeService', () => {
  const profileText = 'sample_id,a,b\nS1,1,2\nS2,1,3\n';
  let workerDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    workerDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: undefined });
  });

  afterEach(() => {
    if (workerDescriptor) Object.defineProperty(globalThis, 'Worker', workerDescriptor);
    else delete (globalThis as any).Worker;
  });

  it('reports the real build stages in order in its non-worker fallback', async () => {
    const stages: string[] = [];
    const build = new AllelicTreeComputeService().build(
      profileText,
      { sourceFileName: 'profiles.csv', sampleIdColumn: 'sample_id', locusColumns: ['a', 'b'] },
      progress => stages.push(progress.stage),
    );
    await build.result;
    expect(stages).toEqual(['parsing', 'collapsing', 'distances', 'topology', 'layout']);
  });

  it('rejects a queued fallback build when it is cancelled', async () => {
    const build = new AllelicTreeComputeService().build(
      profileText,
      { sourceFileName: 'profiles.csv', sampleIdColumn: 'sample_id', locusColumns: ['a', 'b'] },
    );
    build.cancel();
    await expectAsync(build.result).toBeRejectedWithError('Allelic tree calculation was cancelled.');
  });
});
