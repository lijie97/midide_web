let replay: (() => void) | null = null;

export function setEarReplayHandler(fn: (() => void) | null): void {
  replay = fn;
}

export function requestEarReplay(): void {
  replay?.();
}
