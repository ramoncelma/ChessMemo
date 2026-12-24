// Serial, prioritised request queue. Every call to a rate-limited API goes
// through one of these so concurrent callers (background jobs + whatever the
// user is looking at) can't stampede it. Interactive work jumps the line.

export type Priority = "interactive" | "background";

// Thrown by a task to ask the queue to pause and try the same task again.
export class RetryLater extends Error {
  constructor(readonly delayMs: number) {
    super("retry later");
  }
}

interface Job {
  run: () => Promise<unknown>;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  priority: Priority;
  signal?: AbortSignal;
  attempts: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class RequestQueue {
  private jobs: Job[] = [];
  private pumping = false;
  private nextAt = 0;

  constructor(
    private readonly gapMs: number,
    private readonly maxAttempts = 4,
  ) {}

  run<T>(
    task: () => Promise<T>,
    opts: { priority?: Priority; signal?: AbortSignal } = {},
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.jobs.push({
        run: task,
        resolve: resolve as (v: unknown) => void,
        reject,
        priority: opts.priority ?? "background",
        signal: opts.signal,
        attempts: 0,
      });
      void this.pump();
    });
  }

  private take(): Job | undefined {
    const i = this.jobs.findIndex((j) => j.priority === "interactive");
    return this.jobs.splice(i >= 0 ? i : 0, 1)[0];
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.jobs.length > 0) {
        const wait = this.nextAt - Date.now();
        if (wait > 0) await sleep(wait);
        const job = this.take();
        if (!job) break;
        // The user already moved on — skip without spending a request.
        if (job.signal?.aborted) {
          job.reject(new DOMException("Aborted", "AbortError"));
          continue;
        }
        this.nextAt = Date.now() + this.gapMs;
        job.attempts++;
        try {
          job.resolve(await job.run());
        } catch (err) {
          if (err instanceof RetryLater && job.attempts < this.maxAttempts) {
            this.nextAt = Date.now() + err.delayMs;
            this.jobs.unshift(job);
          } else {
            job.reject(err);
          }
        }
      }
    } finally {
      this.pumping = false;
    }
  }
}

// Shared interpretation of transient HTTP failures. Returns the response when
// it is final, throws RetryLater when it's worth another go.
export async function politeFetch(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const res = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    ...init,
  });
  if (res.status === 429) {
    const ra = Number(res.headers.get("Retry-After")) * 1000;
    // Lichess asks clients to wait a full minute after a 429.
    throw new RetryLater(Math.min(ra > 0 ? ra : 60_000, 120_000));
  }
  if (res.status >= 500) throw new RetryLater(5_000);
  return res;
}
