/** A pino destination that keeps every log line in memory. */
export class LogCapture {
  readonly lines: string[] = [];

  readonly stream = {
    write: (chunk: string): void => {
      this.lines.push(chunk);
    },
  };

  text(): string {
    return this.lines.join("");
  }
}
