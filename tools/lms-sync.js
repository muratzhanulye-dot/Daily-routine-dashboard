/* Bond HQ — обновление данных LMS AITU (документ school/lms).
   Запускается во встроенном браузере Claude, во вкладке https://lms.astanait.edu.kz/, через javascript_tool:
   весь текст этого файла — один вызов. Он только определяет window.BondSync и возвращает BondSync.info().
   Дальше: BondSync.start() → await BondSync.wait() (повторять, пока не 'done') → BondSync.result()
   → db_write → после успешной записи BondSync.commit().
   Пароли скрипт не трогает: если вход в LMS слетел, он только сообщает об этом. */
(() => {
  const KEY = 'bondhq-lms-base', PEND = 'bondhq-lms-pending', ORIGIN = 'https://lms.astanait.edu.kz';
  const PAST = [2593, 2587, 2666, 2535, 2690, 2748, 2601]; // курсы прошлых триместров (они в school/archive)
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const MON = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
  const RU_MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const pd = s => { const m = String(s || '').match(/(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December)(?: (\d{4}))?,? (\d{1,2}):(\d{2}) ?(AM|PM)?/); if (!m) return ''; let y = +m[3], mo = MON[m[2]], h = +m[4]; if (!y) { const n = new Date(); y = n.getFullYear(); if (mo < n.getMonth() - 3) y++ } if (m[6] === 'PM' && h < 12) h += 12; if (m[6] === 'AM' && h === 12) h = 0; return y + '-' + pad(mo) + '-' + pad(m[1]) + 'T' + pad(h) + ':' + m[5] };
  const ruDue = s => { const m = String(s).match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)/); return m ? (+m[3]) + ' ' + RU_MON[+m[2] - 1] + ', ' + m[4] : s };
  const futureDue = s => { const m = String(s || '').match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/); return !!m && new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) > new Date() };
  const clean = e => { if (!e) return ''; const c = e.cloneNode(true); c.querySelectorAll('.accesshide,.sr-only,.visually-hidden').forEach(x => x.remove()); return c.textContent.replace(/\s+/g, ' ').trim() };
  const FT = /\s+(PDF|DOCX?|PPTX?|XLSX?|ZIP|RAR|TXT|MP4|Word document|PowerPoint presentation|Excel spreadsheet|File|URL|Folder|Page)$/i;
  const LOGIN = new Error('loggedOut'), NOACCESS = new Error('noAccess');

  async function get(path, tries = 2) {
    for (let i = 0; i < tries; i++) {
      const ac = new AbortController(), t = setTimeout(() => ac.abort(), 25000);
      try {
        const r = await fetch(ORIGIN + path, { signal: ac.signal, credentials: 'include' });
        clearTimeout(t);
        if (/\/login\//.test(r.url)) throw LOGIN;
        if (/\/enrol\/index\.php/.test(r.url)) throw NOACCESS;
        if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + path);
        const h = await r.text();
        const d = new DOMParser().parseFromString(h, 'text/html');
        if (d.querySelector('form#login, body#page-login-index')) throw LOGIN;
        return d;
      } catch (e) { clearTimeout(t); if (e === LOGIN || e === NOACCESS || i === tries - 1) throw e; await new Promise(r => setTimeout(r, 1500)) }
    }
  }
  async function ajax(method, args) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20000);
    try {
      const r = await fetch(ORIGIN + '/lib/ajax/service.php?sesskey=' + M.cfg.sesskey + '&info=' + method, { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([{ index: 0, methodname: method, args }]) });
      const j = (await r.json())[0]; if (j.error) throw new Error(j.exception && j.exception.message || 'ajax error'); return j.data;
    } finally { clearTimeout(t) }
  }

  async function fetchCourse(id) {
    const [cp, gr, ai] = await Promise.all([get('/course/view.php?id=' + id), get('/grade/report/user/index.php?id=' + id), get('/mod/assign/index.php?id=' + id)]);
    const sections = [...cp.querySelectorAll('li.section[data-for="section"]')].map(s => ({
      name: (s.dataset.sectionname || '').trim(),
      items: [...s.querySelectorAll('li.activity[data-id]')].map(a => {
        const m = (a.className.match(/modtype_(\w+)/) || [])[1], cm = a.dataset.id;
        let name = clean(a.querySelector('.instancename,.activityname')) || clean(a.querySelector('.contentafterlink,.activity-altcontent')).slice(0, 140);
        const dt = [...a.querySelectorAll('[data-region="activity-dates"] div,.activity-dates div')].map(x => x.textContent.replace(/\s+/g, ' ').trim());
        const due = dt.find(x => /^(Due|Closes|Срок|Закрыва)/i.test(x));
        let ft = ''; const f = name.match(FT); if (f) { ft = f[1].toUpperCase().replace('WORD DOCUMENT', 'DOCX').replace('POWERPOINT PRESENTATION', 'PPTX'); name = name.replace(FT, '') }
        const o = { m, name, url: ORIGIN + '/mod/' + m + '/view.php?id=' + cm }; if (ft) o.ft = ft; const dd = due ? pd(due) : ''; if (dd) o.due = dd; return o;
      }).filter(i => i.m && i.name && !['attendance', 'label'].includes(i.m) && !/^Final (Exam|Test)( FX)?$/i.test(i.name) && !(/^(Midterm|Endterm)$/i.test(i.name) && s.dataset.sectionname === 'General'))
    })).filter(s => s.items.length);
    const items = []; let total = null;
    gr.querySelectorAll('table.user-grade tr').forEach(tr => {
      const th = tr.querySelector('th.column-itemname, td.column-itemname'), g = tr.querySelector('td.column-grade'), r = tr.querySelector('td.column-range'); if (!th || !g) return;
      const n = clean(th.querySelector('.gradeitemheader, a, span.gradeitemheader') || th);
      const gt = clean(g).replace(/Actions.*$/, '').replace(/Grade analysis/, '').trim(), gv = parseFloat(gt.replace(',', '.')), mx = (clean(r).match(/[–-]\s*([\d.,]+)/) || [])[1];
      if (/course total|итоговая оценка/i.test(clean(th))) { total = isNaN(gv) ? null : gv; return }
      items.push({ name: n, grade: isNaN(gv) ? null : gv, max: mx ? parseFloat(mx.replace(',', '.')) : 100 });
    });
    const st = [];
    ai.querySelectorAll('table tr').forEach(tr => {
      const a = tr.querySelector('a[href*="/mod/assign/view.php"]'); if (!a) return; const td = tr.querySelectorAll('td'), cm = +new URL(a.href).searchParams.get('id');
      const g = td[td.length - 1] ? td[td.length - 1].textContent.trim() : '';
      st.push({ id: 'a' + cm, name: clean(a), due: pd(td[td.length - 3] ? td[td.length - 3].textContent : ''), status: (td[td.length - 2] ? td[td.length - 2].textContent.replace(/\s+/g, ' ').trim() : '') || '-', grade: /^[\d.,]+$/.test(g) ? parseFloat(g.replace(',', '.')) : null, url: ORIGIN + '/mod/assign/view.php?id=' + cm });
    });
    const syl = sections.flatMap(s => s.items).find(i => /syllab|силлаб|силаб/i.test(i.name));
    return { total, items, sections, syllabus: syl ? { name: syl.name, url: syl.url } : null, st };
  }

  const loggedIn = () => !/\/login\//.test(location.pathname) && !!(window.M && M.cfg && M.cfg.sesskey) && location.origin === ORIGIN;
  const sortK = v => Array.isArray(v) ? v.map(sortK) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((a, k) => (a[k] = sortK(v[k]), a), {}) : v;
  const canon = v => JSON.stringify(sortK(v));

  async function run() {
    if (!loggedIn()) return { status: 'loggedOut' };
    const base = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!base || !Array.isArray(base.courses)) return { status: 'needsBase' };
    const now = new Date(), nowIso = now.toISOString(), today = ymd(now), stamp = nowIso.slice(0, 16).replace(/\D/g, '');
    const baseIds = base.courses.map(c => c.id);
    let fresh = [], note = [], inprog = null;
    try {
      const d = await ajax('core_course_get_enrolled_courses_by_timeline_classification', { offset: 0, limit: 0, classification: 'inprogress', sort: 'fullname' });
      inprog = new Set(d.courses.map(c => c.id));
      fresh = d.courses.filter(c => !baseIds.includes(c.id) && !PAST.includes(c.id) && !c.hidden);
    } catch (e) { if (e === LOGIN) return { status: 'loggedOut' }; note.push('список курсов не загрузился: ' + e.message) }
    if (fresh.length > 3) return { status: 'needsReview', summary: 'В LMS появилось ' + fresh.length + ' новых курсов — похоже, начался новый триместр. Сначала нужно перенести текущий в архив.', fresh: fresh.map(c => c.fullname) };
    const list = base.courses.map(c => ({ id: c.id, name: c.name, teacher: c.teacher, url: c.url, old: c }))
      .concat(fresh.map(c => { const [n, t] = String(c.fullname).split(' | '); return { id: c.id, name: n.trim(), teacher: (t || '').trim(), url: ORIGIN + '/course/view.php?id=' + c.id, old: null } }));
    const cnt = {}; list.forEach(c => cnt[c.name] = (cnt[c.name] || 0) + 1);
    list.forEach(c => { if (!c.old && cnt[c.name] > 1 && c.teacher) c.name += ' (' + c.teacher.split(' ')[0] + ')' });
    const oldAdded = new Map(); base.courses.forEach(c => (c.sections || []).forEach(s => (s.items || []).forEach(i => { if (i.url && i.added) oldAdded.set(i.url, i.added) })));
    const oldDl = new Map((base.deadlines || []).map(d => [d.id, d]));
    const ev = [], courses = [], deadlines = [];
    for (const c of list) {
      let r;
      try { r = await fetchCourse(c.id) } catch (e) {
        if (e === LOGIN) return { status: 'loggedOut' };
        if (e === NOACCESS && c.old && inprog && !inprog.has(c.id)) { ev.push({ at: nowIso, id: 'gone-' + c.id, kind: 'info', title: c.name + ': курса больше нет', text: 'В LMS вы больше не записаны на этот курс — он убран из дэшборда', url: c.url }); continue }
        note.push(c.name + ': ' + e.message);
        if (c.old) { courses.push(c.old); (base.deadlines || []).filter(d => d.course === c.old.name).forEach(d => deadlines.push(d)) }
        continue;
      }
      const sections = r.sections.map(s => ({ name: s.name, items: s.items.map(i => ({ ...i, added: oldAdded.get(i.url) || today })) }));
      const course = { id: c.id, name: c.name, teacher: c.teacher, url: c.url, total: r.total, items: r.items, syllabus: r.syllabus, sections };
      courses.push(course);
      if (!c.old) ev.push({ at: nowIso, id: 'course-' + c.id, kind: 'info', title: 'Новый предмет в LMS', text: c.name + (c.teacher ? ' · ' + c.teacher : ''), url: c.url });
      const added = c.old ? sections.flatMap(s => s.items).filter(i => !oldAdded.has(i.url)) : [];
      if (added.length) ev.push({ at: nowIso, id: 'mat-' + c.id + '-' + stamp, kind: 'info', title: c.name + ': ' + (added.length === 1 ? 'новый материал' : 'новые материалы (' + added.length + ')'), text: added.slice(0, 3).map(i => i.name.slice(0, 60)).join(', ') + (added.length > 3 ? ' и ещё ' + (added.length - 3) : ''), url: added.length === 1 ? added[0].url : c.url });
      if (c.old) {
        const og = new Map((c.old.items || []).map(i => [i.name, i.grade]));
        r.items.filter(i => i.grade != null && og.get(i.name) !== i.grade).forEach(i => ev.push({ at: nowIso, id: 'gr-' + c.id + '-' + i.name.replace(/\W+/g, '').slice(0, 24) + '-' + i.grade, kind: 'grade', title: c.name + ': новая оценка', text: i.name + ' — ' + i.grade + (i.max && i.max !== 100 ? ' / ' + i.max : ''), url: ORIGIN + '/grade/report/user/index.php?id=' + c.id }));
      }
      r.st.forEach(d => {
        const dl = { course: c.name, due: d.due, grade: d.grade, id: d.id, name: d.name, status: d.status, url: d.url }; deadlines.push(dl);
        const o = oldDl.get(d.id);
        if (d.due && futureDue(d.due) && (!o || o.due !== d.due) && !/submitted|сдан/i.test(d.status)) ev.push({ at: nowIso, id: 'dl-' + d.id + '-' + d.due.replace(/\D/g, ''), kind: 'deadline', title: c.name + ': ' + d.name, text: (o && o.due ? 'Срок изменён — ' : 'Срок — ') + ruDue(d.due), url: d.url });
      });
    }
    const seen = new Set(), events = [...ev, ...(base.events || [])].filter(e => e && e.id && !seen.has(e.id) && seen.add(e.id)).slice(0, 40);
    const doc = { source: 'lms.astanait.edu.kz', fetchedAt: nowIso, courses, deadlines, events };
    localStorage.setItem(PEND, JSON.stringify(doc));
    const data = { fetchedAt: nowIso };
    for (const k of ['courses', 'deadlines', 'events']) if (canon(doc[k]) !== canon(base[k] || [])) data[k] = doc[k];
    const changed = Object.keys(data).length > 1;
    const nMat = ev.filter(e => e.id.startsWith('mat-')).length, nGr = ev.filter(e => e.kind === 'grade').length, nDl = ev.filter(e => e.kind === 'deadline').length, nC = ev.filter(e => e.id.startsWith('course-')).length, nGone = ev.filter(e => e.id.startsWith('gone-')).length;
    const summary = changed ? [nC && 'новых предметов: ' + nC, nGone && 'убрано курсов, где вас больше нет: ' + nGone, nMat && 'предметов с новыми материалами: ' + nMat, nGr && 'новых оценок: ' + nGr, nDl && 'новых сроков: ' + nDl, !ev.length && 'обновились статусы или мелкие данные'].filter(Boolean).join('; ') : 'без изменений';
    return { status: changed ? 'changed' : 'unchanged', summary, notes: note, newEvents: ev.map(e => e.title + ' — ' + e.text), write: { op: 'merge', path: 'school/lms', data } };
  }

  window.BondSync = {
    info() { const b = JSON.parse(localStorage.getItem(KEY) || 'null'); return { loggedIn: loggedIn(), url: location.href, baseFetchedAt: b && b.fetchedAt || null } },
    setBase(doc) { if (!doc || !Array.isArray(doc.courses)) return 'bad doc'; localStorage.setItem(KEY, JSON.stringify(doc)); return 'ok: base ' + doc.fetchedAt },
    start() { this.r = null; this.p = run().then(r => this.r = r, e => this.r = { status: 'error', error: String(e && e.message || e) }); return 'started' },
    async wait(ms = 40000) { if (this.r) return 'done'; if (!this.p) return 'not started'; await Promise.race([this.p, new Promise(r => setTimeout(r, ms))]); return this.r ? 'done' : 'running' },
    result() { return this.r || { status: 'running' } },
    commit() { const p = localStorage.getItem(PEND); if (!p) return 'nothing to commit'; localStorage.setItem(KEY, p); localStorage.removeItem(PEND); return 'ok: base ' + JSON.parse(p).fetchedAt },
    loginEvent() {
      const b = JSON.parse(localStorage.getItem(KEY) || 'null'); if (!b) return { skip: 'no base' };
      const evs = b.events || []; if (evs.some(e => e.id && e.id.startsWith('login-') && Date.now() - Date.parse(e.at) < 864e5)) return { skip: 'already notified today' };
      const nowIso = new Date().toISOString(), e = { at: nowIso, id: 'login-' + nowIso.slice(0, 10), kind: 'info', title: 'Нужен вход в LMS', text: 'Обновление LMS остановлено: войдите в LMS во встроенном браузере Claude', url: ORIGIN + '/login/index.php' };
      const events = [e, ...evs].slice(0, 40); b.events = events; localStorage.setItem(PEND, JSON.stringify(b));
      return { write: { op: 'merge', path: 'school/lms', data: { events } } };
    }
  };
  return window.BondSync.info();
})()
