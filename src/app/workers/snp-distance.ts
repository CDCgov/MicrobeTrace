/**
 * Integer code assigned to a gap by tn93.toInts().
 *
 * SNP distances are calculated on aligned columns. A gap masks only the
 * column where it occurs; it does not shift either sequence, and terminal
 * columns are compared just like every other non-gap column.
 */
export const TN93_GAP_CODE = 17;

export function snpDistance(source: Uint8Array, target: Uint8Array): number {
  const length = Math.min(source.length, target.length);
  let distance = 0;

  for (let index = 0; index < length; index += 1) {
    const sourceBase = source[index];
    const targetBase = target[index];

    if (
      sourceBase !== targetBase
      && sourceBase !== TN93_GAP_CODE
      && targetBase !== TN93_GAP_CODE
    ) {
      distance += 1;
    }
  }

  return distance;
}
