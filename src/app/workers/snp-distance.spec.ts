import { snpDistance, TN93_GAP_CODE } from './snp-distance';

describe('SNP distance', () => {
  it('includes a mismatch at the final aligned column', () => {
    const source = new Uint8Array([0, 1, 2, 0]);
    const target = new Uint8Array([0, 1, 2, 3]);

    expect(snpDistance(source, target)).toBe(1);
  });

  it('ignores a gap without shifting the remaining aligned columns', () => {
    const source = new Uint8Array([0, TN93_GAP_CODE, 2, 0]);
    const target = new Uint8Array([0, 1, 2, 3]);

    expect(snpDistance(source, target)).toBe(1);
  });

  it('ignores a terminal gap on either sequence', () => {
    const source = new Uint8Array([0, 1, 2, TN93_GAP_CODE]);
    const target = new Uint8Array([0, 1, 2, 3]);

    expect(snpDistance(source, target)).toBe(0);
    expect(snpDistance(target, source)).toBe(0);
  });
});
