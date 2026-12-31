/* Perearsti teatmik – otsing ja vaated. Andmed: data/data.json (ehitab build/build.py). */
(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = new Intl.NumberFormat('et-EE', { style: 'currency', currency: 'EUR' });
  const fmtEur = (v) => (v == null ? '' : eur.format(v));
  const fmtNum = (v) => (v == null ? '' : v.toLocaleString('et-EE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const fmtDate = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
  // Jõustumispäev algab Eesti aja järgi ka reisil või muu ajavööndiga seadmes.
  const tallinn = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Tallinn' });
  const todayIso = () => tallinn.format(new Date());
  const currentYear = () => Number(todayIso().slice(0, 4));
  const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zа-яё0-9%.]+/g, ' ').replace(/(^|\s)\.+|\.+(\s|$)/g, ' ').trim();

  const SRC = {
    ttl: 'Tervishoiuteenuste loetelu',
    metoodika: 'Metoodika',
    abivahendid: 'Abivahendite määrus',
    mootorsoidukijuht: 'Mootorsõidukijuhi tervisenõuded',
    meditsiiniseadmed: 'Meditsiiniseadmete loetelu',
    toru: 'Toru',
  };
  function srcName(k) {
    const s = state.data && state.data.meta.sources[k];
    return SRC[k] || (s && s.nimi) || k || '';
  }
  // Küsimuse abisõnad, mida otsingus ei nõuta (nt „kui kaua haigusleht“).
  const STOP = new Set(['kui', 'kaua', 'pikalt', 'mis', 'kes', 'kas', 'ja', 'on', 'mitu', 'palju', 'millal', 'kuidas', 'viisil', 'moodi', 'see', 'ning', 'saab', 'tohib', 'mida', 'kus', 'mille', 'ma', 'me', 'ei', 'vaja', 'tuleb', 'peab', 'ka', 'aga', 'et', 'oma', 'seda', 'selle', 'mul', 'meil', 'kelle', 'mitme', 'miks', 'voib', 'voivad', 'voiks', 'saan', 'pean']);
  const FUND_SHORT = { f37: 'Uuringufond 37%', f13: 'Teraapiafond 13%', lisaks: 'Tegevusfond' };
  // Muudatuste vaates on fondid rolli järgi (protsent võib redaktsiooniti muutuda).
  const FUND_ROLE = { uuring: ['f37', 'Uuringufond'], teraapia: ['f13', 'Teraapiafond'], lisaks: ['lisaks', 'Tegevusfond'] };
  // Igapäevatöö reeglite rühmad: igal oma värv (style.css --c-g-*). Tervisetõendid jagavad juhi tervisenõuete värvi.
  const TEEMA_GRP = {
    'Töövõimetus': 'tg-too',
    'Tervisetõendid': 'tg-toend',
    'Nakkushaigused ja vaktsineerimine': 'tg-nakk',
    'Ravimid, suunamine ja hüvitised': 'tg-rav',
    'Haiglad': 'tg-haigla',
    'Küsimustikud ja päevikud': 'tg-kys',
    'Infolehed patsiendile': 'tg-kys',
    'Töökorraldus ja nimistu': 'tg-tk',
    'Residendid, praktikandid ja abiarstid': 'tg-ope',
  };
  const tgCls = (g) => TEEMA_GRP[g] || '';
  // Vahelehed: avalehe sisu jaotatud teemade kaupa. Otsing otsib alati kõigist andmetest; vaheleht määrab ainult,
  // mida näidatakse ilma otsinguta ja millised kategooriakiibid on reas. „Avaleht“ näitab kõike nagu varem.
  const TABS = [
    { k: 'avaleht', n: 'Avaleht' },
    { k: 'uus', n: 'Uus 2027', sn: '2027' }, // sisu andmefaili väljal uus (build/uus2027.json)
    { k: 'rahastus', n: 'Rahastus' },
    { k: 'noud', n: 'Seadused ja nõuded', sn: 'Nõuded' },
    { k: 'kys', n: 'Küsimustikud ja infolehed', sn: 'Küsimustikud' },
    { k: 'rj', n: 'Ravijuhendid', sn: 'Juhendid' },
  ];
  const tabName = (k) => (TABS.find((t) => t.k === k) || TABS[0]).n;
  const TAB_CHIPS = {
    uus: [],
    rahastus: ['s', 'fund', 'q', 'v', 'b', 'pa'],
    noud: ['j', 'l', 'a', 'm', 'u'],
    kys: [],
    rj: [],
  };
  // Vahelehe „Küsimustikud ja infolehed“ rühmad (teemad.json väli grupp); need ei ole vahelehel „Seadused ja nõuded“.
  const KYS_GROUPS = ['Küsimustikud ja päevikud', 'Infolehed patsiendile'];
  const RAHASTUS_SRC = new Set(['ttl', 'metoodika']); // „Mis muutus“ rahastuse vahelehel
  // Juhendid, mida ravijuhend.ee-s ei ole (build/ravijuhendid.json „valised“, kirje väli ext = allika domeen).
  const RJ_EXT_TITLE = 'Muud tegevusjuhendid (väljaspool ravijuhend.ee)';
  const FUND_HELP = {
    f37: 'Tasutakse kuni 37% ulatuses nimistu pearahadeks arvestatud summast aastas.',
    f13: 'Füsioteraapia, massaaž, psühholoog, psühhoteraapia ja logopeed kuni 13% ulatuses nimistu pearahadeks arvestatud summast aastas.',
    lisaks: 'Tasutakse raviarvega lisaks pearahale, tervishoiuteenuste loetelu piirhinna alusel. Protsendilist piirmäära sellel lõikel ei ole.',
  };
  // Avalehe fondikaardi lühitekst (sama pikk kui teistel fondidel); täistekst jääb teenuse ja fondi vaatesse.
  const FUND_HELP_SHORT = {
    f13: 'Tasutakse kuni 13% ulatuses nimistu pearahadeks arvestatud summast aastas',
  };
  // Fondi tasumise tingimus (metoodika § 6 lg 9); ehitaja lisab fondile välja cond, kui säte on kehtivas tekstis alles.
  const FUND_COND = 'Tasutakse ainult siis, kui teenust osutab perearstiabi osutaja ise (äriühing või FIE, mille kaudu perearst tegutseb), mitte teise asutusse suunamisel.';
  const lgPar = (p) => String(p || '').replace(/\s*\(([^)]+)\)$/, ' lg $1');
  // links=false nupu sees (nupu sisse linki panna ei saa); short=true avalehe kaardil.
  function fundHelp(k, links, short) {
    const fi = state.data && state.data.items.find((x) => x.t === 'f' && x.k === k);
    if (short && FUND_HELP_SHORT[k]) {
      return esc(FUND_HELP_SHORT[k]) + (fi && fi.cond ? `; ainult kui teenust osutab perearsti enda ettevõte (${esc(lgPar(fi.cond.par))}).` : '.');
    }
    // Teraapiafondi sisu loetakse fondi tabelist (sis); ilma selleta (vanem andmefail) kasutatakse püsiteksti.
    const what = fi && fi.sis && fi.sis.length ? fi.sis : null;
    let h = esc(what
      ? `${what[0][0].toUpperCase()}${what.slice(0, -1).join(', ').slice(1) || what[0].slice(1)}${what.length > 1 ? ' ja ' + what[what.length - 1] : ''} kuni ${fi.pct}% ulatuses nimistu pearahadeks arvestatud summast aastas.`
      : FUND_HELP[k] || '');
    if (fi && fi.cond) {
      h += ` ${esc(FUND_COND)}` + (links
        ? ` <a href="${esc(fi.cond.url)}" target="_blank" rel="noopener">metoodika ${esc(lgPar(fi.cond.par))} ↗</a>`
        : ` (metoodika ${esc(lgPar(fi.cond.par))})`);
    }
    return h;
  }
  // Tärniga koodid: tingimus sõltub fondist (metoodika § 6 lg 1⁴ uuringufond, lg 5³ tegevusfond). Vanemas andmefailis on ainult fn ja starRule.
  function starsOf(it) {
    const m = state.data.meta;
    if (m.starRules) return (it.st || []).map((f) => m.starRules[f]).filter(Boolean);
    return it.fn && m.starRule ? [{ s: m.starRule }] : [];
  }
  const starShort = (r) => (/S00–S09/.test(r.s) ? '* ainult S00–S09' : /kliiniline psühholoog/i.test(r.s) ? '* ainult keskuse kliiniline psühholoog' : '* eritingimus');
  // Pearaha arvel tasutav uuring (metoodika § 5 lg 3, nt glükoos 66101): § 6 fondides ei ole, kuid sisaldub pearahas.
  const phBadge = (x) => (x && x.ph ? `<span class="badge ph" title="Tervisekassa tasub pearaha arvel (metoodika ${esc(x.ph.par)})">Pearaha ${esc(x.ph.par)}</span>` : '');
  // Vormi läheb ainult avaliku kaardi tunnus. Otsingutekst jääb sellesse aknasse.
  const FEEDBACK_URL = 'https://github.com/immot1-max/perearsti-teatmik/issues/new';
  function feedbackLinks(key) {
    const title = key ? 'Teatmiku parandus (' + key + ')' : 'Perearsti teatmiku ettepanek';
    const body = (key ? 'Teemakaart ' + key + '\n' : '') + 'Palun ära lisa patsiendiandmeid.\n\n' +
      (key ? 'Mida tuleks parandada?\n\nAllikas või viide\n' : 'Mida soovisid leida?\n');
    const href = FEEDBACK_URL + '?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
    return `<a class="btn" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${key ? 'Teata ebatäpsusest' : 'Anna teada'} GitHubis ↗</a>`
      + `<button class="btn" data-act="feedback-copy" data-topic="${esc(key || '')}">Kopeeri tagasiside põhi</button>`
      + '<small>GitHubi teade on avalik ja vajab kontot. Kontota saad põhja kopeerida ja saata ise Tommi Ründalile. Ära lisa patsiendiandmeid.</small>';
  }
  // Ressursi koodi eesliide → rühm (metoodika standardkulu lisa)
  const KULU_GROUPS = [['per', 'Personal'], ['pin', 'Ruumid'], ['sdm', 'Seadmed ja inventar'], ['mat', 'Materjalid ja ravimid'], ['muu', 'Muud kulud']];
  function kuluGroup(rc) {
    const p = (rc || '').toUpperCase();
    if (p.startsWith('PER')) return 'per';
    if (/^(PIN|ACT)/.test(p)) return 'pin';
    if (/^(SDM|SMD|INV)/.test(p)) return 'sdm';
    if (/^(YKM|KKM|RAVIM|INS|RES)/.test(p)) return 'mat';
    return 'muu';
  }
  // Psühholoog ja füüsik on lisas arstide koodirühmas (PER01…), kuid ei ole arstid.
  const isDoctor = (rc, name) => /^PER01\d\d$/i.test(rc || '') && !/psühholoog|füüsik/i.test(name || '');
  const fmtMin = (v) => v.toLocaleString('et-EE', { maximumFractionDigits: 2 });
  const KS_CAT = { ylevaade: 'Ülevaade', ennetus: 'Ennetus', krooniline: 'Kroonilised haiged', jalgimine: 'Jälgimisindikaatorid', lisapadevus: 'Erialane lisapädevus', soeluuring: 'Sõeluuringud' };
  const KS_ORDER = ['ylevaade', 'ennetus', 'krooniline', 'jalgimine', 'lisapadevus', 'soeluuring'];
  const ksPrefix = (q) => (q.cat === 'lisapadevus' ? 'Lisapädevus' : 'KS');
  function ksValue(q) {
    if (q.cat === 'lisapadevus') { const v = (q.rows || []).find((r) => r.v && r.v !== '0'); return v ? `koef ${v.v}` : ''; }
    if (q.cat === 'ennetus' || q.cat === 'soeluuring') return q.kokku ? `${q.kokku} p` : '';
    if (q.cat === 'jalgimine') return '0 p';
    return '';
  }
  function zeroLabel(it) {
    if (it.p !== 0) return null;
    if (it.zl) return it.zl;
    const hk = (it.tp && it.tp.hk) || '';
    if (hk === 'PEREARSTIABI') return 'pearahasisene';
    if (/STAT/.test(hk)) return 'statistiline';
    return null;
  }
  // ------------------------------------------------------------ sõeluuringud
  const soelItems = () => (state.data ? state.data.items.filter((x) => x.t === 'v') : []);
  const soelYear = () => Math.max(0, ...soelItems().map((v) => v.aasta || 0)) || currentYear();
  const ageRange = (v) => (v.vanus ? `${v.vanus[0]}–${v.vanus[1]} a` : '');
  const intText = (v) => (typeof v.int === 'number' ? `iga ${v.int} a` : '');
  // Sünniaasta otsingus: millise sõeluuringu sihtrühma inimene sel aastal kuulub.
  function birthYearCard(toks) {
    const year = soelYear();
    const y = toks.map((t) => (/^(19|20)\d\d$/.test(t) ? +t : 0)).find((n) => n && n >= year - 100 && n <= year - 18);
    if (!y) return '';
    const age = year - y;
    const lines = [];
    let hits = 0;
    for (const v of soelItems()) {
      const inAge = v.vanus && age >= v.vanus[0] && age <= v.vanus[1];
      if (v.sy) {
        if (v.sy.includes(y)) {
          hits++;
          lines.push(`<button class="yl yes" data-focus="${v._id}"><b>✓ ${esc(v.n)}</b><small>${esc(v.kes || '')} · ${esc(ageRange(v))} · ${esc(intText(v))}</small></button>`);
        } else if (inAge) {
          lines.push(`<button class="yl no" data-focus="${v._id}"><b>– ${esc(v.n)}</b><small>vanus sobib, kuid ${y} ei ole ${v.aasta}. aasta kutsutute seas</small></button>`);
        }
      } else if (inAge) {
        lines.push(`<button class="yl maybe" data-focus="${v._id}"><b>? ${esc(v.n)}</b><small>vanus sobib (${esc(ageRange(v))}); ${esc(v.lyh || 'riskihinnangu järgi')}</small></button>`);
      }
    }
    const none = hits ? '' : `<p class="yl-none">${year}. aastal ei kuulu ühegi sünniaasta põhise vähi sõeluuringu sihtrühma.</p>`;
    const stale = currentYear() > year ? `<p class="note">Allpool on ${year}. aasta andmed. Kontrolli tänavust sihtrühma Terviseportaalist.</p>` : '';
    return `<div class="ycard">${stale}<div class="yh"><b>Sünniaasta ${y}</b> · ${year}. aastal saab ${age}-aastaseks</div>${none}${lines.join('')}</div>`;
  }

  const AB_LABEL = {
    2: 'Täpsustus', 3: 'Kasutusaeg', 4: 'Tehingu liik', 5: 'Koguseline piirlimiit', 6: 'Individuaalne', 7: 'Seotud hooldusteenusega',
    8: 'Soodustus', 9: 'Piirhind (üür/kuu)', 10: 'Piirhind (müük)', 11: 'Ühik', 12: 'Kellele ja millal', 13: 'Eelduskood',
    14: 'Välistav kood', 15: 'Hoolduse min sagedus', 16: 'Vajaduse tuvastaja', 17: 'Müüja kvalifikatsioon',
  };
  const AB_ORDER = [16, 12, 8, 10, 9, 11, 3, 4, 5, 2, 6, 7, 13, 14, 15, 17];

  let paPref = true;
  try { paPref = localStorage.getItem('teatmik-pa') !== '0'; } catch (e) { /* ignoreeri */ }
  // focus = täisvaates avatud kirje. pin = kirje, mis oli avatud (täisvaates või nimekirjas lahti klõpsatud), kui kasutaja
  // hakkas otsima või valis kategooria; see jääb tulemuste alla eraldi avatud plokina, kuni kasutaja selle sulgeb või otsingu
  // tühjendab (siis naaseb sinna, kus kirje oli: täisvaatesse või samasse nimekirja). pinFrom = nimekirja olek (q, filter, fund).
  // Kui pin on olemas, näidatakse esialgu PIN_LIMIT vastet, et avatud kirje jääks lähedale.
  const PIN_LIMIT = 10;
  const state = { data: null, idx: [], tab: 'avaleht', filter: 'all', fund: null, q: '', open: new Set(), limit: 60, focus: null, pin: null, pinFrom: null, pinOpen: false, lastOpen: null, pa: paPref, labsAll: new Set(), msAll: new Set(), uAll: new Set(), keys: [], idOf: new Map(), pendingKey: null, checked: null };
  const el = {};
  const mobile = $('#filters-toggle') && window.matchMedia?.('(max-width: 640px)');

  // ------------------------------------------------------------ andmed
  async function load() {
    let data;
    try {
      const r = await fetch('data/data.json');
      data = await r.json();
    } catch (e) {
      $('#results').innerHTML = '<p class="empty">Andmeid ei õnnestunud laadida. Ava leht korra võrgu olemasolul, siis töötab see edaspidi ka võrguta.</p>';
      return;
    }
    // Ka siis, kui kuvamine ebaõnnestus (nt uus kest ja vahemälus vanem andmefail), kontrollitakse uuemaid andmeid:
    // muidu jääks rakendus katki, kuni kasutaja vahemälu tühjendab.
    tryRender(data);
    checkUpdate();
  }

  // Andmete kuvamine; vea korral teade ja uuesti laadimise nupp, mitte lõputu „Laadin andmeid…“.
  function tryRender(data) {
    try {
      setData(data);
      return true;
    } catch (e) {
      try { console.error(e); } catch (e2) { /* ignoreeri */ }
      $('#results').innerHTML = '<p class="empty">Andmete kuvamisel tekkis viga. Kui saadaval on uuemad andmed, laaditakse need kohe; kui see teade ei kao, laadi leht uuesti.</p>'
        + '<button class="btn solid" data-act="reload">Laadi uuesti</button>';
      return false;
    }
  }

  const CHECK_KEY = 'teatmik-checked-v2';
  const STALE_DAYS = 7;
  const RECHECK_MS = 6 * 3600 * 1000;
  let lastCheck = 0, checking = false, pendingUpdate = false;
  let displayedDay = todayIso();

  function checkedDate() {
    const m = state.data.meta;
    // Osalise kontrolli korral ei tõenda ehitamise kuupäev kõigi aktide kontrolli.
    let date = m.rtWarn?.length ? '' : m.date;
    const c = state.checked;
    if (c && c.fingerprint === m.fingerprint && c.date > date) date = c.date;
    return date;
  }

  function acceptCheck(c) {
    if (!c || !c.fingerprint || c.fingerprint !== state.data.meta.fingerprint ||
        !/^\d{4}-\d{2}-\d{2}$/.test(c.date) || c.date > todayIso() ||
        c.date < state.data.meta.date || c.date < checkedDate()) return false;
    state.checked = c;
    return true;
  }

  async function checkUpdate() {
    if (checking || !navigator.onLine || !state.data?.meta) return;
    checking = true;
    lastCheck = Date.now();
    try {
      const manifest = await fetch('data/version.json', { cache: 'no-store' });
      if (!manifest.ok) return;
      const v = await manifest.json();
      if (!v.fingerprint || !v.built) return;
      if (v.fingerprint !== state.data.meta.fingerprint || v.built !== state.data.meta.built) {
        pendingUpdate = true;
        const response = await fetch('data/data.json?v=' + encodeURIComponent(v.built) + '&verify=1', { cache: 'no-store' });
        if (!response.ok) return;
        const fresh = await (window.caches ? response.clone() : response).json();
        if (fresh?.meta?.fingerprint !== v.fingerprint || fresh.meta.built !== v.built ||
            fresh.meta.built < state.data.meta.built) return;
        // Ebaõnnestunud kuvamise järel jäta kasutajale eelmine töötav vaade.
        const previous = { ...state };
        if (!tryRender(fresh)) {
          Object.assign(state, previous);
          renderChips();
          render();
          return;
        }
        // Alles kontrollitud ja kuvatud fail asendab seadmes võrguühenduseta koopiat.
        try {
          if (window.caches) await (await caches.open('teatmik-data-v1')).put('data/data.json', response);
        } catch (e) { /* võrgus kasutatav ka siis, kui salvestusruumi napib */ }
        toast('Andmed uuendati (seis ' + fmtDate(fresh.meta.date) + ')');
      }
      pendingUpdate = false;
      if (acceptCheck({ fingerprint: v.fingerprint, date: v.checked })) {
        try { localStorage.setItem(CHECK_KEY, JSON.stringify(state.checked)); } catch (e) { /* ignoreeri */ }
      }
    } catch (e) { /* võrguvea korral jäävad senine versioon ja selle kontrolliaeg */ }
    finally {
      checking = false;
      renderStatus();
    }
  }

  function recheckIfStale() {
    if (document.visibilityState !== 'visible' || !state.data) return;
    const changedDay = todayIso() !== displayedDay;
    if (changedDay && state.idx.length) {
      displayedDay = todayIso();
      render();
      renderStatus();
    }
    const retry = pendingUpdate || overdueSources().length || !checkedDate();
    if (!changedDay && Date.now() - lastCheck < (retry ? 15 * 60000 : RECHECK_MS)) return;
    checkUpdate();
    try { if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {}); } catch (e) { /* ignoreeri */ }
  }

  function overdueSources() {
    const today = todayIso();
    return Object.values(state.data.meta.sources || {}).filter((s) =>
      (s.kuni && s.kuni < today) || s.tulevased?.some((f) => f.alates <= today));
  }

  function freshnessWarning() {
    const due = overdueSources();
    const date = checkedDate();
    if (due.length) {
      const first = due[0].lyh || due[0].nimi || 'Õigusakt';
      return first + (due.length > 1 ? ' ja veel ' + (due.length - 1) + ' akti' : '') +
        ' – jõustumiskuupäev on käes, andmed võivad olla aegunud. Kontrolli Riigi Teatajast.';
    }
    if (pendingUpdate) return 'Uus versioon on saadaval, kuid laadimine ei õnnestunud. Kuvatud on varasemad andmed.';
    if (!date) return 'Osa õigusakte jäi kontrollimata. Kontrolli kehtivat teksti Riigi Teatajast.';
    if (Date.parse(todayIso()) - Date.parse(date) > STALE_DAYS * 86400000)
      return 'Andmeid ei ole üle ' + STALE_DAYS + ' päeva kontrollitud. Hinnad ja sätted võivad olla muutunud.';
    return '';
  }

  // Kirje püsiv võti. Massiivi indeks (_id) kehtib ainult ühe andmefaili piires: andmete uuenemisel võib see nihkuda.
  // Püsiva võtme järgi leitakse avatud kirje pärast uuendust uuesti üles ja sama võti on aadressis otselingina (?k=…).
  function stableKey(it) {
    switch (it.t) {
      case 's': case 'a': return it.t + ':' + it.c;
      case 'l': return 'l:' + it.src + ':' + it.par;
      case 'm': return 'm:' + (it.c || it.n);
      case 'b': return 'b:' + (it.ab || '') + ':' + it.n;
      case 'k': return 'k:' + (it.id || it.src || it.u);
      default: return it.t + ':' + (it.k || it.n); // f, q, v, j, g, u
    }
  }

  // Lemmikute loendisse läheb ainult tunnus, kuvatav info tuleb alati avatud andmefailist.
  const FAV_STORAGE = 'teatmik-favorites-v1';
  const FAV_TYPES = { s: 'Teenus', b: 'Analüüs', j: 'Teemakaart', g: 'Ravijuhend',
    v: 'Sõeluuring', q: 'Kvaliteedisüsteem', l: 'Säte', a: 'Abivahend', m: 'Meditsiiniseade' };
  const FAV_LIMIT = 6;
  let showAllFavorites = false;
  function readFavorites() {
    try {
      const keys = JSON.parse(localStorage.getItem(FAV_STORAGE));
      if (Array.isArray(keys)) return new Set(keys.filter((k) => typeof k === 'string'));
    } catch (e) { /* blokeeritud salvestusruum või vigane vana loend */ }
    return new Set();
  }
  let favorites = readFavorites();

  function favoriteKey(it) {
    // Sama nime ja koodiga külvid erinevad proovimaterjali poolest. Ära kasuta rea järjekorranumbrit.
    if (it.t === 'b') return 'b:' + JSON.stringify([it.ab || '', it.n, it.mat || '']);
    if (it.t === 'a') return 'a:' + JSON.stringify([it.c, it.n]);
    return stableKey(it);
  }
  function starLabel(it) {
    const name = it.sn || it.n;
    if (it.t === 'b' && it.mat) return name + ' · ' + it.mat;
    if (it.t === 's') return it.c + ' · ' + name;
    return name;
  }
  function starButton(it) {
    if (!FAV_TYPES[it.t]) return '';
    const on = favorites.has(favoriteKey(it));
    const action = on ? 'Eemalda lemmikutest' : 'Lisa lemmikutesse';
    return `<button type="button" class="fav-star" data-fav="${it._id}" aria-pressed="${on}" title="${action}" aria-label="${action} – ${esc(starLabel(it))}">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.4 15 8.6 21.8 9.6 16.9 14.4 18 21.1 12 17.9 6 21.1 7.1 14.4 2.2 9.6 9 8.6Z"/></svg></button>`;
  }
  function withStar(it, html) {
    return `<div class="star-card">${html}${starButton(it)}</div>`;
  }
  function favoriteCard(it) {
    const label = it.sn || it.n;
    let hint = FAV_TYPES[it.t];
    if (it.t === 's') hint = [it.c, ...(it.f || []).map((k) => FUND_SHORT[k]), fmtEur(it.p)].filter(Boolean).join(' · ');
    if (it.t === 'b') hint = [it.ab || 'Analüüs', it.mat].filter(Boolean).join(' · ');
    if (it.t === 'l') hint = srcName(it.src) + ' ' + it.par;
    if (it.t === 'j') hint = it.g || hint;
    if (it.t === 'g' && it.kood) hint += ' · ' + it.kood;
    if (it.al && it.al > todayIso()) hint += ' · jõustub ' + fmtDate(it.al);
    return withStar(it, `<button type="button" class="qbtn fav-open" data-focus="${it._id}"><b>${esc(label)}</b><small>${esc(hint)}</small></button>`);
  }
  function renderFavorites() {
    const box = $('#favorites');
    if (!box) return;
    const items = Array.from(favorites, (key) => state.favoriteItems.get(key)).filter(Boolean);
    const missing = favorites.size - items.length;
    if (items.length <= FAV_LIMIT) showAllFavorites = false;
    const visible = showAllFavorites ? items : items.slice(0, FAV_LIMIT);
    const more = items.length > FAV_LIMIT ? `<button type="button" class="btn" data-act="fav-more" aria-expanded="${showAllFavorites}" aria-controls="fav-list">${showAllFavorites ? 'Näita vähem' : 'Näita kõiki (' + items.length + ')'}</button>` : '';
    box.innerHTML = `<div class="fav-heading"><h2 id="fav-title">Minu lemmikud</h2>${more}</div>`
      + (items.length ? `<div id="fav-list" class="quick">${visible.map(favoriteCard).join('')}</div>` : '')
      + (missing ? `<p class="hint">Praegusest andmefailist puudub ${missing} ${missing === 1 ? 'lemmik' : 'lemmikut'}.</p>` : '')
      + (!favorites.size ? '<p class="hint">Vajuta kirje juures tärni ☆, et see siin brauseris avalehele lisada.</p>' : '');
  }

  function syncFavorites() {
    for (const button of document.querySelectorAll('[data-fav]')) {
      const it = state.data.items[Number(button.dataset.fav)];
      const on = favorites.has(favoriteKey(it));
      if (String(on) === button.getAttribute('aria-pressed')) continue;
      const action = on ? 'Eemalda lemmikutest' : 'Lisa lemmikutesse';
      button.setAttribute('aria-pressed', String(on));
      button.setAttribute('aria-label', action + ' – ' + starLabel(it));
      button.title = action;
    }
    renderFavorites();
  }
  function toggleFavorite(button) {
    const it = state.data.items[Number(button.dataset.fav)];
    if (!it || !FAV_TYPES[it.t]) return;
    const key = favoriteKey(it);
    const removed = favorites.delete(key);
    if (!removed) favorites = new Set([key, ...favorites]);
    let message = removed ? 'Lemmikutest eemaldatud' : 'Lisatud avalehe lemmikutesse';
    try { localStorage.setItem(FAV_STORAGE, JSON.stringify([...favorites])); }
    catch (e) { message = 'Brauser ei lubanud salvestada. Muudatus kehtib lehe sulgemiseni.'; }
    const index = [...document.querySelectorAll('#favorites [data-fav]')].indexOf(button);
    syncFavorites();
    if (index >= 0) {
      const rest = document.querySelectorAll('#favorites [data-fav]');
      (rest[index] || rest[index - 1] || el.q).focus({ preventScroll: true });
    }
    toast(message);
  }

  function setData(data) {
    const prevKeys = state.data && state.data !== data ? state.keys : null;
    state.data = data;
    state.checked = null;
    try { acceptCheck(JSON.parse(localStorage.getItem(CHECK_KEY))); } catch (e) { /* pole salvestatud */ }
    // Muudatuste kirjed (data.muutused) on rakenduses tavalised kirjed liigiga 'u'.
    if (!data._uAdded) {
      for (const m of data.muutused || []) if (!m.tyhi) data.items.push(Object.assign({ t: 'u' }, m));
      data._uAdded = true;
    }
    const items = data.items;
    state.serviceChanges = indexServiceChanges(items);
    const rules = data.rules;
    const codeSet = new Set(items.filter((x) => x.t === 's').map((x) => x.c));
    const keys = [];
    const idOf = new Map();
    const seen = new Map();
    state.words = new Map();
    state.idx = items.map((it, i) => {
      it._id = i;
      let key = stableKey(it);
      const nth = (seen.get(key) || 0) + 1;
      seen.set(key, nth);
      if (nth > 1) key += '~' + nth; // sama võtmega kirjed (nt lühendita laborianalüüsid) järjekorra järgi
      keys[i] = key;
      idOf.set(key, i);
      let cls = 'teenus';
      if (it.t === 's') cls = it.f ? it.f[0] : 'teenus';
      else if (it.t === 'a') cls = 'abiv';
      else if (it.t === 'l') cls = it.src === 'mootorsoidukijuht' ? 'juhi' : 'sate';
      else if (it.t === 'k') cls = 'link';
      else if (it.t === 'f') cls = it.k;
      else if (it.t === 'q') cls = 'ks';
      else if (it.t === 'b') cls = 'lab';
      else if (it.t === 'm') cls = 'ms';
      else if (it.t === 'v') cls = 'soel';
      else if (it.t === 'j') cls = ('teema ' + tgCls(it.g)).trim();
      else if (it.t === 'u') cls = 'muutus';
      else if (it.t === 'g') cls = 'rj';
      it._cls = cls;
      let name = it.n || '';
      let ctx = '', txt = '', code = '';
      let boost = 0;
      if (it.t === 's') {
        code = norm(it.c);
        ctx = [it.pt, it.sub, it.par].join(' ');
        const rt = (it.r || []).map((ri) => rules[ri]).filter((r) => (r.s.match(/\b(?=[0-9A-Z]*\d)[0-9A-Z]{3,8}\b/g) || []).filter((c) => codeSet.has(c)).length <= 4);
        txt = rt.map((r) => r.s).join(' ');
        if (it.f) boost += 30;
        if ((it.ptk || '').startsWith('2.')) boost += 20;
        if (it.src === 'toru') boost -= 5;
      } else if (it.t === 'a') {
        code = norm(it.c);
        ctx = (it.g || []).join(' ') + ' ' + (it.v['2'] || '');
        txt = it.v['12'] || '';
      } else if (it.t === 'l') {
        name = `${it.par} ${it.n}`;
        ctx = srcName(it.src) + ' ' + (it.ptk || '');
        txt = it.b.map((b) => (b.t === 'tbl' ? b.rows.map((r) => r.join(' ')).join(' ') : b.s)).join(' ');
        boost += 8;
      } else if (it.t === 'f') {
        ctx = it.par + ' ' + (it.s || '');
        boost += 40;
      } else if (it.t === 'k') {
        txt = it.d || '';
      } else if (it.t === 'm') {
        code = norm(it.c || '');
        ctx = (it.subs || []).map((x) => x[0]).join(' ') + ' meditsiiniseade';
        txt = (it.b || []).map((b) => b.s || '').join(' ') + ' ' + (it.pr || []).map((x) => `${x[0]} ${x[1]}`).join(' ');
        boost += 20;
      } else if (it.t === 'b') {
        ctx = `${it.cat || ''} ${(it.c || []).map((x) => x[0]).join(' ')} ${it.mat || ''}`;
        boost += it.f ? 25 : 15;
      } else if (it.t === 'q') {
        name = `${it.n} ${it.sn || ''}`;
        ctx = `${KS_CAT[it.cat] || ''} ${it.title || ''} kvaliteedisüsteem ${it.par || ''}`;
        txt = (it.rows || []).map((r) => `${r.s || ''} ${r.d} ${r.c.join(' ')}`).join(' ') + ' ' + (it.notes || []).join(' ');
        boost += 45;
      } else if (it.t === 'v') {
        name = `${it.n} ${it.sn || ''}`;
        ctx = `vähi sõeluuring ${it.kes || ''} ${(it.sy || []).join(' ')}`;
        txt = (it.notes || []).join(' ') + ' ' + (it.osale || '') + ' ' + (it.codes || []).map((c) => c.join(' ')).join(' ');
        boost += 50;
      } else if (it.t === 'j') {
        name = `${it.n} ${it.sn || ''}`;
        ctx = `${it.g || ''} teema`;
        const tabTxt = (it.tab || []).map((tb) => [tb.n, tb.tekst || '', tb.markus || '', (tb.legend || []).join(' '),
          (tb.read || []).map((r) => r.map((c) => (Array.isArray(c) ? c[0] : c)).join(' ')).join(' '),
          (tb.rows || []).map((r) => [r.pohjus.join(' '), r.nr.join(' '), r.liik, r.kord.join(' '), r.kestus].join(' ')).join(' ')].join(' ')).join(' ');
        txt = [...(it.r || []), ...(it.e || []), ...(it.tul || [])].map((r) => (r.p || '') + ' ' + r.s + ' ' + (r.a || []).map((a) => a.n).join(' ')).join(' ') + ' ' + tabTxt;
        boost += 45 + (it.boost || 0);
      } else if (it.t === 'g') {
        name = `${it.n} ${it.sn || ''}`;
        ctx = `${it.liik || ''} ravijuhend ${it.kood || ''} ${(it.er || []).join(' ')}`;
        txt = (it.lisad || []).map((l) => l[0]).join(' ') + ' ' + (it.pv || []).map((p) => p.txt || '').join(' ') + ' ' + mkText(it.mk);
        boost += it.liik === 'ravijuhend' ? 30 : 15;
      } else if (it.t === 'u') {
        name = `${it.n} ${it.lyh || ''} ${fmtDate(it.alates)}`;
        ctx = 'muutus muudatus muudatused mis muutus uus redaktsioon ' + (it.tul ? 'tulekul jõustub ' : 'jõustus ');
        const k = it.kood || {};
        txt = [...(k.uus || []), ...(k.kadunud || []), ...(k.hind || []), ...(it.fond || []).map((f) => [f[2], f[3]])].map((x) => x.join(' ')).join(' ')
          + ' ' + (it.pars || []).map((p) => `${p.par} ${p.n}`).join(' ');
        boost += 10;
      }
      const syn = (it.syn || []).map(norm).filter(Boolean);
      // Vormistamise kaart kasutab tekstis ka lühendatud kuju „haigus- ja hooldusleht“.
      if (it.t === 'j' && it.k === 'tvl') ctx += ' haigusleht hooldusleht';
      if (it.t === 'j' && it.k === 'ekons') ctx += ' ekons e konsultatsioon kontrollnimekiri kontrollnimekirjad saatekirja põhi saatekiri';
      if (it.t === 'b' && it.ab) {
        syn.push(norm(it.ab));
        const core = it.ab.replace(/^[A-Za-z,]+-/, '');
        if (core !== it.ab) syn.push(norm(core));
      }
      // Soovituste sõnastik koosneb avalikest nimedest ja sünonüümidest, mitte otsinguajaloost.
      for (const field of [name, ...(it.syn || [])]) {
        for (const word of field.match(/[a-zõäöüšž]{5,}/giu) || []) {
          const key = norm(word);
          if (!state.words.has(key)) state.words.set(key, word.toLowerCase());
        }
      }
      return {
        it, code, name: ' ' + norm(name) + ' ', ctx: ' ' + norm(ctx) + ' ', txt: ' ' + norm(txt) + ' ',
        syn, boost,
      };
    });
    state.qByKey = {};
    state.byCode = {};
    state.labsByCode = {};
    state.teemaByKey = {};
    state.teemaByCode = {};
    for (const it of items) {
      if (it.t === 'j') state.teemaByKey[it.k] = it;
      if (it.t === 'j') for (const c of it.kd || []) (state.teemaByCode[c] = state.teemaByCode[c] || []).push(it);
      if (it.t === 'q') state.qByKey[it.k] = it;
      if (it.t === 's') state.byCode[it.c] = it;
      if (it.t === 'b') for (const [c] of it.c || []) (state.labsByCode[c] = state.labsByCode[c] || []).push(it);
    }
    state.keys = keys;
    state.idOf = idOf;
    state.favoriteItems = new Map();
    for (const it of items) {
      if (FAV_TYPES[it.t]) state.favoriteItems.set(favoriteKey(it), it);
    }
    if (prevKeys) {
      // Andmed uuenesid, kui rakendus oli lahti: avatud kirjed leitakse uuest andmefailist püsiva võtme järgi.
      const move = (id) => { const n = id == null ? null : idOf.get(prevKeys[id]); return n == null ? null : n; };
      state.focus = move(state.focus); state.pin = move(state.pin); state.lastOpen = move(state.lastOpen);
      if (state.pin == null) { state.pinFrom = null; state.pinOpen = false; }
      state.open = new Set([...state.open].map(move).filter((x) => x != null));
      state.msAll = new Set(); state.uAll = new Set();
    }
    if (state.pendingKey != null) {
      // Otselink (?k=…): avab kirje täisvaates, kui selline kirje on olemas.
      const id = idOf.get(state.pendingKey);
      if (id != null) state.focus = id;
      state.pendingKey = null;
    }
    renderChips();
    renderStatus();
    route();
    warmImages();
  }

  // Ravijuhendite lisade pildid vahemällu, et need oleksid olemas ka võrguta (teenindustöötaja salvestab iga laaditud faili).
  // Ühekaupa ja viivitusega, et mitte segada lehe avamist; andmesäästurežiimis ei laadita.
  let warmed = '';
  function warmImages() {
    const fp = state.data.meta.fingerprint || '';
    if (warmed === fp || !navigator.onLine || !('caches' in window) || !('serviceWorker' in navigator) || (navigator.connection && navigator.connection.saveData)) return;
    warmed = fp;
    const urls = [];
    for (const it of state.data.items) if (it.t === 'g') for (const pv of it.pv || []) for (const im of pv.img || []) urls.push(im[0]);
    setTimeout(async () => {
      for (const u of urls) {
        try { if (!(await caches.match(u))) await fetch(u); } catch (e) { return; }
      }
    }, 4000);
  }

  // ------------------------------------------------------------ otsing
  function passPa(e) {
    return !(state.pa && e.it.t === 's' && !e.it.pa);
  }
  function passFilter(e) {
    const t = e.it.t;
    if (state.fund) return t === 's' && (e.it.f || []).includes(state.fund);
    if (state.filter === 'all') return true;
    if (state.filter === 'l') return t === 'l' || t === 'f';
    if (state.filter === 'q') return t === 'q';
    if (state.filter === 'b') return t === 'b';
    if (state.filter === 'm') return t === 'm';
    if (state.filter === 'v') return t === 'v';
    if (state.filter === 'j') return t === 'j';
    if (state.filter === 'u') return t === 'u';
    return t === state.filter;
  }

  // Ühe otsingusõna skoor kirjele (0 = ei sobi). via = vaste ainult sisutekstis.
  function tokScore(e, t) {
    let s = 0;
    if (e.code) {
      if (e.code === t) s = 400;
      else if (t.length >= 2 && e.code.startsWith(t)) s = 150;
    }
    if (e.name.includes(' ' + t + ' ')) s = Math.max(s, 60);
    else if (e.name.includes(' ' + t)) s = Math.max(s, 45);
    else if (t.length >= 5 && e.name.includes(t)) s = Math.max(s, 20);
    for (const sy of e.syn) {
      if (sy === t) s = Math.max(s, 90);
      else if ((' ' + sy).includes(' ' + t)) s = Math.max(s, 40);
    }
    if (!s && e.ctx.includes(' ' + t)) s = 12;
    if (!s && e.txt.includes(' ' + t)) return { s: 6, via: true };
    return { s, via: false };
  }

  // Vormid kehtivad otsingus, algallika sõnastust ei muudeta.
  const FORMS = new Map();
  for (const group of [
    ['pereõde', 'pereõe', 'pereõel', 'õde', 'õe', 'õel', 'õenduspersonal'],
    ['haigusleht', 'haiguslehe', 'haiguslehte', 'haiguslehel'],
    ['hooldusleht', 'hoolduslehe', 'hoolduslehte', 'hoolduslehel'],
    ['töövõimetusleht', 'töövõimetuslehe', 'töövõimetuslehte', 'tvl'],
    ['avada', 'avab', 'avamine', 'avamise'], ['lõpetada', 'lõpetab', 'lõpetamine', 'lõpetamise'],
    ['retsept', 'retsepti', 'retsepte', 'retseptiõigus'], ['saatekiri', 'saatekirja', 'saatekirjaga'],
    ['kirjutada', 'kirjutab', 'väljakirjutamine'], ['makstakse', 'maksab', 'maksmine'],
  ]) {
    const forms = group.map(norm);
    for (const word of forms) FORMS.set(word, forms);
  }
  function variants(t) {
    if (FORMS.has(t)) return [t, ...FORMS.get(t).filter((x) => x !== t)];
    // Piira tüveotsing käändelõppudega. Numbrite ja koodide puhul ainult algne kuju.
    const stem = t.replace(/(tega|dele|tele|dest|test|seks|ga|le|lt|st|ks|id|te|de|se|t|s|l|d|i|a)$/, '');
    return /^[a-z]+$/.test(t) && stem.length >= 5 && stem !== t ? [t, stem] : [t];
  }
  function matchTerm(e, forms) {
    let best = tokScore(e, forms[0]);
    for (let i = 1; i < forms.length && best.s < 45; i++) {
      const r = tokScore(e, forms[i]);
      const score = Math.min(42, r.s * 0.7);
      if (score > best.s) best = { s: score, via: r.via };
    }
    return best;
  }

  // Üks lisatud, puuduv või vale täht või kaks kõrvuti vahetunud tähte.
  function oneEdit(a, b) {
    if (a.length > b.length) return oneEdit(b, a);
    if (b.length - a.length > 1 || a === b) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (a.length !== b.length) return a.slice(i) === b.slice(i + 1);
    return a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }
  function spelling(toks) {
    if (toks.length !== 1 || !/^[a-z]{5,35}$/.test(toks[0])) return [];
    const words = [];
    for (const [k, label] of state.words) {
      if (oneEdit(toks[0], k)) words.push(label);
      if (words.length === 3) break;
    }
    return words;
  }

  function search(q) {
    const qn = norm(q);
    const words = [...new Set(qn.split(' ').filter(Boolean))];
    const core = words.filter((t) => !STOP.has(t));
    const toks = core.length ? core : words;
    if (!toks.length) return { list: [], hidden: 0, suggestions: [] };
    const terms = toks.map(variants);
    const question = /^(kas|kes|kuidas|millal|kui|mida|mis|kus) /.test(qn) || q.endsWith('?');
    const nurseLeave = terms.some((xs) => xs.includes('pereode')) &&
      terms.some((xs) => xs.includes('haigusleht') || xs.includes('hooldusleht') || xs.includes('tvl'));
    const full = [], partial = [];
    let hidden = 0, outside = null;
    for (const e of state.idx) {
      const exact = e.code && e.code === qn;
      if (!passFilter(e)) {
        if (exact && e.it.t === 's') outside = e.it;
        continue;
      }
      let score = 0, via = false, missed = -1;
      for (let i = 0; i < terms.length; i++) {
        const r = matchTerm(e, terms[i]);
        if (!r.s) {
          // Osaline vaste võib jätta välja ühe sõna, aga mitte arvu ega koodi.
          if (missed >= 0 || terms.length < 2 || /[0-9]/.test(toks[i])) { missed = -2; break; }
          missed = i;
        }
        score += r.s;
        via = via || r.via;
      }
      if (missed === -2) continue;
      if (!passPa(e) && !exact) { if (missed < 0) hidden++; continue; }
      if (toks.length > 1 && e.syn.includes(qn)) score += 200;
      if (exact) score += 600;
      if (e.it.t === 'j' && question) score += 45;
      if (e.it.t === 'j' && e.it.k === 'ekons' && /\b(?:ekons\w*|e konsult\w*)\b/.test(qn) && missed === -1) score += 180;
      if (nurseLeave && e.it.t === 'j' && e.it.k === 'tvl') score += 60;
      if (e.it.t === 's' && via && toks.length > 1 && !exact) score -= 32;
      const hit = { e, score: score + e.boost, via, missing: toks[missed] };
      if (missed < 0) full.push(hit);
      else if (e.it.t === 'j' || score >= 40) partial.push(hit);
    }
    const usePartial = !full.length && !hidden && !outside && partial.length > 0;
    const list = usePartial ? partial : full;
    list.sort((a, b) => b.score - a.score || a.e.name.length - b.e.name.length);
    return { list: usePartial ? list.slice(0, 8) : list, hidden, outside, partial: usePartial,
      terms, suggestions: !list.length && !hidden && !outside ? spelling(toks) : [] };
  }

  function topicExcerpt(it, terms) {
    if (!terms || it.t !== 'j' || (it.al && it.al > todayIso())) return '';
    let best, highest = 0;
    for (const r of it.r || []) {
      if (r.muutus) continue;
      const title = ' ' + norm(r.p);
      const body = ' ' + norm(r.s);
      const score = terms.reduce((n, forms) => {
        if (title.includes(' ' + forms[0])) return n + 7;
        if (forms.some((f) => title.includes(' ' + f))) return n + 6;
        return n + (forms.some((f) => body.includes(' ' + f)) ? 5 : 0);
      }, 0);
      if (score > highest) { highest = score; best = r; }
    }
    if (!best || (terms.length > 1 && highest < 10 && it.k !== 'tvl')) return '';
    // Ära lõika tingimusi pooleks. Pika punkti puhul näita ainult selle pealkirja.
    const lead = best.p ? '<b>' + esc(best.p) + '</b>' : '';
    const body = best.s.length <= 325 ? hl(best.s, state.hl) : '';
    return lead || body ? '<span class="excerpt">' + lead + (lead && body ? '. ' : '') + body + '</span>' : '';
  }

  // tähemärgitundetu esiletõst
  const FOLD = { a: '[aäàáâ]', o: '[oõöóò]', u: '[uüúù]', s: '[sš]', z: '[zž]', e: '[eéè]', i: '[iíì]', c: '[cč]' };
  function hlRegex(toks) {
    const parts = toks.filter((t) => t.length >= 2).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[aousezic]/g, (c) => FOLD[c] || c));
    return parts.length ? new RegExp('(' + parts.join('|') + ')', 'gi') : null;
  }
  // Vasted otsitakse toortekstist ja iga tükk läbib esc() eraldi. Kui enne teha esc() ja siis otsida,
  // sobivad otsisõnad „39“, „amp“, „lt“, „gt“ ja „quot“ HTML-olemite (&#39; &amp; &lt; &gt; &quot;) sisse ja rikuvad need.
  function hl(s, re) {
    const str = String(s ?? '');
    if (!re) return esc(str);
    let out = '';
    let last = 0;
    str.replace(re, (m, _g, off) => {
      out += esc(str.slice(last, off)) + '<mark>' + esc(m) + '</mark>';
      last = off + m.length;
      return m;
    });
    return out + esc(str.slice(last));
  }
  // Globaalse lipuga regulaaravaldise test() jätab lastIndex-i meelde ja järgmine test() võib vaste vahele jätta;
  // seepärast testitakse alati lipu g-ta koopiaga (state.hl ise jääb esiletõstu jaoks globaalseks).
  const hlTest = (re) => (re ? new RegExp(re.source, 'i') : null);

  // ------------------------------------------------------------ vaated
  // Muudatused: tulevased jõustumise järjekorras, siis jõustunud uuemad eespool.
  const dueChange = (x) => x.tul && x.alates <= displayedDay;
  const uOrder = (a, b) => (b.it.tul - a.it.tul) || (a.it.tul ? a.it.alates.localeCompare(b.it.alates) : b.it.alates.localeCompare(a.it.alates));
  function notFoundHtml(empty) {
    return `<div class="notfound${empty ? ' strong' : ''}"><span>${empty ? 'Kas teatmikust on midagi puudu?' : 'Ei leidnud, mida otsisid?'}</span>`
      + feedbackLinks() + '</div>';
  }
  // Kategooria- ja fondivaade (ilma otsinguta) näitab kirjeid rühmade kaupa.
  const isGrouped = (hasQ) => !hasQ && !!(state.fund || ['a', 'l', 'q', 'b', 's', 'm', 'j', 'u', 'g'].includes(state.filter));
  function groupKey(it) {
    if (it.t === 'u') return dueChange(it) ? 'Jõustumiskuupäev saabunud, kontrolli algallikat' : it.tul ? 'Tulekul: avaldatud, veel jõustumata' : 'Jõustunud viimase aasta jooksul';
    if (it.t === 'j') return it.g;
    if (it.t === 'g') return it.ext ? RJ_EXT_TITLE : it.liik === 'ravijuhend' ? 'Ravijuhendid (RJNK kinnitatud)' : 'Käsitlusjuhendid';
    if (it.t === 'm') return 'Tervisekassa meditsiiniseadmed';
    if (it.t === 'a') return (it.g || [])[0] || it.n;
    if (it.t === 'l') return srcName(it.src);
    if (it.t === 'f') return 'Fondid';
    if (it.t === 'q') return KS_CAT[it.cat];
    if (it.t === 'b') return it.cat;
    return it.pt || (it.tp && it.tp.hk) || srcName(it.src);
  }
  // Mitu kirjet näidata: kui üle piiri jääks kuni kolmandik piirist, näidatakse kohe kõik
  // (nt meditsiiniseadmed 64 → kõik 64, mitte 60 + „Näita veel 4“).
  function cutAt(limit, total) {
    const rest = total - limit;
    return rest > 0 && rest <= Math.ceil(limit / 3) ? total : Math.min(limit, total);
  }
  function route() {
    render();
    syncUrl();
  }
  // TEHIKu loend on põhiandmetest eraldi. Otsingutekst ei lähe päringu URL-i.
  const RHK_VERSION = '11.0.0';
  const RHK_SOURCE = 'https://teabekeskus.tehik.ee/et/loendid/rhk10/' + RHK_VERSION;
  let rhkIndex = null;
  let rhkLoading = null;
  function loadRhk() {
    if (!rhkLoading) {
      rhkLoading = fetch('data/rhk.json').then(async (res) => {
        if (!res.ok) throw new Error('RHK-10');
        const data = await res.json();
        if (data.version !== RHK_VERSION || data.source !== RHK_SOURCE || !Array.isArray(data.rows) || data.rows.length !== 37205) throw new Error('RHK-10 versioon');
        rhkIndex = data.rows.map(([code, name]) => ({ code, name, key: code.toLowerCase().replace('.', ''), text: norm(name) }));
      }).finally(() => { rhkLoading = null; });
    }
    return rhkLoading;
  }
  function rhkQuery(q) {
    return norm(q.replace(/^rhk(?:[ -]?10)?(?:\s+|$)/i, ''));
  }
  function rhkMatches(q) {
    const terms = rhkQuery(q).split(' ').filter(Boolean);
    const code = terms.find((s) => /^[a-z]\d{1,2}(?:\.?\d{1,2})?$/.test(s)) || '';
    const prefix = code.replace('.', '');
    const words = terms.filter((s) => s !== code);
    if (!prefix && (!words.length || !/[a-z]/.test(words.join('')) || words.join('').length < 2)) return [];
    const qNorm = words.join(' ');
    const groups = [[], [], [], [], []];
    for (const row of rhkIndex) {
      if (prefix && !row.key.startsWith(prefix)) continue;
      if (!words.every((s) => row.text.includes(s) || (s === 'diabeet' && row.text.includes('suhkurtobi')))) continue;
      const rank = prefix ? (row.key === prefix ? 0 : 1)
        : row.text === qNorm ? 0
        : row.code.length === 3 && (row.text.endsWith(' ' + qNorm) || (qNorm === 'diabeet' && row.text.endsWith('suhkurtobi'))) ? 1
        : row.text.startsWith(qNorm + ' ') ? 2 : row.code.length === 3 ? 3 : 4;
      groups[rank].push(row);
    }
    return groups.flat();
  }
  function rhkPanel(q, full, limit = 30) {
    q = q.trim();
    const source = `<a href="${RHK_SOURCE}" target="_blank" rel="noopener noreferrer">TEHIK · ${RHK_VERSION} ↗</a>`;
    const title = `<div class="rhk-title"><h2>RHK-10</h2>${source}</div>`;
    if (!rhkQuery(q)) {
      return title + '<p>Otsi ülal koodi või diagnoosi nimetuse järgi. Punkti võib ära jätta.</p>' +
        '<div class="examples">' + ['E11.9', 'astma', 'krooniline neeruhaigus'].map((s) => `<button class="chip" data-q="${s}">${s}</button>`).join('') + '</div>';
    }
    const matches = rhkMatches(q);
    if (!matches.length) return full ? title + '<p>RHK-10 vastet ei leitud. Proovi koodi algust või osa nimetusest.</p>' : '';
    const n = matches.length;
    const shown = Math.min(n, full ? limit : 3);
    const rows = matches.slice(0, shown).map(({ code, name }) =>
      `<li><b>${esc(code)}</b><span>${hl(name, state.hl)}</span><button class="btn" aria-label="Kopeeri kood ${esc(code)}" data-copy="${esc(code)}">Kopeeri</button></li>`).join('');
    const more = full ? `<button class="btn" data-act="rhk-more" data-limit="${shown + 30}">Näita veel ${Math.min(n - shown, 30)}</button>`
      : `<button class="btn" data-filter="rhk">Kõik RHK-10 vasted (${n})</button>`;
    return title + `<ul>${rows}</ul>` + (shown < n ? more : '');
  }
  function fillRhk() {
    const box = $('#rhk');
    if (!box) return;
    const full = state.filter === 'rhk';
    const q = state.q.trim();
    const show = () => {
      if (!box.isConnected) return;
      box.innerHTML = rhkPanel(q, full);
      box.hidden = !box.innerHTML;
    };
    if (rhkIndex || !rhkQuery(q)) { show(); return; }
    box.innerHTML = '<p class="small">Laadin RHK-10 loendit…</p>';
    loadRhk().then(show).catch(() => {
      if (!box.isConnected) return;
      box.innerHTML = `<p>RHK-10 loendit ei saanud laadida. <button class="btn" data-act="rhk-retry">Proovi uuesti</button> <a href="${RHK_SOURCE}" target="_blank" rel="noopener noreferrer">Ava TEHIKu loend ↗</a></p>`;
    });
  }

  function render() {
    const r = el.results;
    const q = state.q.trim();
    state.hl = q ? hlRegex(norm(q).split(' ')) : null;
    updateClear();
    if (state.focus != null) {
      const it = state.data.items[state.focus];
      state.open.add(it._id);
      r.innerHTML = `<div class="summary"><span>${esc(srcName(it.src) || '')}</span><button class="btn" data-act="home">← ${esc(tabName(state.tab))}</button></div><div class="list">${row(it)}</div>`;
      return;
    }
    const rhkBox = '<section class="section rhk" id="rhk" aria-live="polite"></section>';
    if (state.filter === 'rhk') {
      r.innerHTML = '<div class="summary"><button class="btn" data-act="all">← Kõik kategooriad</button></div>' + rhkBox + pinHtml();
      fillRhk();
      return;
    }
    const showRhk = !state.fund && state.filter === 'all' && (/^[a-z]\d\d/i.test(q) || /[a-z]{3}/.test(norm(q)));
    if (!q && !state.fund && state.filter === 'all') {
      // Otsingut ega kategooriat enam pole: tagasi avatud kirje juurde, kui see on alles.
      if (state.pin != null) { clearSearch(); return; }
      renderHome(); return;
    }
    let list;
    let hidden = 0;
    let matches;
    if (q) {
      const res = search(q);
      hidden = res.hidden;
      matches = res;
      list = res.list.map((x) => ({ it: x.e.it, via: x.via, missing: x.missing }));
    } else {
      const all = state.idx.filter(passFilter);
      list = all.filter(passPa).map((e) => ({ it: e.it }));
      hidden = all.length - list.length;
      if (state.fund || state.filter === 's') {
        const gk = (it) => it.pt || (it.tp && it.tp.hk) || '';
        list.sort((a, b) => gk(a.it).localeCompare(gk(b.it), 'et') || a.it.n.localeCompare(b.it.n, 'et'));
      }
      if (state.filter === 'q') list.sort((a, b) => KS_ORDER.indexOf(a.it.cat) - KS_ORDER.indexOf(b.it.cat));
      if (state.filter === 'u') list.sort(uOrder);
      // Sorteerida tuleb enne lõikamist, muidu „Näita veel“ segab uued kirjed varem näidatute vahele.
      if (state.filter === 'm') list.sort((a, b) => a.it.n.localeCompare(b.it.n, 'et'));
      if (isGrouped(false)) {
        // Sama rühma kirjed kokku esmakordse esinemise järjekorras, et rühma pealkiri ei korduks.
        const first = new Map();
        list.forEach((x, i) => { const g = groupKey(x.it); if (!first.has(g)) first.set(g, i); });
        list.sort((a, b) => first.get(groupKey(a.it)) - first.get(groupKey(b.it)));
      }
    }
    if (state.pin != null) list = list.filter((x) => x.it._id !== state.pin);
    const total = list.length;
    const shown = list.slice(0, cutAt(state.limit, total));
    let html = '';
    const fundItem = state.fund ? state.data.items.find((x) => x.t === 'f' && x.k === state.fund) : null;
    if (fundItem) {
      html += `<div class="row ${fundItem.k}"><div class="detail" style="border-top:0"><div class="text"><p><strong>${esc(fundItem.n)}</strong> · metoodika ${esc(fundItem.par)}</p><p>${fundHelp(fundItem.k, true)}</p>${((r) => (r ? `<p>* ${esc(r)}</p>` : ''))(state.data.meta.starRules ? (state.data.meta.starRules[fundItem.k] || {}).s : fundItem.k === 'f37' && state.data.meta.starRule)}</div><div class="actions"><a href="${esc(fundItem.url)}" target="_blank" rel="noopener">Säte Riigi Teatajas ↗</a>${(() => { const ft = state.data.items.find((x) => x.t === 'k' && x.id === 'tk-fondid'); return ft ? `<a href="${esc(ft.u)}" target="_blank" rel="noopener">Fondide täitmised ↗</a>` : ''; })()}</div></div></div>`;
    }
    const yCard = q && !state.fund && (state.filter === 'all' || state.filter === 'v') ? birthYearCard(norm(q).split(' ')) : '';
    html += yCard;
    if (showRhk) html += rhkBox;
    if (matches?.outside) {
      const x = matches.outside;
      html += `<div class="hidden-note">Täpne vaste väljaspool filtrit <button class="btn" data-focus="${x._id}">${esc(x.c)} · ${esc(x.n)}</button></div>`;
    }
    if (matches?.suggestions.length && !yCard) html += '<div class="hidden-note">Kas mõtlesid' +
      matches.suggestions.map((v) => `<button class="btn" data-q="${esc(v)}">${esc(v)}</button>`).join('') + '?</div>';
    if (matches?.partial) html += '<div class="hidden-note">Kõiki otsisõnu koos ei leitud. Näitan osalisi vasteid.</div>';
    html += `<div class="summary"><span>${total ? `${total} ${total === 1 ? 'vaste' : 'vastet'}` : ''}${total > shown.length ? `, näitan ${shown.length}` : ''}</span>${q || state.fund || state.filter !== 'all' ? '<button class="btn" data-act="clear">Tühjenda</button>' : ''}</div>`;

    if (hidden && state.pa) html += `<div class="hidden-note">${hidden} ${hidden === 1 ? 'vaste' : 'vastet'} väljaspool perearstiabi on peidetud.<button class="btn" data-act="pa-off">Näita kõiki</button></div>`;
    const code = q.toUpperCase();
    const planned = !state.byCode[code] && !state.fund && ['all', 's'].includes(state.filter) && state.serviceChanges.get(code);
    if (planned) {
      const name = planned.find((x) => x.name)?.name;
      html += `<section class="section"><h2>${esc(code)} · ${esc(name || 'Teenus')}</h2><p class="small">Kehtiva teenuse kirje andmefailis puudub.</p>${serviceNotice(code)}</section>`;
    }
    if (!total && (planned || yCard || matches?.outside)) {
      // Sünniaasta või täpne kood on vastus.
    } else if (!total) {
      html += showRhk ? '<p class="empty">Muudes kategooriates vasteid ei leitud.</p>'
        : '<p class="empty">Midagi ei leitud. Proovi lühemat sõna või koodi algust.</p>';
      if (q && (state.fund || state.filter !== 'all')) html += '<button class="btn solid" data-act="all">Otsi kõigist kategooriatest</button>';
    } else {
      html += '<div class="list">';
      const grouped = isGrouped(!!q);
      let lastG = null;
      for (const x of shown) {
        if (grouped) {
          const g = groupKey(x.it);
          if (g !== lastG) { html += `<div class="group-h">${esc(g)}</div>`; lastG = g; }
        }
        if (x.missing) html += `<div class="hidden-note">Puuduv otsisõna „${esc(x.missing)}“</div>`;
        html += row(x.it, x.via, { terms: x.missing ? null : matches?.terms });
      }
      html += '</div>';
      if (total > shown.length) html += `<button class="btn more" data-act="more">Näita veel ${cutAt(state.limit + 60, total) - shown.length}</button>`;
    }
    if (q) html += notFoundHtml(!total && !planned && !yCard && !matches?.outside && !showRhk);
    html += pinHtml();
    r.innerHTML = html;
    if (showRhk) fillRhk();
  }

  // opt.pin: kirje on tulemuste all „Avatud“ plokis; avamise olek on state.pinOpen.
  function row(it, via, opt = {}) {
    const open = opt.pin ? state.pinOpen : state.open.has(it._id);
    const re = state.hl;
    if (it.t === 'k') {
      return `<article class="row link"><a class="head" href="${esc(it.u)}" target="_blank" rel="noopener"><span class="name">${hl(it.n, re)} ↗</span><span></span><span class="meta">${esc(it.d || '')}</span></a></article>`;
    }
    if (it.t === 'f') {
      return `<article class="row ${it.k}"><button class="head" data-fund="${it.k}"><span class="name">${esc(it.n)}</span><span class="price">${it.cnt} <small>teenust</small></span><span class="meta"><span class="badge ${it.k}">${esc(FUND_SHORT[it.k] || it.k)}</span>metoodika ${esc(it.par)} · ava loetelu</span></button></article>`;
    }
    let head = '';
    if (it.t === 'm') {
      const pct = (it.pct || []).map((x) => x + '%').join(' / ');
      head = `<span class="name">${hl(it.n, re)}</span><span class="price"><small>${esc(pct)}</small></span>
        <span class="meta">${it.c ? `<span class="code" data-copy="${esc(it.c)}" title="Kopeeri rühma kood">${esc(it.c)}</span>` : ''}<span class="badge msb">meditsiiniseade</span><span>${esc(it.par || '')} · ${(it.pr || []).length} toodet</span>${via ? '<span class="via">· vaste tingimustes või toodetes</span>' : ''}</span>`;
    } else if (it.t === 'b') {
      const fund = (it.f || []).map((f) => `<span class="badge ${f}">${esc(FUND_SHORT[f] || f)}</span>`).join('') || phBadge(it) || '<span class="badge no">ei ole perearsti fondis</span>';
      const ks = (it.ks || []).map((k) => state.qByKey[k]).filter(Boolean).map((qq) => `<span class="badge ks" data-focus="${qq._id}">${esc(ksPrefix(qq))}: ${esc(qq.sn)}</span>`).join('');
      const codes = (it.c || []).map(([c, x]) => `<span class="code" data-copy="${esc(c)}" title="Kopeeri TK kood">${esc(c)}${x > 1 ? ' ×' + x : ''}</span>`).join('');
      head = `<span class="name">${hl(it.n, re)}</span><span class="price">${it.p != null ? fmtEur(it.p) : ''}</span>
        <span class="meta">${it.ab ? `<span>${hl(it.ab, re)}</span>` : ''}${codes || '<span class="badge no">TK koodi pole</span>'}${(it.miss || []).length ? '<span class="badge warn">koodi kehtivas loetelus ei ole</span>' : codes ? fund : ''}${ks}<span>SYNLAB</span>${via ? '<span class="via">· vaste</span>' : ''}</span>`;
    } else if (it.t === 'q') {
      head = `<span class="name">${hl(it.n, re)}</span><span class="price">${esc(ksValue(it))}</span>
        <span class="meta"><span class="badge ks">${esc(KS_CAT[it.cat] || '')}</span><span>metoodika ${esc(it.par)}</span>${via ? '<span class="via">· vaste sisus</span>' : ''}</span>`;
    } else if (it.t === 's') {
      const fund = (it.f || []).map((f) => `<span class="badge ${f}">${esc(FUND_SHORT[f] || f)}</span>`).join('') || phBadge(it);
      const zl = zeroLabel(it);
      const price = zl ? `<small>${esc(zl)}</small>` : it.p != null ? fmtEur(it.p) : '';
      const ks = (it.ks || []).map((k) => state.qByKey[k]).filter(Boolean).map((qq) => `<span class="badge ks" data-focus="${qq._id}" title="Ava kvaliteedisüsteemi jaotis">${esc(ksPrefix(qq))}: ${esc(qq.sn)}</span>`).join('');
      head = `<span class="name">${hl(it.n, re)}</span><span class="price">${price}</span>
        <span class="meta"><span class="code" data-copy="${esc(it.c)}" title="Kopeeri kood">${esc(it.c)}</span>${fund}${ks}${starsOf(it).map((r) => `<span class="badge ${(it.st || ['f37'])[0]}">${esc(starShort(r))}</span>`).join('')}<span>${esc(it.par ? it.par + ' ' + (it.pt || '') : srcName(it.src))}</span>${via ? '<span class="via">· vaste tingimustes</span>' : ''}</span>`;
    } else if (it.t === 'a') {
      const v = it.v;
      const price = v['10'] ? `${esc(v['10'])} €` : v['9'] ? `${esc(v['9'])} € <small>/kuu</small>` : '';
      const pe = /perearst/i.test(v['16'] || '') ? '<span class="badge abiv">perearst võib tuvastada</span>' : '';
      head = `<span class="name">${hl(it.n, re)}</span><span class="price">${price}</span>
        <span class="meta"><span class="code" data-copy="${esc(it.c)}" title="Kopeeri kood">${esc(it.c)}</span>${v['8'] ? `<span class="badge plain">${esc(v['8'])}</span>` : ''}${pe}${it.grp ? '<span class="badge plain">rühm</span>' : ''}<span>${esc((it.g || []).slice(-1)[0] || '')}</span>${via ? '<span class="via">· vaste kirjelduses</span>' : ''}</span>`;
    } else if (it.t === 'l') {
      head = `<span class="name">${esc(it.par)} ${hl(it.n, re)}</span><span></span><span class="meta"><span>${esc(srcName(it.src))}</span>${via ? '<span class="via">· vaste tekstis</span>' : ''}</span>`;
    } else if (it.t === 'j') {
      const changed = (it.r || []).some((r) => r.muutus);
      head = `<span class="name">${hl(it.n, re)}</span><span></span>
        <span class="meta"><span class="badge teema">${esc(it.g || 'teema')}</span>${it.al && it.al > todayIso() ? `<span class="badge warn">jõustub ${fmtDate(it.al)}</span>` : ''}<span>${(it.r || []).length} punkti</span>${(it.e || []).length ? `<span class="badge warn">${it.e.length} erinevus${it.e.length > 1 ? 't' : ''} allikates</span>` : ''}${changed ? '<span class="badge warn">allikas muutunud</span>' : ''}${via ? '<span class="via">· vaste sisus</span>' : ''}</span>`;
    } else if (it.t === 'u') {
      head = `<span class="name">${hl(it.n, re)}</span><span class="price"><small>${it.tul && !dueChange(it) ? 'jõustub ' : ''}${fmtDate(it.alates)}</small></span>
        <span class="meta">${dueChange(it) ? '<span class="badge warn">kontrolli algallikat</span>' : it.tul ? '<span class="badge warn">tulekul</span>' : '<span class="badge muutus">jõustunud</span>'}<span>${esc(uSummary(it))}</span>${via ? '<span class="via">· vaste sisus</span>' : ''}</span>`;
    } else if (it.t === 'g') {
      const nl = (it.lisad || []).length;
      head = `<span class="name">${hl(it.n, re)}</span><span class="price"><small>${esc(it.kood || (it.versioon ? 'v' + it.versioon.split(' ')[0] : ''))}</small></span>
        <span class="meta"><span class="badge rj">${esc(it.liik || 'ravijuhend')}</span>${it.ext ? `<span>${esc(it.ext)}</span>` : ''}${it.kinnitatud ? `<span>kinnitatud ${fmtDate(it.kinnitatud)}</span>` : ''}${nl ? `<span>${nl} lisa</span>` : ''}${(it.pv || []).some((p) => !p.peida) ? '<span class="badge rjpv">lisa pildina</span>' : ''}${it.mk ? `<span class="badge rjpv">${esc(it.mk.lyh || 'tabel')}</span>` : ''}${via ? '<span class="via">· vaste lisades</span>' : ''}</span>`;
    } else if (it.t === 'v') {
      const yrs = it.sy ? `${it.aasta}: ${it.sy.length} sünniaastat` : (it.lyh || '');
      head = `<span class="name">${hl(it.n, re)}</span><span class="price"><small>${esc(ageRange(it))}</small></span>
        <span class="meta"><span class="badge soel">sõeluuring</span>${it.sy ? `<span>${esc(it.kes || '')}</span>` : ''}${intText(it) ? `<span>${esc(intText(it))}</span>` : ''}<span>${esc(yrs)}</span>${via ? '<span class="via">· vaste sisus</span>' : ''}</span>`;
    }
    if (!open && it.t === 's') head += serviceNotice(it.c, true);
    if (!open && !opt.pin) head += topicExcerpt(it, opt.terms);
    const toggle = opt.pin ? 'data-act="pin-toggle"' : `data-open="${it._id}"`;
    const star = starButton(it);
    return `<article class="row ${it._cls}${star ? ' has-star' : ''}"><button class="head" ${toggle} aria-expanded="${open}">${head}</button>${star}${open ? `<div class="detail">${detail(it)}</div>` : ''}</article>`;
  }

  // ------------------------------------------------------------ mis muutus
  // Sama redaktsiooni välja- ja lisamisread kirjeldavad üht fondi vahetust.
  function fundChanges(it) {
    const rows = new Map();
    for (const [key, sign, code, name] of it.fond || []) {
      if (!rows.has(code)) rows.set(code, { code, name, from: [], to: [] });
      const row = rows.get(code);
      const group = sign === '+' ? row.to : row.from;
      const label = FUND_ROLE[key]?.[1] || key;
      if (!group.includes(label)) group.push(label);
    }
    return [...rows.values()];
  }

  function fundText(row) {
    const a = row.from.join(', '), b = row.to.join(', ');
    if (a && b) return a + ' → ' + b;
    return a ? 'Fondist välja · ' + a : 'Fondi lisamine · ' + b;
  }

  // Tulevikuandmed ei osale kehtiva hinna ega fondi määramisel.
  function indexServiceChanges(items) {
    const index = new Map();
    for (const it of items.filter((x) => x.t === 'u' && x.tul).sort((a, b) => a.alates.localeCompare(b.alates))) {
      const add = (code, text, name) => {
        if (!index.has(code)) index.set(code, []);
        const list = index.get(code);
        if (!list.length || list[list.length - 1].it !== it) list.push({ it, lines: [], name });
        list[list.length - 1].lines.push(text);
      };
      for (const row of fundChanges(it)) add(row.code, fundText(row), row.name);
      const k = it.kood || {};
      for (const [c, a, b] of k.hind || []) add(c, 'Piirhind ' + (fmtEur(a) || '–') + ' → ' + (fmtEur(b) || '–'));
      for (const [c, a, b] of k.nimi || []) add(c, 'Nimetus „' + a + '“ → „' + b + '“');
      for (const [c, n, p] of k.uus || []) add(c, 'Uus kood' + (p == null ? '' : ' · ' + fmtEur(p)), n);
      for (const [c, n] of k.kadunud || []) add(c, 'Kood jääb loetelust välja', n);
    }
    return index;
  }

  function serviceNotice(code, short = false) {
    const entries = state.serviceChanges.get(code);
    if (!entries) return '';
    return entries.slice(0, short ? 1 : entries.length).map(({ it, lines }) => {
      const date = fmtDate(it.alates);
      const title = (dueChange(it) ? date + ' · kontrolli algallikat' : 'Alates ' + date)
        + (it.tagasi ? `, tagasiulatuvalt alates ${fmtDate(it.tagasi)}` : '');
      if (short) return `<span class="change-line">${title} · ${esc(lines[0])}</span>`;
      return `<div class="note change-note"><b>${title}</b><div>${lines.map(esc).join('<br>')}</div>
        <a href="${esc(it.u)}" target="_blank" rel="noopener">${esc(it.lyh || it.n)} · Riigi Teataja ↗</a></div>`;
    }).join('');
  }

  function uCount(list) {
    const rows = list || [];
    return [rows.length, rows.filter((r) => (state.byCode[r[0]] || {}).pa).length];
  }
  function uSummary(it) {
    const p = [];
    const k = it.kood || {};
    const add = (list, one, many) => {
      const [a, pa] = uCount(list);
      if (a) p.push(`${a} ${a === 1 ? one : many}${pa && pa !== a ? ` (perearstiabis ${pa})` : ''}`);
    };
    add(k.hind, 'hinnamuutus', 'hinnamuutust');
    add(k.uus, 'uus kood', 'uut koodi');
    add(k.kadunud, 'kadunud kood', 'kadunud koodi');
    add(k.nimi, 'nimemuutus', 'nimemuutust');
    const n1 = (n, one, many) => { if (n) p.push(`${n} ${n === 1 ? one : many}`); };
    if (it.fondPct) p.push('fondi protsent muutus');
    n1(fundChanges(it).length, 'fondimuutus', 'fondimuutust');
    if (it.abiv) n1(it.abiv.uus.length + it.abiv.kadunud.length + it.abiv.muut.length, 'abivahendi muutus', 'abivahendi muutust');
    if (it.ms) n1(it.ms.uus.length + it.ms.kadunud.length + it.ms.hind.length + it.ms.pct.length + (it.ms.ryhm || []).length, 'toote muutus', 'toote muutust');
    n1((it.pars || []).length + (it.parsVeel || 0), 'säte', 'sätet');
    n1((it.lisad || []).length, 'lisa', 'lisa');
    if (it.tyhi) p.push('sisulist muutust ei leitud');
    return p.join(' · ');
  }
  // Sõnapõhine vahe: kustutatud sõnad <del>, lisatud <ins>.
  function wordDiff(a, b) {
    const A = (a || '').split(/(\s+)/).filter((x) => x !== '');
    const B = (b || '').split(/(\s+)/).filter((x) => x !== '');
    if (A.length * B.length > 6000000) return [esc(a || ''), esc(b || '')];
    const n = A.length, m = B.length;
    const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0, oa = '', ob = '';
    while (i < n && j < m) {
      if (A[i] === B[j]) { oa += esc(A[i]); ob += esc(B[j]); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) { oa += /^\s+$/.test(A[i]) ? A[i] : `<del>${esc(A[i])}</del>`; i++; }
      else { ob += /^\s+$/.test(B[j]) ? B[j] : `<ins>${esc(B[j])}</ins>`; j++; }
    }
    while (i < n) { oa += /^\s+$/.test(A[i]) ? A[i] : `<del>${esc(A[i])}</del>`; i++; }
    while (j < m) { ob += /^\s+$/.test(B[j]) ? B[j] : `<ins>${esc(B[j])}</ins>`; j++; }
    return [oa.replace(/<\/del>(\s*)<del>/g, '$1'), ob.replace(/<\/ins>(\s*)<ins>/g, '$1')];
  }
  function uTable(it, key, title, head, rows, cell, opt = {}) {
    if (!rows || !rows.length) return '';
    let list = rows;
    let hidden = 0;
    if (opt.pa && state.pa) {
      list = rows.filter((r) => (state.byCode[r[0]] || {}).pa);
      hidden = rows.length - list.length;
    }
    const all = state.uAll.has(it._id + ':' + key);
    const LIM = 40;
    const shown = all ? list : list.slice(0, LIM);
    let h = `<h4>${esc(title)} (${list.length}${hidden ? ` perearstiabis, kokku ${rows.length}` : ''})</h4>`;
    if (shown.length) {
      h += `<div class="tbl"><table><tr>${head.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>${shown.map(cell).join('')}</table></div>`;
    } else {
      h += '<p class="small">Perearstiabi koode selles loetelus ei ole.</p>';
    }
    const btns = [];
    if (list.length > shown.length) btns.push(`<button class="btn" data-uall="${it._id}:${key}">Näita kõiki ${list.length}</button>`);
    if (hidden) btns.push('<button class="btn" data-act="pa-off">Näita ka väljaspool perearstiabi</button>');
    if (btns.length) h += `<div class="actions">${btns.join('')}</div>`;
    return h;
  }
  function uDetail(it) {
    const re = state.hl;
    const reT = hlTest(re);
    const codeBtn = (c) => `<button class="code" data-q="${esc(c)}" title="Ava kood">${esc(c)}</button>`;
    const nameOf = (c, fb) => esc((state.byCode[c] || {}).n || fb || '');
    let h = `<p class="small">${esc(it.n)}: <a href="${esc(it.eu)}" target="_blank" rel="noopener">eelmine redaktsioon (${fmtDate(it.ealates)})</a> → <a href="${esc(it.u)}" target="_blank" rel="noopener">${it.tul && !dueChange(it) ? 'uus redaktsioon, jõustub' : 'redaktsioon'} ${fmtDate(it.alates)}</a>.</p>`;
    if (it.tagasi) h += `<p class="note">Määrust rakendatakse tagasiulatuvalt: uued koodid, hinnad ja tingimused kehtivad ka ${fmtDate(it.tagasi)} alates osutatud teenustele.${it.alates > todayIso() ? ` Teatmik näitab enne ${fmtDate(it.alates)} koodi juures veel eelmist hinda ja selle all muutust.` : ''}</p>`;
    if (it.ymber) h += '<p class="small">Loetelu ülesehitus muutus: rakendustingimused on nüüd tabelis koodi juures, mitte eraldi lõigetes. Seepärast ei ole sätete varasemat ja uut sõnastust siin kõrvuti näidatud.</p>';
    if (it.tyhi) h += '<p class="small">Redaktsioonide võrdlusel sisulist muutust ei leitud (nt ainult vormistus või viited).</p>';
    const k = it.kood || {};
    const pct = (a, b) => (a ? (b - a) / a * 100 : null);
    const hind = (k.hind || []).slice().sort((x, y) => Math.abs(pct(y[1], y[2]) || 0) - Math.abs(pct(x[1], x[2]) || 0));
    h += uTable(it, 'hind', 'Hinnamuutused', ['Kood', 'Teenus', 'Piirhind', 'Muutus'], hind, ([c, a, b]) => {
      const p = pct(a, b);
      return `<tr><td>${codeBtn(c)}</td><td>${nameOf(c)}</td><td class="num">${a != null ? fmtEur(a) : '–'} → ${b != null ? fmtEur(b) : '–'}</td><td class="num">${p == null ? '' : (p > 0 ? '+' : '') + p.toLocaleString('et-EE', { maximumFractionDigits: 1 }) + '%'}</td></tr>`;
    }, { pa: true });
    h += uTable(it, 'uus', 'Uued koodid', ['Kood', 'Teenus', 'Piirhind'], k.uus, ([c, n, p]) => `<tr><td>${codeBtn(c)}</td><td>${esc(n)}</td><td class="num">${p != null ? fmtEur(p) : ''}</td></tr>`, { pa: true });
    h += uTable(it, 'kadunud', 'Loetelust välja jäänud koodid', ['Kood', 'Teenus', 'Viimane piirhind'], k.kadunud, ([c, n, p]) => `<tr><td><span class="code">${esc(c)}</span></td><td>${esc(n)}</td><td class="num">${p != null ? fmtEur(p) : ''}</td></tr>`);
    h += uTable(it, 'nimi', 'Nimetuse muutused', ['Kood', 'Varem', 'Nüüd'], k.nimi, ([c, a, b]) => { const [da, db] = wordDiff(a, b); return `<tr><td>${codeBtn(c)}</td><td class="ud-old">${da}</td><td class="ud-new">${db}</td></tr>`; }, { pa: true });
    if (it.fondPct) {
      h += `<p class="note">${Object.entries(it.fondPct).map(([f, [a, b]]) => `${esc((FUND_ROLE[f] || [f, f])[1])}: kuni ${a ?? '–'}% → kuni ${b ?? '–'}% nimistu pearahadeks arvestatud summast`).join('<br>')}</p>`;
    }
    h += uTable(it, 'fond', 'Fondide koodid', ['Kood', 'Teenus', 'Rahastuse muutus'], fundChanges(it),
      (r) => `<tr><td>${codeBtn(r.code)}</td><td>${esc(r.name)}</td><td>${esc(fundText(r))}</td></tr>`);
    if (it.abiv) {
      const fl = (f) => f.map((x) => AB_LABEL[x] || x).join(', ');
      h += uTable(it, 'ab-muut', 'Muudetud abivahendid', ['Kood', 'Abivahend', 'Muutunud'], it.abiv.muut, ([c, n, f]) => `<tr><td><button class="code" data-q="${esc(c)}">${esc(c)}</button></td><td>${esc(n)}</td><td>${esc(fl(f))}</td></tr>`);
      h += uTable(it, 'ab-uus', 'Uued abivahendid', ['Kood', 'Abivahend'], it.abiv.uus, ([c, n]) => `<tr><td><button class="code" data-q="${esc(c)}">${esc(c)}</button></td><td>${esc(n)}</td></tr>`);
      h += uTable(it, 'ab-kadunud', 'Loetelust välja jäänud abivahendid', ['Kood', 'Abivahend'], it.abiv.kadunud, ([c, n]) => `<tr><td><span class="code">${esc(c)}</span></td><td>${esc(n)}</td></tr>`);
    }
    if (it.ms) {
      h += uTable(it, 'ms-hind', 'Meditsiiniseadmete hinnamuutused', ['Kood', 'Toode', 'TK piirhind'], it.ms.hind, ([c, n, a, b]) => `<tr><td><span class="code">${esc(c)}</span></td><td>${esc(n)}</td><td class="num">${a != null ? fmtEur(a) : '–'} → ${b != null ? fmtEur(b) : '–'}</td></tr>`);
      h += uTable(it, 'ms-pct', 'Hüvitise määra muutused', ['Kood', 'Toode', 'Määr'], it.ms.pct, ([c, n, a, b]) => `<tr><td><span class="code">${esc(c)}</span></td><td>${esc(n)}</td><td class="num">${a ?? '–'}% → ${b ?? '–'}%</td></tr>`);
      // Ainult see, mis muutus: „vana → uus“, „lisandus …“ või „välja …“; alles jäänud rühm nimetatakse järel.
      const groups = (gs) => gs.map(([g, p]) => esc(g) + (p == null ? '' : ` (${p}%)`)).join(', ');
      const groupMove = (a, b) => {
        const gone = a.filter(([g]) => !b.some(([x]) => x === g)), added = b.filter(([g]) => !a.some(([x]) => x === g));
        const kept = b.filter(([g]) => a.some(([x]) => x === g));
        const what = gone.length && added.length ? `${groups(gone)} → ${groups(added)}` : added.length ? `lisandus: ${groups(added)}` : `välja: ${groups(gone)}`;
        return what + (kept.length ? `<br><span class="small">alles: ${groups(kept)}</span>` : '');
      };
      h += uTable(it, 'ms-ryhm', 'Rühma muutused', ['Kood', 'Toode', 'Rühm'], it.ms.ryhm, ([c, n, a, b]) => `<tr><td><span class="code">${esc(c)}</span></td><td>${esc(n)}</td><td>${groupMove(a, b)}</td></tr>`);
      h += uTable(it, 'ms-uus', 'Uued tooted', ['Kood', 'Toode', 'Rühm'], it.ms.uus, ([c, n, g]) => `<tr><td><span class="code">${esc(c)}</span></td><td>${esc(n)}</td><td>${esc(g)}</td></tr>`);
      h += uTable(it, 'ms-kadunud', 'Loetelust välja jäänud tooted', ['Kood', 'Toode', 'Rühm'], it.ms.kadunud, ([c, n, g]) => `<tr><td><span class="code">${esc(c)}</span></td><td>${esc(n)}</td><td>${esc(g)}</td></tr>`);
    }
    if ((it.pars || []).length) {
      const openAll = it.pars.length <= 5;
      h += `<h4>Muutunud sätted (${it.pars.length + (it.parsVeel || 0)})</h4>` + it.pars.map((p) => {
        const los = p.lo.map(([nr, a, b]) => {
          const [da, db] = wordDiff(a, b);
          // Punktid „1) … 2) …“ eraldi reale, muidu on pikk uus säte üks tekstiplokk.
          const lines = (t) => t.replace(/([;:.…](?:<\/(?:ins|del)>)?) (?=(?:<(?:ins|del)>)?\d+[⁰¹²³⁴⁵⁶⁷⁸⁹]*\) )/g, '$1<br>');
          return `<div class="ud">${nr ? `<div class="ud-h">${esc(nr)}</div>` : ''}${a ? `<div class="ud-old"><span>Varem</span>${lines(da)}</div>` : ''}<div class="ud-new"><span>Nüüd</span>${b ? lines(db) : '<i>kehtetu</i>'}</div></div>`;
        }).join('');
        return `<details class="udiff"${openAll || (reT && reT.test(p.n)) ? ' open' : ''}><summary><b>${esc(p.par)}</b> ${hl(p.n, re)}${p.uus ? ' <span class="badge muutus">uus</span>' : ''}${p.kehtetu ? ' <span class="badge warn">kehtetu</span>' : ''}</summary>${los}${p.veel ? `<p class="small">… ja veel ${p.veel} lõiget</p>` : ''}<p class="small"><a href="${esc(p.u)}" target="_blank" rel="noopener">Ava säte Riigi Teatajas ↗</a></p></details>`;
      }).join('') + (it.parsVeel ? `<p class="small">… ja veel ${it.parsVeel} paragrahvi (vaata Riigi Teatajast).</p>` : '');
    }
    if ((it.lisad || []).length) {
      h += '<h4>Lisad</h4><div class="actions">' + it.lisad.map(([n, st, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}: ${esc(st)} ↗</a>`).join('') + '</div>';
    }
    h += '<p class="small">Võrdlus tehakse automaatselt kahe Riigi Teatajas avaldatud redaktsiooni tekstist. Pikast sättest on muutumata osa välja jäetud (märk „…“). Õiguslikult kehtib alati Riigi Teataja tekst.</p>';
    return h;
  }
  function kuluHtml(it, rows) {
    const d = state.data;
    const res = (d.kulu && d.kulu.res) || {};
    const km = d.meta.kulu || {};
    let tot = 0, docMin = 0;
    const groups = {};
    const docs = new Map();
    // Alates 01.01.2027 on lisas ka rea maksumus (t); kogus ja hind on ümardatud, seega on t täpsem kui korrutis.
    for (const [rc, m, p, t] of rows) {
      const sum = t == null ? m * p : t;
      tot += sum;
      const g = kuluGroup(rc);
      (groups[g] = groups[g] || []).push([rc, m, p, sum]);
      if (isDoctor(rc, (res[rc] || [])[0])) { docMin += m; docs.set(rc, (docs.get(rc) || 0) + m); }
    }
    let h = `<div class="rules kulu"><h4>Mis on hinnas (standardkulu)</h4><p class="kulu-sum">${docMin ? `Arsti aeg hinnas: <b>${fmtMin(docMin)} min</b> (${[...docs].map(([rc, m]) => esc(`${(res[rc] || [rc])[0]} ${fmtMin(m)} min`)).join(', ')})` : 'Arsti aega selle teenuse standardkulus ei ole.'}</p>`;
    h += '<div class="tbl"><table><tr><td>Ressurss</td><td>Kogus × ühiku hind</td><td>Kokku</td></tr>';
    for (const [g, label] of KULU_GROUPS) {
      const gr = groups[g];
      if (!gr) continue;
      const gs = gr.reduce((a, r) => a + r[3], 0);
      h += `<tr class="grp"><td colspan="2">${label}</td><td class="num">${fmtEur(gs)}</td></tr>`;
      for (const [rc, m, p, sum] of gr.sort((a, b) => b[3] - a[3])) {
        const [nm, unit] = res[rc] || [rc, ''];
        const u = g === 'per' ? 'min' : (unit && !/^(Kirjeldamata|Määratlemata)$/i.test(unit) ? unit.toLowerCase() : '');
        h += `<tr><td>${esc(nm)}${isDoctor(rc, nm) ? ' <span class="badge ks">arst</span>' : ''}</td><td class="num kq">${fmtMin(m)}${u ? ' <small>' + esc(u) + '</small>' : ''} <span class="x">×</span> ${fmtEur(p)}</td><td class="num">${fmtEur(sum)}</td></tr>`;
      }
    }
    h += `<tr class="grp"><td colspan="2">Komponendid kokku</td><td class="num">${fmtEur(tot)}</td></tr></table></div>`;
    const pct = it.p != null && tot ? (it.p - tot) / tot * 100 : 0;
    const diff = it.p == null ? '' : Math.abs(pct) >= 3
      ? ` Kehtiv piirhind ${fmtEur(it.p)} on komponentide summast ${Math.abs(pct).toLocaleString('et-EE', { maximumFractionDigits: 1 })}% ${pct < 0 ? 'madalam' : 'kõrgem'}.`
      : ` Kehtiv piirhind on ${fmtEur(it.p)}.`;
    if (Math.abs(pct) >= 3) h = h.replace('<p class="kulu-sum">', `<p class="note">Piirhind (${fmtEur(it.p)}) on standardkulu komponentide summast (${fmtEur(tot)}) ${Math.abs(pct).toLocaleString('et-EE', { maximumFractionDigits: 1 })}% ${pct < 0 ? 'madalam' : 'kõrgem'}.</p><p class="kulu-sum">`);
    h += `<p class="small">Metoodika lisa ${esc(km.lisa)} „Teenuste standardkulu komponendid“${km.son ? ' (' + esc(km.son) + ')' : ''}: iga ressursi keskmine maht korda ühe mõõtühiku maksumus.${diff} Piirhind ei pruugi standardkuluga kokku langeda, sest piirhinna kehtestab tervishoiuteenuste loetelu.${(km.vigased || []).includes(it.c) ? ' NB: osa selle teenuse ridu ei õnnestunud PDF-ist lugeda, summa võib olla puudulik.' : ''} ${km.u ? `<a href="${esc(km.u)}" target="_blank" rel="noopener">Lisa ${esc(km.lisa)} (PDF) ↗</a>` : ''}</p></div>`;
    return h;
  }

  function pinHtml() {
    const it = state.pin != null && state.data ? state.data.items[state.pin] : null;
    if (!it) return '';
    return `<section class="pin" aria-label="Avatud kirje"><div class="pin-bar"><span class="pin-lbl">Avatud</span><span class="pin-btns">`
      + `<button class="pin-btn" data-act="pin-toggle" aria-expanded="${state.pinOpen}">${state.pinOpen ? '▴ Peida' : '▾ Näita'}</button>`
      + `<button class="pin-btn" data-act="unpin" title="Sulge avatud kirje">Sulge <span aria-hidden="true">×</span></button>`
      + `</span></div>${row(it, false, { pin: true })}</section>`;
  }
  function rerenderPin() {
    const p = $('.pin', el.results);
    if (p) p.outerHTML = pinHtml(); else route();
  }

  // ------------------------------------------------------------ ravijuhendid
  // Käsitsi lisatud sisu (nt Medicumi majasisesed tabelid): plokid p, small, def ja tbl (lahtris s, r = rowspan,
  // c = colspan, k = riskivärv r0–r4, h = reapäis). kinni: true = plokk on alguses kokku volditud.
  const mkCells = (b) => [...(b.pais || []), ...(b.read || [])].flat();
  function mkText(mk) {
    if (!mk) return '';
    return [mk.n, ...(mk.plokid || []).map((b) => (b.t === 'tbl' ? [b.n, ...mkCells(b).map((c) => (typeof c === 'string' ? c : c.s))].join(' ') : `${b.p || ''} ${b.s || ''}`))].join(' ');
  }
  function mkCell(c, tag) {
    const o = typeof c === 'string' ? { s: c } : c;
    const attrs = (o.r ? ` rowspan="${o.r}"` : '') + (o.c ? ` colspan="${o.c}"` : '');
    const cls = [o.k ? 'rk ' + o.k : '', o.h ? 'rh' : '', String(o.s).length <= 9 && !String(o.s).includes('\n') ? 'nw' : ''].filter(Boolean).join(' ');
    return `<${tag}${attrs}${cls ? ` class="${cls}"` : ''}>${hl(o.s, state.hl).replace(/\n/g, '<br>')}</${tag}>`;
  }
  function mkHtml(mk) {
    let h = `<details class="mk"${mk.kinni ? '' : ' open'}><summary>${esc(mk.n)}</summary><div class="mkb">`;
    for (const b of mk.plokid || []) {
      if (b.t === 'p') h += `<p>${hl(b.s, state.hl)}</p>`;
      else if (b.t === 'small') h += `<p class="small">${hl(b.s, state.hl)}</p>`;
      else if (b.t === 'def') h += `<p class="mkdef"><b>${esc(b.p)}:</b> ${hl(b.s, state.hl)}</p>`;
      else if (b.t === 'tbl') {
        // filtr: otsingu korral näidatakse kõigepealt otsingule vastavad read, kogu tabel jääb kokku volditult alla
        const tbl = (rows) => `<div class="mkt"><table${b.vasak ? ' class="vl"' : ''}>`
          + (b.pais || []).map((r) => `<tr>${r.map((c) => mkCell(c, 'th')).join('')}</tr>`).join('')
          + rows.map((r) => `<tr>${r.map((c) => mkCell(c, 'td')).join('')}</tr>`).join('') + '</table></div>';
        const rows = b.read || [];
        const re = b.filtr ? hlTest(state.hl) : null;
        const hit = re ? rows.filter((r) => r.length > 1 && r.some((c) => re.test(typeof c === 'string' ? c : c.s))) : [];
        if (hit.length && hit.length < rows.length) {
          h += `<h5>${esc(b.n)}: otsingule vastavad read (${hit.length})</h5>${tbl(hit)}`
            + `<details class="mkall"><summary>Kogu tabel (${rows.filter((r) => r.length > 1).length} rida)</summary>${tbl(rows)}</details>`;
        } else if (b.filtr) {
          h += `<details class="mkall"><summary>${esc(b.n)} (${rows.filter((r) => r.length > 1).length} rida)</summary>${tbl(rows)}</details>`;
        } else h += `<h5>${esc(b.n)}</h5>${tbl(rows)}`;
      }
    }
    return h + `<p class="small mksrc">${esc(mk.allikas || '')}</p></div></details>`;
  }
  function rjDetail(it) {
    const d = state.data;
    let h = '';
    const ks = (it.ks || []).map((k) => state.qByKey[k]).filter(Boolean);
    const rel = (it.seotud || []).map((k) => state.teemaByKey[k]).filter(Boolean);
    if (ks.length || rel.length) {
      h += `<div class="seotud"><span>Vaata ka</span>${ks.map((q) => `<button class="badge ks" data-focus="${q._id}">Kvaliteedisüsteem: ${esc(q.sn)}</button>`).join('')}`
        + `${rel.map((x) => `<button class="badge teema ${tgCls(x.g)}" data-focus="${x._id}">${esc(x.sn)}</button>`).join('')}</div>`;
    }
    h += '<dl class="kv">';
    if (it.kood) h += `<div><dt>Juhendi kood</dt><dd>${esc(it.kood)}</dd></div>`;
    if (it.versioon) h += `<div><dt>Versioon</dt><dd>${esc(it.versioon)}</dd></div>`;
    if (it.kinnitatud) h += `<div><dt>Kinnitatud</dt><dd>${fmtDate(it.kinnitatud)}${it.avaldatud ? ` <span class="inh">avaldatud ${fmtDate(it.avaldatud)}</span>` : ''}</dd></div>`;
    else if (it.avaldatud) h += `<div><dt>Avaldatud</dt><dd>${fmtDate(it.avaldatud)}</dd></div>`;
    if (it.valjaandja) h += `<div><dt>Väljaandja</dt><dd>${esc(it.valjaandja)}</dd></div>`;
    if ((it.er || []).length) h += `<div><dt>${it.ext ? 'Kellele' : 'Erialad'}</dt><dd>${it.er.map(esc).join('<br>')}</dd></div>`;
    h += '</dl>';
    if (it.markus) h += `<p class="rjnote">${esc(it.markus)}</p>`;
    if (it.mk) h += mkHtml(it.mk);
    for (const pv of (it.pv || []).filter((p) => !p.peida)) {
      const lk = pv.lk ? ` · juhendi PDF lk ${pv.lk.join('–')}` : '';
      h += `<details class="rjpv" open><summary>${hl(pv.n, state.hl)}</summary><div class="pvimgs">`
        + pv.img.map(([src, w, hh], i) => `<a href="${esc(src)}" target="_blank" rel="noopener" title="Ava suurelt"><img src="${esc(src)}" width="${w}" height="${hh}" loading="lazy" alt="${esc(pv.n)}${pv.img.length > 1 ? `, osa ${i + 1}` : ''}"></a>`).join('')
        + `</div><p class="small">Pilt ${it.ext ? 'juhendi' : 'ravijuhendi'} lisast (${esc(it.ext || 'ravijuhend.ee')}${lk}). Klõps avab suurelt. <a href="${esc(pv.u)}" target="_blank" rel="noopener">Lisa allikas ↗</a></p></details>`;
    }
    const pvN = new Set((it.pv || []).filter((p) => !p.peida).map((p) => p.n));
    const mkN = it.mk && /^Lisa \d+/.test(it.mk.n || '') ? (it.mk.n.match(/^Lisa \d+/) || [])[0] : null;
    if ((it.lisad || []).length) {
      h += '<div class="rules"><h4>Lisad</h4><div class="rjl">' + it.lisad.map(([n, u]) => `<div><a href="${esc(u)}" target="_blank" rel="noopener">${hl(n, state.hl)} ↗</a>${pvN.has(n) ? ' <span class="inh">(pilt ülal)</span>' : mkN && n.startsWith(mkN + '.') ? ' <span class="inh">(tabel ülal)</span>' : ''}</div>`).join('') + '</div></div>';
    }
    h += '<div class="actions">'
      + (it.ext ? '' : `<a href="${esc(it.u)}" target="_blank" rel="noopener">Ava ravijuhend.ee-s ↗</a>`)
      + (it.pdf ? `<a href="${esc(it.pdf)}" target="_blank" rel="noopener">Kogu juhend (PDF${it.ext ? ', ' + esc(it.ext) : ''}) ↗</a>` : '')
      + (it.pj ? `<a href="${esc(it.pj)}" target="_blank" rel="noopener">Patsiendijuhend ↗</a>` : '')
      + (it.lingid || []).map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)} ↗</a>`).join('') + '</div>';
    const rm = d.meta.rj || {};
    h += it.ext
      ? `<p class="small">Juhendi PDF ${esc(it.ext)} lehelt (kontrollitud ${fmtDate(rm.date || d.meta.date)}); kehtib alati väljaandja avaldatud juhend.</p>`
      : `<p class="small">Andmed ravijuhend.ee lehelt (kontrollitud ${fmtDate(rm.date || d.meta.date)}); kehtib alati ravijuhend.ee-s avaldatud juhend.</p>`;
    return h;
  }

  // Teemakaardi rea allikate nupud: säte avaneb teatmikus, muu allikas uues aknas.
  function srcChips(a) {
    return (a || []).filter(Boolean).map((x) => (x.src && !/^lisa/.test(x.par || '')
      ? `<button class="badge srcb" data-goto="${esc(x.src)}:${esc(x.par)}" title="Ava säte">${esc(x.n)}</button>`
      : `<a class="badge srcb" href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.n)} ↗</a>`)).join(' ');
  }

  // Põhja lühikesed väljad on täitmise abiks. Kehtiva lisa täpne sõnastus
  // ja tingimuslikud nõuded tulevad ehitajast, mitte neist näidetest.
  const EK_FIELDS = {
    19: ['Uroloog', 'Urineerimiskaebused ja varasemad protseduurid', 'Probleemiga seotud uriinileiud, PSA dünaamika või ultraheli'],
    20: ['Endokrinoloog', 'Endokriinhaiguse kulg ja raviskeem', 'Diabeedi või kilpnäärmehaigusega seotud uuringute dünaamika'],
    21: ['Pulmonoloog', 'Hingamisteede sümptomid ja senine ravi', 'Kopsude piltdiagnostika ja asjakohased analüüsid'],
    22: ['Reumatoloog', 'Liigeste ja muude elundite leid', 'Põletikunäitajad ja pildiuuringud vastavalt kaebustele'],
    23: ['Kõrva-nina-kurguarst', 'Kaebuse asukoht, kestus ja läbivaatuse leid', 'Varasemad erialased uuringud ja ravitulemus'],
    27: ['Lastearst', 'Sünni-, arengu- ja pereanamnees', 'Kaalu ja pikkuse dünaamika, kasvukõver'],
    28: ['Neuroloog', 'Neuroloogiliste sümptomite kulg ja leid', 'Varasem käsitlus ja neuroloogilised uuringud'],
    29: ['Hematoloog', 'Verepildi muutused ajas', 'Hemogramm ja probleemi täpsustavad uuringud'],
    31: ['Kardioloog', 'Vererõhk, pulss, auskultatsioon, pikkus, kaal ja KMI', 'EKG salvestis, südameuuringud ja analüüsid koos kuupäevadega'],
    32: ['Gastroenteroloog', 'Seedetraktikaebused ja tervist mõjutavad harjumused', 'Asjakohased laborileiud, endoskoopia ja ultraheli vastused'],
    33: ['Ortopeed', 'Valu, liikumispiirang ja varasemad operatsioonid', 'Pildiuuringute kuupäevad, kirjeldused ja kättesaadavus'],
    34: ['Onkoloog', 'Kasvajakahtluse alus ja pereanamnees', 'Diagnoosi täpsustavad leiud ja uuringute viited'],
    35: ['Allergoloog', 'Reaktsiooni kirjeldus ja võimalik vallandaja', 'Pereanamnees, vaktsineerimine ja varasemad uuringud'],
    36: ['Nefroloog', 'Neerufunktsiooni muutus ajas', 'Kreatiniin, eGFR ja uriinileiud kuupäevadega'],
    37: ['Psühhiaat', 'Psüühiline seisund, sümptomid ja toimetulek', 'Varasem psühhiaatriline abi ning ravivastus'],
    38: ['Sisearst', 'Haiguskulu ja kaasuvate haiguste seosed', 'Ravimite annused ja teadaolevad allergiad'],
    40: ['Günekoloog', 'Varasemad seotud ravijuhud ja epikriisid', 'Günekoloogiliste uuringute vastused'],
    42: ['Dermatoveneroloog', 'Nahalööbe algus, paiknemine, ulatus ja välimus', 'Ülevaate- ja lähifotode kuupäev ning viide pildipangale'],
    43: ['Taastusarst', 'Funktsioonihäire ja seni saavutatud tulemus', 'Taastusravi eesmärk ja oodatav muutus'],
    44: ['Valuravi', 'Valu põhjus, kestus ja mõju igapäevaelule', 'Proovitud ravi, lõpetamise põhjused ja kõrvaltoimed'],
    45: ['Veresoontekirurg', 'Veresoontega seotud kaebused ja lokaalne leid', 'Varasemad veresoonte uuringud ja sekkumised'],
    47: ['Lastepsühhiaat', 'Areng, pereanamnees, sümptomid ja toimetulek', 'Varasem abi, kaasatud spetsialistid ja nõusolek'],
    50: ['Androloog', 'Probleemi senine käsitlus', 'Asjakohased androloogilised uuringud ning analüüside dünaamika'],
    52: ['Infektsionist', 'Haiguskulg ja elundkondade leid', 'Vaktsineerimisandmed ning nakkusuuringute vastused'],
    53: ['Üldkirurg', 'Kirurgiline probleem ja lokaalne leid', 'Senised uuringud ja eriarstide hinnangud'],
    54: ['Meditsiinigeneetik', 'Tunnused ja nende areng', 'Perekondlik esinemine ja varasemad geneetilised uuringud'],
    55: ['Lastekirurg', 'Lapse kaebuste kestus ja objektiivne leid', 'Varasemad uuringud ning rakendatud ravi'],
    56: ['Neurokirurg', 'Neuroloogiline leid, funktsioon ja uuringute viited', 'Varasemad eriarstide otsused ning valmisolek kirurgiliseks raviks'],
    57: ['Suu-', 'Suu-, näo- või lõualuupiirkonna leid', 'Seotud uuringud ja senine ravi'],
    58: ['Oftalmoloog', 'Lapse nägemiskaebus ja silmade leid', 'Varasemad silmauuringud ning ravi tulemus'],
    59: ['Plastika-', 'Funktsioonihäire, muutused ja lokaalne leid', 'Senine raviplaan ja koostöövalmidus'],
    60: ['Ortodond', 'Hambumus, suu tervis ja koostöövalmidus', 'Panoraamülesvõtte, fotode ning nõusoleku andmed'],
    61: ['Erialadevaheline', 'Senine erialane käsitlus ja ravietapp', 'Teise eriala arvamust vajav otsus'],
    63: ['Silmaarst', 'Nägemiskaebused ja kummagi silma leid', 'Varasemad mõõtmised, uuringud ja silmaravi'],
    65: ['Töötervishoiu', 'Töökoht, ülesanded ning ohutegurid', 'Kaebuste ajaline seos tööga ja töövälised mõjutajad'],
    66: ['Pea- ja kaela', 'Pea- ja kaelapiirkonna leiu muutus ajas', 'Hingamine ja immuunsust mõjutavad tegurid'],
    67: ['Radioloog', 'Radioloogile suunatud kliiniline küsimus ja varasemad pildid', 'Uuringu ohutust mõjutavad asjaolud ja kontrastaineallergiad'],
    68: ['Endoprotees', 'Liiges, valu, liikumisvõime ja varasem ravi', 'Pildiuuringute viited ja operatsioonieelne hindamine'],
    69: ['Õendusabi', 'Õendusabi vajadus ja praegune seisund', 'Varasemad õendustegevused ja vajaduse korral fotod'],
  };

  function ekTable(it) {
    return it?.k === 'ekons' && it.tab?.find((tb) => tb.read?.some((r) => Array.isArray(r[2]) && /^Lisa \d+$/.test(r[2][0])));
  }

  function ekChoice(rows) {
    // „kardioloog e-konsultatsioon“ avab kohe vastava eriala. Mitme vastega ei oletata.
    const words = norm(state.q).split(' ').filter((w) => w.length >= 5 && !/^(?:konsult|ekons|saate|suuna|kontroll)/.test(w));
    const matches = rows.filter(([name]) => words.some((word) => variants(word).some((v) =>
      norm(name.split(' e-konsultatsioon')[0]).split(' ').some((part) => part.startsWith(v)))));
    return matches.length === 1 ? rows.indexOf(matches[0]) : -1;
  }

  function ekPanel(tb) {
    const chosen = ekChoice(tb.read);
    return `<section class="ek-panel">
      <label><strong>E-konsultatsiooni kontrollnimekiri</strong>
        <select class="ek-select" aria-label="Vali e-konsultatsiooni eriala">
          <option value="">Vali eriala…</option>
          ${tb.read.map(([name], i) => `<option value="${i}"${chosen === i ? ' selected' : ''}>${esc(name.replace(' e-konsultatsioon', ''))}</option>`).join('')}
        </select>
      </label>
      <div class="ek-body">${ekBody(tb, chosen)}</div>
    </section>`;
  }

  // Hoia nummerdatud alamtingimused loetavana ka kitsal ekraanil.
  function ekText(text) {
    return esc(text).replace(/ (?!$)(?=• |(?:\d+\.){1,3}\d+\.\s|\d+\)\s)/g, '<br>');
  }

  function ekBody(tb, index) {
    const row = tb.read[index];
    if (!row) return '';
    const [name, sender, [label, url]] = row;
    const source = state.data.meta.sources?.metoodika;
    const stale = source && (source.kuni && source.kuni < todayIso() || source.tulevased?.some((x) => x.alates <= todayIso()));
    const extracted = tb.checklists?.[url];
    const parts = !stale && extracted?.conditions?.length && extracted?.fields?.length ? extracted : null;
    const fields = EK_FIELDS[label.replace('Lisa ', '')];
    const prompts = fields && name.startsWith(fields[0]) ? fields.slice(1) : [];
    const template = name + '\n\n' + [
      'Konsultatsiooni eesmärk ja küsimus', 'Kaebused, kestus ja anamnees', 'Objektiivne leid',
      ...prompts, 'Kaasuvad haigused ja allergiad', 'Senine ravi, toime ning ravimid koos annustega',
      'Muud asjakohased uuringud, kuupäevad ja lisad'].join(':\n') + ':';
    const tasks = ['Kontrollisin näidustust, võimalikke välistusi ja suunaja õigust.'];
    if (parts) tasks.push(...parts.fields);
    else tasks.push('Kontrollisin kehtivast lisast anamneesi ja läbivaatuse nõudeid.', ...prompts,
      'Kontrollisin nõutud uuringuid, nende tähtaegu ja lisasid algallikast.');
    const sourceDate = checkedDate();
    let h = `<p class="ek-source">Suunaja · ${esc(sender)} · <a href="${esc(url)}" target="_blank" rel="noopener">Metoodika ${esc(label.toLowerCase())} (PDF) ↗</a></p>
      <p class="small">${sourceDate ? 'Õigusaktide viimase kontrolli kuupäev ' + fmtDate(sourceDate) : 'Täieliku kontrolli kuupäev puudub'}.</p>`;
    if (parts) {
      h += `<details class="ek-conditions" open><summary>Näidustused ja suunamise tingimused</summary>
        ${parts.conditions.map((s) => `<p>${ekText(s)}</p>`).join('')}</details>
        <p class="small">Automaatne väljavõte lisast. Kontrolli PDF-ist tingimusi, tabeleid ja joonealuseid märkusi. Märgi ainult selle juhtumi puhul asjakohased punktid.</p>`;
    } else {
      h += `<p class="note">${stale ? 'Metoodika redaktsioon võib olla aegunud.' : 'Selles andmeversioonis puudub lisa täpne väljavõte.'} Allpool on abistav meelespea. Kontrolli näidustusi, välistusi ja saatekirja nõudeid kehtivast metoodikast.</p>`;
    }
    h += `<div class="ek-heading"><strong>Saatekirja kontroll</strong><button type="button" class="btn" data-act="ek-reset">Tühjenda valikud</button></div>
      <div class="ek-list">${tasks.map((s) => `<label><input type="checkbox" autocomplete="off"><span>${ekText(s)}</span></label>`).join('')}</div>
      <p class="small">Märkeruute ei salvestata. Täida põhi terviseinfosüsteemis ja kohanda välju vastavalt lisa nõuetele. Ära sisesta siia patsiendiandmeid.</p>
      <details class="ek-preview"><summary>Vaata saatekirja põhja</summary><pre>${esc(template)}</pre></details>
      <button type="button" class="btn solid" data-act="ek-copy">Kopeeri saatekirja põhi</button>`;
    return h;
  }

  function detail(it) {
    const d = state.data;
    const re = state.hl;
    if (it.t === 's') {
      let h = serviceNotice(it.c) + '<dl class="kv">';
      if (zeroLabel(it)) {
        h += `<div><dt>Piirhind</dt><dd>${zeroLabel(it) === 'pearahasisene' ? 'Pearahasisene tegevuse kood' : 'Statistiline kood'} (${it.src === 'leping' ? `piirhind 0 €${it.tp && it.tp.from ? `, kehtib alates ${fmtDate(it.tp.from)}` : ''}` : 'Torus piirhind 0 €'})</dd></div>`;
      } else if (it.p != null) {
        const tp = it.tp || {};
        let extra = tp.from ? `kehtib alates ${fmtDate(tp.from)}` : '';
        if (tp.prev) extra += `${extra ? ', ' : ''}varem ${fmtEur(tp.prev[0])}`;
        h += `<div><dt>Piirhind</dt><dd><b>${fmtEur(it.p)}</b>${extra ? ` <span class="kv inh">${extra}</span>` : ''}${it.pl ? it.pl.map(([k, v]) => `<br>${esc(k)}: ${fmtEur(v)}`).join('') : ''}</dd></div>`;
      }
      if (it.f) {
        for (const f of it.f) {
          const fi = d.items.find((x) => x.t === 'f' && x.k === f);
          h += `<div><dt>Rahastus</dt><dd><span class="badge ${f}">${esc(FUND_SHORT[f])}</span> ${fundHelp(f, false)}${fi ?` <a href="${esc(fi.url)}" target="_blank" rel="noopener">metoodika ${esc(fi.par)} ↗</a>` : ''}</dd></div>`;
        }
      } else if (it.ph) {
        h += `<div><dt>Rahastus</dt><dd>${phBadge(it)} Tervisekassa tasub selle uuringu eest pearaha arvel, mitte § 6 fondidest. Kui perearst suunab haige eriarsti juurde seda uuringut tegemata, tasub ta selle eest eriarstiabi osutajale (metoodika § 5). <a href="${esc(it.ph.url)}" target="_blank" rel="noopener">metoodika ${esc(it.ph.par)} ↗</a></dd></div>`;
      } else if (it.src !== 'toru' || (it.tp && it.tp.hk === 'PEREARSTIABI')) {
        h += `<div><dt>Rahastus</dt><dd>Metoodika § 6 fondide loeteludes seda koodi ei ole.</dd></div>`;
      }
      for (const r of starsOf(it)) h += `<div><dt>Tärn (*)</dt><dd>${esc(r.s)}${r.url ? ` <a href="${esc(r.url)}" target="_blank" rel="noopener">metoodika ${esc(lgPar(r.par))} ↗</a>` : ''}</dd></div>`;
      for (const k of it.ks || []) {
        const qq = state.qByKey[k];
        if (!qq) continue;
        const base = it.c.replace(/[KV]$/, '');
        const rows = (qq.rows || []).filter((r) => r.c.includes(it.c) || r.c.includes(base));
        const lines = rows.map((r) => `${r.s ? esc(r.s) + ' › ' : ''}${esc(r.d)}`).filter((x, i, a) => a.indexOf(x) === i).join('<br>');
        h += `<div><dt>${esc(ksPrefix(qq) === 'KS' ? 'Kvaliteedisüsteem' : 'Lisapädevus')}</dt><dd><button class="badge ks" data-focus="${qq._id}">${esc(qq.n)}</button>${ksValue(qq) ? ` <span class="inh">${esc(ksValue(qq))}</span>` : ''}<br>${lines}</dd></div>`;
      }
      if (it.src === 'ttl') {
        h += `<div><dt>Allikas</dt><dd>Tervishoiuteenuste loetelu ${esc(it.par)} ${esc(it.pt)}${it.sub ? ` (${esc(it.sub)})` : ''} <a href="${esc(it.url)}" target="_blank" rel="noopener">Riigi Teataja ↗</a></dd></div>`;
      } else if (it.src === 'toru') {
        h += `<div><dt>Allikas</dt><dd>Ainult Toru failis (${esc(d.meta.toru?.file || '')}); kehtiva loetelu tabelites koodi ei ole.</dd></div>`;
      } else if (it.src === 'leping') {
        h += `<div><dt>Allikas</dt><dd>${esc(it.an)}; loetelus ega teatmiku Toru failis koodi ei ole. <a href="${esc(it.url)}" target="_blank" rel="noopener">Juhend ↗</a></dd></div>`;
      } else if (it.src === 'metoodika') {
        h += `<div><dt>Allikas</dt><dd>Kood on metoodika § 6 loetelus, kuid kehtiva tervishoiuteenuste loetelu tabelites ega Torus seda ei leidu. <a href="${esc(it.url)}" target="_blank" rel="noopener">Säte ↗</a></dd></div>`;
      }
      if (it.src !== 'leping' && it.tp && it.tp.hk) h += `<div><dt>Toru liik</dt><dd>${esc(it.tp.hk)}</dd></div>`;
      if (it.muud) h += `<div><dt>Esineb ka</dt><dd>${it.muud.map((m) => esc(m.par)).join(', ')}</dd></div>`;
      h += '</dl>';
      if (it.tmis) h += `<p class="note">Toru failis on selle koodi hind ${fmtEur(it.tp.p)}, mis erineb kehtivast loetelust. Õiguslikult kehtib loetelu hind.</p>`;
      // Teemakaart, mis seda koodi käsitleb: kaardi read selle koodi kohta koos viidetega.
      for (const tj of state.teemaByCode[it.c] || []) {
        const rows = (tj.r || []).filter((r) => (r.kd || []).includes(it.c));
        h += `<div class="rules"><h4>Kriteeriumid ja kasutamine</h4>`
          + rows.map((r) => `<div class="rule">${r.p ? `<b>${esc(r.p)}.</b> ` : ''}${hl(r.s, re)} ${srcChips(r.a)}</div>`).join('')
          + `<div class="seotud"><span>Teemakaart</span><button class="badge teema ${tgCls(tj.g)}" data-focus="${tj._id}">${esc(tj.sn)}</button></div></div>`;
      }
      // Tingimused on igapäevatöös vajalikum info, seepärast enne standardkulu.
      if (it.r && it.r.length) {
        h += '<div class="rules"><h4>Tingimused ja seotud sätted</h4>';
        for (const ri of it.r) {
          const rr = d.rules[ri];
          const muu = rr.kd && !rr.kd.includes(it.c) ? `Koodi ${rr.kd.join(', ')} tingimus: ` : '';
          h += `<div class="rule"><span class="ref">${esc(srcName(rr.src))} ${esc(rr.par)}</span>${esc(muu)}<span class="tekst">${hl(rr.s, re)}</span> <a href="${esc(rr.url)}" target="_blank" rel="noopener">↗</a></div>`;
        }
        h += '</div>';
      }
      // Tervisekassa raviarvete automaatkontrollid (IT-juhendite lehe fail „Raviarvete reeglid“), teatmiku sõnastuses.
      if (it.ra && it.ra.length && d.rta) {
        const rm = d.meta.rta || {};
        h += '<div class="rules"><h4>Raviarve kontrollid (Tervisekassa)</h4>'
          + it.ra.map((i) => d.rta[i]).filter(Boolean).map((rr) => `<div class="rule"><span class="ref">reegel ${esc(rr.id)}</span>${hl(rr.s, re)}</div>`).join('')
          + `<p class="note">Tervisekassa automaatkontroll raviarve vastuvõtmisel, mitte õigusakt${rm.seisuga ? `; faili seis ${fmtDate(rm.seisuga)}` : ''}. `
          + `<a href="${esc(rm.u || rm.page || '')}" target="_blank" rel="noopener">Raviarvete reeglid (xlsx) ↗</a>`
          + `${rm.page ? ` · <a href="${esc(rm.page)}" target="_blank" rel="noopener">IT-juhendid ↗</a>` : ''}</p></div>`;
      }
      const ku = d.kulu && d.kulu.c && d.kulu.c[it.c];
      if (ku) h += kuluHtml(it, ku);
      const labs = state.labsByCode[it.c] || [];
      if (labs.length) {
        const showAll = state.labsAll.has(it.c) || labs.length <= 30;
        const shown = showAll ? labs : labs.slice(0, 30);
        h += `<div class="rules"><h4>SYNLABi analüüsid selle koodiga (${labs.length})</h4><div class="labs">`
          + shown.map((lb) => `<button class="btn" data-q="${esc(lb.ab || lb.n)}" title="${esc(lb.n)}">${esc(lb.n)}${lb.ab ? ' · ' + esc(lb.ab) : ''}</button>`).join('')
          + (showAll ? '' : `<button class="btn solid" data-labs-all="${esc(it.c)}">Näita kõiki ${labs.length}</button>`) + '</div></div>';
      }
      return h;
    }
    if (it.t === 'a') {
      const inh = new Set((it.inh || []).map(String));
      let h = '<dl class="kv">';
      if (it.g && it.g.length) h += `<div><dt>Rühm</dt><dd>${it.g.map(esc).join(' › ')}</dd></div>`;
      for (const k of AB_ORDER) {
        let v = it.v[String(k)];
        if (!v) continue;
        if (k === 4) v = v.replace(/\bM\b/g, 'müük').replace(/\bÜ\b/g, 'üür');
        if (k === 6 && v === 'I') v = 'jah (individuaalne)';
        if (k === 7 && v === 'H') v = 'jah';
        const body = hl(v, re).replace(/\n/g, '<br>');
        h += `<div><dt>${esc(AB_LABEL[k])}</dt><dd>${body}${inh.has(String(k)) ? ' <span class="inh">(rühma tingimus)</span>' : ''}</dd></div>`;
      }
      h += '</dl>';
      const ab = d.meta.sources.abivahendid;
      h += `<div class="actions">${ab.lisaUrl ? `<a href="${esc(ab.lisaUrl)}" target="_blank" rel="noopener">Abivahendite loetelu (PDF) ↗</a>` : ''}<a href="https://sotsiaalkindlustusamet.ee/abivahendite-otsimootor" target="_blank" rel="noopener">SKA otsimootor ↗</a><button class="btn" data-goto="abivahendid:§ 2¹">Tõendi andmed (§ 2¹)</button></div>`;
      return h;
    }
    if (it.t === 'm') {
      const ms = d.meta.sources.meditsiiniseadmed || {};
      let h = '<dl class="kv">';
      if (it.c) h += `<div><dt>Rühma kood</dt><dd><button class="code" data-copy="${esc(it.c)}">${esc(it.c)}</button> (meditsiiniseadme kaardil)</dd></div>`;
      h += `<div><dt>Väljakirjutamine</dt><dd>Meditsiiniseadme kaart retseptikeskuses. Välja kirjutada võib Terviseametis registreeritud arst (määruse § 64 lg 2), kui tingimused on täidetud.</dd></div>`;
      h += `<div><dt>Hüvitis</dt><dd>${(it.pct || []).map((x) => x + '%').join(' / ')} Tervisekassa piirhinnast; omaosalus on vahe piirhinna (või odavama jaemüügihinna) ja hüvitise vahel (§ 3).</dd></div>`;
      h += '</dl>';
      if (it.b && it.b.length) {
        h += `<div class="rules"><h4>Tingimused (${esc(it.par || '')})</h4><div class="text">` + it.b.map((b) => (b.t === 'p' ? `<p>${hl(b.s, re)}</p>` : b.t === 'li' ? `<p class="li">${hl(b.s, re)}</p>` : '')).join('') + '</div></div>';
      }
      h += '<h4>Alarühmad</h4><div class="tbl"><table><tr><td>Alarühm</td><td>Tooteid</td><td>TK piirhind</td><td>%</td></tr>'
        + (it.subs || []).map(([n, cnt, mn, mx, pc]) => `<tr><td>${hl(n, re)}</td><td class="num">${cnt}</td><td class="num">${mn == null ? '' : mn === mx ? fmtEur(mn) : fmtNum(mn) + '–' + fmtEur(mx)}</td><td class="num">${(pc || []).join('/')}</td></tr>`).join('') + '</table></div>';
      const all = state.msAll.has(it._id);
      const reNG = hlTest(state.hl);
      const tokens = reNG ? (it.pr || []).filter((x) => reNG.test(x[1]) || reNG.test(x[0])) : [];
      const prs = all ? it.pr : tokens.slice(0, 40);
      if (prs.length) {
        h += `<h4>${all ? 'Tooted' : 'Otsingule vastavad tooted'} (${prs.length})</h4><div class="tbl"><table><tr><td>Kood</td><td>Toode</td><td>Pakendi piirhind</td><td>TK piirhind</td><td>%</td></tr>`
          + prs.map((x) => `<tr><td><span class="code">${esc(x[0])}</span></td><td>${hl(x[1], re)}<br><small class="inh">${esc((it.subs[x[2]] || [])[0] || '')}</small></td><td class="num">${x[3] != null ? fmtEur(x[3]) : ''}</td><td class="num">${x[4] != null ? fmtEur(x[4]) : ''}</td><td class="num">${x[5] ?? ''}</td></tr>`).join('') + '</table></div>';
      }
      h += '<div class="actions">' + (all ? '' : `<button class="btn" data-ms-all="${it._id}">Näita kõiki tooteid (${(it.pr || []).length})</button>`)
        + (it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">Määrus ${esc(it.par)} ↗</a>` : '')
        + (ms.lisaUrl ? `<a href="${esc(ms.lisaUrl)}" target="_blank" rel="noopener">Meditsiiniseadmete loetelu (PDF) ↗</a>` : '') + '</div>';
      return h;
    }
    if (it.t === 'b') {
      let h = '<dl class="kv">';
      if (it.ab) h += `<div><dt>Lühend</dt><dd>${esc(it.ab)}</dd></div>`;
      for (const [c, x] of it.c || []) {
        const s = state.byCode[c];
        const fund = s && s.f ? s.f.map((f) => `<span class="badge ${f}">${esc(FUND_SHORT[f])}</span>`).join(' ') : s && s.ph ? phBadge(s) : s ? '<span class="badge no">ei ole perearsti fondis</span>' : '<span class="badge warn">koodi kehtivas loetelus ei ole</span> SYNLABi hinnakirjas võib olla veel vana kood.';
        h += `<div><dt>TK kood${x > 1 ? ` (×${x})` : ''}</dt><dd><button class="code" data-q="${esc(c)}" title="Ava kood">${esc(c)}</button> ${s ? esc(s.n) : ''}${s && s.p != null ? ` · ${fmtEur(s.p)}` : ''}<br>${fund}</dd></div>`;
      }
      if (!(it.c || []).length) h += '<div><dt>TK kood</dt><dd>Puudub. Tervisekassa seda analüüsi ei hüvita (tasuline).</dd></div>';
      if (it.p != null) h += `<div><dt>SYNLABi hind</dt><dd>${fmtEur(it.p)}</dd></div>`;
      if (it.mat) h += `<div><dt>Materjal</dt><dd>${esc(it.mat)}</dd></div>`;
      if (it.aeg) h += `<div><dt>Vastuse aeg</dt><dd>${esc(it.aeg)}</dd></div>`;
      if (it.vah) h += `<div><dt>Vahendatav</dt><dd>${esc(it.vah)}</dd></div>`;
      if (it.cat) h += `<div><dt>Rühm</dt><dd>${esc(it.cat)}</dd></div>`;
      h += '</dl>';
      const sm = d.meta.synlab || {};
      h += `<div class="actions"><a href="${esc(sm.page || 'https://synlab.ee/arstile/hinnakiri/')}" target="_blank" rel="noopener">SYNLABi hinnakiri${sm.seisuga ? ' (alates ' + esc(sm.seisuga) + ')' : ''} ↗</a></div>`;
      return h;
    }
    if (it.t === 'q') {
      let h = '';
      if (it.k === 'ylevaade') {
        if (it.lisatasud && it.lisatasud.length) {
          h += '<h4>Lisatasud (tervishoiuteenuste loetelu § 3)</h4><div class="tbl"><table><tr><td>Kood</td><td>Teenus</td><td>Piirhind</td></tr>'
            + it.lisatasud.map(([c, n, p]) => `<tr><td><button class="code" data-q="${esc(c)}">${esc(c)}</button></td><td>${esc(n)}</td><td class="num">${p != null ? fmtEur(p) : ''}</td></tr>`).join('') + '</table></div>';
        }
        const secs = KS_ORDER.slice(1).map((cat) => [cat, d.items.filter((x) => x.t === 'q' && x.cat === cat)]).filter(([, l]) => l.length);
        h += '<h4>Jaotised</h4><div class="actions">' + secs.map(([cat, l]) => l.map((qq) => `<button class="btn" data-focus="${qq._id}">${esc(qq.sn)}</button>`).join('')).join('') + '</div>';
      } else {
        h += '<div class="tbl"><table><tr><td>Tegevus</td><td>Kood</td><td>' + esc(it.vl || '') + '</td></tr>';
        let lastS = null, lastD = null;
        for (const r of it.rows || []) {
          if (r.s && r.s !== lastS) h += `<tr><td colspan="3"><b>${esc(r.s)}</b></td></tr>`;
          lastS = r.s;
          const desc = r.d === lastD ? '' : hl(r.d, re);
          lastD = r.d;
          const codes = r.c.map((c) => `<button class="code" data-q="${esc(c)}" title="Otsi koodi">${esc(c)}</button>`).join(' ');
          h += `<tr><td>${desc}</td><td>${codes}</td><td class="num">${esc(r.v || '')}</td></tr>`;
        }
        if (it.kokku) h += `<tr><td>Lõige kokku</td><td></td><td class="num">${esc(it.kokku)}</td></tr>`;
        h += '</table></div>';
      }
      for (const v of d.items.filter((x) => x.t === 'v' && x.sy && (x.ks || []).includes(it.k))) {
        h += `<div class="rules"><h4>Sihtrühm ${v.aasta} (terviseportaal)</h4><div class="rule">Sünniaastad ${v.sy.join(', ')} (${esc(ageRange(v))}, ${esc(intText(v))}). <button class="badge soel" data-focus="${v._id}">${esc(v.n)}</button></div></div>`;
      }
      const rjs = d.items.filter((x) => x.t === 'g' && (x.ks || []).includes(it.k));
      if (rjs.length) h += `<div class="seotud"><span>Ravijuhend</span>${rjs.map((x) => `<button class="badge rj" data-focus="${x._id}">${esc(x.sn || x.n)}</button>`).join('')}</div>`;
      if (it.notes && it.notes.length) {
        const src = d.meta.ksNotes && d.meta.ksNotes.allikas ? d.meta.ksNotes.allikas : 'Tervisekassa juhendid';
        h += `<div class="rules"><h4>Selgitused (${esc(src)})</h4>${it.notes.map((n) => `<div class="rule">${hl(n, re)}</div>`).join('')}</div>`;
      }
      const docs = (d.meta.tk && d.meta.tk.docs) || [];
      h += `<div class="actions"><a href="${esc(it.url)}" target="_blank" rel="noopener">Metoodika ${esc(it.par)} ↗</a>`
        + docs.filter((x) => it.k === 'ylevaade' || x.k === 'ind' || x.k === 'juhis').map((x) => `<a href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.n)}${x.aasta ? ' ' + x.aasta : ''} ↗</a>`).join('')
        + (it.k === 'ylevaade' && d.meta.tk ? `<a href="${esc(d.meta.tk.page)}" target="_blank" rel="noopener">Tervisekassa kvaliteedisüsteemi leht ↗</a>` : '')
        + '</div>';
      return h;
    }
    if (it.t === 'j') {
      const chips = srcChips;
      let h = '';
      const rel = (it.seotud || []).map((k) => state.teemaByKey[k]).filter(Boolean);
      if (rel.length) h += `<div class="seotud"><span>Vaata ka</span>${rel.map((x) => `<button class="badge teema ${tgCls(x.g)}" data-focus="${x._id}">${esc(x.sn)}</button>`).join('')}</div>`;
      if (it.al && it.al > d.meta.date && it.al <= todayIso()) h += `<p class="note">Jõustumiskuupäev ${fmtDate(it.al)} on käes. Kontrolli viiteid algallikast.</p>`;
      if (it.al && it.al > todayIso()) h += `<p class="note"><b>Jõustub ${fmtDate(it.al)}.</b> Viited on avaldatud, veel jõustumata redaktsioonidele.</p>`;
      for (const f of it.tul || []) {
        // Jõustumispäeval peab teade püsima, kuni uue redaktsiooniga andmed on kohal.
        if (f.alates <= d.meta.date) continue;
        h += `<p class="note"><b>Alates ${fmtDate(f.alates)}:</b> ${hl(f.s, re)} ${chips(f.a)}</p>`;
      }
      const ek = ekTable(it);
      if (ek) h += ekPanel(ek);
      let th = '';
      for (const tb of it.tab || []) {
        let t1 = '';
        if (tb.dyn === 'huvitised') {
          t1 += '<div class="hv">' + tb.rows.map((r) => `<div class="hvr"><div class="hvh">${r.nr.map((n) => `<span class="code">${esc(n)}</span>`).join('')}<b>${r.pohjus.map((x) => hl(x, re)).join(' / ')}</b><small>${esc(r.liik)}</small></div>`
            + `<div>${r.kord.map((x) => hl(x, re)).join(' ')}</div><div class="hvk">${hl(r.kestus, re)}</div></div>`).join('') + '</div>';
          if (tb.uuendatud && tb.uuendatud.length) t1 += `<p class="small">Tervisekassa leht uuendatud ${tb.uuendatud.map(fmtDate).join(', ')}.</p>`;
        } else if (tb.read) {
          t1 += `<div class="tbl"><table><tr>${(tb.pais || []).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`
            + tb.read.map((r) => `<tr>${r.map((c) => `<td>${Array.isArray(c) ? `<a href="${esc(c[1])}" target="_blank" rel="noopener">${esc(c[0])} ↗</a>` : hl(c, re)}</td>`).join('')}</tr>`).join('') + '</table></div>';
        } else if (tb.tekst) {
          const open = re && hlTest(re).test(tb.tekst);
          t1 += `<details class="lisa"${open ? ' open' : ''}><summary>Näita loetelu (PDF-i tekst)</summary><div class="pre">${hl(tb.tekst, re)}</div></details>`;
        }
        if (tb.markus) t1 += `<p class="small">${hl(tb.markus, re).replace(/\n/g, '<br>')}</p>`;
        if (tb.legend && tb.legend.length) t1 += `<p class="small">${tb.legend.map((x) => hl(x, re)).join('; ')}</p>`;
        if (tb.a && tb.a.length) t1 += `<div class="srcs">${chips(tb.a)}</div>`;
        if (tb.kinni || tb === ek) {
          const open = tb !== ek && re && hlTest(re).test(t1.replace(/<[^>]+>/g, ' '));
          th += `<details class="tblbox"${open ? ' open' : ''}><summary>${esc(tb.n)}</summary>${t1}</details>`;
        } else {
          th += `<h4>${esc(tb.n)}</h4>${t1}`;
        }
      }
      let rh = '';
      if ((it.r || []).length) {
        rh = '<div class="rules"><h4>Põhireeglid</h4>' + it.r.map((r) => `<div class="rule${r.muutus ? ' changed' : ''}">${r.muutus ? '<span class="badge warn">allika tekst muutunud, vaata üle</span> ' : ''}${r.p ? `<b class="lead">${esc(r.p)}.</b> ` : ''}${hl(r.s, re)}<div class="srcs">${chips(r.a)}</div></div>`).join('') + '</div>';
      }
      h += it.tl ? rh + (th ? `<div class="rules">${th}</div>` : '') : th + rh;
      if ((it.e || []).length) {
        h += '<div class="rules"><h4>Erinevused allikates</h4>' + it.e.map((r) => `<div class="note">${hl(r.s, re)}<div class="srcs">${chips(r.a)}</div></div>`).join('') + '</div>';
      }
      const links = [...(it.lisad || []).map((x) => ({ n: 'Lisa: ' + x.n, u: x.u })), ...(it.l || [])];
      if (links.length) h += `<div class="actions">${links.map((x) => `<a href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.n)} ↗</a>`).join('')}</div>`;
      const tm = d.meta.teemad || {};
      h += `<p class="small">Kokkuvõte on koostatud allikate põhjal (kontrollitud ${fmtDate(it.kk || tm.kontrollitud)}). Automaatkontroll võrdleb igal kuul viidatud sätete teksti; õiguslikult kehtib alati allikas.</p>`;
      return h + '<div class="notfound">' + feedbackLinks('j:' + it.k) + '</div>';
    }
    if (it.t === 'u') return uDetail(it);
    if (it.t === 'g') return rjDetail(it);
    if (it.t === 'v') {
      let h = '<dl class="kv">';
      h += `<div><dt>Kellele</dt><dd>${esc(it.kes || '')}</dd></div>`;
      if (it.vanus) h += `<div><dt>Vanus</dt><dd>${it.vanus[0]}–${it.vanus[1]} aastat (sünniaasta järgi)</dd></div>`;
      if (it.int) h += `<div><dt>Intervall</dt><dd>${typeof it.int === 'number' ? `iga ${it.int} aasta järel` : esc(it.int)}</dd></div>`;
      if (it.sy) h += `<div><dt>Sünniaastad ${it.aasta}</dt><dd><span class="years">${it.sy.map((y) => `<span>${hl(String(y), re)}</span>`).join('')}</span></dd></div>`;
      if (it.osale) h += `<div><dt>Osalemine</dt><dd>${esc(it.osale)}</dd></div>`;
      if (it.dg) h += `<div><dt>Raviarve</dt><dd>diagnoos <b>${esc(it.dg)}</b>${it.dgAllikas ? ` <span class="inh">(${esc(it.dgAllikas)})</span>` : ''}</dd></div>`;
      for (const k of it.ks || []) {
        const qq = state.qByKey[k];
        if (qq) h += `<div><dt>Kvaliteedisüsteem</dt><dd><button class="badge ks" data-focus="${qq._id}">${esc(qq.n)}</button>${ksValue(qq) ? ` <span class="inh">${esc(ksValue(qq))}</span>` : ''}</dd></div>`;
      }
      h += '</dl>';
      if (it.sy && currentYear() > it.aasta) h += `<p class="note">Teatmikus on veel ${it.aasta}. aasta sihtrühmad. Uue aasta sünniaastad tulevad siia automaatselt, kui terviseportaal need avaldab.</p>`;
      if (it.erinevus) h += `<p class="note">${esc(it.erinevus)}</p>`;
      if ((it.codes || []).length) {
        h += '<h4>Koodid</h4><div class="tbl"><table><tr><td>Kood</td><td>Tegevus</td><td>Piirhind</td></tr>' + it.codes.map(([c, role]) => {
          const s = state.byCode[c];
          const zl = s ? zeroLabel(s) : null;
          const price = !s ? '' : zl ? `<small>${esc(zl)}</small>` : s.p != null ? fmtEur(s.p) : '';
          const fund = s ? (s.f || []).map((f) => `<span class="badge ${f}">${esc(FUND_SHORT[f])}</span>`).join(' ') || phBadge(s) : '';
          const same = s && (norm(role).includes(norm(s.n)) || norm(s.n).includes(norm(role)));
          return `<tr><td><button class="code" data-q="${esc(c)}" title="Ava kood">${esc(c)}</button></td><td>${hl(role, re)}${s && !same ? `<br><small class="inh">${esc(s.n)}</small>` : ''}${fund ? '<br>' + fund : ''}</td><td class="num">${price}</td></tr>`;
        }).join('') + '</table></div>';
      }
      const notes = (it.notes || []).concat(it.sy ? ((d.meta.soel || {}).yld || []) : []);
      if (notes.length) h += `<div class="rules"><h4>Selgitused</h4>${notes.map((n) => `<div class="rule">${hl(n, re)}</div>`).join('')}</div>`;
      h += `<div class="actions"><a href="${esc(it.url)}" target="_blank" rel="noopener">${it.src === 'terviseportaal' ? 'Terviseportaal' : 'Tervisekassa'} ↗</a>`
        + (it.juhend ? `<a href="${esc(it.juhend)}" target="_blank" rel="noopener">Tegevusjuhend (PDF) ↗</a>` : '')
        + (it.uuendatud ? `<span class="inh">leht uuendatud ${fmtDate(it.uuendatud)}</span>` : '') + '</div>';
      return h;
    }
    if (it.t === 'l') {
      let h = groupNote(it) + '<div class="text">';
      for (const b of it.b) {
        if (b.t === 'p') h += `<p>${hl(b.s, re)}</p>`;
        else if (b.t === 'li') h += `<p class="li">${hl(b.s, re)}</p>`;
        else if (b.t === 'tbl') {
          h += '<div class="tbl"><table>' + b.rows.map((r) => '<tr>' + r.map((c) => `<td${/^[\d\s]+,\d\d$/.test(c) ? ' class="num"' : ''}>${hl(c, re)}</td>`).join('') + '</tr>').join('') + '</table></div>';
        }
      }
      h += `</div><div class="actions"><a href="${esc(it.url)}" target="_blank" rel="noopener">Ava Riigi Teatajas ↗</a></div>`;
      return h;
    }
    return '';
  }

  // Mootorsõidukijuhi § 3–6 algusesse § 2 lg 2: kes kuulub 1. ja kes 2. gruppi (läheb sageli segamini).
  // Tekst tuleb kehtivast § 2-st; käesoleva paragrahvi grupp on esile tõstetud.
  function groupNote(it) {
    if (it.src !== 'mootorsoidukijuht') return '';
    const m = /([12])\. gruppi/.exec(it.n || '');
    if (!m) return '';
    const p2 = state.data.items.find((x) => x.t === 'l' && x.src === 'mootorsoidukijuht' && x.par === '§ 2');
    const defs = p2 ? p2.b.filter((b) => b.t === 'li' && /^\d+\)\s*[12]\. gruppi/.test(b.s || '')) : [];
    if (!defs.length) return '';
    return `<div class="grp-note"><div class="grp-h"><span>Kes kuulub millisesse gruppi</span><button class="badge srcb" data-goto="mootorsoidukijuht:§ 2" title="Ava säte">${esc(p2.par)} ${esc(p2.n)}</button></div>`
      + defs.map((b) => {
        const g = /([12])\. gruppi/.exec(b.s)[1];
        return `<p class="grp${g === m[1] ? ' cur' : ''}">${hl(b.s.replace(/^\d+\)\s*/, ''), state.hl)}</p>`;
      }).join('') + '</div>';
  }

  // Avalehe kasutusjuhend (ainult vahelehel „Avaleht“).
  const HOME_INFO = `<section class="section info"><h2>Kasutamine</h2>
        <p>Otsi nimetuse, koodi, lühendi või argisõnaga (nt „holter“, „TSH“, „6417“). Täpitähti pole vaja. Koodil klõpsates kopeerub see.</p>
        <p>Vahelehed „Rahastus“, „Seadused ja nõuded“, „Küsimustikud ja infolehed“ ning „Ravijuhendid“ näitavad avalehe sisust ühe osa ja selle osa kategooriad; „Avaleht“ näitab kõike. Otsing hõlmab kõiki vahelehti. Valitud kategooria ja fond piiravad tulemusi. Otsinguteksti aadressile ei lisata. Vahelehe aadressi (nt lõpuga ?tab=rahastus) saab kolleegile saata.</p>
        <p>Kui avad kirje (nt „Hüpertooniatõbi“ avalehelt või „Diabeet II“ kvaliteedisüsteemi loetelust) ja otsid seejärel koodi või valid kategooria, tulevad vasted kõigist kategooriatest üles ja avatud kirje jääb lahtisena nende alla, nii et selle koode saab järjest edasi klõpsata. „Peida“ teeb selle üherealiseks, „Sulge“ eemaldab. Otsingu tühjendamine (× või Esc) viib tagasi sinna, kus kirje oli avatud, nupp „←“ avalehele või vahelehele, kust kirje avati.</p>
        <p>Telefonis avab nupp „Filtrid“ kategooriad ja fondid. Filtri nime kõrval olev × eemaldab valiku ja jätab otsingusõnad alles.</p>
        <p>Kirje tärn lisab selle avalehele „Minu lemmikud“. Uusim valik on eespool. Uuesti vajutades eemaldad lemmiku. Lemmikud on nähtavad selle brauseriprofiili kasutajatele ja kaovad saidi andmete kustutamisel.</p>
        <p>Teenuse kaardil on tulevased fondi-, nime- ja hinnamuudatused koos kuupäeva ja viitega. E-konsultatsiooni kaardil vali eriala ja kopeeri tühi saatekirja põhi. Märkeruudud kehtivad ainult avatud vaates.</p>
        <p>Laborianalüüsi saab otsida SYNLABi nime või lühendiga (nt „IGRA“, „HCV“). Vastes on Tervisekassa kood ja see, kas analüüs kuulub perearsti fondi. Koodi avades on näha kõik selle koodi alla kuuluvad SYNLABi analüüsid.</p>
        <p>Sünniaasta otsing (nt „1966“) näitab, millise rinna-, emakakaela- või soolevähi sõeluuringu sihtrühma inimene sel aastal kuulub. Sünniaastad tulevad terviseportaalist ja neid kontrollitakse kord kuus.</p>
        <p>„Mis muutus“ avalehel näitab iga jälgitava seaduse ja määruse viimase aasta jooksul jõustunud ja juba avaldatud tulevasi redaktsioone: uued ja kadunud koodid, hinnamuutused, fondide koodid ning muutunud sätete varasem ja uus sõnastus (muutunud sõnad on esile tõstetud).</p>
        <p>Teenuse koodi avades on näha ka „Mis on hinnas“: metoodika standardkulu lisa järgi personal (sh arsti minutid), ruumid, seadmed ja materjalid.</p>
        <p>„Igapäevatöö reeglid“ koondavad haigus- ja hoolduslehe, P21, tervisetõendite, nakkushaiguse teatiste, vaktsineerimise, retseptide, e-konsultatsiooni, patsiendi hüvitiste, töökorralduse ja nimistu põhireeglid, koolivaheajad, patsiendi küsimustike ja päevikute otselingid (EEK-2, SNAP-IV, uni, peavalu, urineerimine, AUDIT), patsiendi infolehed (koloskoopia ja gastroskoopia ettevalmistusjuhendid haiglate kaupa) (võimalusel eesti, vene ja inglise keeles) ning peremeditsiini residentuuri, 6. kursuse praktika ja abiarsti info (palk, tööaeg, puhkus, juhendamine); igal rühmal on oma värv. Iga punkti juures on viide sättele; ⚠ märgib allikate omavahelisi erinevusi. Otsida võib ka küsimusena (nt „kui kaua makstakse haigushüvitist“).</p>
        <p>Vaheleht „Ravijuhendid“ sisaldab kõigi ravijuhend.ee kinnitatud ravijuhendite ja käsitlusjuhendite otselinke koos koodi, kuupäevade, lisade ja patsiendijuhendiga. Mõne juhendi sageli vajalik lisa (nt KNH progresseerumise tabel, antibiootikumide valik ja annused, osteoporoosi, ATH ja 2. tüüpi diabeedi algoritm) on kirjes kohe pildina näha; kõrgvererõhktõve juures on Medicumi majasisesed riskitabelid. Lisaks on seal valitud tegevusjuhendid, mida ravijuhend.ee-s ei ole (nt „Lähisuhtevägivalla käsitlus perearstiabis“, justdigi.ee), koos lisade piltide ja lühikokkuvõttega. Lisasid kontrollitakse kord kuus ja pilt uueneb, kui allikas muutub.</p>
        <p>Linnuke „Ainult perearstiabi“ peidab teenused, mis ei kuulu perearsti fondidesse, kvaliteedisüsteemi ega perearstiabi peatükki (nt operatsioonid). Täpse koodi otsing näitab koodi alati.</p>
        <p>Rakendus töötab pärast esimest avamist ka võrguta. Telefonis lisa see avakuvale: iPhone'is Safari jagamismenüü → „Lisa avakuvale“, Androidis Chrome'i menüü → „Installi rakendus“.</p>
        <p>Andmed tulevad Riigi Teataja avalikust liidesest ja neid kontrollitakse automaatselt iga päev. Õiguslikult kehtib alati Riigi Teatajas avaldatud tekst.</p>
        <p id="install-slot"></p>
      </section>`;
  function renderHome() {
    renderHomeBody();
    renderFavorites();
  }
  function renderHomeBody() {
    const d = state.data;
    const tab = state.tab;
    const compact = mobile?.matches && tab === 'avaleht';
    const section = (h, body) => `<section class="section"><h2>${h}</h2>${body}</section>`;
    const fold = (h, body) => `<details class="topic"><summary>${h}</summary><div class="topic-body">${body}</div></details>`;
    const sec = compact ? fold : section;
    const funds = d.items.filter((x) => x.t === 'f');
    const order = ['f37', 'lisaks', 'f13'];
    funds.sort((a, b) => order.indexOf(a.k) - order.indexOf(b.k));
    const q = (src, par) => d.items.find((x) => x.t === 'l' && x.src === src && x.par === par);
    const qb = ([cls, src, par, t, sub]) => {
      const it = q(src, par);
      return it ? withStar(it, `<button class="qbtn ${cls}" data-focus="${it._id}"><b>${esc(t)}</b><small>${esc(srcName(src))} ${esc(par)} · ${esc(sub)}</small></button>`) : '';
    };
    const QB_RAHA = [
      ['sate', 'ttl', '§ 2', 'Pearaha', 'Piirhinnad vanuse ja haiguskoormuse järgi'],
      ['sate', 'ttl', '§ 3', 'Baasraha ja lisatasud', 'Koodid 3315, 3317 jt'],
      ['sate', 'metoodika', '§ 5', 'Pearaha arvel osutatavad teenused', 'Mis kuulub pearaha sisse'],
      ['sate', 'metoodika', '§ 8', 'Lisatasud perearstile', 'Kvaliteedisüsteem, lisapädevus jm'],
    ];
    const QB_NOUD = [
      ['abiv', 'abivahendid', '§ 2¹', 'Abivahendi tõend', 'Kohustuslikud andmed'],
      ['abiv', 'abivahendid', '§ 3', 'Abivahendi kaart', 'Kaardi andmed ja kord'],
      ['juhi', 'mootorsoidukijuht', '§ 10', 'Juhi tervisetõendi vormistamine', 'Väljastamine ja kehtivus'],
      ['msq', 'meditsiiniseadmed', '§ 64', 'Meditsiiniseadme kaart', 'Kes kirjutab ja kuidas hüvitatakse'],
    ];
    const msBtn = `<button class="qbtn msq" data-filter="m"><b>Meditsiiniseadmed (9MS)</b><small>${d.meta.counts.m || 0} rühma · ortoosid, testribad, sensorid, kompressioontooted jm</small></button>`;
    const examples = (ws) => sec('Proovi otsida', `<div class="examples">${ws.map((w) => `<button class="chip" data-q="${esc(w)}">${esc(w)}</button>`).join('')}</div>`);

    // Juhi tervisetõend on tervisetõendite rühmas esimene, eraldi 1. ja 2. grupp (määruse § 2 lg 2; „kategooria“ on juhiloa A, B, C jne).
    const juhiBtns = [
      ['§ 3', 'Juhi tervisetõend, 1. grupp', 'A, AM, B, BE, T · nõuded § 3, vastunäidustused § 4'],
      ['§ 5', 'Juhi tervisetõend, 2. grupp', 'C, D, takso, alarmsõiduk, tramm, sõiduõpetaja · § 5, § 6'],
    ].map(([par, t, sub]) => {
      const it = q('mootorsoidukijuht', par);
      return it ? withStar(it, `<button class="qbtn juhi" data-focus="${it._id}"><b>${esc(t)}</b><small>${esc(sub)}</small></button>`) : '';
    }).join('');
    const tj = d.items.filter((x) => x.t === 'j');
    const tCard = (x) => withStar(x, `<button class="qbtn teema" data-focus="${x._id}"><b>${esc(x.sn)}</b><small>${x.n !== x.sn ? esc(x.n) + ' · ' : ''}${x.al && x.al > todayIso() ? 'jõustub ' + fmtDate(x.al) + ' · ' : ''}${(x.r || []).length} punkti${(x.e || []).length ? ' · ⚠ ' + x.e.length : ''}</small></button>`);
    const tGroups = (gs) => `<div class="tgroups">` + gs.map((g) => `<div class="tgroup ${tgCls(g)}"><h3>${esc(g)}</h3><div class="quick">`
      + (g === 'Tervisetõendid' ? juhiBtns : '')
      + tj.filter((x) => x.g === g).map(tCard).join('') + '</div></div>').join('') + '</div>';
    const allGroups = [...new Set(tj.map((x) => x.g))];

    const uu = d.items.filter((x) => x.t === 'u' && !x.tyhi);
    const muutHtml = (keep, title, hint) => {
      const list = uu.filter(keep);
      if (!list.length) return '';
      const uFut = list.filter((x) => x.tul).sort((a, b) => a.alates.localeCompare(b.alates));
      const uPast = list.filter((x) => !x.tul).sort((a, b) => b.alates.localeCompare(a.alates));
      // Väikesel avalehel jäävad ka paljude tulevaste redaktsioonide kõrval näha viimased jõustunud muudatused.
      const uShow = compact
        ? [...uFut.filter((x) => !dueChange(x)).slice(0, 2), ...[...uFut.filter(dueChange).reverse(), ...uPast].slice(0, 2)]
        : [...uFut, ...uPast.slice(0, 4)];
      const intro = compact ? '' : `<p class="hint">${esc(hint)}</p>`;
      return section(title, intro + '<div class="ulist">'
        + uShow.map((x) => `<button class="urow${x.tul ? ' fut' : ''}" data-focus="${x._id}"><span class="ud8">${dueChange(x) ? 'alates<br>' : x.tul ? 'jõustub<br>' : ''}${fmtDate(x.alates)}</span><span class="un"><b>${esc(x.n)}</b><small>${esc(uSummary(x))}</small></span></button>`).join('')
        + `</div><div class="actions"><button class="btn" data-filter="u">Kõik muudatused (${uu.length})</button></div>`);
    };
    const linkBy = (id) => d.items.find((x) => x.t === 'k' && x.id === id);
    const ftl = linkBy('tk-fondid');
    const linksHtml = (ids) => {
      const useful = ids.map(linkBy).filter(Boolean);
      return !useful.length ? '' : sec('Kasulikud lingid', `<div class="quick">`
        + useful.map((x) => `<a class="qbtn linkq" href="${esc(x.u)}" target="_blank" rel="noopener"><b>${esc(x.n)} ↗</b><small>${esc(x.d || '')}</small></a>`).join('') + '</div>');
    };
    const sv = d.items.filter((x) => x.t === 'v');
    const sy0 = soelYear();
    const soelHtml = !sv.length ? '' : sec(`Vähi sõeluuringud ${sy0}`, `<div class="soel">`
      + sv.map((v) => withStar(v, `<button class="srow" data-focus="${v._id}"><span class="sn"><b>${esc(v.sn)}</b><small>${v.sy ? `${esc(v.kes || '')} · ${esc(ageRange(v))} · ${esc(intText(v))}` : esc(ageRange(v))}</small></span>${v.sy ? `<span class="sy">${v.sy.join(' ')}</span>` : `<span class="sy txt">${esc(v.lyh || '')}</span>`}</button>`)).join('')
      + `</div><p class="hint">Sisesta otsingusse sünniaasta (nt 1966): näed, millise sõeluuringu sihtrühma inimene ${sy0}. aastal kuulub.</p>`
      + (currentYear() > sy0 ? `<p class="note">Teatmikus on veel ${sy0}. aasta sihtrühmad.</p>` : ''));
    const ksCards = d.items.filter((x) => x.t === 'q').sort((a, b) => KS_ORDER.indexOf(a.cat) - KS_ORDER.indexOf(b.cat))
      .map((x) => withStar(x, `<button class="qbtn ks" data-focus="${x._id}"><b>${esc(x.k === 'ylevaade' ? 'Ülevaade ja lisatasud' : x.sn)}</b><small>${esc(KS_CAT[x.cat])}${ksValue(x) ? ' · ' + esc(ksValue(x)) : ''} · ${esc(x.par)}</small></button>`)).join('');
    const ksHtml = sec('Kvaliteedisüsteem (metoodika § 8)', `<div class="quick">${ksCards}</div>`);
    const fundsHtml = (title) => sec(title, `<div class="funds">
        ${funds.map((f) => `<button class="fund ${f.k}" data-fund="${f.k}"><strong>${esc(f.n)}</strong><span>${fundHelp(f.k, false, true)}</span><span class="cnt">${f.cnt} teenust · ${esc(f.par)}</span></button>`).join('')}
      </div>${ftl ? `<p class="fundlink"><a href="${esc(ftl.u)}" target="_blank" rel="noopener">Perearstide fondide täitmised (Tervisekassa) ↗</a></p>` : ''}`);
    const tabHint = (txt) => `<p class="tabhint">${esc(txt)} Otsing otsib alati kõigist andmetest.</p>`;
    const rjAll = d.items.filter((x) => x.t === 'g');
    const linkBtn = (id) => { const x = linkBy(id); return x ? `<a class="btn" href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.n)} ↗</a>` : ''; };
    const rjCard = (x) => withStar(x, `<button class="qbtn rj" data-focus="${x._id}"><b>${esc(x.sn)}</b><small>${esc([...(x.pv || []).filter((p) => !p.peida).map((p) => (p.n.match(/^Lisa \d+/) || [p.n])[0] + ' pildina'), x.mk ? (x.mk.lyh || 'tabel') : ''].filter(Boolean).join(', '))}${x.kood ? ' · ' + esc(x.kood) : ''}</small></button>`);
    const rjFeat = (title, more) => (!rjAll.length ? '' : sec(title, `<div class="quick">${rjAll.filter((x) => x.sn).map(rjCard).join('')}</div>`
      + `<div class="actions rjact">${more ? `<button class="btn solid" data-tab="rj">Kõik ravijuhendid (${rjAll.length})</button>` : ''}${linkBtn('rj-pj')}${linkBtn('abr')}</div>`
      + '<p class="hint">Otsi juhendi nime, teema või lisa sisu järgi (nt „tonsilliit“, „KNH“, „SCORE2“). Juhendi kirjes on kood, kuupäevad, lisade otselingid ja patsiendijuhend.</p>'));

    if (tab === 'uus' && d.uus) {
      const small = !!mobile?.matches; // telefonis on teemad kokku volditud
      const box = small ? fold : section;
      const U = d.uus, day = `${U.aasta}-01-01`;
      const rows = U.ryhmad.flatMap((g, gi) => g.r.map((r, i) => ({ r, id: `uus-${gi}-${i}` })));
      const uRow = (r, id) => {
        const card = r.kaart && state.teemaByKey[r.kaart];
        const due = r.d && r.d <= todayIso();
        return `<div class="rule uusr" id="${id}" tabindex="-1"><h3>${esc(r.p)}${r.d && r.d !== day ? ` <span class="badge ${due ? 'muutus' : 'warn'}">alates ${fmtDate(r.d)}</span>` : ''}</h3><p>${esc(r.s)}</p>`
          + `<div class="uusl">${card ? `<button class="badge teema ${tgCls(card.g)}" data-focus="${card._id}">Kaart: ${esc(card.sn)}</button>` : ''}`
          + (r.kd || []).map((c) => `<button class="code" data-q="${esc(c)}" title="Otsi koodi">${esc(c)}</button>`).join('') + ` ${srcChips(r.a)}</div></div>`;
      };
      const acts = uu.filter((x) => x.alates.startsWith(String(U.aasta))).sort((a, b) => a.alates.localeCompare(b.alates));
      el.results.innerHTML = tabHint(`Kõik teadaolevad ${U.aasta}. aasta muudatused ühes kohas (seis ${fmtDate(U.seis)}). Kuupäevata muudatus kehtib alates ${fmtDate(day)}.`)
        + section('Kõige olulisem', `<div class="uustop">${rows.filter((x) => x.r.top).map((x) => `<button class="uust" data-act="uus-goto" data-id="${x.id}"><b>${esc(x.r.top)}</b><small>${x.r.d === day ? fmtDate(day) : 'alates ' + fmtDate(x.r.d)}</small></button>`).join('')}</div>`)
        + U.ryhmad.map((g, gi) => box(`${esc(g.n)}${small ? ` (${g.r.length})` : ''}`, `<div class="rules uus">${g.r.map((r, i) => uRow(r, `uus-${gi}-${i}`)).join('')}</div>`)).join('')
        + (acts.length ? box(`Õigusaktide redaktsioonid ${U.aasta}${small ? ` (${acts.length})` : ''}`, `<p class="hint">Riigi Teatajas avaldatud muudatused; loend täieneb ise. Ava rida, et näha varasemat ja uut sõnastust, koode ja hindu.</p><div class="ulist">`
          + acts.map((x) => `<button class="urow${x.tul ? ' fut' : ''}" data-focus="${x._id}"><span class="ud8">${fmtDate(x.alates)}</span><span class="un"><b>${esc(x.n)}</b><small>${esc(uSummary(x))}</small></span></button>`).join('') + '</div>') : '');
      return;
    }
    if (tab === 'rahastus') {
      el.results.innerHTML = tabHint('Perearsti fondid, pearaha, lisatasud, kvaliteedisüsteem ja sõeluuringud.')
        + fundsHtml('Fondid (metoodika § 6)')
        + sec('Pearaha ja lisatasud', `<div class="quick">${QB_RAHA.map(qb).join('')}</div>`)
        + ksHtml
        + soelHtml
        + muutHtml((x) => RAHASTUS_SRC.has(x.src), 'Mis muutus (rahastus)', 'Tervishoiuteenuste loetelu ja metoodika viimase aasta jooksul jõustunud ning juba avaldatud tulevased muudatused.')
        + examples(['holter', 'IGRA', 'HCV', '7115', '7050', 'hüpertoonia', 'vaimse tervise õde', '1966']);
      return;
    }
    if (tab === 'noud') {
      el.results.innerHTML = tabHint('Töövõimetus, tervisetõendid, vaktsineerimine, retseptid, haiglate kontaktid, töökorraldus, abivahendid ja meditsiiniseadmed.')
        + sec('Igapäevatöö reeglid', tGroups(allGroups.filter((g) => !KYS_GROUPS.includes(g))))
        + sec('Abivahendid, meditsiiniseadmed ja juhi tõend', `<div class="quick">${QB_NOUD.map(qb).join('')}${msBtn}</div>`)
        + muutHtml((x) => !RAHASTUS_SRC.has(x.src), 'Mis muutus (seadused ja määrused)', 'Jälgitavate seaduste ja määruste viimase aasta jooksul jõustunud ning juba avaldatud tulevased muudatused (v.a tervishoiuteenuste loetelu ja metoodika).')
        + examples(['haigusleht', 'P21', 'relvaluba', 'meremees', 'juhiload', 'nakkushaiguse teatis', 'õe retsept', 'e-konsultatsioon', 'radioloogia', 'puude taotlemine', 'PERH', 'ratastool', 'jalaortoos', 'abiarst', 'koolivaheaeg']);
      return;
    }
    if (tab === 'kys') {
      el.results.innerHTML = tabHint('Patsiendi küsimustikud, päevikud ja ettevalmistusjuhendid, võimalusel eesti, vene ja inglise keeles.')
        + KYS_GROUPS.map((g) => {
          const cards = tj.filter((x) => x.g === g);
          return cards.length ? `<section class="section tgsec ${tgCls(g)}"><h2>${esc(g)}</h2><div class="quick">${cards.map(tCard).join('')}</div></section>` : '';
        }).join('')
        + linksHtml(['ravijuhend', 'rhk-tehik', 'rhk-sm', 'ravimiregister', 'raviminfo'])
        + examples(['EEK-2', 'unepäevik', 'AUDIT', 'SNAP-IV', 'peavalupäevik', 'koloskoopia', 'RHK']);
      return;
    }
    if (tab === 'rj') {
      // Kõik juhendid on vahelehel kohe nimekirjana; kirje avaneb samas kohas.
      const rjList = (keep, title) => {
        const l = rjAll.filter(keep);
        return l.length ? sec(`${title} (${l.length})`, `<div class="list">${l.map((x) => row(x)).join('')}</div>`) : '';
      };
      el.results.innerHTML = tabHint('Kõik ravijuhend.ee kinnitatud ravijuhendid ja käsitlusjuhendid ning valitud tegevusjuhendid mujalt. Kirje avaneb samas kohas: kood, kuupäevad, lisade otselingid ja patsiendijuhend; mõne juhendi sageli vajalik lisa on kohe pildina.')
        + rjFeat('Lisa pildina, tabeli või kokkuvõttega', false)
        + rjList((x) => !x.ext && x.liik === 'ravijuhend', 'Ravijuhendid (RJNK kinnitatud)')
        + rjList((x) => !x.ext && x.liik !== 'ravijuhend', 'Käsitlusjuhendid')
        + rjList((x) => x.ext, RJ_EXT_TITLE)
        + linksHtml(['ravijuhend', 'rj-pj', 'abr'])
        + examples(['KNH', 'tonsilliit', 'antibiootikum', 'SCORE2', 'osteoporoos', 'ATH', 'diabeet', 'kolorektaalvähk', 'lähisuhtevägivald']);
      return;
    }

    const quick = [...QB_RAHA, ...QB_NOUD].map(qb).join('');
    const ex = ['holter', 'IGRA', 'HCV', 'jalaortoos', '7115', 'hüpertoonia', '1966', 'haigusleht', 'P21', 'relvaluba', 'meremees', 'nakkushaiguse teatis', 'õe retsept', 'hambaravihüvitis', 'e-konsultatsioon', 'PERH', 'ratastool', 'juhiload', 'residendi puhkus', 'abiarst', 'EEK-2', 'unepäevik', 'koolivaheaeg', 'KNH', 'tonsilliit'];
    const teemaHtml = !tj.length ? '' : sec('Igapäevatöö reeglid', tGroups(allGroups));
    const changes = muutHtml(() => true, compact ? 'Mis muutus' : 'Mis muutus (seadused ja määrused)',
      'Jälgitavate seaduste ja määruste viimase aasta jooksul jõustunud ning Riigi Teatajas juba avaldatud tulevased muudatused.');
    const topics = `
      ${fundsHtml('Rahastus (metoodika § 6)')}
      ${teemaHtml}
      ${rjFeat('Ravijuhendid', true)}
      ${ksHtml}
      ${soelHtml}
      ${sec('Kiirvalikud', `<div class="quick">${quick}${msBtn}</div>`)}
      ${linksHtml(['tk-fondid', 'ravijuhend', 'rhk-tehik', 'rhk-sm', 'tk-soodusravimid', 'tk-ekons-erialad', 'ravimiregister', 'raviminfo'])}
      ${examples(ex)}`;
    const help = `
      <section class="section"><h2>Värvid</h2><div class="legend">
        <span><i style="--k:var(--c-f37)"></i>uuringufond 37%</span><span><i style="--k:var(--c-lisaks)"></i>tegevusfond</span><span><i style="--k:var(--c-f13)"></i>teraapiafond 13%</span>
        <span><i style="--k:var(--c-teenus)"></i>muu teenus</span><span><i style="--k:var(--c-abiv)"></i>abivahend</span><span><i style="--k:var(--c-sate)"></i>säte</span><span><i style="--k:var(--c-ks)"></i>kvaliteedisüsteem</span><span><i style="--k:var(--c-lab)"></i>SYNLABi analüüs</span><span><i style="--k:var(--c-ms)"></i>meditsiiniseade</span><span><i style="--k:var(--c-soel)"></i>sõeluuring</span><span><i style="--k:var(--c-muutus)"></i>muudatus (seadused, määrused)</span><span><i style="--k:var(--c-rj)"></i>ravijuhend</span>
        <b class="legend-h">Igapäevatöö reeglid</b><span><i style="--k:var(--c-g-too)"></i>töövõimetus</span><span><i style="--k:var(--c-g-toend)"></i>tervisetõendid, sh juhi tervisenõuded</span><span><i style="--k:var(--c-g-nakk)"></i>nakkushaigused ja vaktsineerimine</span><span><i style="--k:var(--c-g-rav)"></i>ravimid, suunamine ja hüvitised</span><span><i style="--k:var(--c-g-kys)"></i>küsimustikud, päevikud ja patsiendi infolehed</span><span><i style="--k:var(--c-g-tk)"></i>töökorraldus ja nimistu</span><span><i style="--k:var(--c-g-ope)"></i>residendid, praktikandid ja abiarstid</span>
      </div></section>
      ${HOME_INFO}`;
    const tasks = compact ? ['tvl', 'ekons', 'ravimid', 'teatis'].map((key) => {
      const t = tj.find((x) => x.k === key);
      return t ? `<button class="task" data-focus="${t._id}">${esc(t.sn || t.n)}</button>` : '';
    }).join('') : '';
    const shortcuts = tasks ? section('Sagedased tööülesanded', `<div class="tasks">${tasks}<button class="task" data-filter="rhk">RHK-10 otsing</button></div>`) : '';
    const status = '<div class="status" id="status"></div>';
    const uusBar = d.uus ? `<button class="uusbar" data-tab="uus"><b>Mis on uut ${d.uus.aasta}</b><small>${d.uus.ryhmad.reduce((n, g) => n + g.r.length, 0)} punkti teemade kaupa →</small></button>` : '';
    el.results.innerHTML = uusBar + '<section id="favorites" class="section" aria-labelledby="fav-title"></section>'
      + (compact
        ? shortcuts + changes + section('Teemavaldkonnad', `<div class="topics">${topics}</div>`)
          + fold('Andmete seis ja allikad', status) + fold('Värvid ja kasutamine', help)
        : topics + changes + section('Andmete seis', status) + help);
    renderStatus();
    renderInstall();
  }

  function renderStatus() {
    const box = $('#status');
    const d = state.data;
    if (!d?.meta) return;
    const chk = checkedDate();
    const warning = freshnessWarning();
    const status = $('#checked');
    if (status) status.textContent = chk ? 'Kontrollitud ' + fmtDate(chk) : 'Osaline kontroll';
    const note = $('#freshness');
    if (note) {
      note.textContent = warning;
      note.hidden = !warning;
    }
    if (!box) return;
    const m = d.meta;
    let h = '';
    for (const [k, s] of Object.entries(m.sources)) {
      const fut = (s.tulevased || []).map((f) => ` <a class="future" href="https://www.riigiteataja.ee/akt/${esc(f.id)}" target="_blank" rel="noopener">${f.kehtetu ? 'kehtetu' : 'uus redaktsioon'} alates ${fmtDate(f.alates)}</a>`).join('');
      h += `<div class="src"><span><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(srcName(k))}</a>${fut}</span><span>kehtib alates ${fmtDate(s.alates)}</span></div>`;
    }
    if (m.toru) h += `<div class="src"><span>Toru (${esc(m.toru.file)})</span><span>seis ${fmtDate(m.toru.seisuga)}</span></div>`;
    if (m.synlab) h += `<div class="src"><span><a href="${esc(m.synlab.page)}" target="_blank" rel="noopener">SYNLABi hinnakiri</a></span><span>kehtib alates ${esc(m.synlab.seisuga || '')}</span></div>`;
    const rjN = d.items.filter((x) => x.t === 'g').length;
    if (rjN && m.rj) h += `<div class="src"><span><a href="${esc(m.rj.page || 'https://ravijuhend.ee/tervishoiuvarav/juhendid')}" target="_blank" rel="noopener">Ravijuhendid (ravijuhend.ee)</a></span><span>${rjN} juhendit${m.rj.ok === false ? ', eelmine seis' : ''}</span></div>`;
    const tm = m.teemad;
    if (tm) h += `<div class="src"><span>Igapäevatöö reeglite tekstikontroll</span><span>${(tm.warn || []).length ? (tm.warn.length + ' märkust') : 'korras'}</span></div>`;
    const sv = d.items.filter((x) => x.t === 'v' && x.aasta);
    if (sv.length && m.soel) h += `<div class="src"><span><a href="${esc(m.soel.page)}" target="_blank" rel="noopener">Vähi sõeluuringud (terviseportaal)</a></span><span>${Math.max(...sv.map((x) => x.aasta))}. aasta sihtrühmad</span></div>`;
    if (chk !== m.date) h += `<div class="src"><span>Andmed viimati muutusid</span><span>${fmtDate(m.date)}</span></div>`;
    h += `<div class="src"><span>Viimati kontrollitud</span><span>${fmtDate(chk) || 'täielik kontroll puudub'}${warning ? ' <span class="badge warn">vajab kontrolli</span>' : ''}</span></div>`;
    box.innerHTML = h;
  }

  function renderTabs() {
    if (!el.tabs) return;
    el.tabs.innerHTML = TABS.filter((t) => t.k !== 'uus' || state.data?.uus).map((t) => `<button class="tab${t.sn ? ' has-sn' : ''}" data-tab="${t.k}" aria-current="${state.tab === t.k ? 'page' : 'false'}"><span class="tl">${esc(t.n)}</span>${t.sn ? `<span class="ts">${esc(t.sn)}</span>` : ''}</button>`).join('');
    // Kitsal ekraanil ei pruugi kõik vahelehed mahtuda: valitud vaheleht keritakse nähtavale ja parem serv hajub, kui midagi jääb peitu.
    const cur = el.tabs.querySelector('[aria-current="page"]');
    if (cur) {
      const a = cur.getBoundingClientRect(), box = el.tabs.getBoundingClientRect();
      if (a.right > box.right) el.tabs.scrollLeft += a.right - box.right + 12;
      else if (a.left < box.left) el.tabs.scrollLeft -= box.left - a.left + 12;
    }
    tabsFade();
  }
  function tabsFade() {
    const t = el.tabs;
    if (t) t.classList.toggle('ovf', t.scrollWidth - t.clientWidth - t.scrollLeft > 4);
  }

  function setFiltersOpen(open) {
    el.toggle.setAttribute('aria-expanded', String(open));
    el.chips.hidden = !!mobile?.matches && !open;
  }

  function renderChips() {
    renderTabs();
    const d = state.data;
    const c = d.meta.counts;
    const pressed = (k) => !state.fund && state.filter === k;
    const cat = ([k, t, n]) => `<button class="chip" data-filter="${k}" aria-pressed="${pressed(k)}">${t}${n != null ? `<span class="n">${n}</span>` : ''}</button>`;
    const fund = (f) => `<button class="chip fchip" style="--stripe:var(--c-${f.k})" data-fund="${f.k}" aria-pressed="${state.fund === f.k}">${esc(FUND_SHORT[f.k])}<span class="n">${f.cnt}</span></button>`;
    const order = ['f37', 'lisaks', 'f13'];
    const funds = d.items.filter((x) => x.t === 'f').sort((a, b) => order.indexOf(a.k) - order.indexOf(b.k));
    const nU = (d.muutused || []).filter((x) => !x.tyhi).length;
    const CH = {
      all: cat(['all', 'Kõik', null]),
      rhk: cat(['rhk', 'RHK-10', null]),
      s: cat(['s', 'Teenused', state.pa ? d.meta.countsPa || c.s : c.s]),
      fund: funds.map(fund).join(''),
      q: c.q ? `<button class="chip kschip" data-filter="q" aria-pressed="${pressed('q')}">Kvaliteedisüsteem<span class="n">${c.q - 1}</span></button>` : '',
      v: c.v ? `<button class="chip soelchip" data-filter="v" aria-pressed="${pressed('v')}">Sõeluuringud<span class="n">${c.v}</span></button>` : '',
      j: c.j ? `<button class="chip teemachip" data-filter="j" aria-pressed="${pressed('j')}">Igapäevatöö reeglid<span class="n">${c.j}</span></button>` : '',
      g: c.g ? `<button class="chip rjchip" data-filter="g" aria-pressed="${pressed('g')}">Ravijuhendid<span class="n">${c.g}</span></button>` : '',
      u: nU ? `<button class="chip uchip" data-filter="u" title="Seaduste ja määruste muudatused" aria-pressed="${pressed('u')}">Mis muutus<span class="n">${nU}</span></button>` : '',
      b: c.b ? `<button class="chip labchip" data-filter="b" aria-pressed="${pressed('b')}">Labor (SYNLAB)<span class="n">${c.b}</span></button>` : '',
      a: cat(['a', 'Abivahendid', c.a]),
      m: c.m ? `<button class="chip mschip" data-filter="m" aria-pressed="${pressed('m')}">Meditsiiniseadmed<span class="n">${c.m}</span></button>` : '',
      l: cat(['l', 'Sätted', c.l + c.f]),
      k: cat(['k', 'Lingid', c.k]),
      pa: `<label class="chip pa-toggle" title="Väljas: kõik teenused, ka operatsioonid ja haiglateenused"><input type="checkbox" id="pa" ${state.pa ? 'checked' : ''}> Ainult perearstiabi</label>`,
    };
    const keys = TAB_CHIPS[state.tab] || ['all', 'rhk', 's', 'fund', 'q', 'v', 'j', 'g', 'u', 'b', 'a', 'm', 'l', 'k', 'pa'];
    // Vanemast vahemälust avatud HTML-is näitame uuenduse saabumiseni tavalist filtririda.
    if (!el.toggle) {
      el.chips.innerHTML = keys.map((k) => CH[k] || '').join('');
      return;
    }
    const small = !!mobile?.matches;
    el.q.placeholder = state.filter === 'rhk' ? 'RHK-10 kood või diagnoos…' : small ? 'Otsi nime või koodi…' : el.searchHint;
    const showScope = small && keys.includes('pa');
    const scopeFocused = document.activeElement?.id === 'pa';
    $('#scope').innerHTML = showScope ? CH.pa : '';
    el.chips.innerHTML = keys.map((k) => showScope && k === 'pa' ? '' : CH[k] || '').join('');
    $('.filter-bar').hidden = !small || !el.chips.childElementCount;
    const active = $('#active-filter');
    const selected = el.chips.querySelector('[aria-pressed="true"]:not([data-filter="all"])');
    active.hidden = !small || !selected;
    if (!active.hidden) {
      const label = selected.firstChild.textContent;
      active.textContent = label + ' ×';
      active.setAttribute('aria-label', 'Eemalda filter – ' + label);
    }
    setFiltersOpen(false);
    if (scopeFocused) $('#pa')?.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------ sündmused
  let deferredInstall = null;
  const isStandalone = () => {
    try { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true; } catch (e) { return false; }
  };
  function installSteps() {
    const ua = navigator.userAgent || '';
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document)) {
      return 'iPhone/iPad: ava leht <b>Safaris</b>, vajuta jagamisnuppu (ruut noolega) ja vali <b>„Lisa avakuvale“</b> (Add to Home Screen).';
    }
    if (/Android/.test(ua)) {
      return 'Android: ava Chrome\'i menüü <b>⋮</b> (paremal üleval) ja vali <b>„Installi rakendus“</b> või <b>„Lisa avakuvale“</b>. Kui seda valikut pole, võib rakendus olla juba paigaldatud: otsi rakenduste loendist „Teatmik“.';
    }
    return 'Arvutis: Chrome\'is või Edge\'is vajuta aadressiriba paremas otsas paigaldusikooni või ava menüü ja vali <b>„Installi Perearsti teatmik“</b>.';
  }
  function renderInstall() {
    const btn = $('#install');
    if (btn) btn.hidden = isStandalone();
    const slot = $('#install-slot');
    if (slot) slot.innerHTML = isStandalone() ? 'Rakendus on sellesse seadmesse paigaldatud.' : `<button class="btn solid" data-act="install">Paigalda rakendusena</button>`;
  }
  async function doInstall() {
    const help = $('#install-help');
    if (deferredInstall) {
      deferredInstall.prompt();
      try { await deferredInstall.userChoice; } catch (e) { /* ignoreeri */ }
      deferredInstall = null;
      renderInstall();
      return;
    }
    help.innerHTML = `${installSteps()} <button class="clear-help" data-act="install-close" aria-label="Sulge">×</button>`;
    help.hidden = !help.hidden;
  }

  let toastTimer;
  function toast(msg) {
    let t = $('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  async function copy(text, message = `Kood ${text} kopeeritud`, preview) {
    try { await navigator.clipboard.writeText(text); toast(message); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) { /* näita käsitsi kopeerimise võimalust */ }
      ta.remove();
      if (!ok && preview) {
        preview.open = true;
        toast('Automaatne kopeerimine ei õnnestunud. Kopeeri tekst avatud põhjast.');
      } else toast(ok ? message : 'Kopeerida ei saanud. ' + text);
    }
  }

  // Uue otsingu või kategooria eel: täisvaates või nimekirjas viimati lahti klõpsatud kirje jääb lahtisena tulemuste alla.
  // Kutsuda enne, kui q, filter või fund muudetakse, sest pinFrom jätab meelde senise nimekirja.
  // Nimekirjast võetud kirje korral otsitakse edasi kõigist kategooriatest (kirje ise hoiab konteksti).
  function leaveContext() {
    if (state.focus != null) {
      state.pin = state.focus; state.pinFrom = null; state.pinOpen = true; state.focus = null;
      return;
    }
    const id = state.lastOpen;
    // Kui midagi on juba avatud, jääb see alles; vastete seast lahti klõpsatud rida ei asenda seda.
    if (id != null && state.open.has(id) && state.pin == null) {
      state.pin = id; state.pinOpen = true;
      state.pinFrom = { q: state.q, filter: state.filter, fund: state.fund };
      state.filter = 'all'; state.fund = null;
    }
    state.lastOpen = null;
  }
  const baseLimit = (n) => (state.pin != null ? PIN_LIMIT : n);
  function setQuery(q) {
    leaveContext(); el.q.value = q; state.q = q; state.limit = baseLimit(60); state.open.clear();
    renderChips(); route(); window.scrollTo(0, 0);
  }
  function goHome() {
    state.q = ''; el.q.value = ''; state.fund = null; state.filter = 'all'; state.focus = null;
    state.pin = null; state.pinFrom = null; state.pinOpen = false; state.lastOpen = null; state.open.clear(); state.limit = 60;
    renderChips(); route(); window.scrollTo(0, 0);
  }
  // Tühjenda / × / Esc: kui midagi oli avatud, naaseb sinna, kus see oli (täisvaade või nimekiri), muidu avalehele.
  function clearSearch() {
    if (state.pin == null) { goHome(); return; }
    const id = state.pin;
    const from = state.pinFrom && (state.pinFrom.q || state.pinFrom.fund || state.pinFrom.filter !== 'all') ? state.pinFrom : null;
    state.pin = null; state.pinFrom = null; state.pinOpen = false; state.open.clear(); state.limit = 60;
    if (from) {
      state.q = from.q || ''; state.filter = from.filter; state.fund = from.fund; state.focus = null;
      state.open.add(id); state.lastOpen = id;
      if (from.fund) state.limit = 200;
    } else {
      state.q = ''; state.filter = 'all'; state.fund = null; state.focus = id;
    }
    el.q.value = state.q;
    renderChips(); route();
    const head = from && el.results.querySelector(`[data-open="${id}"]`);
    if (head) head.closest('article').scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0);
  }
  function updateClear() {
    const box = el.q && el.q.parentElement;
    if (!box) return;
    box.classList.toggle('has-q', !!el.q.value || state.focus != null || state.pin != null || !!state.fund || state.filter !== 'all');
  }
  // Aadressis on ainult vaheleht ja täisvaates avatud kirje püsiv võti.
  // Otsingud on lehe mälus. Ajalukku läheb ainult kohalik järjekorranumber.
  const searches = new Map();
  const pageId = Date.now().toString(36);
  let nextSearch = 0;
  function historyEntry(snapshot, reuse) {
    const { q, ...entry } = snapshot;
    if (q) {
      entry.searchId = reuse || pageId + '-' + (++nextSearch);
      searches.set(entry.searchId, q);
      if (searches.size > 40) searches.delete(searches.keys().next().value);
    }
    return entry;
  }
  // Avatud kirjele saab linkida ja uuesti laadimine ei kaota kohta. Ajalukku lisandub uus kirje ainult siis, kui vaade vahetub
  // (avaleht, nimekiri, kirje täisvaade või teine vaheleht); samas vaates trükkimine ja kategooria vahetus asendavad
  // olemasolevat kirjet. Nii viib telefoni tagasiliigutus kirjest või otsingust eelmisse vaatesse, mitte rakendusest välja.
  // Kui rakenduse enda nupp viib tagasi sinna, kust tuldi (Tühjenda → avaleht, „← Avaleht“ kaardilt, eelmine vaheleht),
  // liigutakse ajaloos sammu tagasi, mitte ei lisata uut kirjet: muidu peaks avalehelt lahkumiseks mitu korda tagasi vajutama.
  let navIdent = null;
  let navBusy = false; // history.back() on tehtud, popstate veel saabumata
  const navSnapshot = () => ({ tab: state.tab, q: state.q, filter: state.filter, fund: state.fund, k: state.focus != null ? state.keys[state.focus] : null });
  const navIdentOf = (s) => s.tab + '|' + (s.k != null ? 'k:' + s.k : ((s.q || '').trim() || s.fund || (s.filter || 'all') !== 'all') ? 'list' : 'home');
  function syncUrl() {
    if (navBusy) return;
    try {
      const s = navSnapshot();
      const u = new URL(location.href);
      const set = (name, v) => { if (v) u.searchParams.set(name, v); else u.searchParams.delete(name); };
      u.searchParams.delete('q'); set('tab', s.tab !== 'avaleht' ? s.tab : ''); set('k', s.k);
      const ident = navIdentOf(s);
      const cur = history.state;
      if (navIdent != null && ident !== navIdent) {
        if (cur && cur.prev === ident && (s.k != null || ident.endsWith('|home'))) {
          // Eelmine ajaloo kirje on sama vaade (avaleht või sama kirje): samm tagasi; popstate taastab vaate.
          navBusy = true; navIdent = ident;
          history.back();
          setTimeout(() => { if (navBusy) { navBusy = false; syncUrl(); } }, 800); // kui tagasi liikumist ei toimunud
          return;
        }
        s.prev = navIdent;
        history.pushState(historyEntry(s), '', u);
      } else {
        s.prev = cur && cur.prev != null ? cur.prev : null;
        history.replaceState(historyEntry(s, cur?.searchId), '', u);
      }
      navIdent = ident;
    } catch (e) { /* ignoreeri */ }
  }
  // Tagasi või edasi liikumine: vaade taastatakse ajaloo kirje (või aadressi) järgi.
  function applyNav(s) {
    state.tab = TABS.some((x) => x.k === s.tab) ? s.tab : 'avaleht';
    state.q = searches.get(s.searchId) || ''; el.q.value = state.q;
    state.fund = s.fund && state.data.items.some((x) => x.t === 'f' && x.k === s.fund) ? s.fund : null;
    state.filter = s.filter || 'all';
    const id = s.k != null ? state.idOf.get(s.k) : null;
    state.focus = id == null ? null : id;
    state.pin = null; state.pinFrom = null; state.pinOpen = false; state.lastOpen = null; state.open.clear();
    state.limit = state.fund ? 200 : 60;
    navIdent = navIdentOf(navSnapshot());
    renderChips(); route(); window.scrollTo(0, 0);
  }
  function navFromUrl() {
    const sp = new URLSearchParams(location.search);
    return { tab: sp.get('tab') || 'avaleht', filter: 'all', fund: null, k: sp.get('k') };
  }

  function setPa(v) {
    state.pa = v;
    try { localStorage.setItem('teatmik-pa', v ? '1' : '0'); } catch (e) { /* ignoreeri */ }
    renderChips(); route();
  }

  function bind() {
    el.q = $('#q'); el.results = $('#results'); el.chips = $('#chips'); el.tabs = $('#tabs');
    if (el.tabs) { el.tabs.addEventListener('scroll', tabsFade, { passive: true }); window.addEventListener('resize', tabsFade); }
    el.searchHint = el.q.placeholder;
    el.toggle = $('#filters-toggle');
    el.toggle?.addEventListener('click', () => setFiltersOpen(el.chips.hidden));
    $('.filters').addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && mobile?.matches && !el.chips.hidden) {
        setFiltersOpen(false);
        el.toggle.focus();
      }
    });
    mobile?.addEventListener?.('change', () => {
      if (!state.data) return;
      renderChips();
      if ($('#favorites')) renderHome();
    });
    if (!mobile?.matches && document.activeElement === document.body) el.q.focus({ preventScroll: true });
    let deb;
    el.q.addEventListener('input', () => {
      if (mobile?.matches) setFiltersOpen(false);
      clearTimeout(deb);
      updateClear();
      deb = setTimeout(() => {
        // Otsing kustutati tühjaks: tagasi avatud kirje juurde.
        if (!el.q.value.trim() && state.pin != null && !state.fund && state.filter === 'all') { clearSearch(); el.q.focus(); return; }
        const hadFilter = state.filter !== 'all' || state.fund;
        leaveContext(); state.q = el.q.value; state.limit = baseLimit(60); state.open.clear();
        if (hadFilter && state.filter === 'all' && !state.fund) renderChips();
        route();
        if (mobile?.matches) window.scrollTo(0, 0);
      }, 90);
    });
    el.q.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') clearSearch();
      if (e.key === 'Enter' && mobile?.matches && !e.isComposing) el.q.blur();
    });
    document.addEventListener('change', (e) => {
      if (e.target.id === 'pa') setPa(e.target.checked);
      if (e.target.matches('.ek-select')) {
        const panel = e.target.closest('.ek-panel');
        const tb = ekTable(state.teemaByKey.ekons);
        $('.ek-body', panel).innerHTML = tb && e.target.value !== '' ? ekBody(tb, Number(e.target.value)) : '';
      }
    });
    $('#clear').addEventListener('click', () => { clearSearch(); el.q.focus(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && document.activeElement !== el.q) { e.preventDefault(); el.q.focus(); el.q.select(); }
    });
    window.addEventListener('storage', (e) => {
      if (e.key !== FAV_STORAGE && e.key !== null) return;
      favorites = readFavorites();
      if (state.favoriteItems) syncFavorites();
    });
    document.addEventListener('click', (e) => {
      const t = e.target.closest('[data-fav],[data-tab],[data-copy],[data-open],[data-fund],[data-filter],[data-q],[data-focus],[data-goto],[data-act],[data-labs-all],[data-ms-all],[data-uall]');
      if (!t || !state.data) return;
      if (t.hasAttribute('data-fav')) { toggleFavorite(t); return; }
      if (t.dataset.act === 'rhk-retry') { fillRhk(); return; }
      if (t.dataset.act === 'rhk-more') {
        const box = $('#rhk');
        const before = box.querySelectorAll('li').length;
        box.innerHTML = rhkPanel(state.q, true, Number(t.dataset.limit));
        box.querySelectorAll('li button')[before]?.focus({ preventScroll: true });
        return;
      }
      if (t.dataset.act === 'fav-more') {
        showAllFavorites = !showAllFavorites;
        renderFavorites();
        $('#favorites [data-act="fav-more"]')?.focus({ preventScroll: true });
        return;
      }
      if (t.dataset.tab) { state.tab = t.dataset.tab; goHome(); return; }
      if (t.dataset.copy) { e.stopPropagation(); e.preventDefault(); copy(t.dataset.copy); return; }
      if (t.dataset.open) {
        const id = +t.dataset.open;
        if (state.open.has(id)) { state.open.delete(id); if (state.lastOpen === id) state.lastOpen = null; } else { state.open.add(id); state.lastOpen = id; }
        const art = t.closest('article');
        const it = state.data.items[id];
        if (it.t === 'j' && state.q && !state.open.has(id)) { render(); return; }
        art.outerHTML = row(it, !!art.querySelector('.via'));
        return;
      }
      if (mobile?.matches && (t.dataset.fund || t.dataset.filter)) {
        const fromBar = t.closest('.filters');
        setFiltersOpen(false);
        if (fromBar) el.toggle.focus({ preventScroll: true });
        window.scrollTo(0, 0);
      }
      if (t.dataset.fund) {
        if (state.fund === t.dataset.fund && !state.q.trim()) { goHome(); return; }
        const nf = state.fund === t.dataset.fund ? null : t.dataset.fund;
        leaveContext(); state.fund = nf; state.filter = 'all'; state.open.clear(); state.limit = baseLimit(200); renderChips(); route(); window.scrollTo(0, 0); return;
      }
      if (t.dataset.filter === 'all' && !state.q.trim()) { goHome(); return; }
      if (t.dataset.filter) {
        if (t.dataset.filter === state.filter && !state.fund && state.focus == null) return;
        const nf = t.dataset.filter;
        leaveContext(); state.filter = nf; state.fund = null; state.open.clear(); state.limit = baseLimit(60); renderChips(); route();
        if (nf === 'rhk') { window.scrollTo(0, 0); if (!state.q) el.q.focus(); }
        return;
      }
      if (t.dataset.q) { setQuery(t.dataset.q); return; }
      if (t.dataset.focus) { state.focus = +t.dataset.focus; state.pin = null; state.pinFrom = null; route(); window.scrollTo(0, 0); return; }
      if (t.dataset.goto) {
        const [src, par] = t.dataset.goto.split(':');
        const it = state.data.items.find((x) => x.t === 'l' && x.src === src && x.par === par);
        if (it) { state.focus = it._id; state.pin = null; state.pinFrom = null; route(); window.scrollTo(0, 0); }
        return;
      }
      if (t.dataset.msAll) {
        state.msAll.add(+t.dataset.msAll);
        if (t.closest('.pin')) { rerenderPin(); return; }
        const art = t.closest('article');
        art.outerHTML = row(state.data.items[+t.dataset.msAll]);
        return;
      }
      if (t.dataset.uall) {
        state.uAll.add(t.dataset.uall);
        const id = +t.dataset.uall.split(':')[0];
        if (t.closest('.pin')) { rerenderPin(); return; }
        const art = t.closest('article');
        if (art) art.outerHTML = row(state.data.items[id]); else route();
        return;
      }
      if (t.dataset.labsAll) {
        state.labsAll.add(t.dataset.labsAll);
        if (t.closest('.pin')) { rerenderPin(); return; }
        const art = t.closest('article');
        const id = +art.querySelector('[data-open]').dataset.open;
        art.outerHTML = row(state.data.items[id]);
        return;
      }
      if (t.dataset.act === 'pin-toggle') { state.pinOpen = !state.pinOpen; rerenderPin(); return; }
      if (t.dataset.act === 'unpin') { state.pin = null; state.pinFrom = null; state.pinOpen = false; state.limit = Math.max(state.limit, 60); route(); return; }
      if (t.dataset.act === 'ek-reset') {
        t.closest('.ek-panel').querySelectorAll('input[type="checkbox"]').forEach((box) => { box.checked = false; });
        return;
      }
      if (t.dataset.act === 'ek-copy') {
        const preview = $('.ek-preview', t.closest('.ek-panel'));
        const template = $('pre', preview).textContent;
        copy(template, 'Saatekirja põhi kopeeritud', preview);
        return;
      }
      if (t.dataset.act === 'feedback-copy') {
        const key = t.dataset.topic;
        const template = 'Perearsti teatmiku tagasiside\n' + (key ? 'Teemakaart ' + key + '\nParandus ja viide\n' : 'Soovisin leida\n');
        copy(template, 'Tagasiside põhi kopeeritud. Ära lisa patsiendiandmeid.');
        return;
      }
      if (t.dataset.act === 'uus-goto') {
        const row = document.getElementById(t.dataset.id);
        const box = row?.closest('details');
        if (box) box.open = true;
        row?.scrollIntoView({ block: 'start' });
        row?.focus({ preventScroll: true });
        return;
      }
      if (t.dataset.act === 'clear') { clearSearch(); return; }
      if (t.dataset.act === 'pa-off') { setPa(false); return; }
      if (t.dataset.act === 'home') { goHome(); return; }
      if (t.dataset.act === 'reload') { location.reload(); return; }
      if (t.dataset.act === 'all') { state.fund = null; state.filter = 'all'; state.limit = 60; renderChips(); route(); return; }
      if (t.dataset.act === 'more') { state.limit += 60; route(); return; }
      if (t.dataset.act === 'install') { doInstall(); return; }
      if (t.dataset.act === 'install-close') { $('#install-help').hidden = true; return; }
    });
    const net = $('#net');
    const upd = () => { net.textContent = navigator.onLine ? 'võrgus' : 'võrguta'; net.classList.toggle('off', !navigator.onLine); };
    window.addEventListener('online', () => { upd(); checkUpdate(); });
    document.addEventListener('visibilitychange', recheckIfStale);
    window.setInterval(recheckIfStale, 60000);
    window.addEventListener('popstate', (e) => { navBusy = false; if (state.data) applyNav(e.state || navFromUrl()); });
    window.addEventListener('offline', upd);
    upd();
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; renderInstall(); });
    window.addEventListener('appinstalled', () => { deferredInstall = null; renderInstall(); toast('Rakendus paigaldati'); });
    $('#install').addEventListener('click', doInstall);
    renderInstall();
    try {
      const sp = new URLSearchParams(location.search);
      const tab0 = sp.get('tab');
      if (tab0 && TABS.some((x) => x.k === tab0)) state.tab = tab0;
      const q0 = sp.get('q');
      state.pendingKey = sp.get('k');
      // Vanad lingid töötavad. Eemalda q kohe, ka juhul, kui andmete laadimine ebaõnnestub.
      if (sp.has('q')) {
        el.q.value = q0 || ''; state.q = el.q.value;
        const clean = new URL(location.href);
        clean.searchParams.delete('q');
        history.replaceState(null, '', clean);
      }
    } catch (e) { /* ignoreeri */ }
  }

  // Avamiste loendur (Abacus, küpsisteta). Üks loendus brauseri seansi kohta; ainult avalikul lehel.
  async function countViews() {
    const el = $('#views');
    if (!el || !navigator.onLine || !/github\.io$/.test(location.hostname)) return;
    const base = 'https://abacus.jasoncameron.dev';
    const path = '/perearsti-teatmik-immot1/avamised';
    let counted = false;
    try { counted = sessionStorage.getItem('teatmik-counted') === '1'; } catch (e) { /* ignoreeri */ }
    try {
      const r = await fetch(base + (counted ? '/get' : '/hit') + path, { cache: 'no-store', referrerPolicy: 'no-referrer' });
      if (!r.ok) return;
      const j = await r.json();
      if (typeof j.value !== 'number' || j.value < 0) return;
      try { sessionStorage.setItem('teatmik-counted', '1'); } catch (e) { /* ignoreeri */ }
      el.textContent = `Lehte on avatud ${j.value.toLocaleString('et-EE')} korda (alates 15.10.2026).`;
      el.hidden = false;
    } catch (e) { /* võrguta või teenus maas: ei näita */ }
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  bind();
  load();
  countViews();
})();
