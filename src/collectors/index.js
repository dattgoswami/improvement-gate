/**
 * Collector registry. Each entry provides:
 *   - optionKeys: collector-specific config keys (anything else is a config error)
 *   - defaults(cfg): { direction | undefined, unit, precision } — an undefined
 *     direction means the user must set it explicitly
 *   - validate(cfg, addError): config-time option validation
 *   - collect(cfg, io): Promise<{ value: number, detail?: string }>
 */

import { lcov, cobertura, coverageSummary } from './coverage.js';
import { regexCount, fileSize, fileCount } from './files.js';
import { eslintJson, junit, jsonValue } from './reports.js';
import { command } from './command.js';

export { CollectorError } from './util.js';

export const registry = {
  'lcov': lcov,
  'cobertura': cobertura,
  'coverage-summary': coverageSummary,
  'json-value': jsonValue,
  'eslint-json': eslintJson,
  'junit': junit,
  'regex-count': regexCount,
  'file-size': fileSize,
  'file-count': fileCount,
  'command': command,
};
