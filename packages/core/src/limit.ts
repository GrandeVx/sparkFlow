// Runs tasks given to it at most `most` at a time; the others wait their turn, in order. A finished task hands its
// slot to the next waiting one, so a new task cannot slip in between.
export function limiter(most: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  let waiting: (() => void)[] = [];
  return async (task) => {
    if (running < most) running += 1;
    else await new Promise<void>((resolve) => (waiting = [...waiting, resolve]));
    try {
      return await task();
    } finally {
      const [next, ...rest] = waiting;
      waiting = rest;
      if (next === undefined) running -= 1;
      else next();
    }
  };
}
