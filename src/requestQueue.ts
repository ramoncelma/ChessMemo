// Serial, prioritised request queue. Every call to a rate-limited API goes
// through one of these so concurrent callers (background jobs + whatever the
// user is looking at) can't stampede it. Interactive work jumps the line.

export type Priority = "interactive" | "background";

// Thrown by a task to ask the queue to pause and try the same task again.
export class RetryLater extends Error {
  constructor(
    readonly delayMs: number,
    readonly tooMany = false, // the server asked for fewer requests
  ) {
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

export class RequestQueue {
  private jobs: Job[] = [];
  private pumping = false;
  // By `performance.now()`: correcting the device's clock must not stop the queue.
  private lastAt = -Infinity; // when the last request started
  private pausedUntil = 0;
  private slower = 1; // grows each time the server asks for fewer requests
  private wake: (() => void) | null = null;

  // Requests never overlap. `gapMs` is the least time between the start of two of them,
  // and `quickGapMs` the same for what the user is waiting for.
  constructor(
    private readonly gapMs: number,
    private readonly quickGapMs = gapMs,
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
      this.wake?.();
      void this.pump();
    });
  }

  // Ends early, with `false`, if another request arrives: it may not need to wait as long.
  private sleep(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const end = (whole: boolean) => {
        clearTimeout(timer);
        this.wake = null;
        resolve(whole);
      };
      const timer = setTimeout(() => end(true), ms);
      this.wake = () => end(false);
    });
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    let waited = false;
    try {
      while (this.jobs.length > 0) {
        const i = Math.max(0, this.jobs.findIndex((j) => j.priority === "interactive"));
        const job = this.jobs[i];
        // The user already moved on — skip without spending a request.
        if (job.signal?.aborted) {
          this.jobs.splice(i, 1);
          job.reject(new DOMException("Aborted", "AbortError"));
          continue;
        }
        const gap = job.priority === "interactive" ? this.quickGapMs : this.gapMs;
        const wait = Math.max(this.pausedUntil, this.lastAt + gap * this.slower) - performance.now();
        if (wait > 0 && !waited) {
          waited = await this.sleep(wait);
          continue; // the user may have moved on, or something more urgent arrived
        }
        waited = false;
        this.jobs.splice(i, 1);
        this.lastAt = performance.now();
        job.attempts++;
        try {
          job.resolve(await job.run());
        } catch (err) {
          if (err instanceof RetryLater) {
            this.pausedUntil = performance.now() + err.delayMs;
            if (err.tooMany) this.slower = Math.min(this.slower * 2, 8);
          }
          if (err instanceof RetryLater && job.attempts < this.maxAttempts)
            this.jobs.unshift(job);
          else job.reject(err);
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
    throw new RetryLater(Math.min(ra > 0 ? ra : 60_000, 120_000), true);
  }
  if (res.status >= 500) throw new RetryLater(5_000);
  return res;
}
