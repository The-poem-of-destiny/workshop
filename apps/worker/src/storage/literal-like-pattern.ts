export function literalLikePattern(input: string): string {
  const escaped = input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  return `%${escaped}%`;
}
