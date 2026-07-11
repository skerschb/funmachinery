/* Wordle+ — configurable length/tries, with confirmed greens auto-filling
   every remaining row. FE-only, no dependencies (needs words.js). */

const boardEl = document.getElementById("board");
const keyboardEl = document.getElementById("keyboard");
const messageEl = document.getElementById("message");
const lengthSelect = document.getElementById("lengthSelect");
const triesSelect = document.getElementById("triesSelect");
const dictOnlyEl = document.getElementById("dictOnly");
const voiceEl = document.getElementById("voiceHelp");
const newGameBtn = document.getElementById("newGame");

const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

let state = null;

// Build (and cache) the allowed-guess set for a given length: the large
// system dictionary unioned with our curated answers, so any legit word is
// accepted while answers stay valid too. Falls back to answers alone if the
// dictionary file didn't load.
const dictCache = {};
function getGuessSet(length) {
  if (dictCache[length]) return dictCache[length];
  const set = new Set(WORDS[length]);
  if (typeof DICT_RAW !== "undefined" && DICT_RAW[length]) {
    for (const w of DICT_RAW[length].split(" ")) set.add(w);
  }
  dictCache[length] = set;
  return set;
}

function newGame() {
  const wordLength = parseInt(lengthSelect.value, 10);
  const tries = parseInt(triesSelect.value, 10);
  const dictOnly = dictOnlyEl.checked;
  const pool = WORDS[wordLength];
  const answer = pool[Math.floor(Math.random() * pool.length)];

  state = {
    wordLength,
    tries,
    dictOnly,
    answer,
    wordset: getGuessSet(wordLength),
    guesses: [],                       // { letters:[], result:[] }
    greens: new Array(wordLength).fill(null), // confirmed letters per position
    current: [],                       // active-row letters
    locked: [],                        // active-row locked flags (from greens)
    keyStatus: {},                     // letter -> correct|present|absent
    // Letters that came up yellow at a given position (known wrong spot).
    wrongSpot: Array.from({ length: wordLength }, () => new Set()),
    over: false,
    won: false,
  };

  startRow();
  buildKeyboard();
  render();
  setMessage("");
  speak(
    "Let's play, Sofie! I'm thinking of a " + wordLength + " letter word. " +
    "Type a word and press enter. Green means the letter is right and in the right spot. " +
    "Yellow means the letter is in the word, but a different spot. " +
    "A crossed out letter is not in the word at all."
  );
}

