/* =========================
   Batalha Naval — Single Player vs Bot
   (Pausa com som/restart/voltar, mobile-friendly, drag&drop, sem encostar, FX, sons, bot com atraso)
========================= */

const BOARD_SIZE = 10;
const SHIP_SET = [5,4,4,3,3,2,2,2,1,1,1,1];

// Atrasos do bot (ms)
const BOT_DELAY_START = 650;
const BOT_DELAY_HIT   = 750;
const BOT_DELAY_MISS  = 700;

const screens = {
  start: document.getElementById('start-screen'),
  setup: document.getElementById('setup-screen'),
  game: document.getElementById('game-screen'),
};

const els = {
  // setup
  btnStart: document.getElementById('btn-start'),
  btnRotate: document.getElementById('btn-rotate'),
  orientationIndicator: document.getElementById('orientation-indicator'),
  setupBoard: document.getElementById('player-setup-board'),
  dock: document.getElementById('dock'),
  btnRandomizePlayer: document.getElementById('btn-randomize-player'),
  btnClearPlayer: document.getElementById('btn-clear-player'),
  btnBattle: document.getElementById('btn-battle'),

  // game
  playerBoard: document.getElementById('player-board'),
  botBoard: document.getElementById('bot-board'),
  turnIndicator: document.getElementById('turn-indicator'),
  status: document.getElementById('status'),
  modal: document.getElementById('modal'),
  modalTitle: document.getElementById('modal-title'),
  btnRestart: document.getElementById('btn-restart'),

  // pausa
  btnPause: document.getElementById('btn-pause'),
  pauseOverlay: document.getElementById('pause-overlay'),
  btnClosePause: document.getElementById('btn-close-pause'),
  btnToggleSound: document.getElementById('btn-toggle-sound'),
  soundState: document.getElementById('sound-state'),
  btnRestartBattle: document.getElementById('btn-restart-battle'),
  btnBackToSetup: document.getElementById('btn-back-to-setup'),
};

const Orientation = { H: 'H', V: 'V' };

