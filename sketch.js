/* ---------------------- GLOBALS ---------------------- */

let nodes = [];
let edges = [];
let path = [];
let scale = [];
let synth;
let hoveredNode = null;

const stepTime = 1.4;       // seconds between chords
const noteLength = "2n";    // Tone.js duration string

// Match the Skempton monospace stack from style.css (textarea/pre)
const CANVAS_MONO_FONT =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

/* ---------------------- PITCH PARSING ---------------------- */

const PITCH_CLASSES = {
  "C":0, "C#":1, "DB":1,
  "D":2, "D#":3, "EB":3,
  "E":4,
  "F":5, "F#":6, "GB":6,
  "G":7, "G#":8, "AB":8,
  "A":9, "A#":10, "BB":10,
  "B":11
};

// Accepts: "D4", "F#4", "Bb3", or a MIDI integer "60"
function noteNameToMidi(str) {
  if (!str) return null;

  const s = str.trim();
  if (!s) return null;

  // raw midi number
  if (/^\d+$/.test(s)) {
    const v = parseInt(s, 10);
    if (!Number.isFinite(v)) return null;
    return clamp(v, 0, 127);
  }

  // Note name + octave: letter, optional # or b, octave (allow negative)
  const m = s.toUpperCase().match(/^([A-G])([#B]?)(-?\d+)$/);
  if (!m) return null;

  const name = m[1] + m[2];
  const pc = PITCH_CLASSES[name];
  if (pc === undefined) return null;

  const oct = parseInt(m[3], 10);
  if (!Number.isFinite(oct)) return null;

  // MIDI mapping: C4 = 60 => (oct+1)*12 + pc
  return clamp((oct + 1) * 12 + pc, 0, 127);
}

function parseScale6FromUI() {
  const raw = (document.getElementById("scaleIn")?.value || "").trim();
  const parts = raw.split(/[\s,]+/).filter(Boolean);

  if (parts.length !== 6) {
    setStatus(`Please enter exactly 6 notes (currently ${parts.length}).`);
    return null;
  }

  const midi = parts.map(noteNameToMidi);
  if (midi.some(v => v === null || !Number.isFinite(v))) {
    setStatus("Could not parse one or more notes. Use e.g. D4, F#4, Bb3, or MIDI numbers like 60.");
    return null;
  }

  setStatus("");
  return midi;
}

/* ---------------------- UI HELPERS ---------------------- */

function setStatus(msg) {
  const el = document.getElementById("status");
  if (el) el.textContent = msg || "";
}

function updatePathOut() {
  const el = document.getElementById("pathOut");
  if (!el) return;

  if (!path.length) {
    el.textContent = "(click nodes to build a path)";
    return;
  }

  // Show chord labels like [123] → [124] …
  const line = path.map(n => `[${n.chord.join("")}]`).join("  →  ");
  el.textContent = line;
}

function readScaleStrict() {
  const s = parseScale6FromUI();
  if (!s) return false;
  scale = s;
  return true;
}

// non-blocking scale update for hover/click behavior
function tryUpdateScaleFromUI() {
  const raw = (document.getElementById("scaleIn")?.value || "").trim();
  const parts = raw.split(/[\s,]+/).filter(Boolean);
  if (parts.length !== 6) return false;

  const midi = parts.map(noteNameToMidi);
  if (midi.some(v => v === null || !Number.isFinite(v))) return false;

  scale = midi;
  return true;
}

/* ---------------------- NODE CLASS ---------------------- */

class Node {
  constructor(chord, x, y) {
    this.chord = chord;
    this.x = x;
    this.y = y;
    this.r = 16;
  }

  draw(active) {
    stroke(255, 255, 255, 160);
    fill(active ? 235 : 20);
    circle(this.x, this.y, this.r * 2);

    noStroke();
    fill(active ? 20 : 235);
    textAlign(CENTER, CENTER);
    text(this.chord.join(""), this.x, this.y);
  }

  hit(mx, my) {
    return dist(mx, my, this.x, this.y) < this.r;
  }
}

/* ---------------------- P5 SETUP/DRAW ---------------------- */

function setup() {
  // Wire UI buttons
  document.getElementById("clearBtn")?.addEventListener("click", resetPath);
  document.getElementById("playBtn")?.addEventListener("click", playPath);
  document.getElementById("midiBtn")?.addEventListener("click", downloadMidi);

  // Keep hover labels responsive as user edits the scale
  document.getElementById("scaleIn")?.addEventListener("input", () => {
    tryUpdateScaleFromUI();
  });

  const panel = document.getElementById("canvasPanel");
  const w = Math.max(700, panel.clientWidth - 24);
  const h = 520;

  const cnv = createCanvas(w, h);
  cnv.parent(panel);

  textFont(CANVAS_MONO_FONT);
  textSize(12);

  /* -------- OPTION B: SOFTER SYNTH + GAIN + LIMITER -------- */

  const limiter = new Tone.Limiter(-12).toDestination(); // catch peaks
  const gain = new Tone.Gain(0.18).connect(limiter);     // overall loudness

  synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "sine" }, // or "triangle"
    envelope: {
      attack: 0.03,
      decay: 0.12,
      sustain: 0.6,
      release: 1.2
    }
  }).connect(gain);

  synth.volume.value = -10;

  /* -------------------------------------------------------- */

  buildLattice();
  updatePathOut();

  // Prime scale for hover labels (if valid on load)
  tryUpdateScaleFromUI();

  // Resize: keep lattice readable and re-layout nodes
  window.addEventListener("resize", () => {
    const w2 = Math.max(700, panel.clientWidth - 24);
    resizeCanvas(w2, h);
    buildLattice();
  });
}

