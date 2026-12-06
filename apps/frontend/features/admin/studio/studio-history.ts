/** Bounded in-memory editor history. Server signatures and published data are never rewritten here. */
export class StudioHistory<T> {
  private past: T[] = [];
  private future: T[] = [];
  constructor(private limit = 50) {}
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  record(current: T) {
    this.past.push(structuredClone(current));
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current: T): T | null {
    const previous = this.past.pop();
    if (previous === undefined) return null;
    this.future.push(structuredClone(current)); return previous;
  }
  redo(current: T): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(structuredClone(current)); return next;
  }
  reset() { this.past = []; this.future = []; }
}
