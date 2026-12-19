// Game policy, deliberately separate from transport. All times here are host milliseconds.
export class RhythmJudge {
  constructor(beats, { correction = 0, windowMs = 180, maxAgeMs = 400 } = {}) {
    this.notes = beats.map(at => ({ at, hit: null, result: null }));
    this.correction = Math.max(-250, Math.min(250, correction));
    this.windowMs = windowMs;
    this.maxAgeMs = maxAgeMs;
    this.cursor = 0;
    this.score = 0;
    this.combo = 0;
  }
  press(time, received) {
    const age = received - time;
    if (!Number.isFinite(age) || age < 0 || age > this.maxAgeMs) return false;
    const corrected = time - this.correction;
    const candidates = this.notes.filter(n => n.result === null && n.hit === null && Math.abs(corrected - n.at) <= this.windowMs);
    const note = candidates.sort((a, b) => Math.abs(corrected - a.at) - Math.abs(corrected - b.at))[0];
    if (!note) return false;
    note.hit = corrected - note.at;
    return true;
  }
  settle(now) {
    // Settle in chart order: a delayed older miss cannot erase a newer hit's combo.
    while (this.cursor < this.notes.length) {
      const note = this.notes[this.cursor];
      // A late-but-valid tap can arrive after its judging window. Include calibration and
      // delivery grace before committing a miss, including on the final note.
      if (note.hit === null && now <= note.at + this.correction + this.windowMs + this.maxAgeMs) break;
      note.result = note.hit === null ? 'Miss' : Math.abs(note.hit) <= 65 ? 'Perfect' : 'Hit';
      if (note.hit === null) this.combo = 0;
      else { this.combo++; this.score += (note.result === 'Perfect' ? 100 : 50) * (1 + Math.floor((this.combo - 1) / 8)); }
      this.cursor++;
    }
    return this.cursor === this.notes.length;
  }
}

/** offsetMs = host performance clock minus browser performance clock. */
export function audioTimeForHost(hostMs, { offsetMs, performanceMs, audioSeconds }) {
  return audioSeconds + (hostMs - offsetMs - performanceMs) / 1000;
}