function draw() {
  textFont(CANVAS_MONO_FONT);
  textSize(12);

  background(12, 13, 20);

  // ensures hover labels work even before pressing Play
  tryUpdateScaleFromUI();

  hoveredNode = null;

  // edges
  stroke(255, 255, 255, 60);
  edges.forEach(e => line(e[0].x, e[0].y, e[1].x, e[1].y));

  // path overlay
  stroke(255, 255, 255, 200);
  strokeWeight(3);
  for (let i = 1; i < path.length; i++) {
    line(path[i - 1].x, path[i - 1].y, path[i].x, path[i].y);
  }
  strokeWeight(1);

  // nodes + hover detection
  for (const n of nodes) {
    if (n.hit(mouseX, mouseY)) hoveredNode = n;
    n.draw(path.includes(n));
  }

  // hover label (pitch names)
  if (hoveredNode && scale.length === 6) {
    const label = chordToPitchNames(hoveredNode.chord);

    const padding = 6;
    textAlign(LEFT, CENTER);
    const w = textWidth(label) + padding * 2;
    const h = 20;

    const x = constrain(hoveredNode.x + 14, 8, width - w - 8);
    const y = constrain(hoveredNode.y - 24, 8, height - h - 8);

    noStroke();
    fill(0, 0, 0, 160);
    rect(x, y, w, h, 6);

    fill(255);
    text(label, x + padding, y + h / 2);
  }
}

function mousePressed() {
  // update scale on click so hover labels are ready immediately after interaction
  tryUpdateScaleFromUI();

  for (const n of nodes) {
    if (!n.hit(mouseX, mouseY)) continue;

    const idx = path.indexOf(n);

    // If node is already in path: truncate before it
    if (idx !== -1) {
      path = path.slice(0, idx);
      updatePathOut();
      return;
    }

    // If empty path, allow any start node
    if (path.length === 0) {
      path.push(n);
      updatePathOut();
      return;
    }

    // Otherwise only allow legal step from last
    if (isLegal(path[path.length - 1], n)) {
      path.push(n);
      updatePathOut();
      return;
    }

    setStatus("Illegal move: only one voice may move by one step, and voices may not cross.");
    return;
  }
}

/* ---------------------- LATTICE ---------------------- */

function buildLattice() {
  nodes = [];
  edges = [];

  const chords = [];
  for (let a = 1; a <= 4; a++) {
    for (let b = a + 1; b <= 5; b++) {
      for (let c = b + 1; c <= 6; c++) {
        chords.push([a, b, c]);
      }
    }
  }

  // Spread more horizontally to avoid "compressed" look.
  // Use sum (6..15) for x, and span (2..5) for y.
  const xPad = Math.max(90, Math.round(width * 0.12));
  const yPadTop = 70;
  const yPadBottom = 80;

  chords.forEach(c => {
    const sum = c[0] + c[1] + c[2];
    const span = c[2] - c[0];

    const x = map(sum, 6, 15, xPad, width - xPad);
    const y = map(span, 2, 5, height - yPadBottom, yPadTop);

    nodes.push(new Node(c, x, y));
  });

  for (const n1 of nodes) {
    for (const n2 of nodes) {
      if (isLegal(n1, n2)) edges.push([n1, n2]);
    }
  }
}

function isLegal(a, b) {
  let diffs = 0;
  for (let i = 0; i < 3; i++) {
    const d = b.chord[i] - a.chord[i];
    if (Math.abs(d) > 1) return false;
    if (d !== 0) diffs++;
  }
  return diffs === 1;
}

/* ---------------------- PLAYBACK ---------------------- */

