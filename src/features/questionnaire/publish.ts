export class PublishError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join("\n"));
    this.name = "PublishError";
    this.issues = issues;
  }
}
