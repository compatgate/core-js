export class GenerationError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(problems.join('\n'));
    this.name = 'GenerationError';
    this.problems = problems;
  }
}
