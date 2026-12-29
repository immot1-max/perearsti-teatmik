/* Rakenduse suitsutest: index.html ja app.js jsdom-is päris andmefailiga (data/data.json).
   Kontrollib, et vaated renderduvad vigadeta, otsing, tagasiliikumine, otselingid ja andmete uuenemine töötavad.

   Käivitamine repo juurkaustast:
       npm ci --prefix tests
       node tests/smoke.js
   Töövoog käivitab selle ka värskelt ehitatud andmetega enne avaldamist. */
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');

const ROOT = path.dirname(__dirname);
const APP = fs.readFileSync(process.env.APP_JS || path.join(ROOT, 'app.js'), 'utf8'); // APP_JS: teise versiooni võrdluseks
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace('<script src="app.js"></script>', '');
const DATA_RAW = fs.readFileSync(path.join(ROOT, 'data', 'data.json'), 'utf8');
const VERSION_RAW = fs.readFileSync(path.join(ROOT, 'data', 'version.json'), 'utf8');
const DATA = JSON.parse(DATA_RAW);
const RHK_RAW = fs.readFileSync(path.join(ROOT, 'data', 'rhk.json'), 'utf8');

// TEATMIK_PAEV=AAAA-KK-PP: rakendus arvab, et on see päev (build/eelproov.py). Testid, mis seavad kella ise, seda ei kasuta.
const PAEV = process.env.TEATMIK_PAEV ? { now: Date.parse(process.env.TEATMIK_PAEV + 'T09:00:00+02:00') } : undefined;

const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String((e && e.message) || e)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Käivitab rakenduse. files: aadress → vastuse tekst (null = võrguviga); võti "data/data.json?" on päring koos ?v=… osaga. */
async function boot({ search = '', files = {}, storage = {}, clock = PAEV, mobile = false } = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push('jsdom: ' + e.message));
  vc.on('error', (...a) => errors.push('console.error: ' + a.map((x) => String((x && x.message) || x)).join(' ')));
  const dom = new JSDOM(HTML, { url: 'http://localhost/' + search, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  const screen = new w.EventTarget();
  screen.matches = mobile;
  w.matchMedia = (q) => q === '(max-width: 640px)' ? screen : { matches: false };
  const resize = (small) => { screen.matches = small; screen.dispatchEvent(new w.Event('change')); };
  if (clock) {
    w.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [clock.now])); }
      static now() { return clock.now; }
    };
  }
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
  const requests = [];
  w.fetch = async (url) => {
    const u = String(url);
    requests.push(u);
    const key = u.split('?')[0];
    let body = (u.includes('?') ? files[key + '?'] : undefined);
    if (body === undefined) body = files[key];
    if (body === undefined) body = key === 'data/data.json' ? DATA_RAW : key === 'data/version.json' ? VERSION_RAW : key === 'data/rhk.json' ? RHK_RAW : null;
    if (body === null) throw new Error('võrguta: ' + u);
    return { ok: true, json: async () => JSON.parse(body), clone() { return this; } };
  };
  w.scrollTo = () => {};
  w.Element.prototype.scrollIntoView = function () {};
  w.eval(APP);
  const res = () => w.document.querySelector('#results');
  for (let i = 0; i < 100 && /Laadin andmeid/.test(res().textContent); i++) await sleep(20);
  await sleep(60); // uuenduse kontroll (version.json) jõuab lõpuni
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const type = async (q) => { const i = w.document.querySelector('#q'); i.value = q; i.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(140); };
  const back = async () => { w.history.back(); await sleep(60); };
  const forward = async () => { w.history.forward(); await sleep(60); };
  const sections = () => res().querySelectorAll('section.section').length;
  const rows = () => res().querySelectorAll('article.row').length;
  const param = (k) => new w.URL(w.location.href).searchParams.get(k);
  const title = () => { const n = res().querySelector('article.row .name, article.row b'); return n ? n.textContent.trim() : ''; };
  return { w, errors, requests, res, click, type, resize, back, forward, sections, rows, param, title, close: () => w.close() };
}

