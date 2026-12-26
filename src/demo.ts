// Without an account the app shows example repertoires, kept only in memory. Nothing done with
// them is saved or uploaded, and what this device had stored stays as it was until its owner
// signs in. It lasts until the page reloads, which signing in and out both do.

let on = false;

export const inDemo = (): boolean => on;
export function setDemo(value: boolean): void {
  on = value;
}
