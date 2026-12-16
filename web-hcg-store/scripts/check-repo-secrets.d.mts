/** Types for scripts/check-repo-secrets.mjs (used by server/test/licence-key-custody.test.ts). */
export function scanText(text: string): string[];
export function scanFiles(root: string, files: string[]): { file: string; kind: string }[];
