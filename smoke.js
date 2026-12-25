const { chromium } = require('playwright');
const path = require('path');

// Resolves index.html next to this script by default; override with an argument.
const TARGET = process.argv[2] || path.resolve(__dirname, 'index.html');
const URL = 'file://' + TARGET;

// Use a pinned Chromium if PLAYWRIGHT_CHROMIUM is set, otherwise let Playwright
// find its own (run `npx playwright install chromium` once).
const LAUNCH = process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {};
const results = [];
function check(name, cond, extra){ results.push({name, pass: !!cond, extra: extra||''}); }

(async () => {
  const browser = await chromium.launch(LAUNCH);
  const page = await browser.newPage({ viewport:{width:430,height:900} });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if(m.type()==='error') errors.push('console: '+m.text()); });
  await page.goto(URL);
  await page.waitForTimeout(300);

  // ── Step 0 validation blocks empty name
  await page.click('#ob0 .btn');
  check('step0 blocks empty name', await page.isVisible('#ob0'), await page.textContent('#err0'));

  await page.fill('#inp-name','Steve');
  await page.fill('#inp-days','16');
  // Both issue selects are built from one ISSUES list; a desync between them
  // is the failure mode this guards.
  const issues = await page.evaluate(() => ({
    ob: Array.from(document.querySelectorAll('#inp-sub option')).map(o => o.value),
    st: Array.from(document.querySelectorAll('#s-sub option')).map(o => o.value)
  }));
  check('onboarding and settings issue lists match', JSON.stringify(issues.ob) === JSON.stringify(issues.st),
    issues.ob.length + ' vs ' + issues.st.length);
  check('issue list has nicotine', issues.ob.includes('Nicotine / vaping'));
  check('issue list has gaming', issues.ob.includes('Gaming'));
  check('issue list keeps legacy values', issues.ob.includes('Alcohol') && issues.ob.includes('Prefer not to say'));
  await page.selectOption('#inp-sub','Nicotine / vaping');
  await page.selectOption('#inp-sub','Alcohol');
  await page.fill('#inp-cycle','18');
  check('region default CA', await page.inputValue('#inp-region') === 'CA');
  await page.click('#ob0 .btn');
  await page.waitForTimeout(150);
  check('advanced to step 1', await page.isVisible('#ob1'));

  // ── Triggers persist
  const chipCount = await page.locator('#chips-signals .chip').count();
  check('signal chips rendered', chipCount === 8, 'count='+chipCount);
  await page.click('#chips-signals .chip:nth-child(4)'); // Going quiet
  await page.click('#chips-emotional .chip:nth-child(1)'); // Loneliness
  const trg = await page.evaluate(() => JSON.parse(localStorage.getItem('ria3')).triggers);
  check('triggers persisted to localStorage', trg.signals.includes('Going quiet') && trg.emotional.includes('Loneliness'), JSON.stringify(trg.signals));

  await page.click('#ob1 .btn');
  await page.waitForTimeout(150);

  // ── Step 2 requires a phone number
  await page.click('#ob2 .btn');
  check('step2 blocks with no phone', await page.isVisible('#ob2'), await page.textContent('#err2'));
  await page.fill('#inp-c1','Dave'); await page.fill('#inp-c1p','204 555 0123');
  await page.click('#chips-tone .chip:nth-child(3)'); // Hardline
  await page.click('#ob2 .btn');
  await page.waitForTimeout(150);
  check('advanced to step 3', await page.isVisible('#ob3'));

  await page.fill('#inp-aff','My kids need me present.');
  await page.fill('#inp-loss','Everything that matters.');
  await page.fill('#inp-clean','Present. Working. Trusted.');
  await page.fill('#inp-binge','200'); await page.fill('#inp-freq','4');
  await page.click('#ob3 .btn');
  await page.waitForTimeout(200);

  // ── Summary reflects entered data
  const ss = await page.textContent('#ss-content');
  check('summary shows name+triggers+contacts', /Steve/.test(ss) && /Triggers mapped/.test(ss) && /Hardline|Contacts reachable/.test(ss), ss.replace(/\s+/g,' ').slice(0,180));

  await page.click('#ob4 .btn');
  await page.waitForTimeout(300);
  check('app launched (nav visible)', await page.isVisible('#nav'));
  check('onboarding hidden', !(await page.isVisible('#onboarding')));

  // ── Home renders real values
  check('days clean = 17', (await page.textContent('#stat-days')) === '17', await page.textContent('#stat-days'));
  check('money saved computed', (await page.textContent('#stat-saved')) !== '$0', await page.textContent('#stat-saved'));
  check('loss text shown', (await page.textContent('#loss-text')).includes('Everything'));

  // ── Crisis bar: real tel: links, Canadian numbers
  const telHrefs = await page.$$eval('#crisis-home a', as => as.map(a => a.getAttribute('href')));
  check('crisis tel:988 present', telHrefs.includes('tel:988'), JSON.stringify(telHrefs));
  check('crisis sms:988 present', telHrefs.includes('sms:988'));
  check('NORS number present', telHrefs.includes('tel:18886886677'));
  check('emergency 911 note', (await page.textContent('#crisis-home')).includes('911'));

  // ── Contacts are dialable
  await page.click('#nav-support'); await page.waitForTimeout(150);
  const cHref = await page.$$eval('#contacts-list a', as => as.map(a=>a.getAttribute('href')));
  check('contact tel: link built from digits', cHref.some(h => h === 'tel:2045550123'), JSON.stringify(cHref));

  // ── Crisis keyword coverage (the P0)
  await page.click('#nav-ai'); await page.waitForTimeout(150);
  await page.fill('#chat-input',"i don't want to be here anymore");
  await page.click('#screen-ai .btn2');
  await page.waitForTimeout(200);
  const chat = await page.textContent('#chat-log');
  const crisisLinks = await page.$$eval('#chat-log .msg-crisis a', as => as.map(a=>a.getAttribute('href')));
  check('suicide phrase triggers crisis block', crisisLinks.includes('tel:988'), JSON.stringify(crisisLinks));
  check('crisis reply does not give generic fallback', !/Choose one stabilizing move/.test(chat));

  await page.fill('#chat-input','i think he overdosed');
  await page.click('#screen-ai .btn2');
  await page.waitForTimeout(200);
  check('overdose phrase routes to emergency', (await page.textContent('#chat-log')).includes('911'));

  // ── Check-in persists answers + drives drift
  await page.click('#nav-home'); await page.waitForTimeout(150);
  await page.click('text=✓ Check in today');
  await page.waitForTimeout(200);
  check('checkin modal shows own signals', (await page.textContent('#checkin-signals')).includes('Going quiet'));
  await page.click('#modal-checkin .cq[data-q="urges"] .cqo:nth-child(3)');      // Strong
  await page.click('#modal-checkin .cq[data-q="isolation"] .cqo:nth-child(3)');  // Gone dark
  await page.click('#modal-checkin .btn2');
  await page.waitForTimeout(200);
  const log = await page.evaluate(() => JSON.parse(localStorage.getItem('ria3')).checkinLog);
  check('checkin answers persisted', log.length===1 && log[0].isolation==='Gone dark' && log[0].urges==='Strong', JSON.stringify(log[0]));

  const banner = await page.textContent('#risk-banner');
  check('drift banner cites the real reason', /gone dark/i.test(banner), banner.replace(/\s+/g,' ').slice(0,140));

  // ── Tone drives red mode copy
  await page.evaluate(() => enterRedMode());
  await page.waitForTimeout(150);
  check('hardline red-mode copy applied', (await page.textContent('#red-title')).includes('STOP'), await page.textContent('#red-title'));
  check('crisis lines inside red mode', (await page.textContent('#crisis-red')).includes('9-8-8'));
  await page.evaluate(() => exitRedMode());

  // ── Re-entry persists and can reset the count
  await page.click('#nav-support'); await page.waitForTimeout(150);
  await page.click('text=Open re-entry');
  await page.waitForTimeout(200);
  check('re-entry offers user own signals', (await page.textContent('#relapse-signal-opts')).includes('Going quiet'));
  await page.click('#modal-relapse .cq[data-q="firstPull"] .cqo:nth-child(1)');
  await page.click('#modal-relapse .cq[data-q="missedSignal"] .cqo:nth-child(1)');
  await page.click('#modal-relapse .cq[data-q="reset"] .cqo:nth-child(1)'); // Yes, reset
  await page.click('#modal-relapse .btn2');
  await page.waitForTimeout(300);
  const rel = await page.evaluate(() => JSON.parse(localStorage.getItem('ria3')).relapses);
  check('relapse persisted', rel.length===1 && rel[0].firstPull==='Days ago', JSON.stringify(rel[0]));
  check('day count reset to 1', (await page.textContent('#stat-days'))==='1', await page.textContent('#stat-days'));
  check('re-entry history stays behind the tap', (await page.textContent('#relapse-history')) === '');
  await page.click('#lb-reentry');
  check('re-entry history rendered', (await page.textContent('#relapse-history')).includes('Missed signal'));

  // ── Accordion + breathing ring
  await page.click('#nav-tools'); await page.waitForTimeout(150);
  await page.click('#screen-tools .tool-card:nth-child(3) .tc-head');
  await page.waitForTimeout(350);
  check('accordion opens', await page.evaluate(() => document.querySelectorAll('#screen-tools .tc-body.open').length === 1));
  await page.evaluate(() => startBreath('main'));
  await page.waitForTimeout(400);
  check('breathing ring animates', (await page.textContent('#breath-ring')) === 'Inhale', await page.textContent('#breath-ring'));
  await page.evaluate(() => stopBreath('main'));

  // ── Reload keeps everything
  await page.reload(); await page.waitForTimeout(400);
  check('state survives reload', await page.isVisible('#nav') && (await page.textContent('#uname'))==='Steve');
  const trg2 = await page.evaluate(() => JSON.parse(localStorage.getItem('ria3')).triggers);
  check('triggers survive reload', trg2.signals.includes('Going quiet'));

  // ── Region switch changes crisis lines
  const caText = await page.textContent('#crisis-home');
  check('CA region does not show Ontario-only ConnexOntario', !caText.includes('ConnexOntario'));
  await page.evaluate(() => { S.region='ON'; saveState(); renderCrisis(); });
  await page.waitForTimeout(150);
  const onLinks = await page.$$eval('#crisis-home a', as => as.map(a=>a.getAttribute('href')));
  const onText = await page.textContent('#crisis-home');
  check('ON region shows ConnexOntario between 988 and NORS', onText.indexOf('9-8-8') < onText.indexOf('ConnexOntario') && onText.indexOf('ConnexOntario') < onText.indexOf('NORS'));
  check('ConnexOntario call, text and web actions', onLinks.includes('tel:18665312600') && onLinks.includes('sms:247247?body=CONNEX') && onLinks.includes('https://www.connexontario.ca/'), JSON.stringify(onLinks));
  check('ON region keeps national lines', onLinks.includes('tel:988') && onLinks.includes('tel:18886886677'));
  await page.evaluate(() => { S.region='US'; saveState(); renderCrisis(); });
  await page.waitForTimeout(150);
  check('US region swaps to SAMHSA', (await page.textContent('#crisis-home')).includes('SAMHSA'));
  await page.evaluate(() => { S.region='OTHER'; S.customCrisis={name:'Lifeline',tel:'131114'}; saveState(); renderCrisis(); });
  await page.waitForTimeout(150);
  const custom = await page.$$eval('#crisis-home a', as => as.map(a=>a.getAttribute('href')));
  check('custom region line works', custom.includes('tel:131114'), JSON.stringify(custom));

  // ── Regression: Settings save must not inflate the day count
  await page.evaluate(() => { S.startDate = '2026-08-01'; saveState(); populate(); });
  await page.waitForTimeout(150);
  const before = await page.textContent('#stat-days');
  for(let i=0;i<3;i++){ await page.evaluate(() => { openSettings(); saveSettings(); }); await page.waitForTimeout(100); }
  const after = await page.textContent('#stat-days');
  check('day count stable across 3 settings saves', before === after, before + ' -> ' + after);

  await page.evaluate(() => openSettings());
  await page.fill('#s-date','2027-01-01');
  await page.evaluate(() => saveSettings());
  await page.waitForTimeout(150);
  check('future date clamps to day 1', (await page.textContent('#stat-days')) === '1', await page.textContent('#stat-days'));

  // ══ Phase 1-3: storage, pattern view, ledger, backup ══════════════

  // ── Photos live in IndexedDB, not localStorage
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 12; c.height = 12;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#888'; ctx.fillRect(0,0,12,12);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const file = new File([blob], 'test.png', { type:'image/png' });
    await new Promise(res => handleFiles([file], res));
  });
  await page.waitForTimeout(300);
  const memShape = await page.evaluate(() => JSON.stringify((S.memories||[]).slice(-1)[0] || {}));
  check('photo stored by IndexedDB key, not base64', memShape.includes('"k"') && !memShape.includes('data:image'), memShape.slice(0,120));
  const lsClean = await page.evaluate(() => !(localStorage.getItem('ria3') || '').includes('data:image'));
  check('localStorage carries no image payload', lsClean);
  const idbHas = await page.evaluate(async () => {
    const m = (S.memories||[]).slice(-1)[0];
    if(!m || !m.k) return false;
    const b = await idbGet(m.k);
    return !!(b && b.size > 0);
  });
  check('photo blob readable back from IndexedDB', idbHas);
  const imgSrc = await page.evaluate(() => { renderMemory(); const i = document.querySelector('#memory-grid img'); return i ? i.getAttribute('src') : ''; });
  check('memory grid renders from object URL', imgSrc.startsWith('blob:'), imgSrc.slice(0,40));

  // ── Your pattern: the user can actually see their check-ins
  await page.evaluate(() => {
    S.checkinLog = [
      { date:'2026-08-20', urges:'Some', reachedOut:'Yes', isolation:'Connected', intensity:3 },
      { date:'2026-08-24', urges:'Strong', reachedOut:'No', isolation:'Pulling back', intensity:7, signalToday:'Going quiet' },
      { date:'2026-08-27', urges:'Strong', reachedOut:'No', isolation:'Isolated', intensity:9 }
    ];
    S.relapses = [{ date:'2026-08-27', note:'x' }];
    saveState(); renderPattern();
  });
  await page.waitForTimeout(150);
  const patRows = await page.locator('#pattern-view .pat-row').count();
  check('pattern view lists every check-in', patRows === 3, 'rows=' + patRows);
  const patText = await page.textContent('#pattern-view');
  check('pattern view shows the answers, not just dots', patText.includes('Pulling back') && patText.includes('Going quiet'));
  check('pattern view shows intensity values', patText.includes('9/10'));
  const svgPts = await page.getAttribute('#pattern-view polyline', 'points');
  check('intensity plotted as a line', (svgPts || '').split(' ').length === 3, svgPts);
  check('re-entry marks stay behind the tap', (await page.locator('#pattern-view line[stroke-dasharray]').count()) === 0 && !/re-entry/.test(await page.textContent('#pattern-view')));
  await page.evaluate(() => toggleReentries());
  const relLine = await page.locator('#pattern-view line[stroke-dasharray]').count();
  check('re-entry days marked on the chart', relLine === 1, 'marks=' + relLine);

  // ── Check-in UI, driven for real.
  // Every check-in assertion above injects checkinLog straight into state. That
  // is exactly how the phantom 5/10 slider default survived 66 green
  // assertions: no test had ever opened the modal and pressed the buttons.
  // These do.
  const snapshot = await page.evaluate(() => JSON.stringify({ startDate:S.startDate, days:S.days, cycle:S.cycle }));

  await page.evaluate(() => { S.checkinLog = []; S.checkins = []; S.relapses = []; saveState(); });
  await page.evaluate(() => openCheckin());
  await page.waitForTimeout(80);
  const startLbl = (await page.textContent('#int-v') || '').trim();
  check('intensity starts unset, not 5', startLbl === 'not set', startLbl);
  await page.click('#modal-checkin .cq[data-q="urges"] .cqo:text-is("None")');
  await page.waitForTimeout(50);
  check('slider hidden when urges are None', await page.isHidden('#intensity-wrap'));
  await page.click('#modal-checkin .cq[data-q="isolation"] .cqo:text-is("Connected")');
  await page.click('#modal-checkin .btn2');
  await page.waitForTimeout(120);
  const noneEntry = await page.evaluate(() => S.checkinLog[S.checkinLog.length - 1]);
  check('urges None records 0, not a phantom 5', noneEntry && noneEntry.intensity === 0, JSON.stringify(noneEntry));

  await page.evaluate(() => { S.checkinLog = []; S.checkins = []; saveState(); });
  await page.evaluate(() => openCheckin());
  await page.waitForTimeout(80);
  await page.click('#modal-checkin .cq[data-q="urges"] .cqo:text-is("Some")');
  await page.waitForTimeout(50);
  check('slider shown when urges are not None', await page.isVisible('#intensity-wrap'));
  await page.click('#modal-checkin .btn2');
  await page.waitForTimeout(120);
  const untouched = await page.evaluate(() => S.checkinLog[S.checkinLog.length - 1]);
  check('untouched slider records null, not 5', untouched && untouched.intensity === null, JSON.stringify(untouched));
  const patInt = (await page.textContent('#pattern-view .pat-int') || '').trim();
  check('unrated check-in shows a dash, not 0/10', patInt === '—', patInt);

  await page.evaluate(() => { S.checkinLog = []; S.checkins = []; saveState(); });
  await page.evaluate(() => openCheckin());
  await page.waitForTimeout(80);
  await page.click('#modal-checkin .cq[data-q="urges"] .cqo:text-is("Strong")');
  await page.evaluate(() => { const r = document.getElementById('checkin-intensity'); r.value = 8; r.dispatchEvent(new Event('input')); });
  await page.click('#modal-checkin .btn2');
  await page.waitForTimeout(120);
  const moved = await page.evaluate(() => S.checkinLog[S.checkinLog.length - 1]);
  check('moved slider records the value the user set', moved && moved.intensity === 8, JSON.stringify(moved));

  // An unrated entry is a gap in the line, never a plotted zero.
  await page.evaluate(() => {
    S.checkinLog = [
      { date:'2026-09-01', urges:'Some', intensity:3 },
      { date:'2026-09-02', urges:'Some', intensity:4 },
      { date:'2026-09-03', urges:'Some', intensity:null },
      { date:'2026-09-04', urges:'Some', intensity:6 },
      { date:'2026-09-05', urges:'Some', intensity:7 }
    ];
    saveState(); renderPattern();
  });
  await page.waitForTimeout(120);
  const polys = await page.locator('#pattern-view polyline').count();
  check('line breaks across an unrated gap', polys === 2, 'polylines=' + polys);
  const dots = await page.locator('#pattern-view circle').count();
  check('no dot plotted for an unrated entry', dots === 4, 'dots=' + dots);
  check('unrated entries are named in the caption', (await page.textContent('#pattern-view')).includes('unrated'));

  // ── Drift score ignores stale check-ins.
  // Before this, lastCheckin() scored regardless of age: log "gone dark" once,
  // stop checking in, and the app sat in permanent red forever.
  const drift = await page.evaluate(() => {
    const key = d => { const x = new Date(); x.setDate(x.getDate() - d); return getLocalDateKey(x); };
    S.checkins = []; S.relapses = []; S.startDate = ''; S.days = 0; S.cycle = 0; S.redMode = false; S.mood = '';
    S.checkinLog = [{ date: key(30), urges:'Strong', isolation:'Gone dark', intensity:9 }];
    const stale = getDriftScore().score;
    S.checkinLog = [{ date: key(0), urges:'Strong', isolation:'Gone dark', intensity:9 }];
    const fresh = getDriftScore().score;
    return { stale, fresh };
  });
  check('a 30-day-old "gone dark" stops scoring', drift.stale < drift.fresh, JSON.stringify(drift));
  check('a fresh "gone dark" still scores high', drift.fresh >= 5, JSON.stringify(drift));

  // ── v2→v3 migration clears unverifiable 5s
  const mig = await page.evaluate(() => {
    S.schemaVersion = 2;
    S.checkinLog = [
      { date:'2026-08-01', urges:'None',   intensity:5 },
      { date:'2026-08-02', urges:'Strong', intensity:9 },
      { date:'2026-09-30', urges:'Some',   intensity:5 }
    ];
    migrateIntensity();
    return { v: S.schemaVersion, vals: S.checkinLog.map(e => e.intensity) };
  });
  check('migration clears pre-fix phantom 5s', mig.vals[0] === null, JSON.stringify(mig.vals));
  check('migration keeps real non-5 values', mig.vals[1] === 9, JSON.stringify(mig.vals));
  check('migration leaves post-fix entries alone', mig.vals[2] === 5, JSON.stringify(mig.vals));
  check('migration stamps schemaVersion 3', mig.v === 3, String(mig.v));

  // ── The score is a mirror, never a verdict (rule 4.10)
  // Floor line shows only when it is true: no check-in, or a stale one.
  const floor = await page.evaluate(() => {
    const key = d => { const x = new Date(); x.setDate(x.getDate() - d); return getLocalDateKey(x); };
    const el = document.getElementById('risk-floor');
    const read = () => ({ shown: !el.classList.contains('hidden'), txt: el.textContent });
    const saved = S.checkinLog;
    S.checkinLog = []; renderRiskBanner(); const none = read();
    S.checkinLog = [{ date: key(5), urges:'None', isolation:'Connected', intensity:0 }]; renderRiskBanner(); const stale = read();
    S.checkinLog = [{ date: key(0), urges:'None', isolation:'Connected', intensity:0 }]; renderRiskBanner(); const fresh = read();
    S.checkinLog = saved; renderRiskBanner();
    return { none, stale, fresh };
  });
  check('floor line shows when there are no check-ins', floor.none.shown && /haven't checked in/i.test(floor.none.txt), JSON.stringify(floor.none));
  check('floor line shows and names the age when stale', floor.stale.shown && /5 days ago/.test(floor.stale.txt), JSON.stringify(floor.stale));
  check('floor line hides after a fresh check-in', !floor.fresh.shown, JSON.stringify(floor.fresh));
  const bannerHtml = await page.evaluate(() => {
    const key = d => { const x = new Date(); x.setDate(x.getDate() - d); return getLocalDateKey(x); };
    S.checkinLog = [{ date: key(0), urges:'Strong', isolation:'Gone dark', intensity:9 }];
    renderRiskBanner();
    return document.getElementById('risk-banner').innerHTML;
  });
  check('risk banner shows the reasons, not a number', /gone dark/.test(bannerHtml) && !/score/i.test(bannerHtml), bannerHtml.slice(0, 90));

  // Hand the rest of the suite back the state it expects: the three-entry log
  // from the pattern section, and the onboarding values these drift tests cleared.
  await page.evaluate(snap => {
    const o = JSON.parse(snap);
    S.startDate = o.startDate; S.days = o.days; S.cycle = o.cycle;
    S.checkinLog = [
      { date:'2026-08-20', urges:'Some', reachedOut:'Yes', isolation:'Connected', intensity:3 },
      { date:'2026-08-24', urges:'Strong', reachedOut:'No', isolation:'Pulling back', intensity:7, signalToday:'Going quiet' },
      { date:'2026-08-27', urges:'Strong', reachedOut:'No', isolation:'Isolated', intensity:9 }
    ];
    S.relapses = [{ date:'2026-08-27', note:'x' }];
    S.checkins = [];
    saveState(); renderPattern();
  }, snapshot);

  // ── Usage ledger counts events, never content
  await page.evaluate(() => { S.usage = { firstOpen:'', days:[], redMode:0, timerStarts:0, timerDone:0, breathDone:0, tools:{}, contactTaps:0, crisisTaps:0, checkins:0, relapses:0, exports:0 }; saveState(); });
  await page.evaluate(() => { startBuy10(); stopBuy10(); });
  await page.evaluate(() => enterRedMode());
  await page.evaluate(() => exitRedMode());
  await page.evaluate(() => { const h = document.querySelector('#screen-tools .tc-head'); if(h) toggleTool(h); });
  await page.evaluate(() => {
    const a = document.querySelector('#crisis-home a.crisis-act');
    if(a){ a.addEventListener('click', e => e.preventDefault()); a.click(); }
  });
  await page.waitForTimeout(150);
  const u = await page.evaluate(() => JSON.parse(JSON.stringify(S.usage)));
  check('ledger counts timer starts', u.timerStarts === 1, JSON.stringify(u.timerStarts));
  check('ledger counts red mode entries', u.redMode === 1, JSON.stringify(u.redMode));
  check('ledger counts tool opens by name', Object.keys(u.tools || {}).length === 1, JSON.stringify(u.tools));
  check('ledger counts crisis-bar taps', u.crisisTaps === 1, JSON.stringify(u.crisisTaps));
  const ledgerClean = JSON.stringify(u);
  check('ledger holds no free text from the user', !ledgerClean.includes('Steve') && !ledgerClean.includes('Going quiet'), ledgerClean.slice(0,150));

  // ── Backup round-trip through the real file input
  const backup = await page.evaluate(async () => JSON.stringify(await buildBackup()));
  check('backup includes check-in history', backup.includes('2026-08-24'));
  check('backup carries photos as data URLs', backup.includes('data:image'));
  await page.evaluate(() => { S.name = 'WIPED'; S.checkinLog = []; S.memories = []; saveState(); populate(); renderPattern(); });
  await page.waitForTimeout(100);
  check('state wiped before restore', (await page.evaluate(() => S.checkinLog.length)) === 0);
  await page.evaluate(() => openSettings());
  await page.setInputFiles('#s-restore', { name:'ria-backup.json', mimeType:'application/json', buffer: Buffer.from(backup) });
  await page.waitForTimeout(500);
  const restored = await page.evaluate(() => ({ name: S.name, logs: (S.checkinLog||[]).length, mems: (S.memories||[]).length }));
  check('restore brings back the name', restored.name === 'Steve', restored.name);
  check('restore brings back check-in history', restored.logs === 3, 'logs=' + restored.logs);
  check('restore brings back photos', restored.mems === 1, 'mems=' + restored.mems);
  const restoredImg = await page.evaluate(async () => { await loadPhotos(); renderMemory(); const i = document.querySelector('#memory-grid img'); return i ? i.getAttribute('src') : ''; });
  check('restored photo renders', restoredImg.startsWith('blob:'), restoredImg.slice(0,40));
  await page.evaluate(() => closeSettings());

  // ── The on-device guarantee, asserted rather than assumed
  const fs = require('fs');
  const source = fs.readFileSync(TARGET, 'utf8');
  const net = (source.match(/\bfetch\s*\(|XMLHttpRequest|new WebSocket|navigator\.sendBeacon/g) || []);
  check('no network calls anywhere in the app', net.length === 0, net.join(','));
  check('no geolocation access', !/navigator\.geolocation/.test(source));

  // ── Build readout: which version is this device actually running
  await page.evaluate(() => openSettings());
  await page.waitForTimeout(200);
  const buildTxt = await page.textContent('#s-build');
  check('settings names the shell build', /Shell: \S/.test(buildTxt || ''), buildTxt);
  check('settings reports cache state', /Cache: /.test(buildTxt || ''), buildTxt);
  const shellConst = await page.evaluate(() => typeof SHELL_BUILD === 'string' && SHELL_BUILD.length > 0);
  check('SHELL_BUILD is set', shellConst);
  // ── About RIA: one source (#about-ria on onboarding step 0), mirrored in Settings
  const about = await page.evaluate(() => ({
    ob: (document.getElementById('about-ria') || {}).textContent || '',
    st: (document.getElementById('s-about') || {}).textContent || ''
  }));
  check('about copy present on onboarding step 0', /RIA helps you catch it/.test(about.ob) && /doesn't watch you/.test(about.ob));
  check('settings about mirrors onboarding about', about.ob.trim().length > 0 && about.ob.trim() === about.st.trim());
  check('settings about is visible', await page.isVisible('#s-about'));
  await page.evaluate(() => closeSettings());
  // User-facing copy must not claim RIA observes the user. HTML comments stripped
  // so the copy rule's own wording doesn't trip it. External service names excluded.
  const uiText = source.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\/[^\n]*/g, '');
  const spy = uiText.match(/\b(RIA|it|we|app)\s+(watches|is watching|tracks|is tracking|monitors|noticed|detects|detected)\b|Drift detected/gi) || [];
  check('no surveillance wording in UI copy', spy.length === 0, spy.join(','));

  // ── Red flags. Driven through the UI, not injected into state: the
  // slider bug survived 66 green assertions because nothing pressed the
  // buttons. Only the calendar is moved by state, because the clock can't be.
  await page.evaluate(() => { document.querySelectorAll('.modal-wrap.open,.redmode-wrap.open,.buy10-wrap.open').forEach(e => e.classList.remove('open')); go('tools'); });
  check('red flags card on Tools', await page.isVisible('#flags-card'));
  await page.click('#flags-card button:has-text("Manage red flags")');
  check('red flags manager opens', await page.isVisible('#modal-flags'));
  await page.fill('#flag-name', 'Mike');
  await page.fill('#flag-phone', '(204) 555-0199');
  await page.click('#modal-flags .btn2');
  check('red flag needs a reason in the user\'s words', /in your words/i.test(await page.textContent('#flag-err')) && (await page.evaluate(() => (S.flags || []).length)) === 0);
  await page.fill('#flag-why', 'Every time I call him I end up using.');
  await page.click('#modal-flags .btn2');
  const fl1 = await page.evaluate(() => JSON.parse(localStorage.getItem('ria3')).flags);
  check('person flag persisted: digits-only number, 2-min default pause', fl1.length === 1 && fl1[0].kind === 'person' && fl1[0].phone === '2045550199' && fl1[0].pause === 120, JSON.stringify(fl1));
  await page.click('#flag-kind .chip[data-val="app"]');
  check('app flag hides the number field', !(await page.isVisible('#flag-phone')));
  await page.fill('#flag-name', 'Instagram');
  await page.fill('#flag-why', 'Scrolling at 2am is how it starts.');
  await page.selectOption('#flag-pause', '60');
  await page.click('#modal-flags .btn2');
  const fl2 = await page.evaluate(() => S.flags);
  check('app flag persisted with its own pause and no number', fl2.length === 2 && fl2[1].kind === 'app' && fl2[1].pause === 60 && !fl2[1].phone);
  check('each flag gets a way in from Tools', (await page.locator('#flags-quick button').count()) === 2);
  const mikeId = fl2[0].id, igId = fl2[1].id;
  check('setup link points at the gate', (await page.inputValue(`#fl-${igId}`)).endsWith('#gate=' + igId));

  const harderApp = await page.textContent(`#setup-${igId} [data-harder]`);
  const harderPerson = await page.textContent(`#setup-${mikeId} [data-harder]`);
  check('app setup closes the side doors: notifications, sign-out, gambling blocker', /Notifications/.test(harderApp) && /Sign out/.test(harderApp) && /BetBlocker/.test(harderApp), harderApp.slice(0, 120));
  check('person setup closes the side doors: block number, messaging apps', /Block/.test(harderPerson) && /WhatsApp/.test(harderPerson), harderPerson.slice(0, 120));

  // Asymmetry: stronger now, weaker tomorrow.
  const pauseSel = `.flag-row[data-id="${igId}"] select[data-pause]`;
  await page.selectOption(pauseSel, '300');
  check('longer pause applies now', (await page.evaluate(id => findFlag(id).pause, igId)) === 300);
  await page.selectOption(pauseSel, '60');
  const pp = await page.evaluate(id => ({ p: findFlag(id).pause, pend: findFlag(id).pendingPause, tom: tomorrowKey() }), igId);
  check('shorter pause waits until tomorrow', pp.p === 300 && pp.pend && pp.pend.sec === 60 && pp.pend.from === pp.tom, JSON.stringify(pp));
  await page.click(`.flag-row[data-id="${igId}"] [data-remove]`);
  check('removal is deferred to tomorrow', (await page.evaluate(id => findFlag(id).pendingRemove === tomorrowKey(), igId)));
  await page.click(`.flag-row[data-id="${igId}"] [data-keep]`);
  check('keep cancels a pending removal', !(await page.evaluate(id => findFlag(id).pendingRemove, igId)));
  await page.evaluate(id => { findFlag(id).pendingPause.from = todayKey(); saveState(); applyPendingFlagChanges(); }, igId);
  check('a pending shorter pause lands on its day', (await page.evaluate(id => findFlag(id).pause, igId)) === 60);
  await page.evaluate(() => closeModal('modal-flags'));

  // Gate, in a second page carrying the same saved state, with a fake clock
  // for the pause. (The first page owns its context, so storage is copied in.)
  const savedRaw = await page.evaluate(() => localStorage.getItem('ria3'));
  const gctx = await browser.newContext({ viewport:{width:430,height:900} });
  await gctx.addInitScript(raw => { if(!sessionStorage.getItem('seeded')){ localStorage.setItem('ria3', raw); sessionStorage.setItem('seeded', '1'); } }, savedRaw);
  const gp = await gctx.newPage();
  gp.on('pageerror', e => errors.push('gate page: ' + e.message));
  await gp.clock.install();
  await gp.goto(URL + '#gate=' + mikeId);
  await gp.waitForTimeout(200);
  check('gate opens from a #gate= link', await gp.isVisible('#gate-wrap'));
  check('gate shows the user\'s own reason', /end up using/.test(await gp.textContent('#gate-why')));
  const lossTxt = await gp.evaluate(() => S.loss);
  check('gate shows what they lose, in their words', !!lossTxt && (await gp.textContent('#gate-loss')).includes(lossTxt), lossTxt);
  check('exit to support is offered from the first second', await gp.isVisible('#gate-call'));
  check('go-ahead is locked while the pause runs', !(await gp.isVisible('#gate-type')));
  check('opening the gate is counted', (await gp.evaluate(id => findFlag(id).opens, mikeId)) === 1);
  await gp.clock.runFor(60000);
  check('still locked halfway through the pause', !(await gp.isVisible('#gate-type')), await gp.textContent('#gate-timer'));
  await gp.clock.runFor(61000);
  check('typing step appears when the pause ends', await gp.isVisible('#gate-type'));
  check('go ahead disabled before the sentence is typed', await gp.isDisabled('#gate-go'));
  const pasteBlocked = await gp.evaluate(() => { const ev = new Event('paste', { bubbles:true, cancelable:true }); document.getElementById('gate-input').dispatchEvent(ev); return ev.defaultPrevented; });
  check('pasting the sentence is blocked', pasteBlocked);
  await gp.fill('#gate-input', 'i know where this leads');
  check('a partial sentence does not unlock', await gp.isDisabled('#gate-go'));
  await gp.fill('#gate-input', 'I know where this leads, and I am choosing it anyway.');
  check('the full sentence unlocks (case and punctuation forgiven)', !(await gp.isDisabled('#gate-go')));
  await gp.click('#gate-go');
  const through = await gp.evaluate(id => ({ f: findFlag(id), u: S.usage }), mikeId);
  check('going ahead is counted on the flag and the ledger', through.f.wentThrough === 1 && through.f.turnedBack === 0 && through.u.gateWentThrough === 1, JSON.stringify({ f: through.f.wentThrough, u: through.u.gateWentThrough }));
  check('number is handed over only after the gate', (await gp.getAttribute('#gate-done [data-gate-tel]', 'href')) === 'tel:2045550199');
  // Backing out after going ahead closes, but must not count a second outcome.
  await gp.click('#gate-back');
  const once = await gp.evaluate(id => findFlag(id), mikeId);
  check('one gate, one outcome: backing out after going ahead is not a second count', once.wentThrough === 1 && once.turnedBack === 0, JSON.stringify(once));
  check('closing the gate clears the link from the address', !(await gp.evaluate(() => location.hash)) && !(await gp.isVisible('#gate-wrap')));

  // Leaving the screen must not run the pause down.
  await gp.evaluate(id => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); openGate(id); }, mikeId);
  await gp.clock.runFor(300000);
  check('pause does not run while the screen is hidden', !(await gp.isVisible('#gate-type')) && (await gp.textContent('#gate-timer')) === '2:00', await gp.textContent('#gate-timer'));
  await gp.evaluate(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await gp.click('#gate-back');
  const back = await gp.evaluate(id => ({ f: findFlag(id), u: S.usage }), mikeId);
  check('turning back is counted once', back.f.turnedBack === 1 && back.f.wentThrough === 1 && back.u.gateTurnedBack === 1);

  // "Just testing" un-counts the open.
  const opensBefore = await gp.evaluate(id => findFlag(id).opens, igId);
  await gp.evaluate(id => openGate(id), igId);
  await gp.click('#gate-testlink');
  const tested = await gp.evaluate(id => findFlag(id), igId);
  check('"just testing" leaves no count behind', tested.opens === opensBefore && tested.turnedBack === 0 && tested.wentThrough === 0, JSON.stringify(tested));

  // A shortcut whose flag isn't on this device still gets the full pause.
  await gp.goto(URL + '#gate=nosuchflag1');
  await gp.waitForTimeout(200);
  check('unknown flag still opens a gate', await gp.isVisible('#gate-wrap') && /doesn't have/.test(await gp.textContent('#gate-sub')));
  check('unknown flag gate is still locked', !(await gp.isVisible('#gate-type')));
  const ledgerFlags = await gp.evaluate(() => JSON.stringify(S.usage));
  check('ledger holds no red-flag names or reasons', !/Mike|Instagram|using|2am/.test(ledgerFlags), ledgerFlags.slice(0, 150));
  await gctx.close();

  // ── Report groundwork (ria-v22): dated counts, start-date history, several
  // warning signs, relapse start, persistent storage. Driven through the UI.
  const hctx = await browser.newContext({ viewport:{width:430,height:900} });
  const hp = await hctx.newPage();
  hp.on('pageerror', e => errors.push('v22: ' + e.message));
  await hp.addInitScript(() => {
    window.__persistCalls = 0; window.__persisted = false;
    Object.defineProperty(navigator, 'storage', { configurable:true, value:{
      persisted: async () => window.__persisted,
      persist: async () => { window.__persistCalls++; return window.__persisted; },
      estimate: async () => ({ usage: 2048 })
    }});
  });
  await hp.clock.install({ time: new Date(2026, 11, 20, 23, 50) });
  await hp.goto(URL);
  // An existing v21 user: old single-sign entry, totals with no dates.
  await hp.evaluate(() => localStorage.setItem('ria3', JSON.stringify({
    name:'Pat', startDate:'2026-12-01', days:19, cycle:0, schemaVersion:3,
    triggers:{ emotional:[], situational:[], signals:['Going quiet','Cancelling plans','Irritability'] },
    checkins:['2026-12-19'], checkinLog:[{ date:'2026-12-19', urges:'Some', reachedOut:'Yes', isolation:'Connected', intensity:4, signalToday:'Going quiet' }],
    relapses:[], usage:{ firstOpen:'2026-09-05', days:['2026-12-19'], redMode:3, timerStarts:5, tools:{}, checkins:1 }
  })));
  await hp.goto('about:blank'); await hp.goto(URL);
  await hp.waitForTimeout(100);
  const st = () => hp.evaluate(() => JSON.parse(localStorage.getItem('ria3')));
  let h = await st();
  check('upgrade keeps old totals', h.usage.timerStarts === 5 && h.usage.redMode === 3, JSON.stringify(h.usage));
  check('upgrade invents no dated counts', Object.keys(h.usage.daily).length === 0 && h.usage.dailyFrom === '2026-12-20', JSON.stringify(h.usage));
  check('upgrade records the current start date', JSON.stringify(h.startHistory.map(x => [x.date, x.how])) === '[["2026-12-01","first"]]', JSON.stringify(h.startHistory));
  check('old single-sign entry still shown', (await hp.textContent('#pattern-view')).includes('Signal: Going quiet'));
  check('old single-sign entry still reaches the banner', (await hp.textContent('#risk-banner')).includes('Going quiet'));

  const sign = n => `#modal-checkin .cq[data-q="signalsToday"] .cqo:text-is("${n}")`;
  await hp.click('text=✓ Check in today');
  await hp.click(sign('None of these')); await hp.click(sign('Going quiet')); await hp.click(sign('Irritability'));
  await hp.click('#modal-checkin .btn2');
  h = await st();
  check('several warning signs are stored', JSON.stringify(h.checkinLog[1].signalsToday) === '["Going quiet","Irritability"]', JSON.stringify(h.checkinLog[1]));
  check('several warning signs are shown back', (await hp.textContent('#pattern-view')).includes('Signals: Going quiet, Irritability'));
  const multi = await hp.evaluate(() => { const r = getDriftScore(); const e = lastCheckin(), keep = e.signalsToday; e.signalsToday = ['Irritability']; const one = getDriftScore().score; e.signalsToday = keep; return { r, one }; });
  check('several signs score the same as one', multi.r.score === multi.one, JSON.stringify(multi));
  check('every flagged sign is quoted in the reasons', multi.r.reasons.some(x => x.includes('Going quiet') && x.includes('Irritability')), JSON.stringify(multi.r.reasons));
  await hp.click('text=✓ Check in today');
  check('reopening today shows the signs already picked', JSON.stringify(await hp.locator('#modal-checkin .cqo.sel').allTextContents()) === '["Going quiet","Irritability"]');
  await hp.click(sign('None of these'));
  await hp.click('#modal-checkin .btn2');
  check('"None of these" clears signs and stores an empty list', JSON.stringify((await st()).checkinLog[1].signalsToday) === '[]');
  await hp.click('text=✓ Check in today'); await hp.click(sign('None of these')); await hp.click('#modal-checkin .btn2');
  check('an unanswered sign question is null, not none', (await st()).checkinLog[1].signalsToday === null);

  // Counts land on the day they happened, and testing a shortcut un-counts
  // the day it was opened even if midnight passes in between.
  await hp.evaluate(() => { startBuy10(); stopBuy10(); bumpTool('Breathing'); openGate('nosuchflag1'); });
  await hp.clock.setFixedTime(new Date(2026, 11, 21, 0, 10));
  await hp.click('#gate-testlink');
  await hp.evaluate(() => { startBuy10(); stopBuy10(); });
  h = await st();
  check('counts are kept per day', h.usage.daily['2026-12-20'].timerStarts === 1 && h.usage.daily['2026-12-21'].timerStarts === 1 && h.usage.timerStarts === 7, JSON.stringify(h.usage));
  check('tool opens are kept per day', h.usage.daily['2026-12-20']['tool:Breathing'] === 1);
  check('a tested shortcut leaves no dated count', !('gateOpens' in h.usage.daily['2026-12-20']) && !('gateOpens' in h.usage.daily['2026-12-21']), JSON.stringify(h.usage.daily));
  check('dated counts hold nothing the user wrote', !/Pat|quiet|Irritability/.test(JSON.stringify(h.usage)));

  // Re-entry: start day is optional, never pre-filled, never in the future.
  await hp.click('#nav-support'); await hp.click('text=Open re-entry');
  check('relapse start is not pre-filled', (await hp.inputValue('#relapse-started')) === '');
  await hp.fill('#relapse-started', '2027-01-05'); await hp.dispatchEvent('#relapse-started', 'change');
  check('a future relapse start is cleared', (await hp.inputValue('#relapse-started')) === '');
  await hp.fill('#relapse-started', '2026-12-17');
  await hp.click('#modal-relapse .cq[data-q="reset"] .cqo:text-is("Yes, reset")');
  await hp.click('#modal-relapse .btn2');
  h = await st();
  check('relapse keeps logged date and start date apart', h.relapses[0].date === '2026-12-21' && h.relapses[0].startedOn === '2026-12-17', JSON.stringify(h.relapses));
  check('a reset keeps the earlier start date', JSON.stringify(h.startHistory.map(x => [x.date, x.how])) === '[["2026-12-01","first"],["2026-12-21","reset"]]' && h.startDate === '2026-12-21', JSON.stringify(h.startHistory));
  check('day count is 1 after the reset', (await hp.evaluate(() => getDaysClean())) === 1);
  await hp.click('text=Open re-entry'); await hp.click('#modal-relapse .btn2');
  check('a blank relapse start is stored as null', (await st()).relapses[1].startedOn === null);

  // Settings: saving with the date untouched adds nothing; changing it does.
  await hp.evaluate(() => openSettings()); await hp.waitForTimeout(100);
  check('Settings says storage may be cleared when not protected', (await hp.textContent('#s-storage')).includes('may clear it'), await hp.textContent('#s-storage'));
  check('Settings lists what is stored without re-entries', /check-in\(s\)/.test(await hp.textContent('#s-storage')) && (await hp.evaluate(() => S.relapses.length)) === 2 && !/re-entry|relapse/i.test(await hp.textContent('#s-storage')), await hp.textContent('#s-storage'));
  await hp.evaluate(() => saveSettings());
  check('saving Settings unchanged adds no start date', (await st()).startHistory.length === 2);
  await hp.evaluate(() => openSettings()); await hp.fill('#s-date', '2026-12-18'); await hp.evaluate(() => saveSettings());
  h = await st();
  check('an edited start date is recorded as an edit', h.startHistory.length === 3 && h.startHistory[2].date === '2026-12-18' && h.startHistory[2].how === 'edit', JSON.stringify(h.startHistory));
  await hp.evaluate(() => { window.__persisted = true; openSettings(); }); await hp.waitForTimeout(100);
  check('Settings says so when storage is protected', (await hp.textContent('#s-storage')).includes('agreed not to clear'));

  // A tab asks once; an installed app keeps asking until granted.
  check('storage protection requested on first launch', (await hp.evaluate(() => localStorage.getItem('ria-persist-asked'))) === '1');
  await hp.goto('about:blank'); await hp.goto(URL); await hp.waitForTimeout(100);
  check('a browser tab is not asked twice', (await hp.evaluate(() => window.__persistCalls)) === 0);
  check('an installed app asks again if refused', (await hp.evaluate(async () => { window.isStandalonePWA = () => true; await requestPersistence(); return window.__persistCalls; })) === 1);

  // Backup round trip carries the new fields; a pre-v22 backup still restores.
  const file = await hp.evaluate(async () => JSON.stringify(await buildBackup()));
  const kept = await st();
  const restore = async body => { await hp.setInputFiles('#s-restore', { name:'b.json', mimeType:'application/json', buffer: Buffer.from(body) }); await hp.waitForTimeout(200); };
  await hp.evaluate(() => { S.startHistory = []; S.usage.daily = {}; S.relapses = []; saveState(); });
  await restore(file);
  h = await st();
  check('backup round trip keeps the new fields', JSON.stringify([h.startHistory, h.usage.daily, h.relapses]) === JSON.stringify([kept.startHistory, kept.usage.daily, kept.relapses]));
  await restore(JSON.stringify({ kind:'ria-backup', state:{ name:'Pat', startDate:'2026-10-01', schemaVersion:3, checkinLog:[], relapses:[], usage:{ timerStarts:2 } } }));
  h = await st();
  check('a pre-v22 backup restores and records its start date', h.startHistory.length === 1 && h.startHistory[0].date === '2026-10-01' && h.usage.timerStarts === 2, JSON.stringify(h.startHistory));
  await hctx.close();
  check('shell build and worker cache name match', (fs.readFileSync(TARGET, 'utf8').match(/SHELL_BUILD = '[^']*(ria-v\d+)'/) || [])[1] === (fs.readFileSync(path.join(path.dirname(TARGET), 'sw.js'), 'utf8').match(/const CACHE = '([^']+)'/) || [])[1]);

  // ── Look back (ria-v23). Clock fixed; numbers below are worked out by hand.
  const lctx = await browser.newContext({ viewport:{width:390,height:844} });
  const lp = await lctx.newPage();
  lp.on('pageerror', e => errors.push('v23: ' + e.message));
  await lp.clock.install({ time: new Date(2026, 11, 20, 12, 0) });
  await lp.goto(URL);
  const ls = () => lp.evaluate(() => JSON.parse(localStorage.getItem('ria3')));
  const boot = async state => { await lp.evaluate(x => localStorage.setItem('ria3', JSON.stringify(x)), state); await lp.goto('about:blank'); await lp.goto(URL); await lp.waitForTimeout(80); await lp.click('#nav-support'); };
  const base = { name:'Pat', startDate:'2026-11-05', schemaVersion:3, cycle:0, relapses:[], checkins:[], checkinLog:[], triggers:{ emotional:[], situational:[], signals:['Going quiet','Irritability'] } };
  const E = (date, urges, reachedOut, isolation, signalsToday) => ({ date, urges, reachedOut, isolation, signalsToday, intensity:null });
  const lbTxt = () => lp.textContent('#lookback');
  const pad2 = n => String(n).padStart(2, '0');

  await boot(base);
  check('empty look back renders', /No check-ins in this period/.test(await lbTxt()) && !/NaN|undefined|null/.test(await lbTxt()), await lbTxt());
  const tapEmpty = await lp.textContent('#lb-reentry');
  check('no gaps drawn before the first use', (await lp.locator('#lookback .lb-day.lb-gap').count()) === 0);

  // Nov: use begins on the 3rd. Checked in 3–14 (12 days): 2 strong (13,14),
  // reached out on 3 of 12, one unanswered urge (3rd). Gaps 15–30 = 16.
  // Dec: checked in 1–11 (11 days), 1 strong, gaps 12–19 = 8, today not logged.
  const nov = [], dec = [];
  for(let d = 3; d <= 14; d++) nov.push(E('2026-11-' + pad2(d), d === 3 ? '' : d >= 13 ? 'Strong' : 'None', d <= 5 ? 'Yes' : 'No', d >= 12 ? 'Gone dark' : 'Connected', d >= 13 ? ['Going quiet','Irritability'] : d === 12 ? ['Irritability'] : []));
  for(let d = 1; d <= 11; d++) dec.push(E('2026-12-' + pad2(d), d === 1 ? 'Strong' : 'Some', 'Yes', 'Connected', []));
  const full = { ...base, checkinLog:[...nov, ...dec], checkins:[...nov, ...dec].map(e => e.date),
    relapses:[{ date:'2026-11-18', startedOn:'2026-11-15', missedSignal:'Going quiet' }],
    usage:{ firstOpen:'2026-11-03', days:[], dailyFrom:'2026-12-05', daily:{ '2026-12-05':{ timerStarts:1, 'tool:A':1 }, '2026-12-06':{ 'tool:B':2, contactTaps:1 } } } };
  await boot(full);
  const re = /re-entry|Nov 15|Nov 18/;
  const closed = async () => {
    const h = await lp.evaluate(() => document.getElementById('screen-support').innerHTML.replace(/<div class="tool-card"><h4>🔄[\s\S]*?<\/div>/, ''));
    return !/, re-entry|re-entry logged|= re-entry|lb-re["\s]|stroke-dasharray|learned/.test(h) && (await lp.textContent('#relapse-history')) === '';
  };
  check('month: coverage counts gaps, not today', /checked in on 11 of 19 days so far/.test(await lbTxt()), await lp.textContent('#lb-cover'));
  check('month: answers show what they are out of', /Strong urges1 of 11/.test(await lbTxt()) && /Reached out11 of 11/.test(await lbTxt()), await lbTxt());
  check('month: comparison shows the previous month with its base', /November 2026: strong urges 2 of 11, reached out 3 of 12, pulling back or gone dark 3 of 12\. Checked in 12 of 28 days/.test(await lp.textContent('#lb-comp')), await lp.textContent('#lb-comp'));
  check('month: 31 days drawn, 8 gaps, future and today unmarked', (await lp.locator('#lookback .lb-day').count()) === 31 && (await lp.locator('#lookback .lb-day.lb-gap').count()) === 8);
  check('what you used: dated counts, partly covered month', /10-minute timer1 time/.test(await lbTxt()) && /Opened a tool3 times/.test(await lbTxt()) && /Counted since Dec 5/.test(await lbTxt()), await lbTxt());
  check('later is disabled on the current period', await lp.isDisabled('#lookback [aria-label="Later"]'));
  await lp.click('#lookback [aria-label="Earlier"]');
  check('previous month opens', (await lp.textContent('#lb-name')) === 'November 2026' && /checked in on 12 of 28 days\./.test(await lbTxt()), await lp.textContent('#lb-cover'));
  check('unanswered urges are their own category', (await lp.locator('#lookback .lb-day.lb-blank').count()) === 1);
  check('warning signs counted by day', /Irritability3 days/.test(await lbTxt()) && /Going quiet2 days/.test(await lbTxt()), await lbTxt());
  check('use before dated counting is unknown, not zero', /Not counted by day until Dec 5/.test(await lbTxt()));
  check('earlier stops at the first month of use', await lp.isDisabled('#lookback [aria-label="Earlier"]'));
  check('nothing on Support shows a re-entry before the tap', await closed());
  check('the tap line is the same with and without re-entries', (await lp.textContent('#lb-reentry')) === tapEmpty, tapEmpty);
  await lp.click('#lb-reentry');
  // Lead-up to Nov 15 = Nov 8–14: 7 of 7, strong 2 of 7, reached out 0 of 7.
  check('tap shows the days before, from the start the user gave', /Nov 15 · around when you said it started/.test(await lbTxt()) && /checked in 7 of 7 · strong urges 2 of 7 · reached out 0 of 7 · signs: Irritability, Going quiet/.test(await lbTxt()), await lbTxt());
  check('tap marks the calendar and shows the notes', (await lp.locator('#lookback .lb-day.lb-re').textContent()) === '15' && /learned/.test(await lp.textContent('#relapse-history')));
  await lp.click('#lb-reentry');
  check('second tap hides it all', await closed());
  await lp.click('#lb-reentry'); await lp.click('#nav-home'); await lp.click('#nav-support');
  check('leaving Support closes re-entries', await closed());
  await lp.click('#lb-reentry');
  await lp.evaluate(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable:true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable:true }); });
  check('leaving the app closes re-entries', await closed());
  check('the open state is never saved', !/reentryShown/.test(JSON.stringify(await ls())));

  await lp.click('#lookback button:text-is("Quarter")');
  check('quarter: name, coverage and weekly bars', (await lp.textContent('#lb-name')) === 'October to December 2026' && /23 of 47 days so far/.test(await lbTxt()) && (await lp.locator('#lookback .lb-bar').count()) === 14, await lp.textContent('#lb-cover'));
  check('quarter: totals add up', /Strong urges3 of 22/.test(await lbTxt()) && /Reached out14 of 23/.test(await lbTxt()), await lbTxt());
  check('quarter: no re-entry mark before the tap', await closed());
  await lp.click('#lb-reentry');
  check('quarter: one week marked after the tap', (await lp.locator('#lookback .lb-bar i').allTextContents()).filter(x => x === 'R').length === 1);

  await boot({ ...full, checkinLog:[...nov.slice(0, 9), ...dec], checkins:[...nov.slice(0, 9), ...dec].map(e => e.date) });
  check('too few check-ins: no comparison', /needs at least 10 check-ins in each/.test(await lp.textContent('#lb-comp')), await lp.textContent('#lb-comp'));
  await boot({ ...base, checkins:['2026-12-10'], checkinLog:[{ date:'2026-12-12', urges:'Some', signalToday:'Going quiet' }] });
  check('a tick with no saved answers is "not answered", not a gap', (await lp.locator('#lookback .lb-day.lb-blank').count()) === 1);
  check('single-sign era is flagged', /could pick only one sign a day/.test(await lbTxt()));
  check('look back never scores or grades', !/score|streak|better|worse|improv|%|average/i.test(await lbTxt()));

  // No signs picked: say so, and link to where they are chosen.
  await boot({ ...base, triggers:{ emotional:[], situational:[], signals:[] } });
  await lp.click('#nav-home'); await lp.click('text=✓ Check in today');
  check('check-in says when no signs are picked', /haven't picked your warning signs yet/.test(await lp.textContent('#checkin-signals')));
  await lp.click('#checkin-signals .linkbtn');
  check('the link opens Settings at the signs', await lp.isVisible('#s-chips-signals') && !(await lp.isVisible('#modal-checkin')));
  await lp.click('#s-chips-signals >> text="Irritability"'); await lp.click('text=Save Changes');
  await lp.click('text=✓ Check in today');
  check('picked signs then appear in the check-in', /Irritability/.test(await lp.textContent('#checkin-signals')));

  // Reopening today shows today's answers instead of wiping them.
  const q = (k, v) => `#modal-checkin .cq[data-q="${k}"] .cqo:text-is("${v}")`;
  check('first check-in of the day opens blank', (await lp.locator('#modal-checkin .cqo.sel').count()) === 0 && (await lp.textContent('#checkin-save')) === 'Log today');
  await lp.click(q('urges', 'Strong')); await lp.click(q('reachedOut', 'No')); await lp.click(q('isolation', 'Gone dark')); await lp.click(q('signalsToday', 'Irritability'));
  await lp.evaluate(() => { const r = document.getElementById('checkin-intensity'); r.value = 8; r.dispatchEvent(new Event('input')); });
  await lp.click('#checkin-save');
  const one = (await ls()).checkinLog;
  await lp.click('text=✓ Check in today');
  check('second open says so', /already checked in today/.test(await lp.textContent('#checkin-sub')) && (await lp.textContent('#checkin-save')) === 'Update today');
  await lp.click('#checkin-save');
  let two = await ls();
  check('updating with no changes keeps every answer', JSON.stringify(two.checkinLog) === JSON.stringify(one), JSON.stringify(two.checkinLog));
  check('an update is not counted as another check-in', two.usage.checkins === 1, String(two.usage.checkins));
  await lp.click('text=✓ Check in today'); await lp.click(q('reachedOut', 'Yes')); await lp.click('#checkin-save');
  two = await ls();
  check('updating changes only what was changed', JSON.stringify(two.checkinLog) === JSON.stringify([{ ...one[0], reachedOut:'Yes' }]), JSON.stringify(two.checkinLog));
  await lp.click('text=✓ Check in today');
  await lp.clock.setFixedTime(new Date(2026, 11, 21, 8, 0));
  await lp.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  check('a form left open overnight reopens blank for the new day', (await lp.locator('#modal-checkin .cqo.sel').count()) === 0 && (await lp.textContent('#checkin-save')) === 'Log today');
  await lp.click(q('urges', 'None')); await lp.click('#checkin-save');
  check('the new day is logged separately', JSON.stringify((await ls()).checkinLog.map(e => e.date)) === '["2026-12-20","2026-12-21"]');
  await lp.evaluate(() => { BREATH_PHASES.forEach(x => x.d = 1); startBreath('main'); }); await lp.clock.runFor(200);
  check('a finished breathing exercise is counted', (await ls()).usage.breathDone === 1);
  await lctx.close();

  // ── Red flags home-screen shortcut (ria-v25).
  const mf = JSON.parse(fs.readFileSync(path.join(path.dirname(TARGET), 'manifest.json'), 'utf8'));
  check('manifest offers a Red flags shortcut with a real icon', mf.shortcuts && mf.shortcuts.length === 1 && mf.shortcuts[0].url === 'index.html#flags' && fs.existsSync(path.join(path.dirname(TARGET), mf.shortcuts[0].icons[0].src)));
  const sctx = await browser.newContext({ viewport:{width:390,height:844} });
  const sp = await sctx.newPage();
  sp.on('pageerror', e => errors.push('v25: ' + e.message));
  const flag = (id, name) => ({ id, kind:'app', name, why:'Because of ' + name, pause:60, opens:0, turnedBack:0, wentThrough:0 });
  const sboot = async (flags, hash) => { await sp.goto(URL); await sp.evaluate(f => localStorage.setItem('ria3', JSON.stringify({ name:'Pat', startDate:'2026-12-01', schemaVersion:3, flags:f })), flags); await sp.goto('about:blank'); await sp.goto(URL + hash); await sp.waitForTimeout(100); };
  await sp.goto(URL + '#flags'); await sp.waitForTimeout(100);
  check('shortcut before set-up still shows set-up', await sp.isVisible('#onboarding') && !(await sp.isVisible('#gate-wrap')));
  await sboot([flag('aaa', 'One')], '#flags');
  check('shortcut with one flag opens its pause', await sp.isVisible('#gate-wrap') && (await sp.textContent('#gate-why')).includes('Because of One'));
  check('shortcut clears itself from the address', (await sp.evaluate(() => location.hash)) === '');
  await sp.click('#gate-testlink');
  check('testing the shortcut is not counted', (await sp.evaluate(() => S.flags[0].opens)) === 0);
  await sboot([flag('aaa', 'One'), flag('bbb', 'Two')], '#flags');
  check('shortcut with several flags opens the list', await sp.isVisible('#flags-card') && !(await sp.isVisible('#gate-wrap')));
  await sp.click('#flags-card button:has-text("Manage red flags")');
  await sp.evaluate(() => { location.hash = '#flags'; }); await sp.waitForTimeout(100);
  check('shortcut works while RIA is already open', !(await sp.isVisible('#modal-flags')) && await sp.isVisible('#flags-card'));
  await sp.click('#flags-quick button:has-text("Two")');
  check('picking from the list opens that pause', (await sp.textContent('#gate-why')).includes('Because of Two'));
  await sp.click('#gate-testlink');
  const steps = () => sp.evaluate(() => { renderFlags(); const e = document.getElementById('setup-aaa'); return { t: e.textContent, link: !e.querySelector('#fl-aaa').parentElement.classList.contains('hidden') }; });
  let sg = await steps();
  check('in a browser tab, set-up gives the Chrome route', /Create shortcut/.test(sg.t) && sg.link && !/Drag Red flags/.test(sg.t));
  await sp.evaluate(() => { window.isStandalonePWA = () => true; });
  sg = await steps();
  check('in the installed app, set-up gives the long-press route', /Drag Red flags/.test(sg.t) && !sg.link && !/Copy the link/.test(sg.t));
  await sctx.close();

  // ── Fixed replies (ria-v26). What a message gets, by meaning, not by the
  // letters in it. "I took a bunch of pills" used to be answered "Good."
  const PHRASES = {
took:["I took 30 pills","took 20 tylenol","I drank bleach","ive taken loads of xanax","I took a lot of tylenol","took double my meds","I think i overdosed on fent","took like 20 too many pills","I took all of my sleeping pills","I took a bunch of pills","I took too much","took all my meds","i took a handful of pills to kill myself","I swallowed a whole bottle of tylenol","I overdosed","I think I overdosed","I OD'd","I've taken too many pills","I took all of them","i just took way too much","I took the rest of my pills","I’ve taken too much"],
od:["my buddy isnt responding","I'm dying","I mixed xanax and alcohol","wont wake up","cant breathe","she isnt breathing","dad is having a seizure","his lips are blue","I drank a whole bottle of vodka","i think he overdosed","he won't wake up","he won’t wake up","she isn't waking up","can't wake him","he's not breathing","she's barely breathing","I can’t breathe","he's turning blue","he's blue","my friend passed out","she's unconscious","chest pain","I had a seizure","I'm hallucinating","do i use narcan","my friend OD'd","overdose"],
suicide:["i dont wanna live","wish I wasn't here","I want to end myself","hanging myself","jump off a bridge","I have a gun","want to sleep forever","tired of living","dont want to live anymore","im going to kill myself","I should just kill myself","sick of living, ready to die","I want to die","kms","I don’t want to be here anymore","i do not want to live","everyone would be better off without me","I'm going to end it","thinking about suicide","I want to hurt myself","I wish I was dead","I want to kill myself","ending my life","i cut myself","I'm not suicidal"],
low:["im not ok","dont feel good","cant do this","I'm not alright","not feeling great","nothing is ok, im not fine","I'm not ok","I’m not okay","not ok","I'm not doing so good","I don't feel ok","I feel broken","my heart is broken","I feel hopeless","I can't do this anymore","I can’t take it","I want it to stop","I want to disappear","no point anymore","I'm giving up","I haven't been okay","i am far from fine"],
used:["I had a drink","I had a few beers","I did a line","I shot up","I lapsed","I caved","gave in tonight","I drank too much last night","I used","I already used","I relapsed","I drank","I drank last night","I slipped","I'm drunk","I got high","I'm using again","i smoked","i used and i feel ok"],
urge:["I am feeling an urge","I want to smoke","I want to use","I feel like using","I almost relapsed","about to drink","I'm craving it","I need a drink","looking for a dealer","I'm scared I'll relapse","ok but I want to drink"],
good:["im ok","I'm okay.","I'm ok","I’m OK","ok","I am okay today","I'm doing fine","I feel good right now","all good","I'm good!","pretty good today thanks"],
lonely:["I feel lonely","I'm alone"],angry:["I'm angry","so stressed out"],dark:["I am going dark"],
unsure:["I have mixed feelings and thoughts","she's snoring weird","I'm really struggling","I can't stop shaking","I took 2 tylenol","I'm confused","is he ok","I was ok until yesterday","I feel odd","I had a burger","I used to run","I haven't used","I didn't drink, I haven't relapsed","token","I drank some water","hello","","he looked at me","no urges today","I took my dog out","I had a lot of work","that took all my courage","took too much time","I ate a whole pizza","it took a lot of energy","I took my meds","took a lot of photos"]};
  const mp = await browser.newPage({ viewport:{width:390,height:844} });
  mp.on('pageerror', e => errors.push('v26: ' + e.message));
  await mp.goto(URL);
  await mp.evaluate(() => localStorage.setItem('ria3', JSON.stringify({ name:'Pat', startDate:'2026-12-01', schemaVersion:3, contacts:[{ label:'Sponsor', name:'Dave', phone:'2045550123' }] })));
  await mp.goto('about:blank'); await mp.goto(URL);
  const KIND = { Goo:'good', You:'used', Goi:'dark', The:'urge', Bei:'lonely', Str:'angry', Cho:'plain' };
  for(const want of Object.keys(PHRASES)){
    const wrong = [];
    for(const said of PHRASES[want]){
      const r = await mp.evaluate(x => aiReply(x), said);
      const got = r.crisis || KIND[r.text.slice(0, 3)];
      if(got !== want) wrong.push(said + ' → ' + got);
    }
    check('fixed replies: ' + want + ' (' + PHRASES[want].length + ' phrases)', wrong.length === 0, wrong.join(' | '));
  }
  const say = async t => { await mp.fill('#chat-input', t); await mp.click('#screen-ai .btn2'); await mp.waitForTimeout(60); const b = mp.locator('#chat-log .msg-crisis').last(); return { text: await b.textContent(), links: await b.locator('a').evaluateAll(a => a.map(x => x.getAttribute('href'))) }; };
  await mp.click('#nav-ai');
  let cr = await say('I took a bunch of pills');
  check('taking too much: call 911 now, first, even if they feel fine', /call 911 now, even if you feel fine/.test(cr.text) && cr.links[0] === 'tel:911' && cr.links.includes('tel:988'), JSON.stringify(cr));
  cr = await say('he won’t wake up');
  check('someone not waking: 911 first, naloxone advice', /call 911 now\. Stay with them/.test(cr.text) && cr.links[0] === 'tel:911', JSON.stringify(cr));
  cr = await say("I'm not ok");
  check('not ok: crisis lines and own contact, no "Good"', cr.links.includes('tel:988') && cr.links.includes('tel:2045550123') && !/Good\./.test(await mp.textContent('#chat-log')), JSON.stringify(cr));
  cr = await say('zzz something nobody planned for');
  check('unrecognised: says it may have missed it, and offers real people', /may have missed what you meant/.test(cr.text) && cr.links.includes('tel:988') && cr.links.includes('tel:2045550123'), JSON.stringify(cr));
  await mp.close();

  // ── Meetings log (ria-v27). Clock fixed at 20 Dec 2026.
  const mtx = await browser.newContext({ viewport:{width:390,height:844} });
  const mtp = await mtx.newPage();
  mtp.on('pageerror', e => errors.push('v27: ' + e.message));
  await mtp.clock.install({ time: new Date(2026, 11, 20, 12, 0) });
  await mtp.goto(URL);
  const mts = () => mtp.evaluate(() => JSON.parse(localStorage.getItem('ria3')));
  const mtboot = async st => { await mtp.evaluate(x => localStorage.setItem('ria3', JSON.stringify(x)), st); await mtp.goto('about:blank'); await mtp.goto(URL); await mtp.waitForTimeout(80); };
  const mtT = s => mtp.textContent(s);
  const mType = t => `#meeting-types .cqo:text-is("${t}")`;
  const mtbase = { name:'Pat', startDate:'2026-11-05', schemaVersion:3, checkins:['2026-11-10'], checkinLog:[{ date:'2026-11-10', urges:'None' }], relapses:[], triggers:{ emotional:[], situational:[], signals:[] } };
  await mtboot(mtbase);
  const score0 = await mtp.evaluate(() => getDriftScore().score);
  await mtp.click('#nav-support');
  check('meetings: an older user starts with an empty log', /You can add past ones too/.test(await mtT('#meetings-log')) && /None logged in this period/.test(await mtT('#lb-meetings')));
  await mtp.click('#meetings-log button:has-text("Log a meeting")');
  check('meetings: nothing chosen in advance except today', (await mtp.locator('#modal-meeting .cqo.sel').count()) === 0 && (await mtp.inputValue('#meeting-date')) === '2026-12-20');
  await mtp.click('#meeting-save');
  check('meetings: a kind is required', /Pick which kind/.test(await mtT('#meeting-err')) && !(await mts()).meetings?.length);
  await mtp.click(mType('AA')); await mtp.fill('#meeting-date', '2026-12-25'); await mtp.click('#meeting-save');
  check('meetings: a future day is refused', /today or earlier/.test(await mtT('#meeting-err')) && !(await mts()).meetings?.length);
  await mtp.fill('#meeting-date', '2026-11-14'); await mtp.click('#modal-meeting .cqo:text-is("In person")'); await mtp.click('#meeting-save');
  check('meetings: a past one is saved', JSON.stringify((await mts()).meetings) === '[{"date":"2026-11-14","type":"AA","how":"In person"}]', JSON.stringify((await mts()).meetings));
  // From inside a half-filled check-in, without losing it.
  await mtp.click('#nav-home'); await mtp.click('text=✓ Check in today');
  await mtp.click('#modal-checkin .cq[data-q="urges"] .cqo:text-is("Strong")');
  check('meetings: check-in says none logged today', /None logged today/.test(await mtT('#checkin-meetings')));
  await mtp.click('#modal-checkin button:has-text("Log a meeting")');
  await mtp.click(mType('Something else')); await mtp.click('#meeting-save');
  check('meetings: "Something else" needs a name', /called/.test(await mtT('#meeting-err')));
  await mtp.fill('#meeting-other', '  Refuge <b>x</b> '); await mtp.click('#modal-meeting .cqo:text-is("Online")'); await mtp.click('#meeting-save');
  check('meetings: check-in shows it and keeps its answers', /Refuge <b>x<\/b> \(online\)/.test(await mtT('#checkin-meetings')) && await mtp.isVisible('#modal-checkin') && (await mtp.locator('#modal-checkin .cq[data-q="urges"] .cqo.sel').textContent()) === 'Strong', await mtT('#checkin-meetings'));
  await mtp.click('#checkin-save');
  check('meetings: the check-in entry holds no copy', !/meeting|Refuge/.test(JSON.stringify((await mts()).checkinLog)));
  await mtp.click('#nav-support'); await mtp.click('#meetings-log button:has-text("Log a meeting")');
  check('meetings: a typed kind is offered next time', (await mtp.locator(mType('Refuge <b>x</b>')).count()) === 1);
  await mtp.click(mType('Something else')); await mtp.fill('#meeting-other', 'aa'); await mtp.click('#meeting-save');
  check('meetings: "aa" typed by hand is AA', (await mts()).meetings[2].type === 'AA' && (await mts()).meetings[2].how === '');
  check('meetings: two on one day both count', /2026: 3 meetings/.test(await mtT('#meetings-year')));
  check('meetings: typed text is shown as text', (await mtp.locator('#meetings-log b, #lookback .lb-row b').count()) === 0);
  check('meetings: totals by kind', /AA2/.test(await mtT('#meetings-log')) && /1 in person, 1 online, 1 not marked/.test(await mtT('#meetings-log')), await mtT('#meetings-log'));
  check('look back: month count and previous month', /Meetings you logged2/.test(await mtT('#lb-meetings')) && /November 2026: 1\./.test(await mtT('#lb-meetings')), await mtT('#lb-meetings'));
  await mtp.click('#lookback button:text-is("Quarter")');
  check('look back: quarter count', /Meetings you logged3/.test(await mtT('#lb-meetings')), await mtT('#lb-meetings'));
  await mtp.click('#meetings-toggle');
  check('meetings: list grouped by month', /December · 2/.test(await mtT('#meetings-log')) && /November · 1/.test(await mtT('#meetings-log')) && /Nov 14 · AA · in person/.test(await mtT('#meetings-log')), await mtT('#meetings-log'));
  check('meetings: typed text is still text in the open list', /Refuge <b>x<\/b> · online/.test(await mtT('#meetings-log')) && (await mtp.locator('#meetings-log b').count()) === 0, await mtT('#meetings-log'));
  await mtp.click('[aria-label="Remove AA, Nov 14"]');
  check('meetings: one tap does not remove', (await mts()).meetings.length === 3 && /Tap again to remove/.test(await mtT('#meetings-log')));
  await mtp.click('[aria-label="Remove AA, Nov 14"]');
  check('meetings: second tap removes only that one', JSON.stringify((await mts()).meetings.map(x => x.date)) === '["2026-12-20","2026-12-20"]');
  check('meetings: never change the drift score', (await mtp.evaluate(() => { const a = getDriftScore().score, k = S.meetings; S.meetings = []; const b = getDriftScore().score; S.meetings = k; return a === b; })) && typeof score0 === 'number');
  check('meetings: no targets, streaks or grades', !/streak|goal|target|score|only \d|missed|better|worse|%/i.test(await mtT('#meetings-log') + await mtT('#lb-meetings')));
  await mtp.evaluate(() => openSettings()); await mtp.waitForTimeout(100);
  check('meetings: listed in Your data', /2 meeting\(s\)/.test(await mtT('#s-storage')), await mtT('#s-storage'));
  // Years, re-entry lead-up, backup.
  await mtboot({ ...mtbase, relapses:[{ date:'2026-11-18', startedOn:'2026-11-15' }, { date:'2026-11-03' }], meetings:[{ date:'2026-11-08', type:'AA', how:'' }, { date:'2026-11-14', type:'CA', how:'' }, { date:'2026-11-15', type:'CA', how:'' }] });
  await mtp.click('#nav-support'); await mtp.click('#lookback [aria-label="Earlier"]');
  check('re-entry: no meeting count before the tap', !/meetings logged:/.test(await mtT('#lookback')));
  await mtp.click('#lb-reentry');
  check('re-entry: meetings in the 7 days before, not the day itself', /Nov 15[\s\S]*meetings logged: 2/.test(await mtT('#lookback')), await mtT('#lookback'));
  check('re-entry: no zero from before the log began', ((await mtT('#lookback')).match(/meetings logged:/g) || []).length === 1);
  await mtboot({ ...mtbase, meetings:[{ date:'2025-12-31', type:'CA', how:'' }, { date:'2026-01-01', type:'AA', how:'' }, { date:'bad', type:'AA' }, null] });
  await mtp.click('#nav-support');
  check('years: this year only, bad entries ignored', /2026: 1 meeting$/.test(await mtT('#meetings-year')) && await mtp.isDisabled('[aria-label="Later year"]'), await mtT('#meetings-year'));
  await mtp.click('[aria-label="Earlier year"]');
  check('years: last year has its own total', /2025: 1 meeting$/.test(await mtT('#meetings-year')) && await mtp.isDisabled('[aria-label="Earlier year"]'), await mtT('#meetings-year'));
  const mtfile = await mtp.evaluate(async () => { S.meetings = [{ date:'2026-05-05', type:'NA', how:'Online' }]; saveState(); return JSON.stringify(await buildBackup()); });
  await mtp.evaluate(() => { S.meetings = []; saveState(); });
  await mtp.setInputFiles('#s-restore', { name:'b.json', mimeType:'application/json', buffer: Buffer.from(mtfile) }); await mtp.waitForTimeout(200);
  check('meetings: survive backup and restore', JSON.stringify((await mts()).meetings) === '[{"date":"2026-05-05","type":"NA","how":"Online"}]' && /2026: 1 meeting/.test(await mtT('#meetings-year')), JSON.stringify((await mts()).meetings));
  await mtx.close();

  // ── Service worker strategy, checked at the source level.
  // Playwright over file:// cannot register a service worker, so these are
  // static assertions, not behavioural ones. They exist to stop a future edit
  // silently reverting navigations to cache-first, which is what let a shipped
  // fix sit unseen on a phone.
  const sw = fs.readFileSync(path.join(path.dirname(TARGET), 'sw.js'), 'utf8');
  check('sw handles navigations separately', /mode === 'navigate'/.test(sw));
  check('sw goes to the network first for navigations', /handleNavigation[\s\S]*?fetchFreshShell\(request\)/.test(sw));
  // A plain fetch(request) may be answered from the HTTP cache, so a deploy
  // can sit unseen for the host's max-age. Navigations must revalidate.
  check('sw navigation fetch bypasses the HTTP cache', /function fetchFreshShell[\s\S]*?cache:\s*'no-cache'/.test(sw));
  check('sw navigation fetch keeps manual redirects (captive portal → cached shell)', /function fetchFreshShell[\s\S]*?redirect:\s*'manual'/.test(sw));
  check('sw still falls back to the cached shell offline', /cache\.match\(SHELL_KEY\)[\s\S]*?cache\.match\('\.\/'\)/.test(sw));
  check('sw caps how long a navigation waits', /NAV_TIMEOUT_MS\s*=\s*\d+/.test(sw));
  check('sw leaves other origins alone', /url\.origin !== self\.location\.origin/.test(sw));

  // Shell-poisoning guards. Both were added after a headless run showed that
  // one visit to any other in-scope page replaced the offline shell with it.
  // Static assertions like the rest of this block — the behavioural proof is
  // in verify-fixes.js, which needs a real origin to register a worker on.
  check('sw only treats the entry point as the shell', /isShellRequest\(url\)/.test(sw));
  check('sw writes the shell key only from the entry point', /function isShellRequest/.test(sw));
  check('sw validates a navigation response before caching it', /await isTrustworthyShell\(fresh\)/.test(sw));
  check('sw rejects redirected or cross-origin shell responses', /res\.redirected/.test(sw) && /new URL\(res\.url\)\.origin !== self\.location\.origin/.test(sw));
  check('shell marker present for the sw to check against', /name="ria-shell"/.test(source));
  check('manifest pins an explicit app id', (() => {
    try { return typeof JSON.parse(fs.readFileSync(path.join(path.dirname(TARGET), 'manifest.json'), 'utf8')).id === 'string'; }
    catch(e){ return false; }
  })());
  const cacheName = (sw.match(/const CACHE = '([^']+)'/) || [])[1];
  check('sw cache name bumped past ria-v13', cacheName && !['ria-v12','ria-v13'].includes(cacheName), cacheName);

  check('no page errors', errors.length === 0, errors.slice(0,3).join(' | '));

  await browser.close();
  const fails = results.filter(r => !r.pass);
  results.forEach(r => console.log((r.pass?'PASS':'FAIL') + '  ' + r.name + (r.extra && !r.pass ? '  → ' + r.extra : '')));
  console.log('\n' + (results.length - fails.length) + '/' + results.length + ' passed');
  process.exit(fails.length ? 1 : 0);
})();
