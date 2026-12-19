/**
 * Dense linear system solver using Gaussian elimination with partial pivoting.
 */
export class DenseMatrix {
  readonly n: number;
  readonly a: Float64Array;
  readonly b: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.a = new Float64Array(n * n);
    this.b = new Float64Array(n);
  }

  clear(): void {
    this.a.fill(0);
    this.b.fill(0);
  }

  addA(row: number, col: number, value: number): void {
    if (row < 0 || col < 0) return;
    this.a[row * this.n + col] += value;
  }

  addB(row: number, value: number): void {
    if (row < 0) return;
    this.b[row] += value;
  }

  /**
   * Solve A * x = b in-place (modifies a and b) and writes solution into out.
   * Returns false if matrix is numerically singular.
   */
  solve(out: Float64Array): boolean {
    const n = this.n;
    const a = this.a;
    const b = this.b;

    for (let k = 0; k < n; k++) {
      // Partial pivot
      let pivotRow = k;
      let pivotAbs = Math.abs(a[k * n + k]);
      for (let i = k + 1; i < n; i++) {
        const v = Math.abs(a[i * n + k]);
        if (v > pivotAbs) {
          pivotAbs = v;
          pivotRow = i;
        }
      }

      if (pivotAbs < 1e-18 || !Number.isFinite(pivotAbs)) {
        return false;
      }

      if (pivotRow !== k) {
        for (let j = k; j < n; j++) {
          const tmp = a[k * n + j];
          a[k * n + j] = a[pivotRow * n + j];
          a[pivotRow * n + j] = tmp;
        }
        const tb = b[k];
        b[k] = b[pivotRow];
        b[pivotRow] = tb;
      }

      const diag = a[k * n + k];
      const invDiag = 1 / diag;
      for (let i = k + 1; i < n; i++) {
        const factor = a[i * n + k] * invDiag;
        if (factor === 0) continue;
        a[i * n + k] = 0;
        const rowI = i * n;
        const rowK = k * n;
        for (let j = k + 1; j < n; j++) {
          a[rowI + j] -= factor * a[rowK + j];
        }
        b[i] -= factor * b[k];
      }
    }

    // Back substitution
    for (let i = n - 1; i >= 0; i--) {
      let sum = b[i];
      const rowI = i * n;
      for (let j = i + 1; j < n; j++) {
        sum -= a[rowI + j] * out[j];
      }
      const diag = a[rowI + i];
      const val = sum / diag;
      if (!Number.isFinite(val)) return false;
      out[i] = val;
    }

    return true;
  }
}

/**
 * Factor a constant symmetric positive-definite matrix once (LU with partial pivoting)
 * for fast repeated right-hand-side solves (used by per-wire KCL solver).
 */
export class CachedLU {
  readonly n: number;
  private readonly lu: Float64Array;
  private readonly piv: Int32Array;
  readonly valid: boolean;

  constructor(n: number, data: Float64Array) {
    this.n = n;
    this.lu = new Float64Array(data);
    this.piv = new Int32Array(n);
    for (let i = 0; i < n; i++) this.piv[i] = i;

    let ok = true;
    const lu = this.lu;
    for (let k = 0; k < n; k++) {
      let pivotRow = k;
      let pivotAbs = Math.abs(lu[k * n + k]);
      for (let i = k + 1; i < n; i++) {
        const v = Math.abs(lu[i * n + k]);
        if (v > pivotAbs) {
          pivotAbs = v;
          pivotRow = i;
        }
      }
      if (pivotAbs < 1e-18 || !Number.isFinite(pivotAbs)) {
        ok = false;
        break;
      }
      if (pivotRow !== k) {
        const tp = this.piv[k];
        this.piv[k] = this.piv[pivotRow];
        this.piv[pivotRow] = tp;
        for (let j = 0; j < n; j++) {
          const tmp = lu[k * n + j];
          lu[k * n + j] = lu[pivotRow * n + j];
          lu[pivotRow * n + j] = tmp;
        }
      }
      const diag = lu[k * n + k];
      for (let i = k + 1; i < n; i++) {
        const f = lu[i * n + k] / diag;
        lu[i * n + k] = f;
        for (let j = k + 1; j < n; j++) {
          lu[i * n + j] -= f * lu[k * n + j];
        }
      }
    }
    this.valid = ok;
  }

  solve(rhs: Float64Array, out: Float64Array): void {
    const n = this.n;
    const lu = this.lu;
    for (let i = 0; i < n; i++) {
      out[i] = rhs[this.piv[i]];
    }
    for (let i = 1; i < n; i++) {
      let sum = out[i];
      for (let j = 0; j < i; j++) {
        sum -= lu[i * n + j] * out[j];
      }
      out[i] = sum;
    }
    for (let i = n - 1; i >= 0; i--) {
      let sum = out[i];
      for (let j = i + 1; j < n; j++) {
        sum -= lu[i * n + j] * out[j];
      }
      out[i] = sum / lu[i * n + i];
    }
  }
}