async function openRows(app, n) {
  for (let i = 0; i < n; i++) {
    const heads = app.res().querySelectorAll('button.head[data-open]');
    if (i >= heads.length) break;
    if (heads[i].getAttribute('aria-expanded') !== 'true') app.click(heads[i]);
  }
}
// Rikutud HTML-olem jääb lehele nähtava tekstina (nt „&#39;“); korras lehel selliseid tekstijuppe ei ole.
const literalEntities = (el) => (el.textContent.match(/&#\d+;|&(?:amp|lt|gt|quot);/g) || []);
const itemsOf = (t) => DATA.items.map((it, i) => [it, i]).filter(([it]) => it.t === t);

(async () => {
  let fail = 0;
  const check = (name, ok, extra = '') => { console.log((ok ? 'OK   ' : 'VIGA ') + name + (extra ? '  ' + extra : '')); if (!ok) fail++; };
  const noErr = (a) => (a.errors.length ? ' vead: ' + a.errors.slice(0, 2).join(' | ') : '');

  // RHK-10 otsing töötab päris TEHIKu loendiga ja ilma kasutaja sisendit edastamata.
  {
    const a = await boot({ mobile: true });
    const get = (s) => a.w.document.querySelector(s);
    const code = () => get('#rhk li b')?.textContent;
    const count = () => a.res().querySelectorAll('#rhk li').length;
    check('RHK-10 loend ei viivita käivitust', !a.requests.includes('data/rhk.json'));
    a.click(get('.tasks [data-filter="rhk"]'));
    check('RHK-10 avatakse telefonis otse', !!get('#rhk .examples') && get('#q').placeholder.includes('RHK'));
    await a.type('e119');
    check('punktita kood annab täpse vaste', count() === 1 && code() === 'E11.9' && get('#rhk li span').textContent.includes('suhkurtõbi'));
    let copied;
    Object.defineProperty(a.w.navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { copied = s; } } });
    a.click(get('#rhk [data-copy]'));
    check('kopeeritakse ainult ametlik kood', copied === 'E11.9');
    await a.type('N18.0');
    check('kehtetu kood ei anna vastet', !count() && /vastet ei leitud/.test(get('#rhk').textContent));
    await a.type('neeruhaigus krooniline');
    check('mitu märksõna suvalises järjekorras', code() === 'N18' && !!get('#rhk [data-copy="N18.3"]'));
    await a.type('arevushaire');
    check('otsing täpitähtedeta', !!get('#rhk [data-copy="F41.1"]'));
    await a.type('diabeet');
    check('RHK-10 pikem loend ja sünonüüm', count() === 30 && !!get('#rhk [data-copy="E11"]'));
    a.click(get('#rhk [data-act="rhk-more"]'));
    check('järgmised RHK-10 vasted', count() === 60);
    a.click(get('[data-act="all"]'));
    await a.type('E11');
    check('üldotsingus on täpne kood esimene ja kuni kolm vastet', code() === 'E11' && count() === 3);
    a.click(get('#rhk [data-filter="rhk"]'));
    check('üldotsingust avanevad kõik alamkoodid', count() === 11 && get('#q').value === 'E11');
    a.click(get('[data-act="all"]'));
    await a.type('astma');
    check('üldotsingu nimevaste ja otsingusõna privaatsus', code() === 'J45' && a.requests.filter((u) => u === 'data/rhk.json').length === 1 &&
      !a.requests.some((url) => /astma|e119|arevushaire/i.test(url)) && !a.w.location.href.includes('astma') && !a.errors.length, noErr(a));
    await a.type('7049');
    check('numbriline teenuseotsing jääb eraldi', !get('#rhk') && a.rows() > 0);
    a.close();
  }
  {
    const a = await boot({ files: { 'data/rhk.json': null } });
    await a.type('E11.9');
    check('puuduval loendil on korduskatse ja allikaviide', !!a.res().querySelector('#rhk [data-act="rhk-retry"]') &&
      !!a.res().querySelector('#rhk a[href^="https://teabekeskus.tehik.ee/"]') && !a.errors.length);
    a.close();
  }

  // ---------- 1. avaleht ja vahelehed
  for (const tab of ['', '?tab=uus', '?tab=rahastus', '?tab=noud', '?tab=kys', '?tab=rj']) {
    const a = await boot({ search: tab });
    check(`vaheleht „${tab || 'avaleht'}“ renderdub`, a.sections() > 0 && !/tekkis viga|Laadin andmeid/.test(a.res().textContent) && !a.errors.length, `${a.sections()} jaotist${noErr(a)}`);
    a.close();
  }

  // Vaheleht „Uus 2027“: iga lühiviide viib reani, kaardid ja koodid on olemas.
  if (DATA.uus) {
    for (const mobile of [false, true]) {
      const a = await boot({ search: '?tab=uus', mobile });
      const tops = [...a.res().querySelectorAll('[data-act="uus-goto"]')];
      a.w.Element.prototype.scrollIntoView = () => {};
      check(`Uus 2027 (${mobile ? 'telefon' : 'arvuti'}): lühiviited, read ja kaardid`, tops.length > 0
        && a.res().querySelectorAll('.uusr').length === DATA.uus.ryhmad.reduce((n, g) => n + g.r.length, 0)
        && DATA.uus.ryhmad.every((g) => g.r.every((r) => !r.kaart || DATA.items.some((x) => x.t === 'j' && x.k === r.kaart)))
        && DATA.uus.ryhmad.every((g) => g.r.every((r) => (r.kd || []).every((c) => DATA.items.some((x) => x.t === 's' && x.c === c)))));
      a.click(tops[tops.length - 1]);
      const row = a.w.document.getElementById(tops[tops.length - 1].dataset.id);
      check(`Uus 2027 (${mobile ? 'telefon' : 'arvuti'}): lühiviide avab rea`, !!row && a.w.document.activeElement === row && (!mobile || row.closest('details')?.open) && !a.errors.length, noErr(a));
      a.close();
    }
  }

  // Telefoni avaleht ja filtrid. Muuda laiust ka poolelioleva otsingu ajal.
  {
    const a = await boot({ mobile: true });
    const get = (s) => a.w.document.querySelector(s);
    const tap = (s) => a.click(get(s));
    const returnHome = async (selector) => {
      const restored = new Promise((resolve) => a.w.addEventListener('popstate', resolve, { once: true }));
      tap(selector);
      await Promise.race([restored, sleep(1000)]);
    };
    const closed = () => get('#chips').hidden && get('#filters-toggle').getAttribute('aria-expanded') === 'false';
    check('telefonis on filtrid suletud ja perearstiabi lüliti nähtaval',
      closed() && !get('.filter-bar').hidden && !!get('#scope #pa') && !get('#chips #pa'));
    check('lemmikud, tööülesanded, muudatused ja teemad on selles järjekorras',
      !!get('#favorites + section .tasks') && !!get('#favorites + section + section .ulist') &&
      !!get('.topics details:not([open])') && !!get('details #status .src') && a.res().querySelectorAll('.urow').length <= 4);
    tap('.task');
    check('telefonis avaneb töövõimetuslehe kaart', a.param('k') === 'j:tvl');
    // Avalehele naasmine kasutab history.back(). Oota, kuni popstate on vaate taastanud.
    await returnHome('[data-act="home"]');
    check('avalehe ajalugu on taastatud enne uut otsingut', !a.param('k') && !!get('.tasks'));
    tap('#filters-toggle');
    check('filtrid avanevad', !get('#chips').hidden && get('#filters-toggle').getAttribute('aria-expanded') === 'true');
    get('#chips').dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check('Esc sulgeb filtrid ja taastab fookuse', closed() && a.w.document.activeElement === get('#filters-toggle'));
    await a.type('IGRA');
    check('otsing on aktiivne enne filtri valikut', get('#q').value === 'IGRA' && a.rows() > 0);
    tap('#filters-toggle');
    tap('#chips [data-filter="b"]');
    check('filtri nimi jääb nähtavale', closed() && !get('#active-filter').hidden && /SYNLAB/.test(get('#active-filter').textContent) && a.rows() > 0);
    a.resize(false);
    check('laiemas vaates on samad otsing ja filter', !get('#chips').hidden && get('.filter-bar').hidden &&
      !!get('#chips #pa') && !!get('#chips [data-filter="b"][aria-pressed="true"]') && get('#q').value === 'IGRA');
    a.resize(true);
    tap('#active-filter');
    check('filtri eemaldamine säilitab otsingu', closed() && get('#active-filter').hidden && get('#q').value === 'IGRA' && a.rows() > 0);
    await returnHome('#clear');
    tap('#filters-toggle');
    tap('#chips [data-fund="f37"]');
    check('telefonis kuvatakse valitud fond', closed() && /Uuringufond/.test(get('#active-filter').textContent));
    await returnHome('#active-filter');
    a.resize(false);
    check('laiema avalehe teemad on avatud', !get('.tasks') && !!get('.tgroups') && !get('.topic'));
    a.resize(true);
    tap('#tabs [data-tab="rj"]');
    check('filtriteta vahelehel puudub tühi filtririba', get('.filter-bar').hidden && !a.errors.length, noErr(a));
    a.close();
  }

  // ---------- 2. otsingud ja kirjete avamine
  {
    const qs = ['holter', '6417', 'haigusleht', 'tonsilliit', 'IGRA', 'jalaortoos', '1966', 'raviarve', 'hüpertoonia', 'marevan', 'õe retsept', '7050', 'TSH', 'puude taotlemine', 'koloskoopia', 'ratastool', 'EEK-2', 'vaimse tervise õde', 'KNH', '9072'];
    const a = await boot();
    const empty = [];
    for (const q of qs) {
      await a.type(q);
      if (!a.rows() && !a.res().querySelector('.ycard')) empty.push(q);
      await openRows(a, 12);
    }
    check(`${qs.length} otsingut annavad vasteid ja kirjed avanevad vigadeta`, !empty.length && !a.errors.length, (empty.length ? 'vasteta: ' + empty.join(', ') : '') + noErr(a));
    // Tärn tähendab fonditi eri tingimust: peatrauma diagnoosid käivad röntgeni, mitte psühholoogi koodide kohta.
    const starText = async (code) => { await a.type(code); await openRows(a, 1); return a.res().querySelector('article').textContent; };
    check('peapiirkonna röntgenil on S00–S09 tingimus', /S00–S09/.test(await starText('7900')));
    check('psühholoogi koodil ei ole röntgeni tingimust', !/S00–S09/.test(await starText('7607')));
    a.close();
  }

  // ---------- 3. iga kategooria nimekiri ja kirjete detailvaated
  {
    const a = await boot();
    const filters = [...a.w.document.querySelectorAll('#chips [data-filter]')].map((c) => c.dataset.filter).filter((f) => f !== 'all');
    let opened = 0;
    for (const f of filters) {
      a.click(a.w.document.querySelector(`#chips [data-filter="${f}"]`));
      const before = a.res().querySelectorAll('button.head[aria-expanded="true"]').length;
      await openRows(a, 25);
      opened += a.res().querySelectorAll('button.head[aria-expanded="true"]').length - before;
    }
    for (const c of [...a.w.document.querySelectorAll('#chips [data-fund]')].map((x) => x.dataset.fund)) {
      a.click(a.w.document.querySelector(`#chips [data-fund="${c}"]`));
      await openRows(a, 10);
    }
    check(`kategooriate (${filters.join(', ')}) ja fondide nimekirjad: kirjed avanevad vigadeta`, opened > 50 && !a.errors.length, `${opened} avatud kirjet${noErr(a)}`);
    a.close();
  }

  // ---------- 4. kõik teemakaardid täisvaates (otselingiga võtme järgi)
  {
    const a = await boot();
    let n = 0;
    const bad = [];
    for (const [it] of itemsOf('j')) {
      a.w.history.pushState({ tab: 'avaleht', q: '', filter: 'all', fund: null, k: 'j:' + it.k }, '', '?k=' + encodeURIComponent('j:' + it.k));
      a.w.dispatchEvent(new a.w.PopStateEvent('popstate', { state: a.w.history.state }));
      const shown = a.res().querySelector('article.row');
      if (!shown || !a.res().textContent.includes(it.n)) bad.push(it.k); else n++;
    }
    check(`kõik ${itemsOf('j').length} teemakaarti avanevad täisvaates`, !bad.length && !a.errors.length, `${n} avatud${bad.length ? '; ei avanenud: ' + bad.join(', ') : ''}${noErr(a)}`);
    a.close();
  }

  // ---------- 5. esiletõst ei riku HTML-olemeid
  {
    const hit = itemsOf('j').find(([it]) => [...(it.r || []), ...(it.e || [])].some((r) => (r.s || '').includes("'")));
    if (hit) {
      const a = await boot({ search: '?k=' + encodeURIComponent('j:' + hit[0].k) });
      await a.type('39');
      const pin = a.res().querySelector('.pin');
      check('esiletõst: avatud kaart + otsing „39“ ei jäta lehele rikutud olemeid', !!pin && literalEntities(pin).length === 0 && !a.errors.length, noErr(a));
      a.close();
    } else console.log('     (ülakomaga teemakaarti andmetes ei ole, esiletõstu test jäi vahele)');
  }

  // Kontrolli ka järjestust, mitte ainult seda, kas mingi vaste leidus.
  {
    const a = await boot();
    for (const [q, key] of [
      ['pereõde haigusleht', 'tvl'], ['kas pereõde võib avada haiguslehe?', 'tvl'],
      ['pereode hooldusleht', 'tvl'], ['haigusleht tagasiulatuvalt', 'tvl'],
      ['õe retsept', 'oigused'], ['pereõe retseptiõigus', 'oigused'],
      ['kui kaua makstakse haigushüvitist', 'haigusleht'], ['колоноскопия', 'kys-endoskoopia'],
      ['koloskoopia vene keeles', 'kys-endoskoopia'], ['holter', '6371'], ['6417', '6417'],
    ]) {
      await a.type(q);
      const head = a.res().querySelector('article.row .head');
      const it = DATA.items[Number(head?.dataset.open)];
      check('esimene vaste – ' + q, (it?.k || it?.c) === key, a.title());
      if (q === 'pereõde haigusleht') check('väljavõte sobivast punktist', head?.querySelector('.excerpt')?.textContent.includes('Kes avab'));
      if (q === 'õe retsept') check('teine vaste on ravimid', DATA.items[Number(a.res().querySelectorAll('article.row .head')[1]?.dataset.open)]?.k === 'ravimid');
    }
    await a.type('holtre');
    const suggestion = a.res().querySelector('button[data-q="holter"]');
    check('trükiviga pakub kinnitatavat parandust', !!suggestion && !a.rows());
    if (suggestion) a.click(suggestion);
    check('parandus avab uue otsingu', a.w.document.querySelector('#q').value === 'holter' && a.rows() > 0);
    await a.type('haigusleht xxyyzz');
    check('osaline vaste on tähistatud', /osalisi vasteid/.test(a.res().textContent) && /Puuduv otsisõna/.test(a.res().textContent));
    await a.type('haigusleht 99887766');
    check('puuduvat koodi ei jäeta otsingust välja', !a.rows() && !a.res().querySelector('[data-q]'));
    await a.type('6417');
    a.click(a.w.document.querySelector('#chips [data-filter="b"]'));
    check('täpne teenusekood on leitav ka laborifiltriga', /Täpne vaste väljaspool filtrit/.test(a.res().textContent));
    a.close();
  }
  {
    const a = await boot({ search: '?q=proovifraasxyz' });
    check('vana link avaneb ja aadress puhastatakse', a.param('q') == null && a.w.document.querySelector('#q').value === 'proovifraasxyz');
    const link = a.res().querySelector('.notfound a');
    check('otsingut ei saadeta GitHubi ega muudesse päringutesse', link && !decodeURIComponent(link.href).includes('proovifraasxyz') &&
      !a.requests.some((url) => url.includes('proovifraasxyz')) && !JSON.stringify(a.w.history.state).includes('proovifraasxyz'));
    await a.type('pereõde haigusleht');
    a.click(a.res().querySelector('article.row .head'));
    const feedback = a.res().querySelector('article.row .notfound a');
    check('kaardi tagasisidel on ainult avalik võti', feedback && decodeURIComponent(feedback.href).includes('j:tvl') &&
      !decodeURIComponent(feedback.href).includes('pereõde') && !a.errors.length, noErr(a));
    a.close();
  }

  // Lemmikud eri vaadetes, andmevahetus ning piiratud salvestusruum.
  {
    const key = 'teatmik-favorites-v1';
    const a = await boot({ storage: { [key]: 'katkine JSON' } });
    const favList = (app) => [...app.res().querySelectorAll('#favorites .fav-open')];
    const topic = a.res().querySelector('.qbtn.teema[data-focus]');
    const topicId = topic.dataset.focus;
    const topicStar = topic.parentElement.querySelector('[data-fav]');
    a.click(topicStar.querySelector('path'));
    check('tärn ei ava kaarti ja näitab valitud olekut', a.param('k') == null && topicStar.getAttribute('aria-pressed') === 'true' &&
      favList(a)[0]?.dataset.focus === topicId && !topic.contains(topicStar));
    a.click(favList(a)[0]);
    const full = a.res().querySelector('article .fav-star');
    check('lemmik avab õige kaardi', a.param('k') === 'j:' + DATA.items[topicId].k && full.getAttribute('aria-pressed') === 'true');
    a.click(full);
    check('täisvaatest eemaldamine ei sulge kaarti', full.getAttribute('aria-pressed') === 'false' && !!a.res().querySelector('.detail'));
    await a.back();
    check('viimase eemaldamine taastab avalehe juhise', !favList(a).length && !!a.res().querySelector('#favorites .hint'));
    const stars = [...a.res().querySelectorAll('.qbtn.teema + [data-fav]')].slice(0, 7);
    stars.forEach(a.click);
    const more = a.res().querySelector('[data-act="fav-more"]');
    check('ees on kuus viimast valikut', favList(a).length === 6 && favList(a)[0].dataset.focus === stars[6].dataset.fav && !!more);
    a.click(more);
    check('kõik lemmikud avanevad', favList(a).length === 7);
    a.click(a.res().querySelector('#favorites [data-fav]'));
    check('avalehelt eemaldamine muudab ka algse tärni', favList(a).length === 6 && stars[6].getAttribute('aria-pressed') === 'false');
    a.w.localStorage.removeItem(key);
    a.w.dispatchEvent(new a.w.StorageEvent('storage', { key }));
    check('teise akna muudatus tühjendab nimekirja', !favList(a).length);
    const guide = a.res().querySelector('.qbtn.rj + [data-fav]');
    a.click(guide);
    const guideKey = 'g:' + DATA.items[guide.dataset.fav].k;
    await a.type('6417');
    a.click(a.res().querySelector('article.row .fav-star'));
    await a.type('IGRA');
    const lab = a.res().querySelector('article.row.lab .fav-star');
    a.click(lab);
    const stored = a.w.localStorage.getItem(key);
    const saved = JSON.parse(stored);
    check('teenus, analüüs ja juhend salvestuvad tunnustena', saved.length === 3 && saved.includes('s:6417') &&
      saved.includes(guideKey) && saved.some((x) => x.startsWith('b:')) && !a.errors.length, noErr(a));
    a.close();

    const fresh = JSON.parse(DATA_RAW);
    fresh.items.unshift({ t: 'k', id: 'nihutus', n: 'Uus link', u: 'https://example.org/' });
    fresh.items.find((x) => x.t === 's' && x.c === '6417').n = 'Uuendatud teenus';
    fresh.meta.fingerprint = 'lemmikute-uuendus';
    const b = await boot({ storage: { [key]: stored }, files: {
      'data/version.json': JSON.stringify(fresh.meta), 'data/data.json?': JSON.stringify(fresh),
    } });
    check('uuesti avades ja uuendamisel säilivad valikud ning muutub nimetus', favList(b).length === 3 &&
      favList(b)[1].textContent.includes('Uuendatud teenus') && !b.errors.length, noErr(b));
    b.click(favList(b)[1]);
    check('pärast järjekorra muutust avatakse ikka õige kood', b.param('k') === 's:6417');
    b.close();

    // Samad nimetused ja koodid, erinev proovimaterjal. Testandmed ei sõltu hinnakirja järjestusest.
    const demo = JSON.parse(DATA_RAW);
    const sample = demo.items.find((x) => x.t === 'b');
    for (const mat of ['Materjal A', 'Materjal B']) demo.items.unshift({ ...sample, ab: null, n: 'Katsekülv', mat });
    const demoBoot = (storage) => boot({ storage, files: { 'data/data.json': JSON.stringify(demo), 'data/version.json': null } });
    const before = await demoBoot({});
    await before.type('katsekülv');
    before.click(before.res().querySelector('article.lab .fav-star'));
    const sampleFav = before.w.localStorage.getItem(key);
    before.close();
    [demo.items[0], demo.items[1]] = [demo.items[1], demo.items[0]];
    const after = await demoBoot({ [key]: sampleFav });
    check('sama nimega analüüsi eristab proovimaterjal ka võrguta', favList(after)[0]?.dataset.focus === '1' &&
      favList(after)[0].textContent.includes('Materjal B') && !after.errors.length);
    after.close();

    const c = await boot();
    Object.defineProperty(c.w.Storage.prototype, 'setItem', { value() { throw new Error('puudub kirjutusõigus'); } });
    c.click(c.res().querySelector('.qbtn.teema + [data-fav]'));
    check('keelatud salvestusruumiga toimib ajutine lemmik', favList(c).length === 1 &&
      c.w.document.querySelector('.toast').textContent.includes('ei lubanud') && !c.errors.length);
    c.close();
  }

  // ---------- 6. ajalugu: tagasiliikumine ja otselingid
  {
    const a = await boot();
    const home = a.res().innerHTML;
    const card = a.res().querySelector('button.qbtn.teema[data-focus]');
    const key = 'j:' + DATA.items[+card.dataset.focus].k;
    a.click(card);
    const focusHtml = a.res().innerHTML;
    check('kaardi avamine lisab aadressi võtme (?k=)', a.param('k') === key && a.res().querySelector('[data-act="home"]') != null, `k=${a.param('k')}`);
    await a.back();
    check('tagasi: kaardilt avalehele', a.param('k') == null && a.res().innerHTML === home && !a.errors.length, noErr(a));
    await a.forward();
    check('edasi: tagasi kaardile', a.param('k') === key && a.res().innerHTML === focusHtml);
    await a.back();
    await a.type('holter');
    const n1 = a.rows();
    await a.type('holter ekg');
    check('otsinguteksti ei ole aadressis ega ajaloo andmetes', a.param('q') == null &&
      !JSON.stringify(a.w.history.state).includes('holter') && n1 > 0);
    await a.back();
    check('tagasi: otsingust avalehele ühe sammuga', a.param('q') == null && a.w.document.querySelector('#q').value === '' && a.res().innerHTML === home);
    await a.forward();
    check('edasi taastab otsingu akna mälust', a.w.document.querySelector('#q').value === 'holter ekg');
    await a.back();
    a.click(a.w.document.querySelector('#tabs [data-tab="rahastus"]'));
    check('vahelehe vahetus on aadressis (?tab=)', a.param('tab') === 'rahastus');
    await a.back();
    check('tagasi: eelmisele vahelehele', a.param('tab') == null && a.res().innerHTML === home && !a.errors.length, noErr(a));
    a.close();

    // rakenduse enda nupud, mis viivad tagasi sinna, kust tuldi, ei kasvata ajalugu
    const b = await boot();
    const home2 = b.res().innerHTML;
    const len0 = b.w.history.length;
    await b.type('holter');
    b.click(b.w.document.querySelector('#clear'));
    await sleep(80);
    check('Tühjenda otsingust: avaleht, ajalukku ei lisandu kirjet', b.res().innerHTML === home2 && b.param('q') == null && b.w.history.length === len0 + 1 && b.w.history.state.prev == null, `ajaloo pikkus ${b.w.history.length} (algul ${len0})`);
    b.click(b.res().querySelector('button.qbtn.teema[data-focus]'));
    const kA = b.param('k');
    b.click(b.res().querySelector('[data-act="home"]'));
    await sleep(80);
    check('„← Avaleht“ kaardilt: avaleht, ajalukku ei lisandu kirjet', b.res().innerHTML === home2 && b.param('k') == null && b.w.history.length === len0 + 1, `ajaloo pikkus ${b.w.history.length}`);
    await b.forward();
    check('edasi pärast „← Avaleht“: sama kaart', b.param('k') === kA && !b.errors.length, noErr(b));
    // kaart → otsing (kaart jääb tulemuste alla lahti) → Tühjenda → tagasi samal kaardil
    await b.type('ekg');
    const pinned = !!b.res().querySelector('.pin');
    b.click(b.w.document.querySelector('#clear'));
    await sleep(80);
    check('kaart → otsing → Tühjenda: tagasi samal kaardil', pinned && b.param('k') === kA && b.param('q') == null && b.res().querySelector('[data-act="home"]') != null && !b.errors.length, noErr(b));
    await b.back();
    check('tagasi kaardilt: avaleht', b.res().innerHTML === home2 && !b.errors.length, noErr(b));
    b.close();

    const d = await boot({ search: '?k=' + encodeURIComponent('s:6417') });
    check('otselink ?k=s:6417 avab koodi täisvaates', d.res().textContent.includes('6417') && d.res().querySelector('[data-act="home"]') != null && !d.errors.length, noErr(d));
    d.close();
    const x = await boot({ search: '?k=' + encodeURIComponent('j:sellist-ei-ole') });
    check('tundmatu võtmega otselink avab avalehe', x.sections() > 0 && !x.errors.length, noErr(x));
    x.close();
  }

  // ---------- 7. püsivad võtmed: andmete uuenemine ei vaheta avatud kirjet
  {
    const fresh = JSON.parse(DATA_RAW);
    fresh.items.unshift({ t: 'k', id: 'test-uus-link', n: 'Testlink (nihutab kõigi kirjete indeksit)', u: 'https://example.org/', d: '' });
    fresh.meta.fingerprint = 'uus';
    const target = itemsOf('j')[3][0];
    const a = await boot({ search: '?k=' + encodeURIComponent('j:' + target.k), files: { 'data/version.json': JSON.stringify({ built: DATA.meta.built, fingerprint: 'uus', checked: DATA.meta.date }), 'data/data.json?': JSON.stringify(fresh) } });
    await sleep(150);
    const loaded = a.requests.some((u) => u.startsWith('data/data.json?'));
    check('andmete uuenemisel jääb sama kirje avatuks', loaded && a.res().textContent.includes(target.n) && a.res().querySelector('[data-act="home"]') != null && a.param('k') === 'j:' + target.k && !a.errors.length, `uus andmefail laaditud: ${loaded}${noErr(a)}`);
    a.close();
  }

  // ---------- 8. kuvamisviga vana andmefailiga ei jäta rakendust kinni
  {
    const bad = JSON.parse(DATA_RAW);
    delete bad.items.find((x) => x.t === 'l').b; // indeksi ehitamine viskab vea
    bad.meta.fingerprint = 'vana';
    const good = JSON.parse(DATA_RAW);
    good.meta.fingerprint = 'uus';
    const a = await boot({ files: { 'data/data.json': JSON.stringify(bad), 'data/version.json': JSON.stringify({ built: DATA.meta.built, fingerprint: 'uus' }), 'data/data.json?': JSON.stringify(good) } });
    await sleep(200);
    check('vigane vahemälu + uuem versioon olemas: rakendus taastub ise', a.sections() > 0 && !/tekkis viga/.test(a.res().textContent));
    a.close();
    const b = await boot({ files: { 'data/data.json': JSON.stringify(bad), 'data/version.json': JSON.stringify({ built: DATA.meta.built, fingerprint: 'vana' }) } });
    check('vigane andmefail, uuemat ei ole: veateade ja nupp „Laadi uuesti“', /tekkis viga/.test(b.res().textContent) && !!b.res().querySelector('button[data-act="reload"]'));
    b.close();
    const c = await boot({ files: { 'data/version.json': null } });
    check('võrguta (version.json ei vasta): rakendus töötab olemasolevate andmetega', c.sections() > 0 && !c.errors.length, noErr(c));
    c.close();
  }

  // ---------- 9. Versioon, Eesti kuupäev ja üldine hoiatus kõigis vaadetes
  {
    const clock = { now: Date.parse('2026-12-31T21:59:00Z') };
    const old = JSON.parse(DATA_RAW);
    Object.assign(old.meta, { date: '2026-12-01', built: '2026-12-01T04:00:00Z', fingerprint: 'v1', rtWarn: [] });
    for (const src of Object.values(old.meta.sources)) Object.assign(src, { kuni: null, tulevased: [] });
    const data = JSON.stringify(old);
    const version = (date, fp = 'v1') => JSON.stringify({
      built: fp === 'v1' ? old.meta.built : '2026-12-31T04:00:00Z', fingerprint: fp, checked: date,
    });
    const start = (ver, extra = {}) => boot({ clock, ...extra, files: {
      'data/data.json': data, 'data/version.json': ver, ...extra.files,
    } });
    const note = (a) => a.w.document.querySelector('#freshness');
    const header = (a) => a.w.document.querySelector('#checked').textContent;
    const stale = await start(version('2026-12-23'));
    check('8 päeva vana kontroll annab hoiatuse', !note(stale).hidden && /7 päeva/.test(note(stale).textContent));
    stale.close();
    const ok = await start(version('2026-12-24'));
    const info = ok.res().querySelector('#status').textContent;
    check('7 päeva on lubatud, andmete ja kontrolli kuupäevad on eraldi', note(ok).hidden &&
      /Andmed viimati muutusid/.test(info) && /Viimati kontrollitud/.test(info) && header(ok).includes('24.12.2026'));
    const saved = ok.w.localStorage.getItem('teatmik-checked-v2');
    ok.close();
    const off = await start(null, { storage: { 'teatmik-checked-v2': saved } });
    check('sama versiooni kontrolliaeg säilib võrguta', note(off).hidden && header(off).includes('24.12.2026'));
    off.close();
    const other = await start(null, { storage: { 'teatmik-checked-v2': JSON.stringify({ fingerprint: 'v2', date: '2026-12-31' }), 'teatmik-checked': '2026-12-31' } });
    check('teise versiooni või tunnuseta kuupäev ei varja hoiatust', !note(other).hidden && header(other).includes('01.12.2026'));
    other.close();

    const fresh = JSON.parse(data);
    Object.assign(fresh.meta, { fingerprint: 'v2', built: '2026-12-31T04:00:00Z', date: '2026-12-31' });
    for (const body of [null, data, '{', JSON.stringify({ ...fresh, meta: { ...fresh.meta, built: old.meta.built } })]) {
      const bad = await start(version('2026-12-31', 'v2'), { files: { 'data/data.json?': body } });
      check('katkine või sobimatu allalaadimine ei kinnita uut versiooni', bad.sections() > 0 &&
        !note(bad).hidden && header(bad).includes('01.12.2026') && !bad.w.localStorage.getItem('teatmik-checked-v2'));
      bad.close();
    }
    const updated = await start(version('2026-12-31', 'v2'), { files: { 'data/data.json?': JSON.stringify(fresh) } });
    check('sobiv fail kinnitatakse pärast kuvamist', note(updated).hidden && header(updated).includes('31.12.2026') &&
      JSON.parse(updated.w.localStorage.getItem('teatmik-checked-v2'))?.fingerprint === 'v2' && !updated.errors.length);
    updated.close();

    old.meta.sources.metoodika.tulevased = [{ id: 'test', alates: '2027-01-01' }];
    const topic = old.items.find((x) => x.t === 'j');
    topic.tul = [{ alates: '2027-01-01', s: 'Aastavahetuse testteade', a: [] }];
    const a = await start(version('2026-12-31'), { search: '?k=j:' + topic.k, files: { 'data/data.json': JSON.stringify(old) } });
    check('enne südaööd pole hoiatust', note(a).hidden && a.res().textContent.includes('Aastavahetuse testteade'));
    clock.now += 60000;
    a.w.document.dispatchEvent(new a.w.Event('visibilitychange'));
    await sleep(60);
    check('Eesti südaööl ilmub hoiatus ka avatud teemakaardile ja teade säilib',
      !note(a).hidden && note(a).textContent.includes('jõustumis') && a.res().textContent.includes('Aastavahetuse testteade') &&
      a.requests.filter((u) => u === 'data/version.json').length === 2 && !a.errors.length, noErr(a));
    a.close();
    old.meta.sources.metoodika.tulevased = [];
    old.meta.sources.metoodika.kuni = '2026-12-31';
    const expired = await start(null, { search: '?q=6417', files: { 'data/data.json': JSON.stringify(old) }, storage: {
      'teatmik-checked-v2': JSON.stringify({ fingerprint: 'v1', date: '2026-12-31' }),
    } });
    check('aegunud akt ka ilma järgmise redaktsioonita annab otsingus võrguta hoiatuse', !note(expired).hidden && note(expired).textContent.includes('jõustumis'));
    expired.close();
  }

  // „Mis muutus“: meditsiiniseadme rühma muutus ja pika sätte punktid eraldi ridadel.
  {
    const data = JSON.parse(DATA_RAW);
    data.muutused = [{ src: 'meditsiiniseadmed', k: 'ryhmatest', tul: true, n: 'Testloetelu', lyh: 'Meditsiiniseadmed',
      u: 'https://www.riigiteataja.ee/akt/1', eu: 'https://www.riigiteataja.ee/akt/2', alates: '2027-01-01', ealates: '2026-07-01',
      ms: { uus: [], kadunud: [], hind: [], pct: [], ryhm: [['1', 'Kott', [['A', 50]], [['A', 50], ['B', 90]]], ['2', 'Puusatugi', [['A', 90]], [['C', 90]]], ['3', 'Sukk', [['A', 90], ['B', 90]], [['A', 90]]]] },
      pars: [{ par: '§ 1', n: 'Säte', u: 'https://www.riigiteataja.ee/akt/1', lo: [['', 'Alus: 1) esimene; 2) vana', 'Alus: 1) esimene; 2) uus']] }] }];
    const a = await boot({ search: '?k=u:ryhmatest', files: { 'data/data.json': JSON.stringify(data) } });
    const t = a.res().textContent;
    check('rühma muutus: lisandus, vahetus ja väljajäämine', t.includes('lisandus: B (90%)') && t.includes('A (90%) → C (90%)') && t.includes('välja: B (90%)') && t.includes('alles: A (50%)'));
    check('muutunud sätte punktid on eraldi ridadel', a.res().querySelectorAll('.ud-new br').length === 2 && a.res().querySelector('.ud-new ins')?.textContent === 'uus');
    check('rühma muutuste vaade ilma vigadeta', !a.errors.length, noErr(a));
    a.close();
  }

  // Kui kaldume uude aastasse, ei tohi ennustada kontrollimata andmete kehtivust.
  {
    const clock = { now: Date.parse('2026-12-30T12:00:00Z') };
    const data = JSON.parse(DATA_RAW);
    const service = data.items.find((x) => x.t === 's' && x.c === '6417');
    service.f = ['f37'];
    const change = { src: 'metoodika', k: 'test', tul: true, n: 'Testmuudatus', lyh: 'Metoodika',
      u: 'https://www.riigiteataja.ee/akt/1', eu: 'https://www.riigiteataja.ee/akt/2', alates: '2027-01-01',
      fond: [['lisaks', '+', '6417', service.n], ['uuring', '-', '6417', service.n], ['lisaks', '+', 'XYZ99', 'Uus teenus']] };
    data.muutused = [change, { ...change, k: 'hind', src: 'ttl', alates: '2027-02-01', fond: [],
      kood: { hind: [['6417', 10, 11]], nimi: [['6417', 'Senine', 'Uus nimi']] } },
      { ...change, k: 'vana', tul: false, alates: '2025-01-01' }];
    const a = await boot({ clock, files: { 'data/data.json': JSON.stringify(data), 'data/version.json': null } });
    await a.type('6417');
    const card = () => a.res().querySelector('article .change-line');
    check('koodil on fondi vahetus ühel real', card()?.textContent.includes('01.01.2027 · Uuringufond → Tegevusfond') &&
      !!a.res().querySelector('article .badge.f37') && !a.res().querySelector('article .badge.lisaks'));
    await openRows(a, 1);
    const notices = () => a.res().querySelectorAll('article .change-note');
    check('hilisem hind ja nimi on eraldi koos algallikaga', notices().length === 2 &&
      /11,00/.test(notices()[1].textContent) && notices()[1].textContent.includes('Uus nimi') &&
      notices()[0].querySelector('a').href === change.u);
    clock.now += 2 * 86400000;
    a.w.document.dispatchEvent(new a.w.Event('visibilitychange'));
    await sleep(60);
    check('jõustumispäeval hoiatab vana versioon', notices()[0]?.textContent.includes('kontrolli algallikat'));
    await a.type('XYZ99');
    check('tulevane kood on leitav kehtiva teenuseta', a.res().querySelector('.change-note')?.textContent.includes('Tegevusfond'));
    a.click(a.w.document.querySelector('#chips [data-filter="all"]'));
    await a.type('');
    a.click(a.w.document.querySelector('#chips [data-filter="u"]'));
    const target = [...a.res().querySelectorAll('article')].find((r) => r.textContent.includes('01.01.2027'));
    a.click(target.querySelector('.head'));
    const rows = [...a.res().querySelectorAll('.detail tr')].filter((r) => r.textContent.includes('6417'));
    check('muudatuste tabelis on fondi vahetus ühel real', rows.length === 1 &&
      rows[0].textContent.includes('Uuringufond → Tegevusfond') && !a.errors.length, noErr(a));
    a.close();
  }

  // Kontrollnimekiri kasutab ainult valitud lisa andmeid. Kasutaja märgid ja otsing jäävad kopeeritavast tekstist välja.
  {
    const data = JSON.parse(DATA_RAW);
    const tb = data.items.find((x) => x.t === 'j' && x.k === 'ekons').tab.find((t) => t.read);
    const cardio = tb.read.findIndex(([n]) => n.startsWith('Kardioloog'));
    const skin = tb.read.findIndex(([n]) => n.startsWith('Dermatoveneroloog'));
    const url = tb.read[cardio][2][1];
    tb.checklists = { [url]: { conditions: ['A. Esimene tingimus', 'B. Teine tingimus'],
      fields: ['1.1. Kaebused', '1.2. Uuringud <kontroll>'] } };
    delete tb.checklists[tb.read[skin][2][1]];
    const clock = { now: Date.parse(data.meta.date + 'T09:00:00Z') };
    const files = { 'data/data.json': JSON.stringify(data), 'data/version.json': null };
    const a = await boot({ mobile: true, files, clock, search: '?k=j:ekons' });
    const panel = (s) => a.res().querySelector('.ek-panel ' + s);
    const select = (idx) => {
      const field = panel('select');
      field.value = String(idx);
      field.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    };
    check('eriala tuleb teadlikult valida', panel('select').value === '' && !panel('.ek-list'));
    let copied = '', blocked = false;
    Object.defineProperty(a.w.navigator, 'clipboard', { value: { writeText: async (s) => {
      if (blocked) throw new Error('Lõikelaud on blokeeritud');
      copied = s;
    } } });
    select(cardio);
    check('suunamise tingimused, täpne PDF ja ohutult kuvatud nõuded', panel('.ek-conditions').textContent.includes('B. Teine') &&
      panel('.ek-source a').href === url && !panel('kontroll') && panel('.ek-list').textContent.includes('<kontroll>'));
    const saved = a.w.localStorage.length;
    a.click(panel('input'));
    check('märge jääb ainult avatud vaatesse', panel('input').checked && saved === a.w.localStorage.length);
    a.click(panel('[data-act="ek-copy"]'));
    await sleep(0); // Asünkroonne lõikelauatoiming ja tagasiside peavad lõppema enne akna sulgemist.
    check('kopeeritav tühi põhi arvestab eriala', a.w.document.querySelector('.toast')?.textContent === 'Saatekirja põhi kopeeritud' &&
      copied.includes('Kardioloog') && copied.includes('EKG') && !copied.includes('kontroll>'));
    a.click(panel('[data-act="ek-reset"]'));
    check('valikute tühjendamine', !panel('input:checked'));
    a.click(panel('input'));
    select(skin);
    check('eriala vahetus eemaldab eelmise valikud ja vanem andmefail suunab PDF-i', !panel('input:checked') && !panel('.ek-conditions') &&
      panel('.note')?.textContent.includes('väljavõte') && /foto/.test(panel('pre').textContent) && !panel('pre').textContent.includes('EKG'));
    blocked = true;
    a.click(panel('[data-act="ek-copy"]'));
    await sleep(0);
    check('keelatud lõikelauaga avaneb tekst käsitsi kopeerimiseks', panel('.ek-preview').open &&
      a.w.document.querySelector('.toast')?.textContent.includes('Automaatne kopeerimine ei õnnestunud'));
    const templates = new Set();
    for (let i = 0; i < tb.read.length; i++) {
      select(i);
      if (panel('.ek-source a').href === tb.read[i][2][1]) templates.add(panel('pre').textContent.split('\n').slice(1).join('\n'));
    }
    check('eraldi põhi ja õige algallikas igal erialal', templates.size === tb.read.length && !a.errors.length, templates.size + ' eriala' + noErr(a));
    select('');
    check('tühja erialaga ei jää eelmise eriala kopeerimisnuppu', !panel('[data-act="ek-copy"]'));
    a.close();
    const b = await boot({ files, clock });
    await b.type('kardioloog e-konsultatsioon');
    await openRows(b, 1);
    check('erialaga otsing valib nõuetekohase kontrollnimekirja', b.res().querySelector('.ek-select')?.value === String(cardio) && !b.errors.length, noErr(b));
    b.close();
    data.meta.sources.metoodika.kuni = '2020-01-01';
    const old = await boot({ clock, search: '?k=j:ekons', files: { ...files, 'data/data.json': JSON.stringify(data) } });
    const field = old.res().querySelector('.ek-select');
    field.value = String(cardio);
    field.dispatchEvent(new old.w.Event('change', { bubbles: true }));
    check('aegunud metoodika ei esita vana väljavõtet kehtivana', !old.res().querySelector('.ek-conditions') &&
      old.res().querySelector('.ek-body .note')?.textContent.includes('aegunud'));
    old.close();
  }

  if (unhandled.length) { console.log('VIGA käsitlemata vead: ' + unhandled.slice(0, 3).join(' | ')); fail++; }
  console.log(fail ? `\n${fail} kontrolli ebaõnnestus` : '\nKõik kontrollid läbitud');
  process.exit(fail ? 1 : 0);
})();