/* ===== Áudio (WebAudio) ===== */
const SFX = {
  ctx: null,
  muted: false,
  ensureCtx(){
    if(!this.ctx){
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
    }
    if(this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone(freq=440, dur=0.12, type='sine', gain=0.06){
    if(this.muted) return;
    this.ensureCtx();
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  },
  hit(){
    if(this.muted) return;
    this.tone(880, 0.10, 'square', 0.07);
    setTimeout(()=> this.tone(660, 0.09, 'square', 0.05), 80);
  },
  miss(){
    if(this.muted) return;
    this.tone(240, 0.13, 'triangle', 0.06);
    setTimeout(()=> this.tone(180, 0.10, 'triangle', 0.05), 70);
  },
  setMuted(v){
    this.muted = !!v;
    try { localStorage.setItem('bn_snd_muted', this.muted ? '1' : '0'); } catch(_){}
  },
  loadMuted(){
    try {
      const v = localStorage.getItem('bn_snd_muted');
      if(v === '1') this.muted = true;
    } catch(_){}
  }
};
SFX.loadMuted();
document.body.addEventListener('pointerdown', ()=>SFX.ensureCtx(), {once:true});

/* ===== Helpers ===== */
function createMatrix(size, fillFn){
  const m = new Array(size);
  for(let r=0;r<size;r++){
    m[r] = new Array(size);
    for(let c=0;c<size;c++){
      m[r][c] = fillFn ? fillFn(r,c) : null;
    }
  }
  return m;
}
function clamp(v,min,max){ return Math.max(min, Math.min(max, v)); }
function bySizeDesc(a,b){ return b - a; }
const sleep = (ms)=> new Promise(res=>setTimeout(res, ms));
async function waitWhilePaused(){
  while(state.paused){ await sleep(120); }
}

/* ===== Board (sem encostar: 1 célula de colchão) ===== */
class Board {
  constructor(){
    this.grid = createMatrix(BOARD_SIZE, ()=>({
      shipId: null,
      hit: false,
      miss: false,
    }));
    this.ships = []; // {id, size, cells:[{r,c}], hits:Set}
    this.totalShipCells = 0;
    this.hitCount = 0;
  }

  canPlace(r, c, size, orient){
    if(orient === Orientation.H){
      if(c + size > BOARD_SIZE) return false;
    } else {
      if(r + size > BOARD_SIZE) return false;
    }
    const r0 = clamp(r - 1, 0, BOARD_SIZE-1);
    const c0 = clamp(c - 1, 0, BOARD_SIZE-1);
    const r1 = orient === Orientation.H ? clamp(r + 1, 0, BOARD_SIZE-1) : clamp(r + size, 0, BOARD_SIZE-1);
    const c1 = orient === Orientation.H ? clamp(c + size, 0, BOARD_SIZE-1) : clamp(c + 1, 0, BOARD_SIZE-1);

    for(let rr = r0; rr <= r1; rr++){
      for(let cc = c0; cc <= c1; cc++){
        if(this.grid[rr][cc].shipId !== null) return false;
      }
    }
    return true;
  }

  placeShip(r, c, size, orient){
    if(!this.canPlace(r,c,size,orient)) return null;
    const id = this.ships.length;
    const cells = [];
    if(orient === Orientation.H){
      for(let i=0;i<size;i++){
        this.grid[r][c+i].shipId = id;
        cells.push({r, c: c+i});
      }
    } else {
      for(let i=0;i<size;i++){
        this.grid[r+i][c].shipId = id;
        cells.push({r: r+i, c});
      }
    }
    const ship = { id, size, cells, hits: new Set() };
    this.ships.push(ship);
    this.totalShipCells += size;
    return ship;
  }

  receiveAttack(r, c){
    const cell = this.grid[r][c];
    if(cell.hit || cell.miss) return { valid: false };
    if(cell.shipId !== null){
      cell.hit = true;
      this.hitCount++;
      const ship = this.ships[cell.shipId];
      ship.hits.add(`${r},${c}`);
      const sunk = ship.hits.size === ship.size;
      return { valid: true, hit: true, sunk, ship };
    } else {
      cell.miss = true;
      return { valid: true, hit: false };
    }
  }

  allSunk(){ return this.hitCount === this.totalShipCells && this.totalShipCells > 0; }

  clear(){
    this.grid = createMatrix(BOARD_SIZE, ()=>({ shipId:null, hit:false, miss:false }));
    this.ships = [];
    this.totalShipCells = 0;
    this.hitCount = 0;
  }
}

/* ===== Bot ===== */
class BotAI {
  constructor(){
    this.tried = new Set(); // "r,c"
    this.queue = [];        // próximos alvos quando acerta
  }
  key(r,c){ return `${r},${c}`; }
  hasTried(r,c){ return this.tried.has(this.key(r,c)); }
  markTried(r,c){ this.tried.add(this.key(r,c)); }
  addNeighbors(r,c){
    const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
    for(const [dr,dc] of dirs){
      const nr = r+dr, nc = c+dc;
      if(nr>=0 && nr<BOARD_SIZE && nc>=0 && nc<BOARD_SIZE && !this.hasTried(nr,nc)){
        this.queue.push({r:nr, c:nc});
      }
    }
  }
  nextShot(){
    while(this.queue.length){
      const t = this.queue.shift();
      if(!this.hasTried(t.r,t.c)) return t;
    }
    while(true){
      const r = Math.floor(Math.random()*BOARD_SIZE);
      const c = Math.floor(Math.random()*BOARD_SIZE);
      if(!this.hasTried(r,c)) return {r,c};
    }
  }
}

/* ===== Estado global ===== */
const state = {
  placing: {
    orientation: Orientation.H,
    dragShip: null,
    lastHover: null,
    dockShips: [],
  },
  boards: {
    player: new Board(),
    bot: new Board(),
  },
  savedPlayerFleet: null, // [{r,c,size,orient}]
  botAI: new BotAI(),
  turn: 'player',
  inBattle: false,
  paused: false,
};

/* ===== UI base ===== */
function showScreen(which){
  for(const k in screens) screens[k].classList.add('hidden');
  screens[which].classList.remove('hidden');
}
function makeBoardDOM(container, withIds=true){
  container.innerHTML = '';
  for(let r=0;r<BOARD_SIZE;r++){
    for(let c=0;c<BOARD_SIZE;c++){
      const cell = document.createElement('div');
      cell.className = 'cell';
      if(withIds){
        cell.dataset.r = r;
        cell.dataset.c = c;
      }
      container.appendChild(cell);
    }
  }
}
function updateOrientationBadge(){
  els.orientationIndicator.querySelector('strong').textContent =
    state.placing.orientation === Orientation.H ? 'Horizontal' : 'Vertical';
}

/* ===== Doca ===== */
function buildDock(){
  els.dock.innerHTML = '';
  state.placing.dockShips = SHIP_SET.map((size, idx)=>({ id: `ship-${idx}`, size, placed:false }));

  for(const s of state.placing.dockShips){
    const item = document.createElement('div');
    item.className = 'ship-item';
    item.setAttribute('draggable','true');
    item.dataset.shipId = s.id;
    item.dataset.size = s.size;

    const label = document.createElement('div');
    label.textContent = `Navio de ${s.size}`;
    const visual = document.createElement('div');
    visual.className = 'ship-visual';
    for(let i=0;i<s.size;i++){
      const dot = document.createElement('span');
      dot.className = 'mini';
      visual.appendChild(dot);
    }

    item.appendChild(label);
    item.appendChild(visual);

    item.addEventListener('dragstart', (e)=>{
      if(s.placed) { e.preventDefault(); return; }
      state.placing.dragShip = { id: s.id, size: s.size };
      item.classList.add('dragging');
      e.dataTransfer.setData('text/plain', s.id);
      e.dataTransfer.effectAllowed = 'copy';
    });
    item.addEventListener('dragend', ()=>{
      item.classList.remove('dragging');
      state.placing.dragShip = null;
      clearPreview();
    });

    els.dock.appendChild(item);
  }
}
function markDockPlaced(shipId){
  const s = state.placing.dockShips.find(x=>x.id===shipId);
  if(!s) return;
  s.placed = true;
  const el = [...els.dock.children].find(d=>d.dataset.shipId===shipId);
  if(el){
    el.setAttribute('draggable','false');
    el.style.opacity = .45;
  }
  checkReadyToBattle();
}
function resetDock(){ buildDock(); }
function allDockPlaced(){ return state.placing.dockShips.every(s=>s.placed); }
function checkReadyToBattle(){ els.btnBattle.disabled = !allDockPlaced(); }

/* ===== Setup: preview & drop ===== */
function clearPreview(){
  [...els.setupBoard.children].forEach(cell=>{
    cell.classList.remove('preview-ok','preview-bad');
  });
  state.placing.lastHover = null;
}
function drawPreview(r,c){
  clearPreview();
  const dragging = state.placing.dragShip;
  if(!dragging) return;

  const size = dragging.size;
  const orient = state.placing.orientation;
  const ok = state.boards.player.canPlace(r,c,size,orient);
  const cls = ok ? 'preview-ok' : 'preview-bad';

  if(orient === Orientation.H){
    for(let i=0;i<size && c+i<BOARD_SIZE;i++){
      const idx = r*BOARD_SIZE + (c+i);
      els.setupBoard.children[idx].classList.add(cls);
    }
  } else {
    for(let i=0;i<size && r+i<BOARD_SIZE;i++){
      const idx = (r+i)*BOARD_SIZE + c;
      els.setupBoard.children[idx].classList.add(cls);
    }
  }
  state.placing.lastHover = {r,c};
}
function placeDraggingShipAt(r,c){
  const dragging = state.placing.dragShip;
  if(!dragging) return false;
  const size = dragging.size;
  const orient = state.placing.orientation;
  const ship = state.boards.player.placeShip(r,c,size,orient);
  if(!ship) return false;

  for(const {r:rr,c:cc} of ship.cells){
    const idx = rr*BOARD_SIZE + cc;
    els.setupBoard.children[idx].classList.add('ship');
  }
  markDockPlaced(dragging.id);
  clearPreview();
  return true;
}

/* ===== Randomização respeitando regra ===== */
function randomizeBoard(board){
  board.clear();
  const sizes = [...SHIP_SET].sort(bySizeDesc);
  for(const size of sizes){
    let placed = false;
    for(let tries=0; tries<800 && !placed; tries++){
      const orient = Math.random()<0.5 ? Orientation.H : Orientation.V;
      const r = Math.floor(Math.random()*BOARD_SIZE);
      const c = Math.floor(Math.random()*BOARD_SIZE);
      if(board.canPlace(r,c,size,orient)){
        board.placeShip(r,c,size,orient);
        placed = true;
      }
    }
    if(!placed){
      return randomizeBoard(board);
    }
  }
}

/* ===== Snapshot & Restart ===== */
function snapshotFleet(board){
  const ships = [];
  for(const s of board.ships){
    const size = s.size;
    const sameRow = s.cells.every(x=>x.r===s.cells[0].r);
    const orient = sameRow ? Orientation.H : Orientation.V;
    const r = Math.min(...s.cells.map(x=>x.r));
    const c = Math.min(...s.cells.map(x=>x.c));
    ships.push({r,c,size,orient});
  }
  return ships;
}
function restoreFleet(board, fleet){
  board.clear();
  for(const sh of fleet){
    board.placeShip(sh.r, sh.c, sh.size, sh.orient);
  }
}

function startBattle(){
  makeBoardDOM(els.playerBoard);
  makeBoardDOM(els.botBoard);

  // snapshot da frota do jogador para permitir "reiniciar partida"
  state.savedPlayerFleet = snapshotFleet(state.boards.player);

  // desenha navios do jogador
  for(const ship of state.boards.player.ships){
    for(const {r,c} of ship.cells){
      const idx = r*BOARD_SIZE + c;
      els.playerBoard.children[idx].classList.add('ship');
    }
  }

  // prepara bot
  state.boards.bot.clear();
  randomizeBoard(state.boards.bot);

  refreshAttackableHover();

  state.inBattle = true;
  state.turn = 'player';
  els.turnIndicator.textContent = 'Sua vez!';
  els.status.textContent = 'Clique em uma célula do tabuleiro do bot para atacar.';
}

function restartBattle(){
  // restaura frota do jogador conforme snapshot
  if(!state.savedPlayerFleet){
    // fallback: voltar ao setup
    showScreen('setup');
    initSetup();
    return;
  }
  state.boards.player.clear();
  restoreFleet(state.boards.player, state.savedPlayerFleet);

  // redesenha DOM do jogador
  makeBoardDOM(els.playerBoard);
  for(const ship of state.boards.player.ships){
    for(const {r,c} of ship.cells){
      const idx = r*BOARD_SIZE + c;
      els.playerBoard.children[idx].classList.add('ship');
    }
  }

  // novo tabuleiro do bot
  state.boards.bot.clear();
  randomizeBoard(state.boards.bot);
  makeBoardDOM(els.botBoard);
  refreshAttackableHover();

  // estado
  state.botAI = new BotAI();
  state.turn = 'player';
  state.inBattle = true;
  els.turnIndicator.textContent = 'Sua vez!';
  els.status.textContent = 'Partida reiniciada. Ataque!';
}

/* ===== Hover/Render ===== */
function refreshAttackableHover(){
  const botGrid = state.boards.bot.grid;
  [...els.botBoard.children].forEach((cellEl, i)=>{
    const r = Math.floor(i/BOARD_SIZE);
    const c = i%BOARD_SIZE;
    const cell = botGrid[r][c];
    cellEl.classList.remove('attackable','attacked','hit','miss');
    if(cell.hit){
      cellEl.classList.add('hit','attacked');
    } else if(cell.miss){
      cellEl.classList.add('miss','attacked');
    } else {
      cellEl.classList.add('attackable');
    }
  });

  const playerGrid = state.boards.player.grid;
  [...els.playerBoard.children].forEach((cellEl, i)=>{
    const r = Math.floor(i/BOARD_SIZE), c = i%BOARD_SIZE;
    const cell = playerGrid[r][c];
    cellEl.classList.remove('hit','miss');
    if(cell.hit) cellEl.classList.add('hit');
    else if(cell.miss) cellEl.classList.add('miss');
  });
}

/* ===== FX helpers ===== */
function playHitEffect(cellEl){
  cellEl.classList.add('effect-hit');
  setTimeout(()=>cellEl.classList.remove('effect-hit'), 420);
  SFX.hit();
}
function playMissEffect(cellEl){
  cellEl.classList.add('effect-miss');
  setTimeout(()=>cellEl.classList.remove('effect-miss'), 700);
  SFX.miss();
}

/* ===== Navio afundado: contorno ===== */
function markSunk(ship, boardEl){
  if(!ship || !ship.cells || ship.cells.length===0) return;

  for(const {r,c} of ship.cells){
    const idx = r*BOARD_SIZE + c;
    boardEl.children[idx].classList.add('hit');
  }

  if(ship.size === 1){
    const {r,c} = ship.cells[0];
    const idx = r*BOARD_SIZE + c;
    const cellEl = boardEl.children[idx];
    cellEl.classList.add('sunk','sunk-top','sunk-bottom','sunk-left','sunk-right');
    return;
  }

  const sameRow = ship.cells.every(x => x.r === ship.cells[0].r);
  if(sameRow){
    const sorted = [...ship.cells].sort((a,b)=>a.c-b.c);
    const r = sorted[0].r;
    for(let i=0;i<sorted.length;i++){
      const c = sorted[i].c;
      const idx = r*BOARD_SIZE + c;
      const el = boardEl.children[idx];
      el.classList.add('sunk','sunk-h');
      if(i===0) el.classList.add('sunk-left');
      if(i===sorted.length-1) el.classList.add('sunk-right');
    }
  } else {
    const sorted = [...ship.cells].sort((a,b)=>a.r-b.r);
    const c = sorted[0].c;
    for(let i=0;i<sorted.length;i++){
      const r = sorted[i].r;
      const idx = r*BOARD_SIZE + c;
      const el = boardEl.children[idx];
      el.classList.add('sunk','sunk-v');
      if(i===0) el.classList.add('sunk-top');
      if(i===sorted.length-1) el.classList.add('sunk-bottom');
    }
  }
}

/* ===== Jogadas ===== */
function handlePlayerShot(cellEl){
  if(state.turn !== 'player' || !state.inBattle || state.paused) return;

  const r = parseInt(cellEl.dataset.r,10);
  const c = parseInt(cellEl.dataset.c,10);
  const res = state.boards.bot.receiveAttack(r,c);
  if(!res.valid) return;

  const idx = r*BOARD_SIZE + c;
  const el = els.botBoard.children[idx];

  if(res.hit){
    el.classList.add('hit','attacked');
    playHitEffect(el);
    if(res.sunk){
      markSunk(res.ship, els.botBoard);
      els.status.textContent = `Você afundou um navio de ${res.ship.size}! Continue atacando.`;
    } else {
      els.status.textContent = 'Acertou! Jogue novamente.';
    }
  } else {
    el.classList.add('miss','attacked');
    playMissEffect(el);
    els.status.textContent = 'Água! Vez do bot...';
  }

  refreshAttackableHover();

  if(state.boards.bot.allSunk()){ endGame(true); return; }

  if(res.hit){
    return; // continua sua vez
  } else {
    state.turn = 'bot';
    els.turnIndicator.textContent = 'Vez do bot...';
    botTurn(BOT_DELAY_START);
  }
}

/* ===== Turno do Bot com atraso e respeito à pausa ===== */
async function botTurn(initialDelay=BOT_DELAY_START){
  if(!state.inBattle) return;
  await sleep(initialDelay);
  await waitWhilePaused();
  if(!state.inBattle || state.turn !== 'bot') return;

  const { botAI, boards } = state;

  const doShot = ()=>{
    const {r,c} = botAI.nextShot();
    botAI.markTried(r,c);
    const res = boards.player.receiveAttack(r,c);

    const idx = r*BOARD_SIZE + c;
    const cellEl = els.playerBoard.children[idx];

    if(res.hit){
      cellEl.classList.add('hit');
      playHitEffect(cellEl);
      botAI.addNeighbors(r,c);
      if(res.sunk){
        markSunk(res.ship, els.playerBoard);
        els.status.textContent = `Bot afundou um navio seu de ${res.ship.size} e vai jogar de novo!`;
      } else {
        els.status.textContent = 'Bot acertou e vai jogar de novo!';
      }
      if(boards.player.allSunk()){
        endGame(false);
        return { continue:false, ended:true };
      }
      return { continue:true, ended:false };
    } else {
      cellEl.classList.add('miss');
      playMissEffect(cellEl);
      els.status.textContent = 'Bot errou! Sua vez.';
      return { continue:false, ended:false };
    }
  };

  const result = doShot();
  if(result.ended) return;

  if(result.continue){
    await sleep(BOT_DELAY_HIT);
    await waitWhilePaused();
    if(state.inBattle && state.turn === 'bot'){
      return botTurn(0);
    }
  } else {
    await sleep(BOT_DELAY_MISS);
    await waitWhilePaused();
    if(state.inBattle){
      state.turn = 'player';
      els.turnIndicator.textContent = 'Sua vez!';
      refreshAttackableHover();
    }
  }
}

/* ===== Fim de jogo ===== */
function endGame(playerWon){
  state.inBattle = false;
  els.modalTitle.textContent = playerWon ? 'Você venceu! 🚢🏆' : 'Você perdeu! 😵';
  els.modal.classList.remove('hidden');
}

/* ===== Setup lifecycle ===== */
function initSetup(){
  state.placing.orientation = Orientation.H;
  state.boards.player.clear();
  state.boards.bot.clear();
  state.botAI = new BotAI();
  state.inBattle = false;
  state.paused = false;
  state.turn = 'player';
  state.savedPlayerFleet = null;

  makeBoardDOM(els.setupBoard);
  buildDock();
  updateOrientationBadge();
  els.btnBattle.disabled = true;
}

/* ===== Pausa ===== */
function openPause(){
  state.paused = true;
  els.pauseOverlay.classList.remove('hidden');
  els.soundState.textContent = SFX.muted ? 'Desligado' : 'Ligado';
}
function closePause(){
  els.pauseOverlay.classList.add('hidden');
  state.paused = false;
}

/* ===== Start: handlers ===== */
function goToSetup(){
  showScreen('setup');
  initSetup();
  SFX.ensureCtx();
}
if(els.btnStart){
  els.btnStart.addEventListener('click', goToSetup);
}
screens.start.addEventListener('click', (e)=>{
  if(e.target.id === 'btn-start' || (e.target.closest && e.target.closest('#btn-start'))){
    goToSetup();
  }
});

/* ===== Listeners ===== */
els.btnRotate.addEventListener('click', ()=>{
  state.placing.orientation = (state.placing.orientation === Orientation.H) ? Orientation.V : Orientation.H;
  updateOrientationBadge();
  if(state.placing.dragShip && state.placing.lastHover){
    const {r,c} = state.placing.lastHover;
    drawPreview(r,c);
  }
});
document.addEventListener('keydown', (e)=>{
  if(!screens.setup.classList.contains('hidden') && e.key.toLowerCase()==='r'){
    state.placing.orientation = (state.placing.orientation === Orientation.H) ? Orientation.V : Orientation.H;
    updateOrientationBadge();
    if(state.placing.dragShip && state.placing.lastHover){
      const {r,c} = state.placing.lastHover;
      drawPreview(r,c);
    }
  }
  if(!screens.game.classList.contains('hidden') && e.key === 'Escape'){
    // toggle pausa
    if(state.paused) closePause(); else openPause();
  }
});

/* Drag & Drop no tabuleiro de setup */
els.setupBoard.addEventListener('dragover', (e)=>{
  e.preventDefault();
  if(!state.placing.dragShip) return;
  const cell = e.target.closest('.cell');
  if(!cell) return;
  const r = parseInt(cell.dataset.r,10);
  const c = parseInt(cell.dataset.c,10);
  drawPreview(r,c);
  e.dataTransfer.dropEffect = 'copy';
});
els.setupBoard.addEventListener('dragleave', (e)=>{
  if(e.relatedTarget && els.setupBoard.contains(e.relatedTarget)) return;
  clearPreview();
});
els.setupBoard.addEventListener('drop', (e)=>{
  e.preventDefault();
  const cell = e.target.closest('.cell');
  if(!cell || !state.placing.dragShip) return;
  const r = parseInt(cell.dataset.r,10);
  const c = parseInt(cell.dataset.c,10);
  const ok = placeDraggingShipAt(r,c);
  if(!ok){
    drawPreview(r,c);
    setTimeout(clearPreview, 220);
  }
});

els.btnRandomizePlayer.addEventListener('click', ()=>{
  state.boards.player.clear();
  [...els.setupBoard.children].forEach(el=>el.classList.remove('ship','preview-ok','preview-bad'));
  randomizeBoard(state.boards.player);
  for(const ship of state.boards.player.ships){
    for(const {r,c} of ship.cells){
      const idx = r*BOARD_SIZE + c;
      els.setupBoard.children[idx].classList.add('ship');
    }
  }
  for(const s of state.placing.dockShips){ s.placed = true; }
  [...els.dock.children].forEach(el=>{
    el.setAttribute('draggable','false');
    el.style.opacity = .45;
  });
  checkReadyToBattle();
});

els.btnClearPlayer.addEventListener('click', ()=>{
  state.boards.player.clear();
  [...els.setupBoard.children].forEach(el=>el.classList.remove('ship','preview-ok','preview-bad'));
  resetDock();
  els.btnBattle.disabled = true;
});

els.btnBattle.addEventListener('click', ()=>{
  showScreen('game');
  startBattle();
  SFX.ensureCtx();
});

/* Jogo */
els.botBoard.addEventListener('click', (e)=>{
  const cell = e.target.closest('.cell');
  if(!cell) return;
  if(!cell.classList.contains('attackable')) return; // já atacado
  handlePlayerShot(cell);
});

els.btnRestart.addEventListener('click', ()=>{
  els.modal.classList.add('hidden');
  showScreen('setup');
  initSetup();
});

/* Pausa UI */
els.btnPause.addEventListener('click', openPause);
els.btnClosePause.addEventListener('click', closePause);
els.btnToggleSound.addEventListener('click', ()=>{
  SFX.setMuted(!SFX.muted);
  els.soundState.textContent = SFX.muted ? 'Desligado' : 'Ligado';
});
els.btnRestartBattle.addEventListener('click', ()=>{
  closePause();
  restartBattle();
});
els.btnBackToSetup.addEventListener('click', ()=>{
  closePause();
  showScreen('setup');
  initSetup();
});

/* Inicia na tela inicial */
showScreen('start');
