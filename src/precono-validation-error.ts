/** Raised when a Precono model fails validation. */

import type { ValidationError } from "./validation-error.js";

export class PreconoValidationError extends Error {
  readonly errors: ValidationError[];

  constructor(errors: ValidationError[]) {
    const summary = errors
      .map((error) => `${error.pointer === "" ? "/" : error.pointer} [${error.keyword}]`)
      .join(", ");
    super(`Precono validation failed: ${summary}`);
    this.name = "PreconoValidationError";
    this.errors = errors;
  }
}
