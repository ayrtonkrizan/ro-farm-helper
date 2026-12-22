/*
 * RO Farm Helper — roda no "MAIN world" da página do roBrowser.
 *
 * Não depende de nomes minificados nem de regex: descobre a lista de
 * entidades do cliente pela forma dos objetos (GID / objecttype / position),
 * observando Array.prototype.sort / push.
 *
 * Atalhos (configuráveis em CONFIG):
 *   Ctrl+Shift+1  -> escaneia monstros na tela e abre o painel de seleção
 *                    (se o bot estiver rodando, para o bot)
 *   Esc           -> fecha o painel / para o bot
 */
(() => {
  if (window.__ROFARM__) return;

  // ---------------------------------------------------------------- config
  const CONFIG = {
    scanKey: { code: 'Digit1', ctrl: true, shift: true, alt: false, meta: false },
    whenIdle: 'walk',       // sem alvo: 'walk' (anda e usa a asa), 'stay' (fica parado esperando nascer) ou 'wing'
    wingKey: { key: 't', code: 'KeyT', keyCode: 84 }, // atalho da asa de mosca (null = sem asa)
    walkBeforeWingMs: 5000, // anda esse tempo sem alvo e então usa a asa
    walkEveryMs: 1400,      // intervalo entre cliques de andar
    walkStuckChanges: 2,    // muda de direção depois de N cliques sem sair do lugar
    tickMs: 350,            // intervalo do loop do bot
    reclickMs: 900,         // re-clica no alvo a cada X ms (cobre ataque não contínuo)
    warpAvoidCells: 5,      // não anda a menos de N células de um portal
    warpAvoidMobCells: 2,   // não ataca monstro a menos de N células de um portal
    warpNoCalibCells: 18,   // sem calibração da tela: não anda se houver portal a menos de N células
    townEnabled: false,     // volta à cidade quando o buff acabar
    townBuff: 'Blessing',   // nome do buff monitorado (como aparece ao passar o mouse no ícone)
    townKey: { key: '5', code: 'Digit5', keyCode: 53, alt: true }, // atalho do @go 0 (Alt+5)
    townHealer: 'Healer',   // nome do NPC que dá o buff (basta clicar)
    storageEnabled: false,  // na cidade, guarda os itens do inventário no storage
    storageKey: { key: '6', code: 'Digit6', keyCode: 54, alt: true }, // atalho do @storage (Alt+6)
    storageWeightPct: 50,   // só guarda se o peso estiver acima de N%
    storageGoPct: 90,       // volta à cidade antes do buff acabar se o peso chegar a N% (0 = desligado)
    storageKeep: [],        // nomes de itens que NÃO vão para o storage
    buyEnabled: false,      // na cidade, compra itens (ex.: flechas) quando o estoque estiver baixo
    buyList: [],            // [{ name, min, qty, npc, npcPos:[x,y] }]: compra qty de name no npc se tiver menos de min
    hpTownPct: 0,           // volta à cidade se o HP cair abaixo de N% (0 = desligado)
    stuckMin: 4,            // sem atacar nada por N minutos = algo travou: refaz a rotina da cidade (0 = desligado)
    buyCheckMin: 2,         // de quantos em quantos minutos confere o estoque enquanto farma
    buyCooldownMin: 3,      // espera mínima (min) entre duas viagens à cidade por estoque baixo
    buyFromStorage: true,   // antes de comprar, tira do storage o que faltar para completar a quantidade
    buyGoLow: true,         // volta à cidade sozinho se algum item da lista ficar abaixo do mínimo
    invKey: { key: 'e', code: 'KeyE', keyCode: 69, alt: true },       // abre/fecha o inventário (Alt+E)
    enchantEnabled: false,  // encanta a arma antes de ir ao Warper
    enchantElement: 'Sagrado', // Terra, Vento, Água, Fogo, Fantasma, Sombrio ou Sagrado
    townEnchanter: 'Encantador Elemental',
    townWarper: 'Warper',   // nome do NPC que teleporta (clicar e depois OK)
    potIntervalMs: 800,     // intervalo mínimo entre usos da mesma POT
    buffMissingMs: 0,       // buff ausente por esse tempo = acabou (0 = na hora)
    buffGraceMs: 6000,      // espera depois de teleportar antes de olhar os buffs
    radiusCells: 14,        // só considera monstros até essa distância do personagem
    afterWingMs: 1800,      // espera depois de usar a asa (carregar entidades)
    noTargetGraceMs: 700,   // espera um pouco antes de voar (monstro pode estar spawnando)
    stallMs: 2000,          // sem tirar HP do monstro (nem se mexer) por esse tempo = inalcançável, troca de alvo
    targetTimeoutMs: 15000, // desiste do alvo se não morrer nesse tempo (preso atrás de parede etc.) e, no modo andar, usa a asa
    debug: false,
  };

  // ---------------------------------------------------------------- state
  const S = {
    list: null,            // array de entidades do roBrowser
    selectedJobs: new Map(), // job -> { job, name, img }
    fleeJobs: new Map(),     // monstros dos quais o bot foge (MVPs): job -> { job, name, img }
    running: false,
    target: null,
    targetSince: 0,
    lastClick: 0,
    noTargetSince: 0,
    waitUntil: 0,
    timer: null,
    blacklist: new Map(), // GID -> até quando ignorar
    lastWalk: 0,
    walkDir: Math.random() * Math.PI * 2,
    walkLastPos: null,
    walkStuck: 0,
    lastAttackInfo: '',
    autoBuffs: [],         // [{ name, key, nextTry, tries }] buffs reaplicados sozinhos
    castUntil: 0,
    supportTimer: null,
    prog: null,            // progresso no alvo atual { gid, hp, pos, t }
    hpFeedSeen: false,     // o servidor já mandou o HP de algum monstro nesta sessão
    rt: null,              // rotina da cidade em andamento
    buffMissingSince: 0,
    buffHadTime: false,
    cal: null,             // calibração célula->tela { A:[a,b,c,d], t }
    walkSince: 0,          // quando começou a andar sem alvo (0 = não está andando)
    unavail: new Set(),    // itens do estoque que não deu para repor (não provocam nova viagem)
  };

  // ------------------------------------------------------------ configurações
  // Perfis: cada personagem pode ter a sua configuração. Ficam todos em localStorage ('rofarm.profiles').
  // Qual está ativo é guardado por ABA (sessionStorage), então dois personagens em abas diferentes
  // não trocam o perfil um do outro ao atualizar a página.
  const SETTINGS_KEY = 'rofarm.settings';      // formato antigo (um perfil só), migrado na primeira vez
  const PROFILES_KEY = 'rofarm.profiles';
  const LAST_KEY = 'rofarm.lastProfile';
  const ACTIVE_KEY = 'rofarm.active';
  const DEFAULT_PROFILE = 'Padrão';
  const DEFAULT_CONFIG = JSON.parse(JSON.stringify(CONFIG));
  const readProfiles = () => {
    let all = null;
    try { all = JSON.parse(localStorage.getItem(PROFILES_KEY)); } catch (_) {}
    if (!all || typeof all !== 'object' || Array.isArray(all)) all = null;
    if (!all) {
      let old = {};
      try { old = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch (_) {}
      all = { [DEFAULT_PROFILE]: old };
    }
    if (!Object.keys(all).length) all[DEFAULT_PROFILE] = {};
    return all;
  };
  const writeProfiles = (all) => { try { localStorage.setItem(PROFILES_KEY, JSON.stringify(all)); } catch (_) {} };
  let profiles = readProfiles();
  let activeName = null;
  try { activeName = sessionStorage.getItem(ACTIVE_KEY); } catch (_) {}
  if (!activeName || !profiles[activeName]) { try { activeName = localStorage.getItem(LAST_KEY); } catch (_) {} }
  if (!activeName || !profiles[activeName]) activeName = Object.keys(profiles)[0];
  const rememberActive = () => {
    try { sessionStorage.setItem(ACTIVE_KEY, activeName); localStorage.setItem(LAST_KEY, activeName); } catch (_) {}
  };
  rememberActive();
  let settings = profiles[activeName];

  // aplica o perfil ativo (volta ao padrão antes, para não sobrar nada do perfil anterior)
  function applySettings() {
    Object.assign(CONFIG, JSON.parse(JSON.stringify(DEFAULT_CONFIG)));
    S.autoBuffs = []; S.selectedJobs.clear(); S.fleeJobs.clear();
  if ('wingKey' in settings) CONFIG.wingKey = settings.wingKey; // null = sem asa
  if (Number.isFinite(settings.walkBeforeWingMs)) CONFIG.walkBeforeWingMs = settings.walkBeforeWingMs;
  if (Number.isFinite(settings.stallMs)) CONFIG.stallMs = settings.stallMs;
  if (Number.isFinite(settings.targetTimeoutMs)) CONFIG.targetTimeoutMs = settings.targetTimeoutMs;
  if (typeof settings.townEnabled === 'boolean') CONFIG.townEnabled = settings.townEnabled;
  if (typeof settings.townBuff === 'string') CONFIG.townBuff = settings.townBuff;
  if ('townKey' in settings) CONFIG.townKey = settings.townKey;
  if (typeof settings.townHealer === 'string' && settings.townHealer) CONFIG.townHealer = settings.townHealer;
  if (typeof settings.townWarper === 'string' && settings.townWarper) CONFIG.townWarper = settings.townWarper;
  if (Array.isArray(settings.autoBuffs)) {
    S.autoBuffs = settings.autoBuffs.filter((x) => x && typeof x.name === 'string' && x.key)
      .map((x) => ({ kind: x.kind === 'hp' || x.kind === 'sp' ? x.kind : 'buff', name: x.name, key: x.key,
        pct: Number.isFinite(x.pct) ? x.pct : 50, nextTry: 0, tries: 0 }));
  }
  if (typeof settings.storageEnabled === 'boolean') CONFIG.storageEnabled = settings.storageEnabled;
  if ('storageKey' in settings) CONFIG.storageKey = settings.storageKey;
  if (Number.isFinite(settings.storageWeightPct)) CONFIG.storageWeightPct = settings.storageWeightPct;
  if (Number.isFinite(settings.storageGoPct)) CONFIG.storageGoPct = settings.storageGoPct;
  if (Array.isArray(settings.storageKeep)) CONFIG.storageKeep = settings.storageKeep.filter((x) => typeof x === 'string' && x);
  if (typeof settings.buyEnabled === 'boolean') CONFIG.buyEnabled = settings.buyEnabled;
  if (typeof settings.buyFromStorage === 'boolean') CONFIG.buyFromStorage = settings.buyFromStorage;
  if (typeof settings.buyGoLow === 'boolean') CONFIG.buyGoLow = settings.buyGoLow;
  if (Number.isFinite(settings.hpTownPct)) CONFIG.hpTownPct = Math.min(95, Math.max(0, settings.hpTownPct));
  if (Number.isFinite(settings.stuckMin)) CONFIG.stuckMin = Math.max(0, settings.stuckMin);
  if (Number.isFinite(settings.buyCheckMin)) CONFIG.buyCheckMin = Math.max(1, settings.buyCheckMin);
  if (Number.isFinite(settings.buyCooldownMin)) CONFIG.buyCooldownMin = Math.max(0, settings.buyCooldownMin);
  if (Array.isArray(settings.buyList)) {
    CONFIG.buyList = settings.buyList
      .filter((b) => b && typeof b.name === 'string' && b.name && typeof b.npc === 'string')
      .map((b) => ({ name: b.name, npc: b.npc, npcPos: Array.isArray(b.npcPos) && b.npcPos.length === 2 ? b.npcPos.map((v) => v | 0) : null, min: Math.max(0, b.min | 0), qty: Math.max(1, b.qty | 0) }));
  }
  if (typeof settings.enchantEnabled === 'boolean') CONFIG.enchantEnabled = settings.enchantEnabled;
  if (typeof settings.enchantElement === 'string' && settings.enchantElement) CONFIG.enchantElement = settings.enchantElement;
  if (typeof settings.townEnchanter === 'string' && settings.townEnchanter) CONFIG.townEnchanter = settings.townEnchanter;
  if (settings.whenIdle === 'walk' || settings.whenIdle === 'stay') CONFIG.whenIdle = settings.whenIdle;
  if (Array.isArray(settings.fleeList)) {
    for (const t of settings.fleeList) if (t && Number.isFinite(t.job)) S.fleeJobs.set(t.job, t);
  }
  if (Array.isArray(settings.targets)) {
    for (const t of settings.targets) if (t && Number.isFinite(t.job)) S.selectedJobs.set(t.job, t);
  }
  }
  applySettings();

  function saveSettings() {
    settings.wingKey = CONFIG.wingKey;
    settings.walkBeforeWingMs = CONFIG.walkBeforeWingMs;
    settings.whenIdle = CONFIG.whenIdle;
    settings.townEnabled = CONFIG.townEnabled; settings.townBuff = CONFIG.townBuff; settings.townKey = CONFIG.townKey;
    settings.autoBuffs = S.autoBuffs.map(({ kind, name, key, pct }) => ({ kind, name, key, pct }));
    settings.storageEnabled = CONFIG.storageEnabled; settings.storageKey = CONFIG.storageKey;
    settings.storageGoPct = CONFIG.storageGoPct; settings.storageWeightPct = CONFIG.storageWeightPct; settings.storageKeep = CONFIG.storageKeep;
    settings.buyEnabled = CONFIG.buyEnabled; settings.buyGoLow = CONFIG.buyGoLow; settings.buyFromStorage = CONFIG.buyFromStorage; settings.buyCheckMin = CONFIG.buyCheckMin; settings.stuckMin = CONFIG.stuckMin; settings.hpTownPct = CONFIG.hpTownPct; settings.buyCooldownMin = CONFIG.buyCooldownMin; settings.buyList = CONFIG.buyList;
    settings.enchantEnabled = CONFIG.enchantEnabled; settings.enchantElement = CONFIG.enchantElement; settings.townEnchanter = CONFIG.townEnchanter;
    settings.townHealer = CONFIG.townHealer; settings.townWarper = CONFIG.townWarper;
    settings.targetTimeoutMs = CONFIG.targetTimeoutMs; settings.stallMs = CONFIG.stallMs;
    settings.targets = [...S.selectedJobs.values()];
    settings.fleeList = [...S.fleeJobs.values()];
    // relê antes de gravar: outra aba pode ter mexido em outros perfis
    const all = readProfiles(); all[activeName] = settings; profiles = all; writeProfiles(all);
  }

  // troca o perfil ativo: para o bot, grava o atual, carrega o novo e refaz a janela
  function switchProfile(name) {
    if (!name || name === activeName) return;
    stop(); saveSettings();
    profiles = readProfiles();
    if (!profiles[name]) return;
    activeName = name; rememberActive();
    settings = profiles[name];
    applySettings();
    rebuildPanel();
    status(`perfil "${name}" carregado`);
  }
  function rebuildPanel() {
    const had = !!host;
    if (host) { host.remove(); host = null; root = null; }
    if (had) ensurePanel();
  }
  function profileSaveAs(name) {
    name = String(name || '').trim();
    if (!name) return false;
    saveSettings();
    const all = readProfiles();
    if (all[name]) { status(`já existe um perfil "${name}"`); return false; }
    all[name] = JSON.parse(JSON.stringify(settings)); writeProfiles(all); profiles = all;
    switchProfile(name);
    return true;
  }
  function profileRename(name) {
    name = String(name || '').trim();
    if (!name || name === activeName) return false;
    const all = readProfiles();
    if (all[name]) { status(`já existe um perfil "${name}"`); return false; }
    saveSettings();
    const cur = readProfiles();
    cur[name] = cur[activeName]; delete cur[activeName]; writeProfiles(cur); profiles = cur;
    activeName = name; rememberActive(); settings = profiles[name];
    rebuildPanel();
    return true;
  }
  function profileDelete() {
    const all = readProfiles();
    if (Object.keys(all).length <= 1) { status('é o único perfil, não dá para excluir'); return false; }
    delete all[activeName]; writeProfiles(all); profiles = all;
    const next = Object.keys(all)[0];
    activeName = null; stop();
    activeName = next; rememberActive(); settings = profiles[next];
    applySettings(); rebuildPanel();
    status(`perfil excluído; carregado "${next}"`);
    return true;
  }

  // ------------------------------------------- pacotes enviados (diagnóstico)
  // Guarda o opcode dos últimos pacotes que o client mandou ao servidor, para saber, por
  // exemplo, se o clique no NPC chegou a enviar o pedido de contato (CZ_CONTACTNPC = 0x0090).
  const wsSent = [];
  const origWsSend = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    try {
      const u8 = data instanceof ArrayBuffer ? new Uint8Array(data)
        : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null;
      if (!hookedWs.has(this)) { hookedWs.add(this); this.addEventListener('message', onWsMessage); }
      if (u8 && u8.length >= 2) {
        wsSent.push({ t: performance.now(), op: u8[0] | (u8[1] << 8) });
        if (wsSent.length > 80) wsSent.shift();
      }
    } catch (_) { /* nunca atrapalha o jogo */ }
    return origWsSend.apply(this, arguments);
  };
  const sentSince = (op, t0) => wsSent.some((x) => x.op === op && x.t >= t0);

  // Mapa atual: o servidor manda o nome do mapa (…".gat") ao entrar no mapa (0x0071 / 0x0AC5, escolha do
  // personagem) e a cada teletransporte (0x0091, inclusive asa de mosca dentro do mesmo mapa).
  const mapInfo = { name: '', at: 0 };
  const hookedWs = new WeakSet();
  function onWsMessage(ev) {
    try {
      mapInfo.msgs = (mapInfo.msgs || 0) + 1;
      const d = ev.data;
      if (d instanceof ArrayBuffer) scanMapPacket(new Uint8Array(d));
      else if (typeof Blob !== 'undefined' && d instanceof Blob) d.arrayBuffer().then((b) => scanMapPacket(new Uint8Array(b)));
    } catch (_) { /* nunca atrapalha o jogo */ }
  }
  function scanMapPacket(u8) {
    const isName = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 64 || c === 45;
    for (let i = 3; i + 3 < u8.length; i++) {
      if (u8[i] !== 0x2e || u8[i + 1] !== 0x67 || u8[i + 2] !== 0x61 || u8[i + 3] !== 0x74) continue; // ".gat"
      let st = i;
      while (st > 0 && isName(u8[st - 1])) st--;
      const op = (k) => (st >= k ? u8[st - k] | (u8[st - k + 1] << 8) : -1);
      if (i > st && (op(2) === 0x0091 || op(6) === 0x0071 || op(6) === 0x0ac5)) {
        mapInfo.name = String.fromCharCode(...u8.subarray(st, i));
        mapInfo.at = performance.now();
      }
    }
  }

  // --------------------------------------------- descoberta das entidades
  const looksLikeEntity = (o) =>
    o && typeof o === 'object' &&
    o.GID !== undefined && o.objecttype !== undefined && o.position && o.position.length >= 2;

  // O roBrowser ordena a lista real de entidades a cada frame (por profundidade).
  // Cópias temporárias também passam por sort, mas só uma vez. Então a lista
  // certa é a que é ordenada repetidamente.
  const sortCount = new WeakMap();
  let listLastSort = 0;
  const ADOPT_AFTER = 5;

  const origSort = Array.prototype.sort;
  Array.prototype.sort = function (...args) {
    if (this === S.list) {
      listLastSort = performance.now();
    } else if (this.length && looksLikeEntity(this[0])) {
      const n = (sortCount.get(this) || 0) + 1;
      sortCount.set(this, n);
      // adota se for ordenada várias vezes e a lista atual parou de ser usada
      if (n >= ADOPT_AFTER && (!S.list || performance.now() - listLastSort > 1000)) {
        S.list = this;
        listLastSort = performance.now();
        log('lista de entidades encontrada:', this.length);
      }
    }
    return origSort.apply(this, args);
  };

  // ---------------------------------------------------------------- helpers
  const VERSION = '0.24.0'; // manter igual ao manifest.json
  const REPO = 'ayrtonkrizan/ro-farm-helper';
  const log = (...a) => CONFIG.debug && console.log('[ROFarm]', ...a);
  const now = () => performance.now();

  const TYPE = (ent, name, fallback) => {
    const c = ent && ent.constructor;
    return c && typeof c[name] === 'number' ? c[name] : fallback;
  };
  const isMob = (e) => e.objecttype === TYPE(e, 'TYPE_MOB', 5);
  const isWarp = (e) => e.objecttype === TYPE(e, 'TYPE_WARP', -1);
  const isPC = (e) => e.objecttype === TYPE(e, 'TYPE_PC', 0);

  const isDead = (e) => {
    if (!S.list || !S.list.includes(e)) return true;
    if (e.remove_tick) return true;
    if (typeof e.isDead === 'function') { try { if (e.isDead()) return true; } catch (_) {} }
    const A = e.ACTION || (e.constructor && e.constructor.ACTION);
    if (A && A.DIE !== undefined && e.action === A.DIE) return true;
    if (e.life && typeof e.life.hp === 'number' && e.life.hp_max > 0 && e.life.hp <= 0) return true;
    return false;
  };

  const entName = (e) =>
    (e.display && (e.display.name || e.display.fullname)) || e.name || `job ${e.job}`;

  const gameCanvas = () => {
    let best = null;
    for (const c of document.querySelectorAll('canvas')) {
      if (!best || c.width * c.height > best.width * best.height) best = c;
    }
    return best;
  };

  // retângulo do sprite na tela, em coordenadas de cliente (CSS px)
  function screenRect(e) {
    const r = e.boundingRect;
    if (!r) return null;
    let x1, y1, x2, y2;
    if ('x1' in r) ({ x1, y1, x2, y2 } = r);
    else if ('x' in r && 'w' in r) { x1 = r.x; y1 = r.y; x2 = r.x + r.w; y2 = r.y + r.h; }
    else return null;
    if (![x1, y1, x2, y2].every(Number.isFinite) || x2 <= x1 || y2 <= y1) return null;
    const cv = gameCanvas();
    if (!cv) return null;
    const cr = cv.getBoundingClientRect();
    // o roBrowser guarda em CSS px relativos ao canvas
    return { x1: cr.left + x1, y1: cr.top + y1, x2: cr.left + x2, y2: cr.top + y2 };
  }

  // personagem = PC mais perto do centro da tela (a câmera segue o player)
  function findPlayer() {
    if (!S.list) return null;
    const cv = gameCanvas();
    const cr = cv && cv.getBoundingClientRect();
    let best = null, bestD = Infinity, pcs = 0;
    for (const e of S.list) {
      if (!isPC(e)) continue;
      pcs++;
      const r = screenRect(e);
      if (!r || !cr) { if (!best) best = e; continue; }
      const cx = (r.x1 + r.x2) / 2 - (cr.left + cr.width / 2);
      const cy = (r.y1 + r.y2) / 2 - (cr.top + cr.height / 2);
      const d = cx * cx + cy * cy;
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  const cellDist = (a, b) =>
    Math.max(Math.abs(a.position[0] - b.position[0]), Math.abs(a.position[1] - b.position[1]));

  // ------------------------------------------------------------------ portais
  const warpList = () => (S.list || []).filter((e) => isWarp(e) && e.position && e.position.length >= 2);

  // Aprende como deslocamento em células vira deslocamento em pixels (mínimos quadrados),
  // usando os outros personagens/NPCs/monstros visíveis. Guarda o último resultado bom.
  function calibrate(me) {
    const mr = screenRect(me);
    if (mr) {
      const mx = (mr.x1 + mr.x2) / 2, my = mr.y2;
      let sxx = 0, sxy = 0, syy = 0, ux = 0, uy = 0, vx = 0, vy = 0, n = 0;
      for (const e of S.list || []) {
        if (e === me || isWarp(e) || !e.position) continue;
        const r = screenRect(e);
        if (!r) continue;
        const cx = e.position[0] - me.position[0], cy = e.position[1] - me.position[1];
        if (!cx && !cy) continue;
        const dx = (r.x1 + r.x2) / 2 - mx, dy = r.y2 - my;
        sxx += cx * cx; sxy += cx * cy; syy += cy * cy;
        ux += dx * cx; uy += dx * cy; vx += dy * cx; vy += dy * cy; n++;
      }
      const det = sxx * syy - sxy * sxy;
      if (n >= 2 && det > 1e-3 * (sxx + syy) * (sxx + syy)) {
        // A = [ux uy; vx vy] * inv([sxx sxy; sxy syy])
        const a = (ux * syy - uy * sxy) / det, b = (-ux * sxy + uy * sxx) / det;
        const c = (vx * syy - vy * sxy) / det, d = (-vx * sxy + vy * sxx) / det;
        if (Math.abs(a * d - b * c) > 1e-3) S.cal = { A: [a, b, c, d], t: now() };
      }
    }
    return S.cal && now() - S.cal.t < 300000 ? S.cal : null;
  }

  // deslocamento em pixels (a partir dos pés do personagem) -> deslocamento em células
  function pxToCells(cal, dx, dy) {
    const [a, b, c, d] = cal.A, det = a * d - b * c;
    return [(d * dx - b * dy) / det, (-c * dx + a * dy) / det];
  }

  // o caminho em linha reta até o destino passa perto de algum portal?
  function pathNearWarp(me, dc, warps) {
    for (let t = 0; t <= 1.001; t += 0.1) {
      const px = me.position[0] + dc[0] * t, py = me.position[1] + dc[1] * t;
      for (const w of warps) {
        if (Math.max(Math.abs(px - w.position[0]), Math.abs(py - w.position[1])) < CONFIG.warpAvoidCells) return true;
      }
    }
    return false;
  }

  // ------------------------------------------------------- input sintético
  function mouse(type, x, y, target) {
    const ev = new MouseEvent(type, {
      bubbles: true, cancelable: true, view: window,
      clientX: x, clientY: y, screenX: x, screenY: y,
      button: 0, buttons: type === 'mouseup' ? 0 : 1,
    });
    target.dispatchEvent(ev);
  }

  async function clickAt(x, y) {
    const cv = gameCanvas();
    const el = document.elementFromPoint(x, y);
    if (!cv || (el !== cv && !cv.contains(el))) return false; // tem janela de UI por cima
    mouse('mousemove', x, y, cv);
    // o roBrowser faz o "picking" no próximo frame; espera 2 frames
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    mouse('mousedown', x, y, cv);
    mouse('mouseup', x, y, cv);
    return true;
  }

  // posição na tela de uma entidade que não tem retângulo de sprite (NPC invisível etc.),
  // projetando a célula dela com a calibração célula->pixel
  function projectToScreen(e) {
    const me = findPlayer();
    if (!me || !e.position) return null;
    const mr = screenRect(me);
    const cal = calibrate(me);
    if (!mr || !cal) return null;
    const [a, b, c, d] = cal.A;
    const dx = e.position[0] - me.position[0], dy = e.position[1] - me.position[1];
    return { x: (mr.x1 + mr.x2) / 2 + a * dx + b * dy, y: mr.y2 + c * dx + d * dy };
  }

  // entidades que o roBrowser pode "pegar" com o mouse (efeito, falcão, lobo e carrinho não)
  const isPickable = (o) => ![-5, -6, -7, -8].includes(o.objecttype) && !o.remove_tick;

  // outras entidades cuja caixa na tela cobre o ponto (elas podem roubar o clique do NPC)
  function coveringEntities(e, x, y) {
    const out = [];
    for (const o of S.list || []) {
      if (o === e || !isPickable(o)) continue;
      const r = screenRect(o);
      if (r && x > r.x1 && x < r.x2 && y > r.y1 && y < r.y2) out.push(o);
    }
    return out;
  }

  // Clique em NPC: escolhe pontos do sprite que nenhuma outra entidade cobre e confere se o
  // pedido de contato (0x0090) realmente saiu; senão tenta o próximo ponto.
  async function attackNpc(e) {
    const r = screenRect(e);
    if (!r) return attack(e);
    const w = r.x2 - r.x1, h = r.y2 - r.y1;
    const pts = [];
    for (const fy of [0.65, 0.5, 0.8, 0.35]) {
      for (const fx of [0.5, 0.35, 0.65]) {
        const x = r.x1 + w * fx, y = r.y1 + h * fy;
        pts.push({ x, y, n: coveringEntities(e, x, y).length });
      }
    }
    pts.sort((a, b) => a.n - b.n); // estável: mantém a ordem de preferência entre empates
    let tried = 0;
    for (const p of pts.slice(0, 4)) {
      const t0 = now();
      if (!(await clickAt(p.x, p.y))) continue;
      tried++;
      await new Promise((res) => setTimeout(res, 600));
      if (sentSince(0x0090, t0)) { S.lastAttackInfo = `npc-ok(${tried})`; return true; }
    }
    S.lastAttackInfo = tried ? `npc-sem-contato(${tried} pontos)` : 'npc-sem-ponto-livre';
    return false;
  }

  // S.lastAttackInfo diz como foi o clique: 'rect' (sprite), 'proj' (projeção da célula), 'metodo' ou 'falhou'
  async function attack(e) {
    const r = screenRect(e);
    if (r) {
      // mira no meio-baixo do sprite (corpo, não a cabeça/nome)
      const x = (r.x1 + r.x2) / 2, y = r.y1 + (r.y2 - r.y1) * 0.65;
      if (await clickAt(x, y)) { S.lastAttackInfo = 'rect'; return true; }
    } else {
      const p = projectToScreen(e);
      if (p) {
        // tenta no chão da célula e um pouco acima (corpo do NPC)
        for (const dy of [-18, 0, -36]) {
          if (await clickAt(p.x, p.y + dy)) { S.lastAttackInfo = 'proj'; return true; }
        }
      }
    }
    // fallback: método do próprio objeto, se existir
    if (typeof e.onMouseDown === 'function') {
      try { e.onMouseDown(); if (typeof e.onMouseUp === 'function') e.onMouseUp(); S.lastAttackInfo = 'metodo'; return true; }
      catch (err) { log('onMouseDown falhou', err); }
    }
    S.lastAttackInfo = r ? 'rect-coberto' : 'sem-retangulo';
    return false;
  }

  // O roBrowser só aceita o atalho se o evento for disparado em document.body,
  // e o construtor KeyboardEvent ignora keyCode/which (definidos à mão).
  function pressKey(k) {
    if (!k) return;
    const ae = document.activeElement;
    if (ae && /INPUT|TEXTAREA/.test(ae.tagName)) ae.blur();
    // Um teclado de verdade aperta o modificador antes da tecla. O roBrowser lê KEYS.ALT/CTRL/SHIFT
    // do evento ANTERIOR, então sem este keydown do Alt o atalho Alt+5 não é reconhecido.
    const down = { alt: false, ctrl: false, shift: false };
    for (const [key, code, keyCode, name] of [['Control', 'ControlLeft', 17, 'ctrl'], ['Alt', 'AltLeft', 18, 'alt'], ['Shift', 'ShiftLeft', 16, 'shift']]) {
      if (!k[name]) continue;
      down[name] = true;
      const ev = new KeyboardEvent('keydown', { key, code, altKey: down.alt, ctrlKey: down.ctrl, shiftKey: down.shift, bubbles: true, cancelable: true, composed: true, view: window });
      Object.defineProperty(ev, 'keyCode', { get: () => keyCode });
      Object.defineProperty(ev, 'which', { get: () => keyCode });
      document.body.dispatchEvent(ev);
    }
    for (const type of ['keydown', 'keyup']) {
      const ev = new KeyboardEvent(type, { key: k.key, code: k.code, altKey: !!k.alt, ctrlKey: !!k.ctrl, shiftKey: !!k.shift, bubbles: true, cancelable: true, composed: true, view: window });
      Object.defineProperty(ev, 'keyCode', { get: () => k.keyCode });
      Object.defineProperty(ev, 'which', { get: () => k.keyCode });
      document.body.dispatchEvent(ev);
    }
    // Solta os modificadores. O roBrowser guarda KEYS.ALT/CTRL/SHIFT a partir do último evento
    // de teclado; se ficar "Alt apertado", o clique esquerdo vira comando do mercenário e para
    // de atacar/falar com NPC. Um keyup de verdade do Alt traz altKey=false.
    for (const [key, code, keyCode, on] of [['Alt', 'AltLeft', 18, k.alt], ['Control', 'ControlLeft', 17, k.ctrl], ['Shift', 'ShiftLeft', 16, k.shift]]) {
      if (!on) continue;
      const ev = new KeyboardEvent('keyup', { key, code, altKey: false, ctrlKey: false, shiftKey: false, bubbles: true, cancelable: true, composed: true, view: window });
      Object.defineProperty(ev, 'keyCode', { get: () => keyCode });
      Object.defineProperty(ev, 'which', { get: () => keyCode });
      document.body.dispatchEvent(ev);
    }
  }

  // ------------------------------------------------------------------ buffs
  // Os ícones de buff do roBrowser ficam em #StatusIcons (shadow DOM aberto); o nome
  // do buff está na descrição do ícone (escondida até passar o mouse, mas presente no DOM).
  function buffElements() {
    const host = document.getElementById('StatusIcons');
    const root = host && host.shadowRoot;
    if (!root) return null;
    const out = [];
    for (const st of root.querySelectorAll('.state')) {
      const line = st.querySelector('.description > div');
      let name = '';
      if (line) {
        const c = line.cloneNode(true);
        c.querySelectorAll('.time').forEach((x) => x.remove());
        name = c.textContent.trim();
      }
      const tt = (st.querySelector('.time') || {}).textContent;
      out.push({ name: name || '(sem nome)', el: st, timed: !!(tt && tt.trim()) });
    }
    return out;
  }
  function activeBuffs() {
    const b = buffElements();
    return b && b.map((x) => x.name);
  }

  // Às vezes o ícone de um buff que já acabou fica preso na tela (o aviso de remoção se perde), mas sem
  // o contador de tempo. Um ícone sem tempo só conta como buff ativo nos primeiros 2,5 s (enquanto o
  // contador ainda está sendo desenhado); depois disso é tratado como buff que acabou.
  const untimedSeen = new Map(); // nome -> quando foi visto sem tempo pela primeira vez
  function liveBuffNames(t, strict = false) {
    const els = buffElements();
    if (!els) return null;
    const out = [];
    const present = new Set();
    for (const x of els) {
      if (x.timed) { untimedSeen.delete(x.name); out.push(x.name); continue; }
      present.add(x.name);
      if (!untimedSeen.has(x.name)) untimedSeen.set(x.name, t);
      if (!strict && t - untimedSeen.get(x.name) < 2500) out.push(x.name);
    }
    for (const k of [...untimedSeen.keys()]) if (!present.has(k)) untimedSeen.delete(k);
    return out;
  }

  // o nome do ícone pode ter espaços/linhas extras: compara por "contém", sem diferenciar maiúsculas
  const hasBuff = (buffs) => !!buffs && buffs.some((n) => n.toLowerCase().includes(String(CONFIG.townBuff).toLowerCase()));

  // Os ícones só somem/recarregam ao TROCAR de mapa. A asa de mosca teleporta dentro do mesmo mapa, então não
  // vale como carência (antes, com asas seguidas, o bot nunca chegava a conferir o buff). Sem leitura de
  // pacotes de mapa, cai na carência antiga (depois da asa).
  const iconGrace = (t) => (mapInfo.msgs ? t - mapInfo.at < CONFIG.buffGraceMs : t < S.waitUntil + CONFIG.buffGraceMs);

  function checkBuffLost(t) {
    if (!CONFIG.townEnabled || !CONFIG.townBuff || !CONFIG.townKey) return false;
    const els = buffElements();
    if (!els) return false;
    if (iconGrace(t)) { S.buffMissingSince = 0; S.buffHadTime = false; return false; }
    const mine = els.find((x) => x.name.toLowerCase().includes(String(CONFIG.townBuff).toLowerCase()));
    if (mine) {
      S.buffMissingSince = 0;
      // o contador do ícone zera ("") quando o tempo acaba, antes mesmo do servidor remover o buff
      if (mine.timed) { S.buffHadTime = true; S.untimedSince = 0; }
      else if (S.buffHadTime) { S.buffHadTime = false; S.untimedSince = 0; return true; }
      else if (!S.untimedSince) S.untimedSince = t;
      else if (t - S.untimedSince >= 2500) { S.untimedSince = 0; return true; } // ícone preso, sem tempo
      return false;
    }
    S.buffHadTime = false; S.untimedSince = 0;
    if (!S.buffMissingSince) { S.buffMissingSince = t; if (CONFIG.buffMissingMs > 0) return false; }
    return t - S.buffMissingSince >= CONFIG.buffMissingMs;
  }

  // HP/SP atuais lidos da janela de status (BasicInfo) do roBrowser, ou null se não estiver na tela
  let vitalsRoot = null, vitalsTry = 0;
  function readVitals() {
    if (!vitalsRoot || !vitalsRoot.host.isConnected) {
      vitalsRoot = null;
      if (performance.now() - vitalsTry < 3000) return null; // não varre a página toda a cada tick
      vitalsTry = performance.now();
      const cands = [document.getElementById('BasicInfo'), ...document.querySelectorAll('div')];
      for (const h of cands) {
        if (h && h.shadowRoot && h.shadowRoot.querySelector('.hp_value')) { vitalsRoot = h.shadowRoot; break; }
      }
      if (!vitalsRoot) return null;
    }
    const num = (sel) => parseInt((vitalsRoot.querySelector(sel) || {}).textContent, 10);
    const v = { hp: num('.hp_value'), hpMax: num('.hp_max_value'), sp: num('.sp_value'), spMax: num('.sp_max_value') };
    return Number.isFinite(v.hp) && Number.isFinite(v.hpMax) ? v : null;
  }

  // LOOP DE SUPORTE (roda em paralelo ao loop de bater/andar/telar, a cada ~150 ms):
  //  - POTs: quando HP/SP cai abaixo do percentual, aperta a tecla (todas as que valem, em rodízio).
  //  - Buffs de tecla única (ex.: Improve Concentration, Falcon Eyes): quando o ícone some, aperta o
  //    atalho; se 3 tentativas não pegarem (sem SP, sem item), espera 30 s para não apertar à toa.
  function supportStep(t) {
    if (!S.running || !S.autoBuffs.length) return;

    const pots = S.autoBuffs.filter((a) => a.kind === 'hp' || a.kind === 'sp');
    if (pots.length) {
      const vit = readVitals();
      if (vit) {
        // Todas as POTs cujo percentual vale são usadas (cada uma com a sua própria espera), uma por
        // passada do loop (150 ms), em rodízio. Assim dá para gastar POTs de drop e se curar ao mesmo tempo.
        for (const ab of pots) {
          if (t < ab.nextTry) continue;
          const cur = vit[ab.kind], max = vit[ab.kind + 'Max'];
          if (!(max > 0) || !(cur > 0)) continue; // sem dados ou morto
          const pct = (cur * 100) / max;
          if (pct < ab.pct) {
            pressKey(ab.key);
            ab.nextTry = t + CONFIG.potIntervalMs;
            status(`usando ${ab.name} (${Math.floor(pct)}%)`);
            break;
          }
        }
      }
    }

    if (S.rt) return; // durante a rotina da cidade não reaplica buffs
    const names = liveBuffNames(t);
    if (!names || iconGrace(t)) return;
    for (const ab of S.autoBuffs) {
      if (ab.kind !== 'buff') continue;
      if (names.some((n) => n.toLowerCase().includes(ab.name.toLowerCase()))) { ab.tries = 0; continue; }
      if (t < ab.nextTry) continue;
      pressKey(ab.key);
      ab.tries++;
      ab.nextTry = t + (ab.tries >= 3 ? 30000 : 2500);
      if (ab.tries >= 3) ab.tries = 0;
      S.castUntil = t + 600; // dá um tempo para a skill sair antes do próximo clique de ataque
      status(`reaplicando ${ab.name}`);
      return;
    }
  }

  // botão do diálogo de NPC, se houver um visível: OK/próximo/fechar do NpcBox (texto) ou
  // OK do NpcMenu (menu de opções, que já vem com a primeira opção marcada)
  function npcBoxButton(includeMenu = true) {
    const list = [['NpcBox', '.next'], ['NpcBox', '.close']];
    if (includeMenu) list.push(['NpcMenu', '.ok']);
    for (const [id, sel] of list) {
      const host = document.getElementById(id);
      if (!host || !host.isConnected || host.style.display === 'none' || !host.shadowRoot) continue;
      const b = host.shadowRoot.querySelector(sel);
      if (b && b.style.display !== 'none' && b.getClientRects().length) return b;
    }
    return null;
  }

  // menu de opções do NPC aberto (itens + botão OK), ou null
  function npcMenuInfo() {
    const host = document.getElementById('NpcMenu');
    if (!host || !host.isConnected || host.style.display === 'none' || !host.shadowRoot) return null;
    const items = [...host.shadowRoot.querySelectorAll('.content div[data-index]')];
    const ok = host.shadowRoot.querySelector('.ok');
    return items.length && ok ? { items, ok } : null;
  }
  const norm = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

  const findNpc = (name) => (S.list || []).find((e) =>
    !isMob(e) && !isPC(e) && !isWarp(e) && !e.remove_tick &&
    String(entName(e)).toLowerCase().includes(String(name).toLowerCase()));

  function startRoutine(t, reason = 'buff') {
    S.rt = { phase: 'go', t0: t, phaseSince: t, sent: 0, tries: 0, retries: 0, clicks: 0, lastClick: 0, busy: false, reason };
    S.target = null; S.buffMissingSince = 0; S.lastRoutineStart = t;
    if (reason === 'weight') S.lastWeightTrip = t;
    status(reason === 'weight' ? 'peso alto, voltando à cidade para guardar itens'
      : reason === 'hp' ? `HP em ${S.hpWhy}%, voltando à cidade para não morrer`
      : reason === 'stuck' ? `${CONFIG.stuckMin} min sem atacar nada, refazendo o fluxo da cidade`
      : reason === 'supply' ? `estoque baixo (${S.supplyWhy}), voltando à cidade para comprar`
      : reason === 'dead' ? 'morreu, usando @go 0 e refazendo o fluxo da cidade'
      : `${CONFIG.townBuff} acabou, voltando à cidade`);
  }

  // Morreu: o roBrowser abre o menu da morte (botão "voltar ao ponto de save") na janela Escape.
  function deathButton() {
    const h = document.getElementById('Escape');
    if (!h || !h.shadowRoot || h.style.display === 'none') return null;
    const b = h.shadowRoot.querySelector('.savepoint');
    return b && b.style.display !== 'none' ? b : null;
  }
  const isPlayerDead = () => !!deathButton();

  // HP baixo: volta à cidade antes de morrer (o Healer cura). Espera 20 s entre duas viagens por HP.
  function checkHpLow(t) {
    if (!CONFIG.hpTownPct) return false;
    const v = readVitals();
    if (!v || !(v.hpMax > 0) || !(v.hp > 0)) return false; // sem leitura, ou morto (a morte tem o seu tratamento)
    const pct = (v.hp * 100) / v.hpMax;
    if (pct >= CONFIG.hpTownPct) return false;
    if (S.lastHpTrip && t - S.lastHpTrip < 20000) return false;
    S.lastHpTrip = t; S.hpWhy = Math.floor(pct);
    return true;
  }

  // ÚNICO lugar que decide se o bot deve ir à cidade. Devolve o motivo ('dead', 'hp', 'buff', 'weight',
  // 'supply', 'stuck') ou null. Quem chama começa a rotina, que larga o que estiver fazendo.
  function townTrigger(t) {
    // morreu: vale até no meio da rotina (se já está tratando a morte, não recomeça)
    if (isPlayerDead()) {
      if (S.rt && S.rt.reason === 'dead') return null;
      if (!CONFIG.townKey) { status('morreu, mas a tecla do @go 0 não está configurada'); return null; }
      return 'dead';
    }
    if (S.rt || !CONFIG.townKey) return null;
    if (checkHpLow(t)) return 'hp';           // urgente: não espera teleporte assentar
    // Buff e tempo parado valem na hora (são o que destrava o bot, mesmo preso num loop de asa).
    // (O buff já tem a sua carência própria depois de trocar de mapa, em iconGrace.)
    if (checkBuffLost(t)) return 'buff';
    if (checkStuck(t)) return 'stuck';
    // Peso e estoque não têm pressa: esperam o teleporte da asa assentar, para o @go 0 não se perder.
    const settling = t < S.castUntil || t < S.waitUntil + 300 || t - mapInfo.at < 3500;
    if (!settling) {
      if (checkWeightHigh(t)) return 'weight';
      if (checkSupplyLow(t)) return 'supply';
    }
    return null;
  }

  // Monstro da lista de fuga (MVP) na tela: para de atacar e usa a asa de mosca. Se ele continuar na
  // tela depois do teleporte, usa a asa de novo (com 4 s de intervalo).
  function checkFlee(t) {
    if (!S.fleeJobs.size) return false;
    const boss = (S.list || []).find((e) => isMob(e) && S.fleeJobs.has(e.job) && !isDead(e));
    if (!boss) return false;
    S.target = null;
    if (!CONFIG.wingKey) { status(`${entName(boss)} na tela, mas a tecla da asa de mosca não está configurada`); return false; }
    // A asa de mosca é instantânea: assim que o servidor confirma o teleporte (pacote do mapa) já dá para
    // tentar de novo (0,4 s); sem confirmação, tenta de novo depois de 1,2 s.
    const since = t - (S.fleeLastWing || 0);
    if (since < 400 || (since < 1200 && mapInfo.at === S.fleeMapAt)) return true;
    S.fleeLastWing = t; S.fleeMapAt = mapInfo.at;
    pressKey(CONFIG.wingKey);
    S.walkStuck = 0; S.walkLastPos = null; S.walkSince = 0; S.noTargetSince = 0; S.blacklist.clear();
    status(`${entName(boss)} na tela, fugindo com a asa de mosca`);
    return true;
  }

  // peso no limite: vai à cidade antes de ficar sobrecarregado (precisa do storage ligado e da tecla do @go)
  function checkWeightHigh(t) {
    if (!CONFIG.storageEnabled || !CONFIG.storageGoPct || !CONFIG.townKey) return false;
    if (t - (S.weightCheckAt || 0) < 2000) return false;
    S.weightCheckAt = t;
    if (S.lastWeightTrip && t - S.lastWeightTrip < 5 * 60 * 1000) return false; // evita ficar indo e voltando se a lista de exceções já pesa demais
    const pct = weightPct();
    return pct !== null && pct >= CONFIG.storageGoPct;
  }

  // A rotina nunca desliga o bot: se algo falha (preso num ponto da cidade, NPC que não respondeu,
  // teleporte que não saiu), fecha diálogos e recomeça do @go 0 depois de uma espera que cresce
  // (5 s, 10 s... até 60 s), até a rotina fechar o ciclo e voltar ao mapa pelo Warper.
  function routineFail(msg) {
    const rt = S.rt;
    if (!rt) return;
    const t = now();
    const seen = (activeBuffs() || []).join(', ') || 'nenhum';
    rt.fails = (rt.fails || 0) + 1;
    const wait = Math.min(5000 * rt.fails, 60000);
    const b = npcBoxButton(); if (b) b.click();
    closeStorageWindow();
    status(`rotina da cidade falhou: ${msg}. Tentando de novo em ${Math.round(wait / 1000)}s (tentativa ${rt.fails + 1}) ` +
      `(buffs vistos: ${seen}; contato com NPC enviado: ${sentSince(0x0090, S.lastRoutineStart || 0) ? 'sim' : 'não'})`);
    rt.phase = 'go'; rt.phaseSince = t; rt.sent = 0; rt.tries = 0; rt.retries = 0; rt.clicks = 0; rt.lastClick = 0;
    rt.sub = null; rt.gone = 0; rt.lastOk = 0; rt.pauseUntil = t + wait;
    rt.again = false; rt.usedBuffs = false; rt.bt = null; rt.skipB = null; rt.resume = null; rt.walkedBuy = false;
  }

  // refaz o @go 0 e tenta o curandeiro de novo (o que funciona na mão); só desiste depois de 2 refações
  function routineRetryTown(t, why) {
    const rt = S.rt;
    if (++rt.retries > 2) return false;
    log('refazendo @go 0:', why);
    rt.again = false;
    rt.phase = 'go'; rt.phaseSince = t; rt.sent = 0; rt.tries = 0; rt.clicks = 0; rt.lastClick = 0;
    status(`${why}, refazendo @go 0 (${rt.retries}/2)`);
    return true;
  }

  // ordem da rotina: healer -> storage -> compras -> encantamento -> buffs (e healer de novo se usou) -> warper (só as fases ligadas)
  const phaseOn = {
    storage: () => CONFIG.storageEnabled || (CONFIG.buyEnabled && CONFIG.buyFromStorage && buyShort().length > 0),
    buy: () => CONFIG.buyEnabled && CONFIG.buyList.length > 0,
    enchant: () => CONFIG.enchantEnabled,
    buffs: () => S.autoBuffs.some((a) => a.kind === 'buff'),
    warper: () => true,
  };
  const PHASE_MSG = { storage: 'conferindo o storage', buy: 'conferindo as compras', enchant: 'indo ao encantador', buffs: 'conferindo os buffs', warper: 'indo ao teleportador' };
  function nextPhase(cur) {
    const order = ['healer', 'storage', 'buy', 'enchant', 'buffs', 'warper'];
    for (const ph of order.slice(order.indexOf(cur) + 1)) if (phaseOn[ph]()) return ph;
    return 'warper';
  }

  // Fecha o que o último NPC deixou aberto (diálogo, menu comprar/vender, loja, storage, caixa de quantidade)
  // para o @go 0 e os próximos cliques não ficarem presos. Devolve true se fechou algo.
  function closeNpcDialogs() {
    let any = false;
    const nb = npcBoxButton(); if (nb) { nb.click(); any = true; }
    const deal = openWindow('WinDeal');
    if (deal) { const bs = deal.shadowRoot.querySelectorAll('.btn'); if (bs.length) { bs[bs.length - 1].click(); any = true; } }
    const st = openWindow('NpcStore');
    if (st) { const c = st.shadowRoot.querySelector('.btn.cancel'); if (c) { c.click(); any = true; } }
    if (openWindow('Storage')) { closeStorageWindow(); any = true; }
    return any;
  }

  function routineNext(phase, t) {
    log('rotina:', phase);
    S.rt.phase = phase; S.rt.phaseSince = t; S.rt.clicks = 0; S.rt.lastClick = 0; S.rt.sub = null;
  }

  async function routineStep(t) {
    const rt = S.rt;
    if (rt.busy) return;
    if (rt.pauseUntil && t < rt.pauseUntil) return; // espera entre tentativas
    rt.busy = true;
    try {
      const inPhase = t - rt.phaseSince;
      if (rt.phase === 'go') {
        // aperta o atalho do @go 0 e espera o Healer aparecer (mapa novo carregado)
        if (!rt.sent) {
          if ((rt.cd = (rt.cd || 0) + 1) <= 8 && closeNpcDialogs()) return; // fecha diálogos abertos e confere de novo no próximo passo
          rt.cd = 0;
          pressKey(CONFIG.townKey); rt.sent = t; return;
        }
        if (findNpc(CONFIG.townHealer) && t - rt.sent > 4000) {
          const nx = rt.resume || 'healer'; rt.resume = null;
          routineNext(nx, t);
          status(nx === 'healer' ? 'indo ao curandeiro' : PHASE_MSG[nx]);
          return;
        }
        if (t - rt.sent > 15000) {
          if (++rt.tries > 2) return routineFail('não chegou na cidade (confira o atalho do @go 0 e o nome do curandeiro)');
          rt.sent = 0;
        }
      } else if (rt.phase === 'storage') {
        try { await runStorage(rt); } catch (err) { console.error('[ROFarm] storage', err); }
        if (S.rt !== rt) return;
        const nx = nextPhase('storage');
        routineNext(nx, now()); status(PHASE_MSG[nx]);
      } else if (rt.phase === 'buy') {
        try { await runBuy(rt); } catch (err) { console.error('[ROFarm] compras', err); }
        if (S.rt !== rt) return;
        const nx = nextPhase('buy');
        if (rt.walkedBuy) {
          // andou até o vendedor, longe do ponto do @go 0: volta pelo @go 0 e segue a rotina de onde parou
          rt.walkedBuy = false; rt.resume = nx;
          rt.phase = 'go'; rt.phaseSince = now(); rt.sent = 0; rt.tries = 0; rt.clicks = 0; rt.lastClick = 0; rt.sub = null;
          status('compras feitas, voltando ao ponto inicial (@go 0)');
        } else { routineNext(nx, now()); status(PHASE_MSG[nx]); }
      } else if (rt.phase === 'healer') {
        // Só vale o buff depois de ter clicado no curandeiro: na rotina de peso/perdido o buff antigo ainda
        // está ativo e pularia o Healer. Espera o diálogo fechar e 2,5 s do último clique.
        if (rt.clicks > 0 && t - rt.lastClick > 2500 && !npcBoxButton() && (rt.again || hasBuff(liveBuffNames(t, true)))) {
          // o Healer faz os drops de equipamento aparecerem no inventário, então o storage vem depois dele
          const nx = rt.again ? 'warper' : nextPhase('healer');
          routineNext(nx, t);
          status((rt.again ? 'curado de novo, ' : 'buff recebido, ') + PHASE_MSG[nx]);
          return;
        }
        const b = npcBoxButton(); if (b) b.click();
        const h = findNpc(CONFIG.townHealer);
        if (!h) {
          if (inPhase > 10000) { if (!routineRetryTown(t, 'curandeiro não encontrado')) routineFail('curandeiro não encontrado'); }
          return;
        }
        if (t - rt.lastClick > 3500) {
          if (++rt.clicks > 3) {
            if (!routineRetryTown(t, 'curandeiro não respondeu')) routineFail('o curandeiro não deu o buff');
            return;
          }
          rt.lastClick = t;
          const ok = await attackNpc(h);
          log('clique no curandeiro:', ok, entName(h));
        }
      } else if (rt.phase === 'enchant') {
        if (rt.sub !== 'picked') {
          const menu = npcMenuInfo();
          if (menu) {
            const want = norm(CONFIG.enchantElement);
            const item = menu.items.find((d) => norm(d.textContent).includes(want));
            if (!item) return routineFail(`opção "${CONFIG.enchantElement}" não está no menu do encantador`);
            item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
            menu.ok.click();
            rt.sub = 'picked'; rt.subSince = t; rt.lastOk = t;
            status(`encantando a arma: ${CONFIG.enchantElement}`);
            return;
          }
          const text = npcBoxButton(false); // texto antes do menu
          if (text && t - (rt.lastOk || 0) > 800) { rt.lastOk = t; text.click(); return; }
          const n = findNpc(CONFIG.townEnchanter);
          if (!n) { if (inPhase > 10000) return routineFail('encantador não encontrado'); return; }
          if (t - rt.lastClick > 3500) {
            if (++rt.clicks > 4) return routineFail('o encantador não abriu o menu');
            rt.lastClick = t; await attackNpc(n);
          }
        } else {
          // depois de escolher: avança textos/confirmações até o diálogo fechar
          const b = npcBoxButton();
          if (b && t - (rt.lastOk || 0) > 1200) { rt.lastOk = t; rt.subSince = t; b.click(); return; }
          if (!b && t - rt.subSince > 1800) { { const nx = nextPhase('enchant'); routineNext(nx, t); status('arma encantada, ' + PHASE_MSG[nx]); return; } }
          if (t - rt.phaseSince > 40000) return routineFail('o encantamento não terminou');
        }
      } else if (rt.phase === 'buffs') {
        // confere os buffs de suporte da lista (Suporte); usa os que faltam e, se gastou SP, volta ao Healer
        const wantB = S.autoBuffs.filter((a) => a.kind === 'buff' && !(rt.skipB && rt.skipB.has(a.name)));
        const names = liveBuffNames(t);
        if (!names) { if (inPhase > 6000) wantB.length = 0; else return; }
        if (inPhase < 1500) return; // deixa os ícones assentarem
        const missing = wantB.filter((ab) => !names.some((n) => n.toLowerCase().includes(ab.name.toLowerCase())));
        if (!missing.length) {
          // sempre volta ao Healer depois dos buffs: ele enche o SP gasto (e garante o buff dele)
          rt.again = true; rt.usedBuffs = false;
          routineNext('healer', t); status('buffs conferidos, voltando ao curandeiro para encher o SP'); return;
        }
        if (t < (rt.buffNext || 0)) return;
        const ab = missing[0];
        rt.bt = rt.bt || {}; rt.skipB = rt.skipB || new Set();
        if ((rt.bt[ab.name] = (rt.bt[ab.name] || 0) + 1) > 3) { rt.skipB.add(ab.name); return; } // não pegou: desiste dele
        pressKey(ab.key); rt.usedBuffs = true; rt.buffNext = t + 2500;
        status(`usando ${ab.name} na cidade`);
      } else if (rt.phase === 'warper') {
        const w = findNpc(CONFIG.townWarper);
        if (rt.sub !== 'tele') {
          const b = npcBoxButton();
          if (b) { b.click(); rt.sub = 'tele'; rt.subSince = t; status('teleportando'); return; }
          if (!w) { if (inPhase > 10000) return routineFail('teleportador não encontrado'); return; }
          if (t - rt.lastClick > 3500) {
            if (++rt.clicks > 4) return routineFail('o teleportador não abriu o diálogo');
            rt.lastClick = t; await attackNpc(w);
          }
        } else {
          // espera sair da cidade (o teleportador some da lista); clica em OK extra se aparecer
          const b = npcBoxButton(); if (b && t - (rt.lastOk || 0) > 1500) { rt.lastOk = t; b.click(); }
          if (w) { if (t - rt.subSince > 25000) return routineFail('não teleportou'); return; }
          if (!rt.gone) { rt.gone = t; return; }
          if (t - rt.gone > 3000) {
            S.rt = null; S.lastProgress = t; S.waitUntil = t + 2000; S.noTargetSince = 0; S.walkSince = 0;
            S.walkStuck = 0; S.walkLastPos = null; S.blacklist.clear();
            status('rodando');
          }
        }
      }
    } finally { if (S.rt === rt) rt.busy = false; }
  }

  // ----------------------------------------------------------------- storage
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, ms, step = 100) {
    const t0 = performance.now();
    while (performance.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(step); }
    return fn();
  }
  // janela do roBrowser aberta (o host tem o id do componente)
  // O host de cada janela tem o id do componente COM a versão (InventoryV3, StorageV0...), por isso
  // 'Inventory' e 'Storage' são procurados por padrão e os demais pelo id exato.
  const WIN_RE = { Inventory: /^Inventory(V\d+)?$/, Storage: /^Storage(V\d+)?$/, NpcStore: /^NpcStore(V\d+)?$/, WinDeal: /^WinDeal$/, InputBox: /^InputBox$/i };
  const openWindow = (id) => {
    const ok = (h) => h && h.isConnected && h.style.display !== 'none' && h.shadowRoot;
    if (!WIN_RE[id]) { const h = document.getElementById(id); return ok(h) ? h : null; }
    for (const h of document.querySelectorAll('div[id]')) if (WIN_RE[id].test(h.id) && ok(h)) return h;
    return null;
  };

  function closeStorageWindow() {
    const st = openWindow('Storage');
    const b = st && (st.shadowRoot.querySelector('.footer .close') || st.shadowRoot.querySelector('.close'));
    if (b) b.click();
  }

  // peso atual em % (a janela de status mostra peso/10 e máximo/10)
  function weightPct() {
    readVitals(); // localiza a janela de status
    if (!vitalsRoot) return null;
    const v = parseInt((vitalsRoot.querySelector('.weight_value') || {}).textContent, 10);
    const m = parseInt((vitalsRoot.querySelector('.weight_total') || {}).textContent, 10);
    return Number.isFinite(v) && m > 0 ? (v * 100) / m : null;
  }

  const invItemEls = (root) => [...root.querySelectorAll('.container .content .item')];

  // nome do item: passa o mouse por cima e lê a legenda ("Nome: 12 ea")
  // Devolve { name, n }: n = quantidade que a legenda mostra (ou null se não mostra). Tenta de novo se a
  // legenda ainda não apareceu (nome vazio) ou se a quantidade dela não bate com a do ícone, sinal de que
  // é a legenda do item anterior.
  async function itemInfo(root, el) {
    const iconN = parseInt((el.querySelector('.count') || {}).textContent, 10);
    let name = '', n = null;
    for (let i = 0; i < 4; i++) {
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, composed: true }));
      await sleep(40 + i * 40);
      const ov = root.querySelector('.overlay');
      const txt = ov && ov.style.display !== 'none' ? ov.textContent.trim() : '';
      el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, composed: true }));
      const m = txt.match(/:\s*([\d.,]+)\s*(ea|Quantity)?\s*$/i);
      name = txt.replace(/:\s*[\d.,]+\s*(ea|Quantity)?\s*$/i, '').trim();
      n = m ? parseInt(m[1].replace(/[.,]/g, ''), 10) : null;
      if (name && (n === null || !Number.isFinite(iconN) || n === iconN)) return { name, n, ok: true };
    }
    return { name, n, ok: false };
  }
  const itemName = async (root, el) => (await itemInfo(root, el)).name;

  // As abas do inventário trocam no 'mousedown' (um click sozinho não faz nada)
  async function selectInvTab(root, tab) {
    const b = root.querySelector(`.tabs [data-tab="${tab}"]`) || root.querySelector(`[data-tab="${tab}"]`);
    if (!b) return false;
    b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true, button: 0, view: window }));
    await sleep(400);
    return true;
  }

  // Lê os nomes dos itens do inventário (Alt+E), em todas as abas, passando o mouse em cada um.
  // Abre a janela se estiver fechada e fecha de novo só se foi aberta aqui.
  async function readItemLists() {
    const names = new Set();
    let openedInv = false;
    if (!openWindow('Inventory')) {
      pressKey(CONFIG.invKey);
      openedInv = !!(await waitFor(() => openWindow('Inventory'), 3000));
    }
    const inv = openWindow('Inventory');
    if (inv) {
      for (const tab of ['item', 'equip', 'etc']) {
        await selectInvTab(inv.shadowRoot, tab);
        for (const el of invItemEls(inv.shadowRoot)) {
          const n = await itemName(inv.shadowRoot, el);
          if (n) names.add(n);
        }
      }
    }
    if (openedInv && openWindow('Inventory')) pressKey(CONFIG.invKey);
    return { inv: [...names], haveInv: !!inv };
  }

  // Com o storage e o inventário abertos: completa cada item da lista até a quantidade configurada, tirando do
  // storage. Arrasta o item do storage para o inventário (como o mouse faria) e informa a quantidade.
  async function withdrawSupplies(rt, list) {
    const counts = await readInvCountsGood();
    if (!counts || counts.bad) { status('não li o inventário com segurança, sem pegar itens do storage'); await sleep(1200); return; }
    const want = new Map();
    for (const b of list) { const n = b.qty - (counts.get(norm(b.name)) || 0); if (n > 0) want.set(norm(b.name), { b, n, got: 0 }); }
    if (!want.size) return;
    const st = openWindow('Storage'), inv = openWindow('Inventory');
    if (!st || !inv) return;
    const root = st.shadowRoot;
    const tabs = [...root.querySelectorAll('.tabs button')];
    for (const tab of tabs.length ? tabs : [null]) {
      if (S.rt !== rt || ![...want.values()].some((w) => w.n > 0)) break;
      if (tab) {
        tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true, button: 0, view: window }));
        await sleep(600); // a troca de aba redesenha a lista
      }
      for (const el of [...root.querySelectorAll('.container .content .item')]) {
        const w = want.get(norm((el.querySelector('.name') || {}).textContent || ''));
        if (!w || w.n <= 0 || S.rt !== rt) continue;
        const have = parseInt((el.querySelector('.count') || {}).textContent, 10) || 1;
        const take = Math.min(w.n, have);
        status(`pegando do storage: ${take}x ${w.b.name}`);
        const dt = new DataTransfer();
        dt.setData('Text', JSON.stringify({ type: 'item', from: 'Storage', data: { index: parseInt(el.getAttribute('data-index'), 10), count: have } }));
        inv.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
        if (have > 1) {
          const box = await waitFor(() => openWindow('InputBox'), 1500);
          if (!box) continue;
          box.shadowRoot.querySelector('input').value = String(take);
          box.shadowRoot.querySelector('ui-button').click();
        }
        await sleep(700);
        w.n -= take; w.got += take;
      }
    }
    const got = [...want.values()].filter((w) => w.got).map((w) => `${w.got}x ${w.b.name}`);
    status(got.length ? `peguei do storage: ${got.join(', ')}` : 'nada da lista no storage');
    await sleep(800);
  }

  // Abre o storage, guarda tudo que não está na lista de exceções (Alt+clique direito no item é o
  // atalho do próprio roBrowser para mandar a pilha inteira ao storage) e fecha.
  async function runStorage(rt) {
    const alive = () => S.rt === rt;
    const supplies = CONFIG.buyEnabled ? buyShort() : [];
    const toPull = CONFIG.buyFromStorage ? supplies : [];
    let counts = null;
    if (toPull.length) { counts = await readInvCountsGood(); if (!alive()) return; }
    const missing = counts ? toPull.filter((b) => (counts.get(norm(b.name)) || 0) < b.min) : [];
    const pct = weightPct();
    const heavy = CONFIG.storageEnabled && pct !== null && (rt.reason === 'weight' || pct >= CONFIG.storageWeightPct);
    // Abre o storage se o peso pede OU se falta algum item. Aberto, faz as duas coisas: guarda e pega.
    if (!heavy && !missing.length) { status('storage: peso e estoque ok, não precisa abrir'); await sleep(800); return; }

    status(missing.length ? `falta ${missing.map((b) => b.name).join(', ')}, abrindo o storage` : `peso ${Math.floor(pct)}%, abrindo o storage`);
    for (let i = 0; i < 3 && !openWindow('Storage'); i++) {
      pressKey(CONFIG.storageKey);
      await waitFor(() => openWindow('Storage'), 4000);
      if (!alive()) return;
    }
    if (!openWindow('Storage')) { status('storage não abriu, seguindo'); await sleep(1500); return; }

    let openedInv = false;
    if (!openWindow('Inventory')) {
      pressKey(CONFIG.invKey);
      openedInv = !!(await waitFor(() => openWindow('Inventory'), 3000));
    }
    const inv = openWindow('Inventory');
    if (!inv) { status('inventário não abriu, seguindo'); }
    else if (CONFIG.storageEnabled) {
      const root = inv.shadowRoot;
      const protect = supplies.map((b) => norm(b.name)); // itens da lista de estoque nunca são guardados
      const keep = CONFIG.storageKeep.map(norm);
      let moved = 0, kept = 0;
      for (const tab of ['item', 'etc', 'equip']) {
        if (!alive()) return;
        await selectInvTab(root, tab);
        for (const idx of invItemEls(root).map((e) => e.getAttribute('data-index'))) {
          if (!alive()) return;
          const sel = `.container .content .item[data-index="${idx}"]`;
          const el = root.querySelector(sel);
          if (!el) continue;
          const name = await itemName(root, el);
          if (!name || protect.includes(norm(name)) || keep.some((k) => norm(name).includes(k))) { kept++; continue; }
          status(`guardando: ${name}`);
          el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, altKey: true, button: 2, view: window }));
          if (await waitFor(() => !root.querySelector(sel), 1500)) moved++;
          await sleep(120);
        }
      }
      status(`storage: ${moved} item(ns) guardado(s), ${kept} mantido(s)`);
    }
    if (inv && toPull.length && alive()) await withdrawSupplies(rt, toPull);

    // fecha o storage (o servidor só libera os NPCs depois disso) e o inventário, se fomos nós que abrimos
    closeStorageWindow();
    await sleep(600);
    if (openedInv && openWindow('Inventory')) pressKey(CONFIG.invKey);
    await sleep(600);
  }

  // ----------------------------------------------------------------- compras
  // Conta os itens do inventário por nome (todas as abas): Map nome-normalizado -> quantidade.
  // null se o inventário não abriu.
  async function readInvCounts() {
    await waitFor(() => !S.invBusy, 20000);
    S.invBusy = true;
    try {
      let openedInv = false;
      if (!openWindow('Inventory')) {
        pressKey(CONFIG.invKey);
        openedInv = !!(await waitFor(() => openWindow('Inventory'), 3000));
      }
      const inv = openWindow('Inventory');
      if (!inv) return null;
      const counts = new Map();
      for (const tab of ['item', 'equip', 'etc']) {
        await selectInvTab(inv.shadowRoot, tab);
        for (const el of invItemEls(inv.shadowRoot)) {
          const info = await itemInfo(inv.shadowRoot, el);
          const n = norm(info.name);
          if (!info.ok) counts.bad = (counts.bad || 0) + 1; // leitura duvidosa: quem decide compra confere de novo
          if (!n) continue;
          const c = parseInt((el.querySelector('.count') || {}).textContent, 10);
          counts.set(n, (counts.get(n) || 0) + (Number.isFinite(c) ? c : 1));
        }
      }
      if (openedInv && openWindow('Inventory')) pressKey(CONFIG.invKey);
      return counts;
    } finally { S.invBusy = false; }
  }

  // lê o inventário até uma leitura sem itens duvidosos (no máximo 3 vezes)
  async function readInvCountsGood() {
    let c = null;
    for (let i = 0; i < 3; i++) {
      c = await readInvCounts();
      if (!c || !c.bad) return c;
      await sleep(1200);
    }
    return c;
  }

  const buyShort = () => CONFIG.buyList.filter((b) => b.name && b.qty > 0);

  // Confere o estoque de tempos em tempos (com o bot farmando) e pede a viagem à cidade se faltar.
  async function supplyProbe() {
    if (S.supplyBusy) return;
    S.supplyBusy = true;
    try {
      const lowOf = (c) => buyShort().filter((b) => {
        const ok = (c.get(norm(b.name)) || 0) >= b.min;
        if (ok) S.unavail.delete(norm(b.name));
        return !ok && !S.unavail.has(norm(b.name));
      });
      let counts = await readInvCountsGood();
      if (!counts || S.rt) return;
      let low = lowOf(counts);
      if (!low.length) return;
      // Só volta se a segunda leitura (alguns segundos depois) confirmar: uma leitura isolada pode errar
      // um nome de item e fazer parecer que o estoque acabou.
      await sleep(4000);
      if (S.rt) return;
      counts = await readInvCountsGood();
      if (!counts || counts.bad || S.rt) return;
      low = lowOf(counts);
      if (low.length) S.supplyLow = low.map((b) => `${b.name}: ${counts.get(norm(b.name)) || 0}/${b.min}`).join(', ');
    } catch (err) { console.error('[ROFarm] estoque', err); }
    finally { S.supplyBusy = false; }
  }

  function checkSupplyLow(t) {
    if (!CONFIG.buyEnabled || !CONFIG.buyGoLow || !CONFIG.townKey || !buyShort().length) return false;
    if (S.supplyLow) { S.supplyWhy = S.supplyLow; S.supplyLow = null; S.lastSupplyTrip = t; return true; }
    if (S.lastSupplyTrip && t - S.lastSupplyTrip < CONFIG.buyCooldownMin * 60000) return false; // sem zeny/peso: não fica indo e voltando
    if (S.supplyCheckAt != null && t - S.supplyCheckAt < CONFIG.buyCheckMin * 60000) return false;
    S.supplyCheckAt = t;
    supplyProbe();
    return false;
  }

  // Botão "comprar" do menu comprar/vender que o NPC de loja abre (janela WinDeal)
  function dealBuyButton() {
    const h = openWindow('WinDeal');
    return h ? h.shadowRoot.querySelector('.btn') : null;
  }

  // Anda em direção a uma célula (ou para baixo na tela, se não houver posição/calibração) clicando no chão
  async function walkToward(cell) {
    const me = findPlayer(), cv = gameCanvas();
    if (!me || !cv || !me.position) return false;
    const cr = cv.getBoundingClientRect();
    const r = screenRect(me);
    const fx = r ? (r.x1 + r.x2) / 2 : cr.left + cr.width / 2, fy = r ? r.y2 : cr.top + cr.height / 2;
    let dx = 0, dy = 1;
    const cal = cell ? calibrate(me) : null;
    if (cal) {
      const [a, b, c, d] = cal.A, cx = cell[0] - me.position[0], cy = cell[1] - me.position[1];
      dx = a * cx + b * cy; dy = c * cx + d * cy;
    }
    const len = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, (Math.min(cr.width, cr.height) * 0.3) / len);
    const m = 60;
    const x = Math.min(cr.right - m, Math.max(cr.left + m, fx + dx * k));
    const y = Math.min(cr.bottom - m, Math.max(cr.top + m, fy + dy * k));
    return clickAt(x, y);
  }

  // Clica no NPC até a janela da loja abrir (passa pelo menu comprar/vender e por textos, se houver).
  // Se o NPC não está na lista de entidades (longe demais), anda até a posição guardada dele.
  async function openShop(rt, b) {
    const npcName = b.npc;
    const t0 = performance.now();
    let opens = 0;
    while (performance.now() - t0 < 60000 && opens < 4) {
      if (S.rt !== rt) return false;
      if (openWindow('NpcStore')) return true;
      const n = findNpc(npcName);
      const me = findPlayer();
      const far = n && me && n.position && me.position && cellDist(me, n) > 9;
      if (!n || far) {
        rt.walkedBuy = true;
        status(`andando até ${npcName}`);
        await walkToward(n ? n.position : b.npcPos);
        await sleep(1800);
        continue;
      }
      opens++;
      status(`abrindo a loja de ${npcName}`);
      await attackNpc(n);
      const t1 = performance.now();
      while (performance.now() - t1 < 5000) {
        if (S.rt !== rt) return false;
        if (openWindow('NpcStore')) return true;
        const d = dealBuyButton(); if (d) { d.click(); await sleep(600); continue; }
        const nb = npcBoxButton(); if (nb) { nb.click(); await sleep(600); continue; }
        await sleep(150);
      }
    }
    return !!openWindow('NpcStore');
  }

  function closeShop() {
    const st = openWindow('NpcStore');
    const b = st && st.shadowRoot.querySelector('.btn.cancel');
    if (b) b.click();
  }

  // Põe o item na lista de compra (arrasta da loja para a janela de baixo, como o mouse faria),
  // informa a quantidade e confirma. Sem zenys para tudo, tenta metade, e assim por diante.
  async function buyOne(rt, b) {
    const st = openWindow('NpcStore');
    if (!st) return false;
    const root = st.shadowRoot;
    const nm = (el) => norm((el.querySelector('.name') || {}).textContent || '');
    const want = norm(b.name);
    const rows = [...root.querySelectorAll('.InputWindow .content .item')];
    const row = rows.find((r) => nm(r) === want) || rows.find((r) => nm(r).includes(want));
    if (!row) { status(`"${b.name}" não está na loja de ${b.npc}`); await sleep(1800); return false; }
    const index = row.getAttribute('data-index');
    const sel = `.OutputWindow .content .item[data-index="${index}"]`;
    let qty = b.qty, done = false;
    for (let i = 0; i < 5 && qty >= 1 && S.rt === rt; i++) {
      const dt = new DataTransfer();
      dt.setData('Text', JSON.stringify({ type: 'item', from: 'NpcStore', container: 'InputWindow', index }));
      root.querySelector('.OutputWindow').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
      const box = await waitFor(() => openWindow('InputBox'), 1500);
      if (box) {
        const input = box.shadowRoot.querySelector('input');
        input.value = String(qty);
        box.shadowRoot.querySelector('ui-button').click();
      }
      if (await waitFor(() => root.querySelector(sel), 1200)) { done = true; break; }
      qty = Math.floor(qty / 2);
    }
    if (!done) { status(`não consegui separar "${b.name}" para compra (zenys?)`); await sleep(1800); return false; }
    status(`comprando ${qty}x ${b.name}`);
    root.querySelector('.OutputWindow .btn.buy').click();
    await sleep(1500);
    return true;
  }

  // Fase de compras da rotina: confere o inventário e compra o que estiver abaixo do mínimo
  async function runBuy(rt) {
    const alive = () => S.rt === rt;
    const list = buyShort();
    if (!list.length) return;
    status('conferindo o estoque de compras');
    const counts = await readInvCountsGood();
    if (!alive()) return;
    if (!counts) { status('inventário não abriu, pulando as compras'); await sleep(1500); return; }
    const have = (c, b) => c.get(norm(b.name)) || 0;
    // o que já não falta deixa de ser "indisponível"
    for (const b of list) if (have(counts, b) >= b.min) S.unavail.delete(norm(b.name));
    const short = list.filter((b) => have(counts, b) < b.min);
    // item sem NPC só vem do storage; se ainda falta, não adianta voltar de novo por ele
    for (const b of short) if (!b.npc) S.unavail.add(norm(b.name));
    const need = short.filter((b) => b.npc);
    if (!need.length) { status(short.length ? `falta ${short.map((b) => b.name).join(', ')} e não há NPC para comprar` : 'estoque ok, nada a comprar'); await sleep(1200); return; }
    const byNpc = new Map();
    for (const b of need) { if (!byNpc.has(b.npc)) byNpc.set(b.npc, []); byNpc.get(b.npc).push(b); }
    for (const [npc, items] of byNpc) {
      if (!alive()) return;
      if (!(await openShop(rt, items[0]))) { status(`loja de ${npc} não abriu, seguindo`); await sleep(1500); continue; }
      for (const b of items) { if (!alive()) return; await buyOne(rt, { ...b, qty: Math.max(1, b.qty - have(counts, b)) }); }
      closeShop();
      await waitFor(() => !openWindow('NpcStore'), 2000);
      const nb = npcBoxButton(); if (nb) nb.click();
      await sleep(600);
    }
    if (!alive()) return;
    const after = await readInvCounts();
    // ainda abaixo do mínimo (sem zeny, peso, item fora da loja): o bot não volta à cidade só por ele
    if (after) for (const b of need) if (have(after, b) < b.min) S.unavail.add(norm(b.name));
    if (after) status('compras: ' + need.map((b) => `${b.name} ${counts.get(norm(b.name)) || 0}→${after.get(norm(b.name)) || 0}`).join(', '));
    await sleep(1200);
  }

  // --------------------------------------------------------------- bot loop
  function candidates() {
    const me = findPlayer();
    const t = now();
    const out = [];
    const warps = warpList();
    for (const e of S.list || []) {
      if (!isMob(e) || !S.selectedJobs.has(e.job) || S.fleeJobs.has(e.job) || isDead(e)) continue;
      if (warps.some((w) => cellDist(w, e) <= CONFIG.warpAvoidMobCells)) continue; // perto de portal
      const bl = S.blacklist.get(e.GID);
      if (bl && bl > t) continue;
      const d = me ? cellDist(me, e) : 0;
      if (d > CONFIG.radiusCells) continue;
      out.push({ e, d });
    }
    out.sort((a, b) => a.d - b.d);
    return out.map((o) => o.e);
  }

  // HP atual do monstro (o servidor manda depois do primeiro golpe), ou null se ainda não se sabe
  const lifeHp = (e) => (e.life && e.life.hp_max > 0 && e.life.hp >= 0 ? e.life.hp : null);

  // O alvo está "travado"? Progresso = o HP dele caiu, ou o personagem mudou de célula (indo até ele).
  // Sem progresso por stallMs (2 s), o monstro é inalcançável. Enquanto o servidor nunca mandou HP de
  // monstro nesta sessão, não dá para medir a queda; aí vale o limite antigo (targetTimeoutMs).
  function targetStalled(t) {
    const e = S.target;
    const hp = lifeHp(e);
    if (hp !== null) S.hpFeedSeen = true;
    const me = findPlayer();
    const pos = me && me.position ? [me.position[0] | 0, me.position[1] | 0] : null;
    const p = S.prog;
    if (!p || p.gid !== e.GID) { S.prog = { gid: e.GID, hp, pos, t }; return false; }
    let progress = false;
    if (hp !== null) {
      if (p.hp === null || hp < p.hp) progress = true;
      p.hp = hp;
    }
    if (pos && p.pos && (pos[0] !== p.pos[0] || pos[1] !== p.pos[1])) progress = true;
    p.pos = pos;
    if (progress) { p.t = t; return false; }
    return t - p.t > (S.hpFeedSeen ? CONFIG.stallMs : CONFIG.targetTimeoutMs);
  }

  // Rede de segurança geral: se o bot ficou STUCKMIN minutos sem pegar nenhum alvo (preso, perdido em outro
  // mapa, loop de asa, janela aberta...), não importa o motivo: refaz a rotina da cidade, que leva de volta ao mapa.
  function checkStuck(t) {
    if (!CONFIG.stuckMin || !CONFIG.townKey || S.rt) return false;
    if (!S.lastProgress) S.lastProgress = t;
    if (t - S.lastProgress < CONFIG.stuckMin * 60000) return false;
    S.lastProgress = t;
    return true;
  }

  async function tick() {
    if (!S.running) return;
    const t = now();
    // 1) condições para voltar à cidade (todas num lugar só); qualquer uma aborta o que estava sendo feito
    const why = townTrigger(t);
    if (why) startRoutine(t, why);
    // 2) rotina da cidade em andamento: é o ciclo principal, nada mais roda enquanto ela não termina
    if (S.rt) { await routineStep(t); return; }
    // 3) fora da cidade: fugir de MVP, atacar, andar
    if (checkFlee(t)) return;
    if (t < S.castUntil) return;
    if (t < S.waitUntil) return;

    // alvo atual
    if (S.target && (isDead(S.target) || targetStalled(t))) {
      const stuck = !isDead(S.target);
      if (stuck) S.blacklist.set(S.target.GID, t + 30000); // travou: ignora 30s
      S.target = null;
      // só tela se não sobrou nenhum outro monstro alcançável; senão troca de alvo
      if (stuck && CONFIG.whenIdle === 'walk' && CONFIG.wingKey && !candidates().length) {
        status('todos os monstros inalcançáveis, usando asa de mosca');
        pressKey(CONFIG.wingKey);
        S.waitUntil = t + CONFIG.afterWingMs;
        S.walkStuck = 0; S.walkLastPos = null; S.walkSince = 0; S.noTargetSince = 0;
        S.blacklist.clear();
        return;
      }
    }

    if (!S.target) {
      const next = candidates()[0];
      if (next) {
        S.target = next; S.targetSince = t; S.lastClick = 0; S.noTargetSince = 0; S.walkSince = 0;
        S.lastProgress = t;
        status(`atacando ${entName(next)}`);
      }
    }

    if (S.target) {
      if (t - S.lastClick > CONFIG.reclickMs) {
        S.lastClick = t;
        const ok = await attack(S.target);
        if (!ok) { S.blacklist.set(S.target.GID, t + 10000); S.target = null; }
      }
      return;
    }

    // nenhum alvo por perto
    if (!S.noTargetSince) { S.noTargetSince = t; return; }
    if (t - S.noTargetSince < CONFIG.noTargetGraceMs) return;

    if (CONFIG.whenIdle === 'stay') {
      status('aguardando monstros nascerem');
      return;
    }

    if (CONFIG.whenIdle === 'walk') {
      if (!S.walkSince) S.walkSince = t;
      if (CONFIG.wingKey && t - S.walkSince > CONFIG.walkBeforeWingMs) {
        status('andou o bastante, usando asa de mosca');
        pressKey(CONFIG.wingKey);
        S.waitUntil = t + CONFIG.afterWingMs;
        S.walkStuck = 0; S.walkLastPos = null; S.walkSince = 0; S.noTargetSince = 0;
        S.blacklist.clear();
        return;
      }
      if (t - S.lastWalk >= CONFIG.walkEveryMs) {
        S.lastWalk = t;
        status('sem alvo, andando');
        await walkStep();
      }
      return;
    }

    if (CONFIG.wingKey) {
      status('sem alvo, usando asa de mosca');
      pressKey(CONFIG.wingKey);
      S.noTargetSince = 0;
      S.blacklist.clear();
      S.waitUntil = t + CONFIG.afterWingMs;
    }
  }

  // clica no chão a uma certa distância do personagem, mantendo a direção;
  // se não saiu do lugar (parede/água), gira para outra direção
  async function walkStep() {
    const me = findPlayer();
    const cv = gameCanvas();
    if (!me || !cv) return;
    const pos = [me.position[0] | 0, me.position[1] | 0];
    if (S.walkLastPos && Math.abs(pos[0] - S.walkLastPos[0]) + Math.abs(pos[1] - S.walkLastPos[1]) < 2) {
      if (++S.walkStuck >= CONFIG.walkStuckChanges) {
        S.walkDir += Math.PI / 2 + Math.random() * Math.PI; // vira entre 90° e 270°
        S.walkStuck = 0;
      }
    } else {
      S.walkStuck = 0;
      S.walkDir += (Math.random() - 0.5) * 0.6; // leve variação para não andar em linha reta
    }
    S.walkLastPos = pos;

    const cr = cv.getBoundingClientRect();
    const r = screenRect(me);
    const cx = r ? (r.x1 + r.x2) / 2 : cr.left + cr.width / 2;
    const cy = r ? (r.y1 + r.y2) / 2 : cr.top + cr.height / 2;
    const margin = 60;

    // cuidado com portais: só clica em pontos cujo caminho não chega perto de um
    const warps = warpList();
    const fx = r ? (r.x1 + r.x2) / 2 : cx, fy = r ? r.y2 : cy;
    let cal = null;
    if (warps.length) {
      cal = calibrate(me);
      if (!cal && warps.some((w) => cellDist(me, w) < CONFIG.warpNoCalibCells)) {
        status('portal por perto, sem referência para andar com segurança');
        return;
      }
    }
    // tenta algumas direções até achar um ponto livre (sem janela da UI por cima)
    for (let i = 0; i < 6; i++) {
      const dir = S.walkDir + i * (Math.PI / 3);
      const dist = Math.min(cr.width, cr.height) * (0.28 + Math.random() * 0.1);
      const x = Math.min(cr.right - margin, Math.max(cr.left + margin, cx + Math.cos(dir) * dist));
      const y = Math.min(cr.bottom - margin, Math.max(cr.top + margin, cy + Math.sin(dir) * dist));
      if (cal && pathNearWarp(me, pxToCells(cal, x - fx, y - fy), warps)) continue; // caminho passa perto de portal
      if (await clickAt(x, y)) { S.walkDir = dir; return; }
    }
  }

  function start() {
    if (!S.selectedJobs.size) { status('lista vazia: adicione monstros primeiro'); return; }
    S.running = true; S.unavail.clear(); S.lastProgress = now(); S.target = null; S.noTargetSince = 0; S.walkSince = 0; S.blacklist.clear();
    clearInterval(S.timer);
    S.timer = setInterval(() => { tick().catch((e) => console.error('[ROFarm]', e)); }, CONFIG.tickMs);
    clearInterval(S.supportTimer);
    S.supportTimer = setInterval(() => { try { supportStep(now()); } catch (e) { console.error('[ROFarm]', e); } }, 150);
    status('rodando');
  }

  function stop() {
    S.running = false; S.target = null; S.rt = null; S.buffMissingSince = 0;
    clearInterval(S.timer); S.timer = null;
    clearInterval(S.supportTimer); S.supportTimer = null;
    status('parado');
  }

  // ------------------------------------------------------- captura do sprite
  // O canvas WebGL normalmente é limpo depois de desenhar, então tenta copiar
  // dentro de alguns frames e fica com a primeira imagem que não estiver vazia.
  function grabSprites(ents) {
    return new Promise((resolve) => {
      const results = new Map();
      let frames = 0;
      const step = () => {
        const cv = gameCanvas();
        if (cv) {
          const cr = cv.getBoundingClientRect();
          const sx = cv.width / cr.width, sy = cv.height / cr.height;
          for (const e of ents) {
            if (results.has(e.job)) continue;
            const r = screenRect(e);
            if (!r) continue;
            const w = Math.max(8, (r.x2 - r.x1) * sx), h = Math.max(8, (r.y2 - r.y1) * sy);
            const out = document.createElement('canvas');
            out.width = Math.round(w); out.height = Math.round(h);
            const ctx = out.getContext('2d');
            try {
              ctx.drawImage(cv, (r.x1 - cr.left) * sx, (r.y1 - cr.top) * sy, w, h, 0, 0, w, h);
              const px = ctx.getImageData(0, 0, out.width, out.height).data;
              let filled = 0;
              for (let i = 3; i < px.length; i += 16) if (px[i] > 0) filled++;
              if (filled > 4) results.set(e.job, out.toDataURL());
            } catch (_) { /* canvas tainted ou vazio */ }
          }
        }
        if (++frames < 8 && results.size < new Set(ents.map((e) => e.job)).size) requestAnimationFrame(step);
        else resolve(results);
      };
      requestAnimationFrame(() => requestAnimationFrame(step));
    });
  }

  // ------------------------------------------------------------------ painel
  let host, root;
  let scanState = null; // { groups: Map(job -> {job,name,ents}), sprites, pending: Set }

  function ensurePanel() {
    if (host) return;
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        :host{all:initial}
        [hidden]{display:none!important}
        .p{font:13px system-ui,sans-serif;color:#eee;background:rgba(20,22,28,.95);border:1px solid #444;
           border-radius:10px;padding:10px;width:340px;max-height:92vh;overflow:auto;box-shadow:0 6px 24px rgba(0,0,0,.5)}
        h3{margin:0 0 8px;font-size:14px;cursor:move;user-select:none;touch-action:none;display:flex;align-items:center;gap:4px}
        h3 .sp{flex:1}
        h3 button{flex:0 0 auto;width:26px;height:24px;padding:0;background:#555;color:#fff;line-height:1;font-size:13px}
        h3 button.hgo{background:#4caf50}
        h3 button.hgo.run{background:#c0392b}
        .p.min{width:190px}
        .p.min h3{margin-bottom:0}
        .p.min .full,.p.min #close{display:none}
        .p.min .s{margin-top:6px}
        .pn{font-size:11px;font-weight:400;color:#60c0d8;margin-left:4px;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .prof{display:flex;gap:4px;margin-bottom:8px}
        .prof select{flex:1;min-width:0;padding:4px 6px;border-radius:6px;border:1px solid #555;background:#1b1e25;color:#eee;font:inherit}
        .prof button{flex:0 0 auto;width:30px;padding:4px 0}
        .tabs{display:flex;gap:2px;border-bottom:1px solid #444;margin-bottom:8px}
        .tabs button{flex:1;padding:6px 2px;border-radius:6px 6px 0 0;background:transparent;color:#9aa;font-size:12px;font-weight:600;border-bottom:2px solid transparent}
        .tabs button.on{color:#fff;background:#262a33;border-bottom-color:#4caf50}
        .pane{display:none}
        .pane.on{display:block}
        .t{font-size:11px;font-weight:700;color:#9ab;margin:8px 0 4px;text-transform:uppercase;letter-spacing:.04em}
        .pane > .t:first-child,.cfg > .t:first-child{margin-top:0}
        .l{max-height:150px;overflow:auto;display:grid;gap:4px}
        .it{display:flex;align-items:center;gap:6px;background:#1b1e25;border:1px solid #333;border-radius:6px;padding:3px 6px}
        .it img{width:28px;height:28px;object-fit:contain;image-rendering:pixelated}
        .it .nm{flex:1;font-size:12px;line-height:1.2;word-break:break-word}
        .it .nm small{display:block;color:#999;font-size:10px}
        .it button{flex:0 0 auto;width:22px;height:22px;padding:0;background:#6a2a2a;color:#fff}
        .empty{color:#888;font-size:12px;padding:4px 2px}
        .g{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;max-height:240px;overflow:auto}
        .m{border:2px solid #333;border-radius:8px;padding:4px;text-align:center;cursor:pointer;background:#1b1e25}
        .m.on{border-color:#4caf50;background:#1f2e22}
        .m.in{opacity:.5}
        .m img{max-width:72px;max-height:72px;image-rendering:pixelated;display:block;margin:0 auto 2px}
        .ph{height:48px;display:flex;align-items:center;justify-content:center;color:#888;font-size:11px}
        .n{font-size:11px;line-height:1.2;word-break:break-word}
        .c{font-size:10px;color:#999}
        .cfg{display:grid;gap:6px}
        .cfg label{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px}
        .cfg label.dis{opacity:.4}
        .cfg input,.cfg select{width:150px;box-sizing:border-box;padding:4px 6px;border-radius:6px;border:1px solid #555;background:#1b1e25;color:#eee;font:inherit}
        .cfg input{text-align:center}
        .cfg input[type=checkbox]{width:auto}
        .cfg input[readonly]{cursor:pointer}
        .cfg label.ck{justify-content:flex-start;background:#1b1e25;border:1px solid #333;border-radius:6px;padding:3px 6px;cursor:pointer}
        .cfg label.ck input{width:auto}
        .ck .nm{flex:1;line-height:1.2;word-break:break-word}
        .ck small{color:#999;font-size:10px}
        .b{display:flex;gap:6px;margin-top:8px}
        button{flex:1;padding:6px;border-radius:6px;border:0;cursor:pointer;font-weight:600}
        .go{background:#4caf50;color:#fff}.x{background:#555;color:#fff}
        .s{margin-top:8px;font-size:11px;color:#aaa;word-break:break-word}
        .e{color:#f88}
        .upd{margin-bottom:8px;padding:6px 8px;border-radius:8px;background:#3a3112;border:1px solid #8a7420;font-size:12px}
        .upd b{color:#ffd54a}
        .upd .how{margin-top:3px;font-size:11px;color:#ddd}
        .ver{color:#777;font-size:10px;margin-top:2px}
      </style>
      <div class="p"><h3 id="drag">RO Farm<span class="pn" id="pn"></span><span class="sp"></span><button class="hgo" id="go" title="Começar">▶</button><button id="min" title="minimizar">–</button><button id="close" title="fechar">✕</button></h3>
        <div class="upd" id="upd" hidden>
          <div><b>Nova versão <span id="updv"></span></b> disponível (você tem ${VERSION}).</div>
          <div class="how">Atualize a pasta com <b>git pull</b> (ou rode <i>atualizar.sh</i> / <i>atualizar.bat</i>), recarregue a extensão em <i>chrome://extensions</i> e dê F5 no jogo.</div>
        </div>
        <div class="full">
        <div class="prof"><select id="prof" title="Perfil de configuração"></select><button class="x" id="pnew" title="Salvar como novo perfil (copia a configuração atual)">＋</button><button class="x" id="pren" title="Renomear o perfil">✎</button><button class="x" id="pdel" title="Excluir o perfil">🗑</button></div>
        <nav class="tabs" id="tabs">
          <button data-t="alvos">Alvos</button><button data-t="combate">Combate</button><button data-t="cidade">Cidade</button><button data-t="suporte">Suporte</button><button data-t="storage">Storage</button><button data-t="compras">Compras</button>
        </nav>

        <div class="pane" data-p="alvos">
          <div class="t">Lista de alvos</div>
          <div class="l" id="list"></div>
          <div class="b"><button class="x" id="scan">Ver monstros na visão</button><button class="x" id="clear">Limpar lista</button></div>
          <div id="scanbox" hidden>
            <div class="t">Na visão — clique para selecionar</div>
            <div id="body"></div>
            <div class="b"><button class="go" id="add">Adicionar à lista</button><button class="x" id="cancel">Cancelar</button></div>
          </div>
          <div class="t" style="margin-top:12px">Fugir de (MVP)</div>
          <div class="l" id="flist"></div>
          <div class="b"><button class="x" id="fscan">Ver monstros na visão</button><button class="x" id="fclear">Limpar lista</button></div>
        </div>

        <div class="pane" data-p="combate">
          <div class="cfg" id="cfg">
            <div class="t">Quando não há monstro</div>
            <label>Sem monstro na tela
              <select id="mode"><option value="walk">Andar e usar a asa</option><option value="stay">Ficar parado (esperar nascer)</option></select></label>
            <label id="wkl">Tecla da asa de mosca<input id="wk" readonly></label>
            <label id="wsl">Segundos andando antes da asa<input id="ws" type="number" min="1" max="60" step="0.5"></label>
            <div class="t">Alvo inalcançável</div>
            <label>Segundos sem tirar HP antes de trocar<input id="tt" type="number" min="1" max="30" step="0.5"></label>
          </div>
        </div>

        <div class="pane" data-p="cidade">
          <div class="cfg" id="tcfg">
            <div class="t">Voltar à cidade</div>
            <label>Voltar se o buff acabar<input type="checkbox" id="te"></label>
            <label>Buff monitorado<select id="tb"></select></label>
            <div class="b" style="margin-top:0"><button class="x" id="tbr">Ver buffs ativos</button></div>
            <label>Tecla do @go 0<input id="tk" readonly></label>
            <label>Voltar à cidade se o HP ficar abaixo de (%)<input id="thp" type="number" min="0" max="95" step="1" title="0 = desligado"></label>
            <label>Refazer a rotina se ficar sem atacar por (min)<input id="tst" type="number" min="0" step="1" title="0 = desligado"></label>
            <div class="t">NPCs</div>
            <label>NPC curandeiro<input id="th" type="text"></label>
            <label>NPC teleportador<input id="tw" type="text"></label>
            <div class="t">Encantamento da arma</div>
            <label>Encantar antes de ir<input type="checkbox" id="ee"></label>
            <label>Elemento<select id="el"><option>Terra</option><option>Vento</option><option>Água</option><option>Fogo</option><option>Fantasma</option><option>Sombrio</option><option>Sagrado</option></select></label>
            <label>NPC encantador<input id="en" type="text"></label>
          </div>
        </div>

        <div class="pane" data-p="suporte">
          <div class="cfg" id="acfg">
            <div class="t">Buffs e POTs automáticos (uma tecla)</div>
            <div class="l" id="ablist"></div>
            <label>Buff / POT<select id="abn"></select></label>
            <label id="abpl">Usar POT abaixo de (%)<input id="abp" type="number" min="1" max="99" step="1" value="50"></label>
            <label>Tecla do atalho<input id="abk" readonly></label>
            <div class="b" style="margin-top:0"><button class="x" id="abr">Ver buffs ativos</button><button class="go" id="aba">Adicionar</button></div>
          </div>
        </div>

        <div class="pane" data-p="storage">
          <div class="cfg" id="scfg">
            <div class="t">Storage na cidade</div>
            <label>Guardar itens no storage<input type="checkbox" id="se"></label>
            <label>Tecla do @storage<input id="sk" readonly></label>
            <label>Guardar se o peso passar de (%)<input id="sw" type="number" min="1" max="99" step="1"></label>
            <label>Ir à cidade se o peso chegar a (%)<input id="sg" type="number" min="0" max="99" step="1" title="0 = desligado"></label>
            <div class="t">Itens que ficam no inventário (marcados)</div>
            <div class="b" style="margin-top:0"><button class="x" id="sxr">Ler inventário (Alt+E)</button></div>
            <label>Filtrar<input id="sxf" type="text" placeholder="buscar na lista"></label>
            <div class="l" id="sxlist" style="max-height:260px"></div>
          </div>
        </div>
        <div class="pane" data-p="compras">
          <div class="cfg">
            <div class="t">Compras na cidade</div>
            <label>Repor itens na cidade<input type="checkbox" id="be"></label>
            <label>Pegar do storage antes de comprar<input type="checkbox" id="bfs"></label>
            <label>Ir à cidade se ficar abaixo do mínimo<input type="checkbox" id="bg"></label>
            <label>Conferir o estoque a cada (min)<input type="number" id="bck" min="1" step="1"></label>
            <label>Espera entre viagens por estoque (min)<input type="number" id="bcd" min="0" step="1"></label>
            <div class="t">Itens a comprar</div>
          </div>
          <div class="l" id="blist"></div>
          <div class="cfg">
            <label>Item<select id="bn"></select></label>
            <div class="b" style="margin-top:0"><button class="x" id="bnr">Ver inventário (Alt+E)</button></div>
            <label>Comprar quando tiver menos de<input id="bm" type="number" min="0" step="1" value="200"></label>
            <label>Completar até<input id="bq" type="number" min="1" step="1" value="2000"></label>
            <label>De onde comprar<select id="bp"></select></label>
            <div class="b" style="margin-top:0"><button class="x" id="bpr">Ver NPCs na tela</button><button class="go" id="ba">Adicionar</button></div>
            <div class="empty" style="margin-top:4px">Para o NPC: vá até perto do vendedor e clique em "Ver NPCs na tela". O bot guarda a posição dele e anda até lá na cidade.</div>
          </div>
        </div>
        </div>
        <div class="s" id="st">parado</div><div class="ver">v${VERSION}</div></div>`;
    root.getElementById('close').onclick = () => { stop(); host.remove(); host = null; };
    root.getElementById('go').onclick = () => {
      if (S.running) { stop(); return; }
      start();
    };
    root.getElementById('scan').onclick = () => scanAndShow('target');
    root.getElementById('fscan').onclick = () => scanAndShow('flee');
    root.getElementById('fclear').onclick = () => { S.fleeJobs.clear(); saveSettings(); renderList(); };

    root.getElementById('cancel').onclick = () => { scanState = null; root.getElementById('scanbox').hidden = true; };
    root.getElementById('clear').onclick = () => { S.selectedJobs.clear(); saveSettings(); renderList(); if (S.running) stop(); };
    root.getElementById('add').onclick = addPending;
    checkUpdate();
    for (const id of ['go', 'close']) root.getElementById(id).addEventListener('pointerdown', (ev) => ev.stopPropagation());
    root.getElementById('tabs').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-t]');
      if (b) { selectTab(b.dataset.t); settings.tab = b.dataset.t; saveSettings(); }
    });
    selectTab(settings.tab);
    const minBtn = root.getElementById('min');
    const applyMin = () => {
      root.querySelector('.p').classList.toggle('min', !!settings.min);
      minBtn.textContent = settings.min ? '+' : '–';
      minBtn.title = settings.min ? 'expandir' : 'minimizar';
    };
    minBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    minBtn.onclick = () => { settings.min = !settings.min; saveSettings(); applyMin(); };
    applyMin();
    setupConfigUI();
    setupTownUI();
    setupAutoBuffUI();
    setupStorageUI();
    setupBuyUI();
    setupProfileUI();
    setupDrag();
    renderList();
    (document.body || document.documentElement).appendChild(host);
  }

  // Confere no GitHub se existe versão mais nova (manifest.json do branch main) e avisa na janela.
  const verNum = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
  function isNewer(a, b) {
    const x = verNum(a), y = verNum(b);
    for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
    return false;
  }
  async function checkUpdate() {
    try {
      const last = settings.updCheck || 0;
      let latest = settings.updLatest;
      if (Date.now() - last > 6 * 3600 * 1000) { // no máximo a cada 6 h
        const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/manifest.json`, { cache: 'no-store' });
        if (!r.ok) return;
        latest = (await r.json()).version;
        settings.updCheck = Date.now(); settings.updLatest = latest; saveSettings();
      }
      if (latest && isNewer(latest, VERSION) && root) {
        root.getElementById('updv').textContent = latest;
        root.getElementById('upd').hidden = false;
      }
    } catch (_e) { /* sem rede ou bloqueado: ignora */ }
  }

  // mostra uma aba da janela (alvos, combate, cidade, suporte, storage)
  function selectTab(name) {
    if (!root) return;
    const valid = ['alvos', 'combate', 'cidade', 'suporte', 'storage', 'compras'];
    if (!valid.includes(name)) name = 'alvos';
    for (const b of root.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.t === name);
    for (const pn of root.querySelectorAll('.pane')) pn.classList.toggle('on', pn.dataset.p === name);
  }

  function renderJobList(map, list, emptyMsg, onEmpty) {
    if (!map.size) { list.innerHTML = `<div class="empty">${emptyMsg}</div>`; return; }
    list.replaceChildren();
    for (const t of map.values()) {
      const row = document.createElement('div'); row.className = 'it';
      row.innerHTML = (t.img ? `<img src="${t.img}">` : '') + '<div class="nm"><span></span><small></small></div><button title="remover">×</button>';
      row.querySelector('span').textContent = t.name;
      row.querySelector('small').textContent = `id ${t.job}`;
      row.querySelector('button').onclick = () => {
        map.delete(t.job); saveSettings(); renderList();
        if (onEmpty && !map.size) onEmpty();
      };
      list.appendChild(row);
    }
  }
  function renderList() {
    renderJobList(S.selectedJobs, root.getElementById('list'), '(vazia) clique em "Ver monstros na visão"',
      () => { if (S.running) stop(); });
    renderJobList(S.fleeJobs, root.getElementById('flist'), '(vazia) monstros daqui o bot não ataca e foge deles', null);
  }

  function addPending() {
    if (!scanState) return;
    const map = scanState.mode === 'flee' ? S.fleeJobs : S.selectedJobs;
    for (const job of scanState.pending) {
      const g = scanState.groups.get(job);
      if (!g) continue;
      const old = map.get(job);
      map.set(job, { job, name: g.name, img: scanState.sprites.get(job) || (old && old.img) || null });
      if (scanState.mode === 'flee') S.selectedJobs.delete(job); // fugir tem prioridade sobre atacar
    }
    saveSettings();
    renderList();
    scanState = null;
    root.getElementById('scanbox').hidden = true;
    status(`${map.size} monstro(s) na lista ${s_mode_label(map)}`);
  }
  const s_mode_label = (map) => (map === S.fleeJobs ? 'de fuga' : 'de alvos');

  const keyLabel = (k) => {
    if (!k) return '(nenhuma)';
    const base = /^Digit\d$/.test(k.code || '') ? k.code.slice(5) : /^Key[A-Z]$/.test(k.code || '') ? k.code.slice(3)
      : k.key.length === 1 ? k.key.toUpperCase() : k.key;
    return (k.ctrl ? 'Ctrl+' : '') + (k.alt ? 'Alt+' : '') + (k.shift ? 'Shift+' : '') + base;
  };

  // campo que captura uma tecla (com modificadores); Backspace/Delete limpa, Esc cancela
  function bindKeyInput(input, get, set) {
    input.value = keyLabel(get());
    input.addEventListener('focus', () => { input.value = 'aperte...'; });
    input.addEventListener('blur', () => { input.value = keyLabel(get()); });
    input.addEventListener('keydown', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(ev.key)) return;
      if (ev.key === 'Escape') { input.blur(); return; }
      if (ev.key === 'Backspace' || ev.key === 'Delete') set(null);
      else set({ key: ev.key, code: ev.code, keyCode: ev.keyCode, alt: ev.altKey, ctrl: ev.ctrlKey, shift: ev.shiftKey });
      saveSettings();
      input.blur();
    });
  }

  function setupStorageUI() {
    const se = root.getElementById('se'), sw = root.getElementById('sw'), list = root.getElementById('sxlist');
    const filter = root.getElementById('sxf');
    let seen = new Set(); // nomes lidos do inventário na última leitura
    se.checked = CONFIG.storageEnabled;
    se.addEventListener('change', () => { CONFIG.storageEnabled = se.checked; saveSettings(); });
    sw.value = CONFIG.storageWeightPct;
    sw.addEventListener('change', () => {
      let v = parseInt(sw.value, 10);
      v = Math.min(99, Math.max(1, Number.isFinite(v) ? v : 50));
      sw.value = v; CONFIG.storageWeightPct = v; saveSettings();
    });
    const sg = root.getElementById('sg');
    sg.value = CONFIG.storageGoPct;
    sg.addEventListener('change', () => {
      let v = parseInt(sg.value, 10);
      v = Math.min(99, Math.max(0, Number.isFinite(v) ? v : 90));
      sg.value = v; CONFIG.storageGoPct = v; saveSettings();
    });
    bindKeyInput(root.getElementById('sk'), () => CONFIG.storageKey, (v) => { CONFIG.storageKey = v; });

    // lista de itens com caixa de marcar: marcado = fica no inventário (exceção)
    const render = () => {
      const names = [...new Set([...CONFIG.storageKeep, ...seen])].sort((a, b) => a.localeCompare(b));
      const q = norm(filter.value);
      const shown = names.filter((n) => !q || norm(n).includes(q));
      if (!names.length) { list.innerHTML = '<div class="empty">(vazia: TUDO vai para o storage) clique em "Ler inventário"</div>'; return; }
      if (!shown.length) { list.innerHTML = '<div class="empty">nenhum item com esse filtro</div>'; return; }
      list.replaceChildren();
      for (const name of shown) {
        const row = document.createElement('label'); row.className = 'ck';
        row.innerHTML = '<input type="checkbox"><span class="nm"></span>';
        const box = row.querySelector('input');
        box.checked = CONFIG.storageKeep.some((x) => norm(x) === norm(name));
        row.querySelector('.nm').textContent = name;
        box.addEventListener('change', () => {
          CONFIG.storageKeep = CONFIG.storageKeep.filter((x) => norm(x) !== norm(name));
          if (box.checked) CONFIG.storageKeep.push(name);
          saveSettings();
        });
        list.appendChild(row);
      }
    };
    filter.addEventListener('input', render);
    root.getElementById('sxr').onclick = async () => {
      if (S.running) { status('pare o bot antes de ler o inventário'); return; }
      status('lendo o inventário…');
      const r = await readItemLists();
      if (!r.haveInv) { status('não consegui abrir o inventário (confira o atalho Alt+E)'); return; }
      seen = new Set(r.inv);
      status(`${r.inv.length} item(ns) no inventário: marque os que devem ficar`);
      render();
    };
    render();
  }

  function setupProfileUI() {
    const sel = root.getElementById('prof');
    root.getElementById('pn').textContent = '· ' + activeName;
    root.getElementById('pn').title = 'Perfil: ' + activeName;
    const names = Object.keys(readProfiles());
    sel.replaceChildren(...names.map((n) => { const o = document.createElement('option'); o.value = o.textContent = n; return o; }));
    sel.value = activeName;
    sel.addEventListener('change', () => switchProfile(sel.value));
    root.getElementById('pnew').onclick = () => {
      const n = prompt('Nome do novo perfil (começa com a configuração do perfil atual):', '');
      if (n && n.trim()) profileSaveAs(n);
    };
    root.getElementById('pren').onclick = () => {
      const n = prompt(`Novo nome para o perfil "${activeName}":`, activeName);
      if (n && n.trim()) profileRename(n);
    };
    root.getElementById('pdel').onclick = () => {
      if (confirm(`Excluir o perfil "${activeName}"? Isso não dá para desfazer.`)) profileDelete();
    };
  }

  function setupBuyUI() {
    const list = root.getElementById('blist');
    const be = root.getElementById('be'), bg = root.getElementById('bg');
    const selItem = root.getElementById('bn'), selNpc = root.getElementById('bp');
    be.checked = CONFIG.buyEnabled; bg.checked = CONFIG.buyGoLow;
    const bfs = root.getElementById('bfs');
    bfs.checked = CONFIG.buyFromStorage;
    bfs.addEventListener('change', () => { CONFIG.buyFromStorage = bfs.checked; saveSettings(); });
    be.addEventListener('change', () => { CONFIG.buyEnabled = be.checked; saveSettings(); });
    const bck = root.getElementById('bck'), bcd = root.getElementById('bcd');
    bck.value = CONFIG.buyCheckMin; bcd.value = CONFIG.buyCooldownMin;
    bck.addEventListener('change', () => { const v = Math.max(1, parseInt(bck.value, 10) || 2); bck.value = v; CONFIG.buyCheckMin = v; saveSettings(); });
    bcd.addEventListener('change', () => { const v = Math.max(0, parseInt(bcd.value, 10)); const w = Number.isFinite(v) ? v : 3; bcd.value = w; CONFIG.buyCooldownMin = w; saveSettings(); });
    bg.addEventListener('change', () => { CONFIG.buyGoLow = bg.checked; saveSettings(); });
    let seenItems = [];   // nomes lidos do inventário
    let seenNpcs = [];    // [{ name, pos }] vistos na tela
    const opt = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; };
    const fillItems = () => {
      const prev = selItem.value;
      const names = [...new Set([...seenItems, ...CONFIG.buyList.map((b) => b.name)])].sort((a, b) => a.localeCompare(b));
      selItem.replaceChildren(...(names.length ? names.map((n) => opt(n, n)) : [opt('', '(clique em Ver inventário)')]));
      if (names.includes(prev)) selItem.value = prev;
    };
    const fillNpcs = () => {
      const prev = selNpc.value;
      const all = new Map();
      for (const b of CONFIG.buyList) if (b.npc) all.set(b.npc, b.npcPos);
      for (const n of seenNpcs) all.set(n.name, n.pos);
      const names = [...all.keys()].sort((a, b) => a.localeCompare(b));
      selNpc.replaceChildren(opt('', '(só do storage)'), ...names.map((n) => opt(n, n)));
      if (names.includes(prev)) selNpc.value = prev;
      selNpc._pos = all;
    };
    const render = () => {
      if (!CONFIG.buyList.length) { list.innerHTML = '<div class="empty">(nenhum)</div>'; return; }
      list.replaceChildren();
      CONFIG.buyList.forEach((b, i) => {
        const row = document.createElement('div'); row.className = 'it';
        row.innerHTML = '<div class="nm"><span></span><small></small></div><button title="remover">×</button>';
        row.querySelector('span').textContent = b.name;
        row.querySelector('small').textContent = `completar até ${b.qty} se < ${b.min} · ` + (b.npc ? b.npc + (b.npcPos ? '' : ' · sem posição do NPC') : 'só storage');
        row.querySelector('button').onclick = () => { CONFIG.buyList.splice(i, 1); saveSettings(); render(); fillItems(); fillNpcs(); };
        list.appendChild(row);
      });
    };
    root.getElementById('bnr').onclick = async () => {
      if (S.running) { status('pare o bot antes de ler o inventário'); return; }
      status('lendo o inventário…');
      const r = await readItemLists();
      if (!r.haveInv) { status('não consegui abrir o inventário (confira o atalho Alt+E)'); return; }
      seenItems = r.inv; fillItems();
      status(`${r.inv.length} item(ns) no inventário: escolha o que comprar`);
    };
    root.getElementById('bpr').onclick = () => {
      const found = new Map();
      for (const e of S.list || []) {
        if (isMob(e) || isPC(e) || isWarp(e) || e.remove_tick || !e.position) continue;
        const name = String(entName(e) || '').trim();
        if (name && !found.has(name)) found.set(name, [e.position[0] | 0, e.position[1] | 0]);
      }
      if (!found.size) { status(S.list ? 'nenhum NPC na tela' : 'ainda não li a tela (use "Ver monstros na visão" uma vez)'); return; }
      seenNpcs = [...found].map(([name, pos]) => ({ name, pos })); fillNpcs();
      status(`${found.size} NPC(s) na tela: escolha o vendedor`);
    };
    root.getElementById('ba').onclick = () => {
      const name = selItem.value, npc = selNpc.value;
      const min = parseInt(root.getElementById('bm').value, 10), qty = parseInt(root.getElementById('bq').value, 10);
      if (!name || !(qty > 0) || !(min >= 0)) { status('compras: escolha o item e preencha mínimo e quantidade'); return; }
      const npcPos = (selNpc._pos && selNpc._pos.get(npc)) || null;
      CONFIG.buyList = CONFIG.buyList.filter((x) => norm(x.name) !== norm(name));
      CONFIG.buyList.push({ name, npc, npcPos, min, qty });
      saveSettings(); render();
      status(`${name}: completar até ${qty} quando tiver menos de ${min} (${npc ? 'storage e ' + npc : 'só storage'})`);
    };
    fillItems(); fillNpcs(); render();
  }

  function setupAutoBuffUI() {
    const list = root.getElementById('ablist'), sel = root.getElementById('abn');
    const pctIn = root.getElementById('abp'), pctRow = root.getElementById('abpl');
    let key = null;
    const isPot = () => sel.value === '__hp' || sel.value === '__sp';
    const syncPct = () => { pctRow.classList.toggle('dis', !isPot()); pctIn.disabled = !isPot(); };
    const render = () => {
      if (!S.autoBuffs.length) { list.innerHTML = '<div class="empty">(nenhum)</div>'; return; }
      list.replaceChildren();
      for (const ab of S.autoBuffs) {
        const row = document.createElement('div'); row.className = 'it';
        row.innerHTML = '<div class="nm"><span></span><small></small></div><button title="remover">×</button>';
        row.querySelector('span').textContent = ab.name;
        row.querySelector('small').textContent = 'tecla ' + keyLabel(ab.key) + (ab.kind === 'buff' ? '' : ` · abaixo de ${ab.pct}%`);
        row.querySelector('button').onclick = () => { S.autoBuffs = S.autoBuffs.filter((x) => x !== ab); saveSettings(); render(); };
        list.appendChild(row);
      }
    };
    const fill = () => {
      const prev = sel.value;
      const names = [...new Set((activeBuffs() || []).filter((n) => n && n !== '(sem nome)'))];
      const opts = [['__hp', 'POT de HP'], ['__sp', 'POT de SP'], ...names.map((n) => [n, n])];
      sel.replaceChildren(...opts.map(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; }));
      if (opts.some(([v]) => v === prev)) sel.value = prev;
      syncPct();
    };
    sel.addEventListener('change', syncPct);
    bindKeyInput(root.getElementById('abk'), () => key, (v) => { key = v; });
    root.getElementById('abr').onclick = () => {
      const b = activeBuffs();
      fill();
      status(b === null ? 'área de buffs não encontrada' : b.length ? 'buffs ativos: ' + b.join(', ') : 'nenhum buff ativo (use a skill uma vez e clique de novo)');
    };
    root.getElementById('aba').onclick = () => {
      if (!sel.value || !key) { status('escolha o buff/POT e a tecla do atalho'); return; }
      if (isPot()) {
        const kind = sel.value === '__hp' ? 'hp' : 'sp';
        let pct = parseInt(pctIn.value, 10);
        pct = Math.min(99, Math.max(1, Number.isFinite(pct) ? pct : 50));
        pctIn.value = pct;
        S.autoBuffs = S.autoBuffs.filter((x) => !(x.kind === kind && x.key.code === key.code && !!x.key.alt === !!key.alt && !!x.key.ctrl === !!key.ctrl && !!x.key.shift === !!key.shift));
        S.autoBuffs.push({ kind, name: kind === 'hp' ? 'POT de HP' : 'POT de SP', key, pct, nextTry: 0, tries: 0 });
        status(`POT de ${kind.toUpperCase()}: ${keyLabel(key)} abaixo de ${pct}%`);
      } else {
        S.autoBuffs = S.autoBuffs.filter((x) => !(x.kind === 'buff' && x.name === sel.value));
        S.autoBuffs.push({ kind: 'buff', name: sel.value, key, pct: 50, nextTry: 0, tries: 0 });
        status(`${sel.value}: reaplicar com ${keyLabel(key)}`);
      }
      saveSettings(); render();
    };
    fill(); render();
  }

  function setupTownUI() {
    const te = root.getElementById('te'), tb = root.getElementById('tb');
    const th = root.getElementById('th'), tw = root.getElementById('tw');
    te.checked = CONFIG.townEnabled;
    te.addEventListener('change', () => { CONFIG.townEnabled = te.checked; S.buffMissingSince = 0; saveSettings(); });
    const fill = () => {
      const names = new Set([CONFIG.townBuff, ...(activeBuffs() || [])].filter(Boolean));
      tb.replaceChildren(...[...names].map((n) => { const o = document.createElement('option'); o.value = o.textContent = n; return o; }));
      tb.value = CONFIG.townBuff;
    };
    fill();
    tb.addEventListener('change', () => { CONFIG.townBuff = tb.value; saveSettings(); });
    root.getElementById('tbr').onclick = () => {
      const b = activeBuffs();
      fill();
      status(b === null ? 'área de buffs não encontrada' : b.length ? 'buffs ativos: ' + b.join(', ') : 'nenhum buff ativo');
    };
    bindKeyInput(root.getElementById('tk'), () => CONFIG.townKey, (v) => { CONFIG.townKey = v; });
    const ee = root.getElementById('ee'), el = root.getElementById('el'), en = root.getElementById('en');
    ee.checked = CONFIG.enchantEnabled;
    el.value = CONFIG.enchantElement;
    en.value = CONFIG.townEnchanter;
    ee.addEventListener('change', () => { CONFIG.enchantEnabled = ee.checked; saveSettings(); });
    el.addEventListener('change', () => { CONFIG.enchantElement = el.value; saveSettings(); });
    en.addEventListener('change', () => { CONFIG.townEnchanter = en.value.trim() || 'Encantador Elemental'; en.value = CONFIG.townEnchanter; saveSettings(); });
    const thp = root.getElementById('thp');
    thp.value = CONFIG.hpTownPct;
    thp.addEventListener('change', () => { const v = parseInt(thp.value, 10); CONFIG.hpTownPct = Number.isFinite(v) ? Math.min(95, Math.max(0, v)) : 0; thp.value = CONFIG.hpTownPct; saveSettings(); });
    const tst = root.getElementById('tst');
    tst.value = CONFIG.stuckMin;
    tst.addEventListener('change', () => { const v = parseInt(tst.value, 10); CONFIG.stuckMin = Number.isFinite(v) ? Math.max(0, v) : 4; tst.value = CONFIG.stuckMin; saveSettings(); });
    th.value = CONFIG.townHealer; tw.value = CONFIG.townWarper;
    th.addEventListener('change', () => { CONFIG.townHealer = th.value.trim() || 'Healer'; th.value = CONFIG.townHealer; saveSettings(); });
    tw.addEventListener('change', () => { CONFIG.townWarper = tw.value.trim() || 'Warper'; tw.value = CONFIG.townWarper; saveSettings(); });
  }

  function setupConfigUI() {
    // o jogo não pode receber as teclas digitadas aqui
    for (const id of ['cfg', 'tcfg', 'acfg', 'scfg']) {
      const box = root.getElementById(id);
      for (const t of ['keydown', 'keyup', 'keypress']) box.addEventListener(t, (ev) => ev.stopPropagation());
    }

    const wk = root.getElementById('wk');
    const ws = root.getElementById('ws');
    wk.value = keyLabel(CONFIG.wingKey);
    ws.value = CONFIG.walkBeforeWingMs / 1000;

    const tt = root.getElementById('tt');
    tt.value = CONFIG.stallMs / 1000;
    tt.addEventListener('change', () => {
      let v = parseFloat(tt.value);
      if (!Number.isFinite(v)) v = 2;
      v = Math.min(30, Math.max(1, v));
      tt.value = v;
      CONFIG.stallMs = v * 1000;
      saveSettings();
    });

    const mode = root.getElementById('mode');
    const applyMode = () => {
      const stay = CONFIG.whenIdle === 'stay';
      root.getElementById('wkl').classList.toggle('dis', stay);
      root.getElementById('wsl').classList.toggle('dis', stay);
      wk.disabled = ws.disabled = stay;
    };
    mode.value = CONFIG.whenIdle === 'stay' ? 'stay' : 'walk';
    mode.addEventListener('change', () => {
      CONFIG.whenIdle = mode.value;
      S.walkSince = 0; S.noTargetSince = 0;
      saveSettings(); applyMode();
    });
    applyMode();

    bindKeyInput(wk, () => CONFIG.wingKey, (v) => { CONFIG.wingKey = v; });

    ws.addEventListener('change', () => {
      let v = parseFloat(ws.value);
      if (!Number.isFinite(v)) v = 5;
      v = Math.min(60, Math.max(1, v));
      ws.value = v;
      CONFIG.walkBeforeWingMs = v * 1000;
      saveSettings();
    });
  }

  function clampPos(x, y) {
    const w = host.offsetWidth || 300, h = host.offsetHeight || 100;
    return [
      Math.min(Math.max(0, x), Math.max(0, window.innerWidth - w)),
      Math.min(Math.max(0, y), Math.max(0, window.innerHeight - 40)),
    ];
  }
  function moveTo(x, y) {
    [x, y] = clampPos(x, y);
    host.style.right = 'auto';
    host.style.left = x + 'px';
    host.style.top = y + 'px';
    return [x, y];
  }

  function setupDrag() {
    const h3 = root.getElementById('drag');
    let off = null;
    h3.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const r = host.getBoundingClientRect();
      off = [ev.clientX - r.left, ev.clientY - r.top];
      h3.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    h3.addEventListener('pointermove', (ev) => {
      if (off) moveTo(ev.clientX - off[0], ev.clientY - off[1]);
    });
    const end = (ev) => {
      if (!off) return;
      off = null;
      try { h3.releasePointerCapture(ev.pointerId); } catch (_) {}
      const r = host.getBoundingClientRect();
      settings.pos = { left: r.left, top: r.top };
      saveSettings();
    };
    h3.addEventListener('pointerup', end);
    h3.addEventListener('pointercancel', end);

    const p = settings.pos;
    if (p && Number.isFinite(p.left) && Number.isFinite(p.top)) {
      (document.body || document.documentElement).appendChild(host); // precisa de tamanho para limitar
      moveTo(p.left, p.top);
    }
  }

  function status(msg) {
    log(msg);
    if (!root) return;
    root.getElementById('st').textContent = msg;
    const g = root.getElementById('go');
    g.textContent = S.running ? '■' : '▶';
    g.title = S.running ? 'Parar' : 'Começar';
    g.classList.toggle('run', S.running);
  }

  async function scanAndShow(mode = 'target') {
    if (mode !== 'flee') mode = 'target';
    ensurePanel();
    selectTab('alvos');
    if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
    const box = root.getElementById('scanbox');
    const body = root.getElementById('body');
    box.hidden = false;
    if (!S.list) {
      body.innerHTML = '<div class="e">Lista de entidades ainda não encontrada. Entre no mapa e tente de novo.</div>';
      return;
    }
    const mobs = S.list.filter((e) => isMob(e) && !isDead(e));
    if (!mobs.length) { body.innerHTML = '<div class="e">Nenhum monstro na tela.</div>'; return; }

    const groups = new Map();
    for (const e of mobs) {
      const g = groups.get(e.job) || { job: e.job, name: entName(e), ents: [] };
      g.ents.push(e); groups.set(e.job, g);
    }
    body.innerHTML = '<div class="c">capturando sprites…</div>';
    const sprites = await grabSprites(mobs);
    const state = scanState = { groups, sprites, pending: new Set(), mode };
    const listMap = mode === 'flee' ? S.fleeJobs : S.selectedJobs;

    const grid = document.createElement('div'); grid.className = 'g';
    for (const g of groups.values()) {
      const inList = listMap.has(g.job);
      const card = document.createElement('div');
      card.className = 'm' + (inList ? ' in' : '');
      const img = sprites.get(g.job) || (inList && listMap.get(g.job).img);
      card.innerHTML = (img ? `<img src="${img}">` : '<div class="ph">sem imagem</div>') +
        `<div class="n"></div><div class="c">id ${g.job} · ${g.ents.length}x${inList ? ' · na lista' : ''}</div>`;
      card.querySelector('.n').textContent = g.name;
      card.onclick = () => {
        if (state.pending.has(g.job)) state.pending.delete(g.job); else state.pending.add(g.job);
        card.classList.toggle('on');
      };
      grid.appendChild(card);
    }
    body.replaceChildren(grid);
    status(S.running ? 'rodando' : mode === 'flee' ? 'selecione os monstros dos quais fugir e clique em Adicionar à lista' : 'selecione os monstros e clique em Adicionar à lista');
  }

  // ---------------------------------------------------------------- atalhos
  window.addEventListener('keydown', (ev) => {
    const k = CONFIG.scanKey;
    if (ev.isTrusted && ev.code === k.code && ev.ctrlKey === k.ctrl && ev.shiftKey === k.shift &&
        ev.altKey === k.alt && ev.metaKey === k.meta) {
      ev.preventDefault(); ev.stopImmediatePropagation();
      if (S.running) stop(); else scanAndShow();
    } else if (ev.isTrusted && ev.key === 'Escape' && !(host && ev.composedPath().includes(host)) && (S.running || (host && host.isConnected))) {
      stop();
    }
  }, true);

  // ------------------------------------------------- debug no console (F12)
  window.__ROFARM__ = {
    S, CONFIG, start, stop, scan: scanAndShow, activeBuffs, readVitals, weightPct, readItemLists, checkUpdate, VERSION, mapInfo,
    // __ROFARM__.sent() mostra os últimos opcodes enviados ao servidor (0x90 = clique em NPC)
    sent() { return wsSent.slice(-30).map((x) => ({ op: '0x' + x.op.toString(16), ha_ms: Math.round(performance.now() - x.t) })); },
    // __ROFARM__.npcs() lista os NPCs conhecidos (nome, job, célula, retângulo na tela) para diagnóstico
    npcs() {
      return (S.list || []).filter((e) => !isMob(e) && !isPC(e)).map((e) => {
        const r = screenRect(e), p = r ? null : projectToScreen(e);
        const pt = r ? { x: (r.x1 + r.x2) / 2, y: r.y1 + (r.y2 - r.y1) * 0.65 } : p;
        const el = pt ? document.elementFromPoint(pt.x, pt.y) : null;
        return { nome: entName(e), job: e.job, tipo: e.objecttype, celula: e.position && [e.position[0] | 0, e.position[1] | 0],
          retangulo: !!r, ponto: pt && [Math.round(pt.x), Math.round(pt.y)], noCanvas: !!(el && el.tagName === 'CANVAS'),
          cobertoPor: pt ? coveringEntities(e, pt.x, pt.y).map((o) => entName(o)) : [] };
      });
    },
    // ROFarm.inspect() mostra os campos de um monstro para ajustar o script
    inspect() {
      const e = (S.list || []).find(isMob);
      return e ? { keys: Object.keys(e), proto: Object.getOwnPropertyNames(Object.getPrototypeOf(e)),
        boundingRect: e.boundingRect, job: e.job, name: entName(e), objecttype: e.objecttype } : 'sem monstro';
    },
  };
})();
