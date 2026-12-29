/** One validation problem: a JSON Pointer and the schema keyword that failed. */

export interface ValidationError {
  pointer: string;
  keyword: string;
  message?: string;
}
