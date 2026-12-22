// Whether a keydown is a held key's repeat, for the keys a screen takes for
// itself and acts on once a press (useRemoteKey): the code dialog's digits and
// RETURN, and who's watching's RETURN. OK and the rail have rules of their own
// (@/lib/okPresses, @/lib/railKeys); the focus engine (@/tv/focus) asks this
// on every keydown and keyup.
//
// A keydown is a repeat where no keyup of that key came since its last
// keydown, so a TV that doesn't mark repeats is covered. What the event says
// of a repeat counts only until the TV has let a key go: a TV that marks every
// keydown as one still types, since a keydown after a keyup is a new press.
// The window losing the keys (`lost`) forgets both.
//
// Pure: heldKeys.test.ts runs it under node --test.

export class HeldKeys {
  /** The keys down: a keydown came, and no keyup since. */
  private down = new Set<number>();
  /** A keyup has come: what is down is known without the event's word. */
  private lets = false;

  /** A keydown of `code`, `marked` where the event says it repeats: whether
   *  it is a repeat. */
  keydown(code: number, marked: boolean): boolean {
    const again = this.down.has(code) || (marked && !this.lets);
    this.down.add(code);
    return again;
  }

  keyup(code: number): void {
    this.down.delete(code);
    this.lets = true;
  }

  /** The keys went elsewhere: every press ends without its keyup. */
  lost(): void {
    this.down.clear();
    this.lets = false;
  }
}
