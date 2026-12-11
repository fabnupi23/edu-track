/** Non-negative exact fraction on BigInt, used so a grade is rounded exactly once, at the end. */
export class Ratio {
  static readonly ZERO = new Ratio(0n, 1n);

  readonly numerator: bigint;
  readonly denominator: bigint;

  constructor(numerator: bigint, denominator: bigint) {
    if (denominator <= 0n) throw new RangeError("Denominator must be positive");
    if (numerator < 0n) throw new RangeError("Ratio must be non-negative");
    const divisor = gcd(numerator, denominator);
    this.numerator = numerator / divisor;
    this.denominator = denominator / divisor;
  }

  static of(numerator: number, denominator: number): Ratio {
    return new Ratio(BigInt(numerator), BigInt(denominator));
  }

  add(other: Ratio): Ratio {
    return new Ratio(
      this.numerator * other.denominator + other.numerator * this.denominator,
      this.denominator * other.denominator,
    );
  }

  multiply(other: Ratio): Ratio {
    return new Ratio(this.numerator * other.numerator, this.denominator * other.denominator);
  }

  divide(other: Ratio): Ratio {
    if (other.numerator === 0n) throw new RangeError("Division by zero");
    return new Ratio(this.numerator * other.denominator, this.denominator * other.numerator);
  }

  /** Rounds `this * factor` to the nearest integer, halves away from zero (half-up). */
  roundScaled(factor: number): number {
    const scaled = this.numerator * BigInt(factor);
    return Number((2n * scaled + this.denominator) / (2n * this.denominator));
  }
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a;
  let y = b;
  while (y !== 0n) {
    [x, y] = [y, x % y];
  }
  return x === 0n ? 1n : x;
}