async function playPath() {
  await Tone.start();

  if (!readScaleStrict()) return;
  if (!path.length) {
    setStatus("Select a path first (click nodes).");
    return;
  }

  const t = Tone.now();
  for (let i = 0; i < path.length; i++) {
    const n = path[i];
    const notes = n.chord.map(j => scale[j - 1]);

    // safety: if scale missing somehow
    if (notes.some(v => v === undefined)) {
      setStatus("Scale parsing failed. Ensure you entered exactly 6 valid notes.");
      return;
    }

    synth.triggerAttackRelease(
      notes.map(m => Tone.Frequency(m, "midi")),
      noteLength,
      t + i * stepTime
    );
  }
}

function resetPath() {
  path = [];
  setStatus("");
  updatePathOut();
}

/* ---------------------- HOVER PITCH NAMES ---------------------- */

function midiToNoteName(midi) {
  const pcs = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return pcs[pc] + oct;
}

function chordToPitchNames(chord) {
  if (!scale || scale.length !== 6) return chord.join("");
  return chord
    .map(i => scale[i - 1])
    .map(midiToNoteName)
    .join(" ");
}

/* ---------------------- MIDI EXPORT ---------------------- */

function downloadMidi() {
  if (!readScaleStrict()) return;
  if (!path.length) {
    setStatus("Select a path first (click nodes).");
    return;
  }

  const chords = path.map(n => n.chord.map(i => scale[i - 1]));
  const bytes = buildMidiFile(chords, {
    ticksPerBeat: 480,
    bpm: 60,
    chordDurationBeats: 2,
    velocity: 75,
    minVelocity: 30,
    channel: 0,
    program: 0
  });

  downloadBytes(bytes, "lattice.mid", "audio/midi");
}

/* --- MIDI builder modeled after the Skempton project’s approach --- */

function buildMidiFile(chords, opts) {
  const ticksPerBeat = opts.ticksPerBeat ?? 480;
  const bpm = opts.bpm ?? 60;
  const chordDurationBeats = opts.chordDurationBeats ?? 2;

  const baseVelocity = clamp(opts.velocity ?? 75, 1, 127);
  const minVelocity = clamp(opts.minVelocity ?? 30, 1, 127);
  const channel = clamp(opts.channel ?? 0, 0, 15);
  const program = clamp(opts.program ?? 0, 0, 127);

  const chordTicks = Math.max(1, Math.round(ticksPerBeat * chordDurationBeats));

  // Header
  const header = [];
  pushStr(header, "MThd");
  pushU32(header, 6);
  pushU16(header, 0); // format 0
  pushU16(header, 1); // one track
  pushU16(header, ticksPerBeat);

  // Track
  const track = [];

  // Tempo
  const mpqn = Math.round(60000000 / bpm);
  pushVar(track, 0);
  track.push(0xFF, 0x51, 0x03, (mpqn >> 16) & 0xFF, (mpqn >> 8) & 0xFF, mpqn & 0xFF);

  // Program change
  pushVar(track, 0);
  track.push(0xC0 | channel, program);

  for (const chord of chords) {
    const notes = Array.from(new Set((chord || []).map(n => clamp(n, 0, 127)))).sort((a, b) => a - b);
    if (!notes.length) continue;

    // velocity scaling for chord size
    const vChord = clamp(
      Math.round(baseVelocity / Math.sqrt(notes.length)),
      minVelocity,
      127
    );

    // Note-on
    for (let i = 0; i < notes.length; i++) {
      pushVar(track, 0);
      track.push(0x90 | channel, notes[i], vChord);
    }

    // Note-off (note-on vel=0)
    for (let i = 0; i < notes.length; i++) {
      pushVar(track, i === 0 ? chordTicks : 0);
      track.push(0x90 | channel, notes[i], 0);
    }
  }

  // End of track
  pushVar(track, 0);
  track.push(0xFF, 0x2F, 0x00);

  // Track chunk
  const trackChunk = [];
  pushStr(trackChunk, "MTrk");
  pushU32(trackChunk, track.length);
  trackChunk.push(...track);

  return new Uint8Array([...header, ...trackChunk]);
}

function downloadBytes(bytes, filename, mime) {
  const blob = new Blob([bytes], { type: mime || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

/* ---------------------- MIDI helpers ---------------------- */

function pushStr(arr, s) { for (let i = 0; i < s.length; i++) arr.push(s.charCodeAt(i)); }
function pushU16(arr, n) { arr.push((n >> 8) & 0xFF, n & 0xFF); }
function pushU32(arr, n) { arr.push((n >> 24) & 0xFF, (n >> 16) & 0xFF, (n >> 8) & 0xFF, n & 0xFF); }
function pushVar(arr, value) {
  let v = value >>> 0;
  let buffer = v & 0x7F;
  while ((v >>= 7)) {
    buffer <<= 8;
    buffer |= ((v & 0x7F) | 0x80);
  }
  while (true) {
    arr.push(buffer & 0xFF);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
}

/* ---------------------- Utility ---------------------- */

function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