// --- Spoken coaching (Web Speech API, no assets, offline) ---
// Wrapped so a flaky/absent speech engine can NEVER break game flow.
function speak(text) {
  if (!voiceEl.checked) return;
  if (!("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel(); // avoid overlap
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.75;
    u.pitch = 1.15;
    window.speechSynthesis.speak(u);
  } catch (e) {
    /* ignore — coaching is optional, the game keeps working */
  }
}

function letterName(ch) {
  return ch.toUpperCase();
}

// Build the active row from confirmed greens (locked positions pre-filled).
function startRow() {
  state.current = state.greens.map((g) => g || "");
  state.locked = state.greens.map((g) => g !== null);
}

function setMessage(text, cls = "") {
  messageEl.textContent = text;
  messageEl.className = "message" + (cls ? " " + cls : "");
}

// Standard Wordle scoring with correct duplicate-letter handling.
function evaluate(guess, answer) {
  const n = guess.length;
  const result = new Array(n).fill("absent");
  const counts = {};
  for (const ch of answer) counts[ch] = (counts[ch] || 0) + 1;
  for (let i = 0; i < n; i++) {
    if (guess[i] === answer[i]) { result[i] = "correct"; counts[guess[i]]--; }
  }
  for (let i = 0; i < n; i++) {
    if (result[i] === "correct") continue;
    if (counts[guess[i]] > 0) { result[i] = "present"; counts[guess[i]]--; }
  }
  return result;
}

function addLetter(ch) {
  if (state.over) return;
  let placed = -1;
  for (let i = 0; i < state.wordLength; i++) {
    if (state.locked[i]) continue;
    if (!state.current[i]) { state.current[i] = ch; placed = i; break; }
  }
  if (placed >= 0) warnOnPlacement(ch, placed);
  render();
}

// Gentle nudges as Sofie types: crossed-out letters, or a yellow letter
// going right back into a spot we already know is wrong for it.
function warnOnPlacement(ch, pos) {
  if (state.keyStatus[ch] === "absent") {
    speak("Careful Sofie, the letter " + letterName(ch) +
      " is crossed out. It's not in the word. Try a different letter.");
  } else if (state.wrongSpot[pos].has(ch)) {
    speak("Sofie, you already tried " + letterName(ch) + " in that spot. " +
      "It's in the word, but it belongs somewhere else.");
  }
}

function removeLetter() {
  if (state.over) return;
  for (let i = state.wordLength - 1; i >= 0; i--) {
    if (state.locked[i]) continue;
    if (state.current[i]) { state.current[i] = ""; break; }
  }
  render();
}

function submit() {
  if (state.over) return;
  if (state.current.some((c) => !c)) {
    return reject("Not enough letters");
  }
  const guess = state.current.join("");
  if (state.dictOnly && !state.wordset.has(guess)) {
    return reject("Not in word list");
  }

  const result = evaluate(state.current, state.answer);
  state.guesses.push({ letters: [...state.current], result });

  // Promote greens, remember wrong spots, update keyboard colors.
  for (let i = 0; i < state.wordLength; i++) {
    if (result[i] === "correct") state.greens[i] = state.current[i];
    if (result[i] === "present") state.wrongSpot[i].add(state.current[i]);
    updateKeyStatus(state.current[i], result[i]);
  }

  const n = state.guesses.length;
  if (guess === state.answer) {
    state.over = true;
    state.won = true;
    setMessage("Solved in " + n + "! 🎉", "win");
  } else if (state.guesses.length >= state.tries) {
    state.over = true;
    setMessage("Out of tries — it was " + state.answer.toUpperCase(), "lose");
  } else {
    startRow();
    setMessage("");
  }

  // Update the board FIRST, then coach — so speech can never delay/block the UI.
  render();

  if (state.won) {
    speak("Amazing job Sofie! You solved it in " + n + (n === 1 ? " try" : " tries") +
      ". The word was " + state.answer + "!");
  } else if (state.over) {
    speak("So close, Sofie! The word was " + state.answer +
      ". Press new game and let's try another one!");
  } else {
    speakResult(result);
  }
}

// After each guess: what she found, plus a quick rules reminder.
function speakResult(result) {
  const greens = result.filter((r) => r === "correct").length;
  const yellows = result.filter((r) => r === "present").length;
  let msg;
  if (!greens && !yellows) {
    msg = "None of those letters are in the word, Sofie. That's okay, cross them off and try brand new letters.";
  } else {
    const parts = [];
    if (greens) parts.push("found " + greens + " letter" + (greens > 1 ? "s" : "") + " in the right spot");
    if (yellows) parts.push(yellows + " letter" + (yellows > 1 ? "s" : "") + " that are in the word but the wrong spot");
    msg = "Nice try Sofie! You " + parts.join(", and ") + ". ";
    msg += "Remember, green stays locked in every row. Now move the yellow letters to a new spot.";
  }
  speak(msg);
}

function reject(msg) {
  setMessage(msg);
  const active = boardEl.children[state.guesses.length];
  if (active) {
    active.classList.remove("shake");
    void active.offsetWidth; // reflow to restart animation
    active.classList.add("shake");
  }
}

const STATUS_RANK = { absent: 0, present: 1, correct: 2 };
function updateKeyStatus(ch, status) {
  const prev = state.keyStatus[ch];
  if (prev === undefined || STATUS_RANK[status] > STATUS_RANK[prev]) {
    state.keyStatus[ch] = status;
  }
}

function render() {
  const { wordLength, tries, guesses } = state;
  boardEl.style.gridTemplateColumns = "";
  boardEl.innerHTML = "";

  for (let r = 0; r < tries; r++) {
    const row = document.createElement("div");
    row.className = "row";
    row.style.gridTemplateColumns = `repeat(${wordLength}, auto)`;

    for (let c = 0; c < wordLength; c++) {
      const tile = document.createElement("div");
      tile.className = "tile";

      if (r < guesses.length) {
        // Completed guess.
        const g = guesses[r];
        tile.textContent = g.letters[c];
        tile.classList.add("filled", g.result[c]);
      } else if (r === guesses.length && !state.over) {
        // Active row.
        const ch = state.current[c];
        if (ch) tile.classList.add("filled");
        if (state.locked[c]) tile.classList.add("locked");
        tile.textContent = ch;
      } else {
        // Future (or post-game) empty row: show confirmed greens locked in.
        const g = state.greens[c];
        if (g) { tile.textContent = g; tile.classList.add("locked"); }
      }

      row.appendChild(tile);
    }
    boardEl.appendChild(row);
  }

  paintKeyboard();
}

function buildKeyboard() {
  keyboardEl.innerHTML = "";
  KEY_ROWS.forEach((rowStr, idx) => {
    const rowEl = document.createElement("div");
    rowEl.className = "kb-row";

    if (idx === 2) rowEl.appendChild(makeKey("Enter", "enter", true));
    for (const ch of rowStr) rowEl.appendChild(makeKey(ch, ch, false));
    if (idx === 2) rowEl.appendChild(makeKey("⌫", "back", true));

    keyboardEl.appendChild(rowEl);
  });
}

function makeKey(label, action, wide) {
  const btn = document.createElement("button");
  btn.className = "key" + (wide ? " wide" : "");
  btn.textContent = label;
  btn.dataset.key = action;
  btn.tabIndex = -1; // never part of tab order
  // Keep clicks from focusing the button, so a later physical Enter/Space
  // can't "re-click" it and inject a phantom letter on the new row.
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", () => handleKey(action));
  return btn;
}

function paintKeyboard() {
  keyboardEl.querySelectorAll(".key").forEach((btn) => {
    const k = btn.dataset.key;
    if (k.length !== 1) return; // skip enter/back
    btn.classList.remove("correct", "present", "absent");
    const status = state.keyStatus[k];
    if (status) btn.classList.add(status);
  });
}

function handleKey(action) {
  if (action === "enter") submit();
  else if (action === "back") removeLetter();
  else if (action.length === 1) addLetter(action);
}

document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // Let the config controls (selects/checkboxes) handle their own keys.
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === "SELECT" || tag === "INPUT") return;
  if (e.key === "Enter") { submit(); }
  else if (e.key === "Backspace") { removeLetter(); }
  else if (/^[a-zA-Z]$/.test(e.key)) { addLetter(e.key.toLowerCase()); }
});

newGameBtn.addEventListener("click", () => {
  newGame();
  newGameBtn.blur(); // release focus so a later Enter won't restart the game
});
voiceEl.addEventListener("change", () => {
  if (!voiceEl.checked && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
});

newGame();
