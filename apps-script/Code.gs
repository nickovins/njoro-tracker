/**
 * Njoro wa Uba Scene Tracker: the Google robot.
 *
 * Lives inside the "Njoro wa Uba Scene Tracker Data" Google Sheet
 * (Extensions > Apps Script) and runs as the Sheet's owner.
 *
 * What it is allowed to do (fixed in appsscript.json, Google enforces it):
 *   - edit THIS spreadsheet only            (spreadsheets.currentonly)
 *   - look at Drive files, never change them (drive.readonly)
 *   - make and delete its OWN temporary files  (drive.file): to read the
 *     scene list in a script PDF, it turns a copy into text, reads it,
 *     and deletes the copy. It cannot touch any file it did not create.
 *   - run itself every 30 minutes           (script.scriptapp)
 *   - call Google's own Drive address to turn its temporary copy of a script
 *     into plain text                       (script.external_request)
 * It has no access to Gmail, Calendar, Contacts or any other spreadsheet.
 * In Drive it only ever opens the log sheets and scripts folders below.
 *
 * Team sign-in: the master password PASSCODE (the admin: can change everything), and
 * optionally one password per person (PASS_GEORGE, PASS_MARY_W ...): view only. They see
 * the script and log sheet links, Post production and the TX dates, but change nothing.
 * All are kept in Project Settings > Script Properties.
 * They are never in this file or in the app. Changing or deleting a password signs out
 * every device that signed in with it. A sign-in lasts SESSION_DAYS (7) days, kept in
 * Script Properties (SESSIONS, token digests only), so it survives Google's 6-hour cache limit. The activity log names the person and device ("George (iPhone, Safari)").
 *
 * Script Properties, all of them:
 *   PASSCODE       the master password: the admin, the only sign-in that can make changes
 *   PASS_<NAME>    optional: one person's own VIEW-ONLY password (at least 8 characters), like PASS_GEORGE.
 *   PROD_<NAME>    optional: a producer / director's password, like PROD_GRACE. Sees everything the
 *                  admin sees except Activity, read only. The only changes: notes and scene updates
 *                  (a missing or newly added scene) to the editors.
 *                  Delete the line to take that person's access away.
 *   IDLE_MINUTES   optional: minutes without use before sign-out (default 7 days = 10080)
 *   SESSIONS       sign-ins in use (digest of each token, never the token itself), pruned on every sign-in
 *   POST_TX        post production: Episode 1 TX date
 *   POST_EP_<n>    post production: one line per episode that has anything filled in
 *   ACT_RING       the last few activity entries (backup of the Activity tab)
 *   SESS_GEN       goes up when someone taps "Sign everyone out"
 *   DEV_KEYS       devices that signed in before: a stranger's wrong guesses cannot lock them out
 *   ADMIN_NAME     optional: the admin's name in the app (default Nick)
 *   ANIMALS        each person's animal and colour (Big 5 first), kept so it never changes
 *   LAST_SEEN      when each person last opened the app
 * Run cleanUp() from the editor to remove anything else (older versions left extras).
 *
 * Tabs in the Sheet:
 *   Reports    one row per shoot day (anyone with the app can read these)
 *   Scripts    written by the robot: one row per episode script found
 *   Repeats    reshoot / duplicate decisions for scenes logged twice
 *   Activity   who signed in and what they changed (written only while
 *              the Sheet is private, so names never sit in a public file)
 *   Deleted    daily reports taken out with "Delete a day", so they can be put back
 *   Notes      producer / director notes per episode: written by the admin or a producer
 *              (PROD_), read by that episode's editor (who marks them read), the admin and producers
 *   Scene updates  a missing or newly added scene, sent the same way; the editor ticks it done
 * Post production and accounts live in Script Properties, never in the Sheet.
 */

var SHEET_NAME = 'Reports';
var LOG_ROOT_ID = '1KQgFJwqSnT5e3fR0aS7sNptej30-5Bs9'; // log sheets folder
var SCRIPTS_ROOT_ID = '1keWRPeybj1YUOr8c6MtPNM-tHS-zmnjZ'; // episode scripts folder
var SCRIPTS_TAB = 'Scripts';
var REPEATS_TAB = 'Repeats';
var ACTIVITY_TAB = 'Activity';
var DELETED_TAB = 'Deleted';
var TZ = 'Africa/Nairobi';
var VERSION = 21;
// Drive > 02. NJORO WA UBA SN 25-28 - 2026 > N.W.U Cycle 7 | SCENE TRACKER (holds this Sheet).
var TRACKER_FOLDER_ID = '18qREQGQgviZBWPuh3e6BwEl8bBhYnRfY';
var EXPORTS_FOLDER_NAME = 'POST PRODUCTION EXPORTS';
var EPISODES = 52;
var SESSION_DAYS = 7;            // a sign-in lasts this long (Nick 08.12.2026)
var IDLE_MINUTES_DEFAULT = SESSION_DAYS * 1440;   // change with Script Property IDLE_MINUTES
var SESSION_MAX_HOURS = SESSION_DAYS * 24;        // even an active sign-in ends after this
var SESSIONS_MAX = 60;

/* ---------- entry points ---------- */

/** GET: version check, or (with ?read=1) what the app shows to anyone: no Drive links. */
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.read) {
    try { return json_(publicView_(readAll_())); }
    catch (err) { console.error('read: ' + (err && err.stack || err)); return json_({ ok: false, error: 'server' }); }
  }
  return json_({ ok: true, app: 'njoro-tracker', version: VERSION });
}

function doPost(e) {
  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'bad_request' }); }
  try { return json_(route_(body || {})); }
  catch (err) { console.error('post: ' + (err && err.stack || err)); return json_({ ok: false, error: 'server' }); }
}

function route_(b) {
  var a = String(b.action || '');
  // No sign-in needed for these.
  if (a === 'login') return login_(b);
  if (a === 'logout') { endSession_(b.token); return { ok: true }; }

  var me = session_(b.token, b.touch !== false);
  if (!me) return { ok: false, error: 'signed_out' };

  if (a === 'check' || a === 'touch' || a === 'read' || a === 'post') seen_(me.person);
  if (a === 'check' || a === 'touch') return { ok: true, user: { name: me.name }, role: me.role, profile: profileOf_(me.person), idle: idleMinutes_() };
  if (a === 'read') return readAll_();             // signed in: with the log sheet and script links
  // Post production: the admin gets everything; anyone else only their own page (see mePage_).
  if (a === 'post') return postFor_(me);
  if (a === 'noteSeen') return noteSeen_(b, me);
  if (a === 'sceneDone') return sceneDone_(b, me);
  // Notes and scene updates: the admin and producers write them; a producer deletes only their own.
  if (/^(noteAdd|noteDel|sceneAdd|sceneDel)$/.test(a) && me.role === 'producer') {
    var nl = LockService.getScriptLock();
    if (!nl.tryLock(20000)) return { ok: false, error: 'busy' };
    try { return a === 'noteAdd' ? noteAdd_(b, me) : a === 'noteDel' ? noteDel_(b, me) : a === 'sceneAdd' ? sceneAdd_(b, me) : sceneDel_(b, me); }
    finally { nl.releaseLock(); }
  }
  if (a === 'note') { if (String(b.what || '') === 'export') log_(me.name, 'Exported post production to Excel', ''); return { ok: true }; }
  // Everything below is for the admin (master password) only: changes, Activity, exports to Drive.
  if (me.role !== 'admin') return { ok: false, error: 'admin_only' };   // producers and editors stop here
  if (a === 'activity') return readActivity_();
  if (a === 'exportSheet') return exportSheet_(b, me);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    var out = write_(a, b, me);
    if (out && out.ok) clearReadCache_();
    return out;
  } finally {
    lock.releaseLock();
  }
}

function write_(a, b, me) {
  var out;
  if (a === 'save') {
    out = save_(String(b.report || ''), String(b.log || '').trim(), Number(b.originalDay) || 0);
    if (out.ok) log_(me.name, out.replaced ? 'Updated a daily report' : 'Added a daily report', 'Day ' + out.day + (out.logFound ? ', log sheet attached' : ''));
    return withData_(out);
  }
  if (a === 'saveMany') {
    out = saveMany_(b.reports);
    if (out.results) {
      var okd = out.results.filter(function (r) { return r.ok; }).map(function (r) { return r.day; });
      if (okd.length) log_(me.name, 'Added several daily reports', 'Days ' + okd.join(', '));
    }
    return withData_(out);
  }
  if (a === 'remove') {
    out = remove_(Number(b.day), me);
    if (out.ok) log_(me.name, 'Removed a day', 'Day ' + out.day + ' (kept in the Deleted tab)');
    return withData_(out);
  }
  if (a === 'restore') {
    out = restore_(Number(b.row), Number(b.day));
    if (out.ok) log_(me.name, 'Put back a deleted day', 'Day ' + out.day);
    return withData_(out);
  }
  if (a === 'drive' || a === 'scripts') {
    var logs = linkMissingLogs(), scripts = refreshScripts(25000);
    log_(me.name, 'Checked Drive', logs + ' log sheet' + (logs === 1 ? '' : 's') + ' attached, ' + scripts + ' scripts found');
    return withData_({ ok: true, logs: logs, scripts: scripts });
  }
  if (a === 'decide') {
    out = decide_(b, me);
    return withData_(out);
  }
  if (a === 'postSave') return postSave_(b, me);
  if (a === 'noteAdd') return noteAdd_(b, me);
  if (a === 'noteDel') return noteDel_(b, me);
  if (a === 'sceneAdd') return sceneAdd_(b, me);
  if (a === 'sceneDel') return sceneDel_(b, me);
  if (a === 'vofix') return withData_(voFix_(b, me));
  if (a === 'signoutAll') {
    props_().deleteProperty('SESSIONS');
    props_().setProperty('SESS_GEN', String((Number(props_().getProperty('SESS_GEN')) || 0) + 1));
    log_(me.name, 'Signed everyone out', 'Every device has to sign in again');
    return { ok: true };
  }
  return { ok: false, error: 'bad_request' };
}

/** Post production as a Google Sheet. The app builds the same formatted file it downloads
 *  as Excel and sends it here; Google turns it into a Google Sheet in the owner's Drive.
 *  It is NOT shared by link: it opens for the people the POST PRODUCTION EXPORTS folder
 *  is shared with (share that folder once with the team's Google accounts).
 *  Only the newest export is kept: the previous one goes to the Drive bin. */
function exportSheet_(b, me) {
  var b64 = String(b.xlsx || '');
  if (!b64 || b64.length > 8000000) return { ok: false, error: 'bad_request' };
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'post.xlsx');
  var name = 'Njoro wa Uba Post Production (latest, ' + Utilities.formatDate(new Date(), TZ, 'dd.MM.yyyy HH.mm') + ')';
  var folder = exportsFolder_();
  var meta = { name: name, mimeType: MimeType.GOOGLE_SHEETS };
  if (folder) meta.parents = [folder];
  var file = Drive.Files.create(meta, blob);
  var p = props_(), old = p.getProperty('EXPORT_ID');
  if (old && old !== file.id) { try { Drive.Files.update({ trashed: true }, old); } catch (e) {} }
  p.setProperty('EXPORT_ID', file.id);
  log_(me.name, 'Exported post production to Google Sheets', name);
  return { ok: true, url: 'https://docs.google.com/spreadsheets/d/' + file.id + '/edit', name: name,
           folder: folder ? 'https://drive.google.com/drive/folders/' + folder : '' };
}

/** The POST PRODUCTION EXPORTS folder inside the Scene Tracker folder. The robot makes it
 *  itself (its Drive permission only lets it write into folders and files it made), keeps
 *  its id in Script Properties, and makes a new one if it was deleted. '' = Drive root. */
function exportsFolder_() {
  var p = props_(), id = p.getProperty('EXPORT_FOLDER');
  if (id) {
    try { var f = Drive.Files.get(id, { fields: 'id,trashed' }); if (f && !f.trashed) return id; } catch (e) {}
  }
  var meta = { name: EXPORTS_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }, made = null;
  try { made = Drive.Files.create(Object.assign({ parents: [TRACKER_FOLDER_ID] }, meta)); }
  catch (e) {
    console.warn('Could not make the exports folder inside the Scene Tracker folder (' + e + '). Making it in My Drive: drag it into N.W.U Cycle 7 | SCENE TRACKER.');
    try { made = Drive.Files.create(meta); } catch (e2) { console.warn('Could not make the exports folder: ' + e2); return ''; }
  }
  p.setProperty('EXPORT_FOLDER', made.id);
  return made.id;
}

/** Run once from the editor after pasting a new version. Safe to run again. */
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'linkMissingLogs') ScriptApp.deleteTrigger(t);
  });
  var exists = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'everyHalfHour';
  });
  if (!exists) ScriptApp.newTrigger('everyHalfHour').timeBased().everyMinutes(30).create();
  sheet_(); DriveApp.getFolderById(LOG_ROOT_ID).getName();
  repeatsTab_();
  if (!PropertiesService.getScriptProperties().getProperty('PASSCODE')) {
    throw new Error('Setup stopped: add PASSCODE (the admin password) in Project Settings > Script Properties, then run setup again.');
  }
  cleanUp();                                  // removes lines older versions left in Script Properties
  var logs = linkMissingLogs(), scripts = refreshScripts(240000);
  var withScenes = tabRows_(SpreadsheetApp.getActive().getSheetByName(SCRIPTS_TAB), 5).filter(function (r) { return r[4]; }).length;
  console.log('Version ' + VERSION + ' ready. Log sheets attached now: ' + logs + '. Episode scripts found: ' + scripts + ', scene numbers read for ' + withScenes + '.');
  var ef = exportsFolder_();
  console.log(ef ? 'Post production exports go to https://drive.google.com/drive/folders/' + ef : 'Exports folder could not be made; exports go to My Drive.');
  CacheService.getScriptCache().remove('PRIVATE');
  if (sheetPrivate_()) { activityTab_(); console.log('The Sheet is private. The Activity tab is on.'); }
  else console.log('NEXT STEP: make the Sheet private (Share > General access > Restricted). Until then the Activity tab stays off.');
  clearReadCache_();
  return 'Ready';
}

/** Runs by itself every 30 minutes. */
function everyHalfHour() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) return;           // a save is running; try again in 30 minutes
  try { linkMissingLogs(); refreshScripts(180000); clearReadCache_(); }
  finally { lock.releaseLock(); }
}

/* ---------- reading (public: the same things the app always showed) ---------- */

function readAll_() {
  var cached = getChunks_('READ');
  if (cached) return JSON.parse(cached);
  var ss = SpreadsheetApp.getActive();
  var out = {
    ok: true, version: VERSION,
    reports: tabRows_(sheet_(), 3),
    scripts: tabRows_(ss.getSheetByName(SCRIPTS_TAB), 6),
    repeats: tabRows_(ss.getSheetByName(REPEATS_TAB), 3),   // scene, day, decision: who decided stays in the Activity log
    voFix: voFixAll_(),                                      // the team's own VO corrections
    at: Date.now()
  };
  putChunks_('READ', JSON.stringify(out), 30);
  return out;
}

/** The public read: the same data without Drive links. A report's log sheet becomes
 *  'linked' (so the app can still say it is there), a script's link becomes ''. */
function publicView_(d) {
  var out = {};
  Object.keys(d).forEach(function (k) { out[k] = d[k]; });
  out.reports = (d.reports || []).map(function (r) { return [r[0], r[1], String(r[2] || '').trim() ? 'linked' : '']; });
  out.scripts = (d.scripts || []).map(function (r) { return [r[0], r[1], '', r[3], r[4], r[5]]; });
  return out;
}

function tabRows_(sh, cols) {
  if (!sh) return [];
  var last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, cols).getDisplayValues();
}

/** Every change sends back fresh data, so the phone that made it shows it at once. */
function withData_(res) {
  if (res && res.ok) { clearReadCache_(); res.data = readAll_(); }
  return res;
}

function putChunks_(key, text, secs) {
  try {
    var c = CacheService.getScriptCache(), map = {}, n = 0;
    for (var i = 0; i < text.length; i += 90000) map[key + '_' + (n++)] = text.slice(i, i + 90000);
    map[key + '_N'] = String(n);
    c.putAll(map, secs);
  } catch (e) {}
}
function getChunks_(key) {
  try {
    var c = CacheService.getScriptCache(), n = Number(c.get(key + '_N'));
    if (!n) return null;
    var keys = []; for (var i = 0; i < n; i++) keys.push(key + '_' + i);
    var got = c.getAll(keys), parts = [];
    for (var j = 0; j < n; j++) { if (got[keys[j]] == null) return null; parts.push(got[keys[j]]); }
    return parts.join('');
  } catch (e) { return null; }
}
function clearReadCache_() { try { CacheService.getScriptCache().remove('READ_N'); } catch (e) {} }

/* ---------- sign-in: the master password, or a person's own ---------- */

function props_() { return PropertiesService.getScriptProperties(); }
function idleMinutes_() { var n = Number(props_().getProperty('IDLE_MINUTES')); return n >= 5 && n <= IDLE_MINUTES_DEFAULT ? n : IDLE_MINUTES_DEFAULT; }
/** Google's cache keeps a value 6 hours at most, so sign-ins are also kept in Script Properties
 *  (SESSIONS), keyed by a digest of the token. The cache stays the fast path. */
var CACHE_MAX_S = 21600;
function sessKey_(token) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'sess:' + token), 16); }
function sessAll_() { try { var o = JSON.parse(props_().getProperty('SESSIONS') || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } }
function sessWrite_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) return;
  try {
    var all = sessAll_(), now = Date.now();
    fn(all);
    Object.keys(all).forEach(function (k) { if (!all[k] || now - all[k].c > SESSION_MAX_HOURS * 3600000) delete all[k]; });
    var keys = Object.keys(all).sort(function (a, b) { return all[b].c - all[a].c; });
    keys.slice(SESSIONS_MAX).forEach(function (k) { delete all[k]; });
    props_().setProperty('SESSIONS', JSON.stringify(all));
  } finally { lock.releaseLock(); }
}
function cleanName_(n) { return String(n || '').replace(/[\u0000-\u001F<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40); }
function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
function hex_(bytes, n) {
  return bytes.slice(0, n).map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}
function newKey_() { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); }

/** Changes when someone taps "Sign everyone out", or when the password a sign-in was made
 *  with (key: PASSCODE or PASS_<NAME>) is changed or deleted. Older sign-ins stop working. */
function gen_(key) {
  var pw = props_().getProperty(key || 'PASSCODE') || '';
  var d = pw ? hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'njw:' + pw), 6) : 'none';
  return (Number(props_().getProperty('SESS_GEN')) || 0) + ':' + d;
}

/** Every password that can sign in: the master one, then each person's own. A person's
 *  password needs at least 8 characters; a shorter one is ignored. */
function passwords_() {
  var all = props_().getProperties(), out = [];
  if (all.PASSCODE) out.push({ key: 'PASSCODE', pw: all.PASSCODE, name: adminName_() });
  Object.keys(all).sort().forEach(function (k) {
    var m = /^(?:PASS|PROD)_([A-Za-z0-9_]{1,30})$/.exec(k);
    if (!m || String(all[k]).length < 8) return;
    out.push({ key: k, pw: all[k], name: personOfKey_(k) });
  });
  return out;
}

/** A short, harmless description of the device, for the activity log: "George (iPhone, Safari)". */
function deviceLabel_(d, person) {
  var t = cleanName_(d).replace(/[^A-Za-z0-9 ,.()]/g, '').slice(0, 40);
  return (person || 'Team') + (t ? ' (' + t + ')' : '');
}

/* Devices that signed in before keep a random device key. Only a short hash of it is kept
   here, with when it was last used. A stranger's wrong guesses can pause sign-in for new
   devices, but never for these: each known device has its own count of wrong passwords. */
var DEV_KEYS_MAX = 60;
function devHash_(dk) {
  return /^[a-f0-9]{64}$/.test(String(dk || '')) ? hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'dev:' + dk), 12) : '';
}
function devKeys_() { try { var o = JSON.parse(props_().getProperty('DEV_KEYS') || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } }
function rememberDevice_(h) {
  var all = devKeys_();
  all[h] = Date.now();
  var keys = Object.keys(all).sort(function (a, b) { return all[b] - all[a]; });
  keys.slice(DEV_KEYS_MAX).forEach(function (k) { delete all[k]; });
  props_().setProperty('DEV_KEYS', JSON.stringify(all));
}

function login_(b) {
  var cache = CacheService.getScriptCache(), list = passwords_();
  if (!list.length) return { ok: false, error: 'no_passcode' };
  var h = devHash_(b.dk), known = !!(h && devKeys_()[h]);
  // Wrong passwords in 15 minutes: 10 per known device, 20 for all new devices together.
  var failKey = known ? 'LF_' + h : 'LOGIN_FAILS', limit = known ? 10 : 20;
  var fails = Number(cache.get(failKey)) || 0;
  if (fails >= limit) return { ok: false, error: 'locked' };
  var pw = String(b.password || ''), hit = null;
  list.forEach(function (x) { if (same_(pw, x.pw) && !hit) hit = x; });   // checks them all, so timing says nothing
  if (!hit) {
    cache.put(failKey, String(fails + 1), 900);
    Utilities.sleep(3000);                     // makes guessing slow
    log_(deviceLabel_(b.device, known ? 'Known device' : 'New device'), 'Failed sign-in', 'Wrong password');
    return { ok: false, error: 'wrong_login' };
  }
  var dk = known ? String(b.dk) : newKey_();
  rememberDevice_(known ? h : devHash_(dk));
  var who = deviceLabel_(b.device, hit.name);
  log_(who, 'Signed in', hit.key === 'PASSCODE' ? 'Master password' : 'Own password');
  var out = startSession_(who, hit.key);
  out.dk = dk;
  out.role = roleOfKey_(hit.key);
  out.profile = profileOf_(hit.name);
  return out;
}

function startSession_(who, key) {
  var token = newKey_();
  var s = { n: who, k: key, p: personOfKey_(key), g: gen_(key), c: Date.now(), a: Date.now() };
  CacheService.getScriptCache().put('S_' + token, JSON.stringify(s), Math.min(idleMinutes_() * 60, CACHE_MAX_S));
  sessWrite_(function (all) { all[sessKey_(token)] = s; });
  return { ok: true, token: token, user: { name: who }, idle: idleMinutes_() };
}

/** The signed-in device, or null. touch=false checks without counting as use. */
function session_(token, touch) {
  if (!token || !/^[a-f0-9]{64}$/.test(String(token))) return null;
  var cache = CacheService.getScriptCache(), raw = cache.get('S_' + token), s = null;
  if (raw) { try { s = JSON.parse(raw); } catch (e) { s = null; } }
  if (!s) { s = sessAll_()[sessKey_(token)] || null; if (s) cache.put('S_' + token, JSON.stringify(s), CACHE_MAX_S); }
  if (!s) return null;
  var now = Date.now();
  if (now - s.a > idleMinutes_() * 60000 || now - s.c > SESSION_MAX_HOURS * 3600000 || s.g !== gen_(s.k)) {
    cache.remove('S_' + token); sessWrite_(function (all) { delete all[sessKey_(token)]; }); return null;
  }
  if (touch) {
    var stale = now - s.a > 3600000;   // the stored copy is updated at most once an hour
    s.a = now; cache.put('S_' + token, JSON.stringify(s), CACHE_MAX_S);
    if (stale && idleMinutes_() < IDLE_MINUTES_DEFAULT) sessWrite_(function (all) { if (all[sessKey_(token)]) all[sessKey_(token)].a = now; });
  }
  return { name: s.n, person: s.p || personOfKey_(s.k || 'PASSCODE'), role: roleOfKey_(s.k || 'PASSCODE') };
}

function endSession_(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(String(token))) return;
  var cache = CacheService.getScriptCache(), raw = cache.get('S_' + token), k = sessKey_(token), st = sessAll_()[k];
  cache.remove('S_' + token);
  if (st) sessWrite_(function (all) { delete all[k]; });
  var who = null; try { who = raw ? JSON.parse(raw).n : (st && st.n); } catch (e) {}
  if (who) log_(who, 'Signed out', '');
}

/** Run from the editor: removes Script Properties the robot no longer uses and
 *  prints what is left. Never touches PASSCODE, IDLE_MINUTES or post production. */
function cleanUp() {
  var p = props_(), all = p.getProperties(), keep = /^(PASSCODE|PASS_.+|PROD_.+|IDLE_MINUTES|SESSIONS|POST_TX|POST_EP_\d+|ACT_RING|SESS_GEN|DEV_KEYS|ADMIN_NAME|ANIMALS|LAST_SEEN|EXPORT_ID|EXPORT_FOLDER|VO_FIX)$/, gone = [];
  Object.keys(all).forEach(function (k) { if (!keep.test(k)) { p.deleteProperty(k); gone.push(k); } });
  var left = Object.keys(p.getProperties()).sort();
  console.log('Removed ' + gone.length + ' unused line' + (gone.length === 1 ? '' : 's') + (gone.length ? ': ' + gone.join(', ') : '') + '.');
  console.log('Left (' + left.length + '): ' + left.join(', ') + '. PASSCODE is the master password, PASS_ lines are personal passwords. POST_ lines are your post production data: do not delete them.');
  Object.keys(p.getProperties()).forEach(function (k) {
    if (/^(PASS|PROD)_/.test(k) && (!/^(PASS|PROD)_[A-Za-z0-9_]{1,30}$/.test(k) || String(p.getProperty(k)).length < 8))
      console.warn(k + ' does not work: the name may only have letters, digits or _ (like PASS_MARY_W) and the password needs at least 8 characters.');
  });
  return gone.length;
}

function same_(a, b) {
  var x = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, a);
  var y = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, b);
  var diff = 0;
  for (var i = 0; i < x.length; i++) diff |= (x[i] ^ y[i]);
  return diff === 0;
}

/* ---------- activity log ---------- */

/** Is the Sheet private (no "anyone with the link")? Checked at most every 10 minutes. */
function sheetPrivate_() {
  var c = CacheService.getScriptCache(), v = c.get('PRIVATE');
  if (v) return v === '1';
  var priv = false;
  try { priv = DriveApp.getFileById(SpreadsheetApp.getActive().getId()).getSharingAccess() === DriveApp.Access.PRIVATE; } catch (e) {}
  c.put('PRIVATE', priv ? '1' : '0', 600);
  return priv;
}

function activityTab_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(ACTIVITY_TAB);
  if (!sh) {
    sh = ss.insertSheet(ACTIVITY_TAB);
    sh.getRange(1, 1, 1, 4).setValues([['When', 'Who', 'What', 'Details']]);
    sh.setFrozenRows(1);
    try { sh.setColumnWidth(1, 140); sh.setColumnWidth(2, 140); sh.setColumnWidth(3, 230); sh.setColumnWidth(4, 420); } catch (e) {}
  }
  return sh;
}

/** Newest first. Also kept in a short list in Script Properties, so nothing is
 *  lost while the Sheet is still shared by link. */
function log_(who, what, details) {
  var row = [now_(), cleanName_(who), String(what).slice(0, 80), String(details || '').slice(0, 300)];
  try {
    var p = props_(), ring = [];
    try { ring = JSON.parse(p.getProperty('ACT_RING') || '[]'); } catch (e) {}
    ring.unshift(row);
    while (ring.length && JSON.stringify(ring).length > 8500) ring.pop();
    p.setProperty('ACT_RING', JSON.stringify(ring));
  } catch (e) {}
  try {
    if (!sheetPrivate_()) return;
    var sh = activityTab_();
    sh.insertRowsAfter(1, 1);
    var r = sh.getRange(2, 1, 1, 4); r.setNumberFormat('@'); r.setValues([row]);
    var last = sh.getLastRow();
    if (last > 3001) sh.deleteRows(3002, last - 3001);
  } catch (e) { console.warn('Activity log: ' + e); }
}

function readActivity_() {
  var priv = sheetPrivate_(), rows;
  if (priv) {
    var sh = SpreadsheetApp.getActive().getSheetByName(ACTIVITY_TAB);
    var last = sh ? sh.getLastRow() : 0;
    rows = last < 2 ? [] : sh.getRange(2, 1, Math.min(300, last - 1), 4).getDisplayValues();
    if (!rows.length) { try { rows = JSON.parse(props_().getProperty('ACT_RING') || '[]'); } catch (e) { rows = []; } }
  } else {
    try { rows = JSON.parse(props_().getProperty('ACT_RING') || '[]'); } catch (e) { rows = []; }
  }
  return { ok: true, private: priv, rows: rows, deleted: deletedList_(), people: peopleList_() };
}

/* ---------- repeated scenes: reshoot or duplicate ---------- */

function repeatsTab_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(REPEATS_TAB);
  if (!sh) {
    sh = ss.insertSheet(REPEATS_TAB);
    sh.getRange(1, 1, 1, 5).setValues([['Scene', 'Day', 'Decision', 'By', 'When']]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function decide_(b, me) {
  var m = /^(\d{1,3})\s*\/\s*(\d{1,3}[A-Za-z]?)$/.exec(String(b.scene || '').trim()), day = Number(b.day);
  if (!m || !(day >= 1 && day <= 999)) return { ok: false, error: 'bad_request' };
  var scene = Number(m[1]) + '/' + m[2].toUpperCase().replace(/^0+(?=\d)/, '');
  // Reshoot: shot again on purpose. Duplicate: logged twice by mistake.
  // Continued: the same scene finished on another day (for example a phone-call voice over).
  var decision = ['Reshoot', 'Duplicate', 'Continued'].indexOf(b.decision) >= 0 ? b.decision : '';
  if (b.decision && !decision) return { ok: false, error: 'bad_request' };
  var sh = repeatsTab_(), rows = tabRows_(sh, 2), found = 0;
  for (var i = rows.length - 1; i >= 0; i--) {
    if (rows[i][0] === scene && Number(rows[i][1]) === day) { sh.deleteRow(i + 2); found++; }
  }
  if (decision) {
    var r = sh.getRange(sh.getLastRow() + 1, 1, 1, 5);
    r.setNumberFormat('@');
    r.setValues([[scene, String(day), decision, me.name, now_()]]);
  }
  log_(me.name, decision ? 'Marked a repeated scene' : 'Undid a repeat decision', scene + ' on Day ' + day + (decision ? ': ' + decision : ''));
  return { ok: true };
}

/** The team's own VO corrections, kept in Script Properties as VO_FIX:
 *  {"9/9|STACY":"no", "6/14|JOY":"add"}. "no" = not a VO (the script got it wrong), "add" = a VO the
 *  script reading missed. They win over what the robot reads from the script, also after a re-read. */
function voFixAll_() {
  try { var o = JSON.parse(props_().getProperty('VO_FIX') || '{}'); return o && typeof o === 'object' ? o : {}; }
  catch (e) { return {}; }
}
function voFix_(b, me) {
  var m = /^(\d{1,3})\s*\/\s*(\d{1,3})[A-Za-z]?$/.exec(String(b.scene || '').trim());
  var name = String(b.name || '').toUpperCase().replace(/[^A-Z0-9 '\u2019.\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
  var set = ['no', 'add', ''].indexOf(b.set) >= 0 ? b.set : null;
  if (!m || !name || set === null) return { ok: false, error: 'bad_request' };
  var scene = Number(m[1]) + '/' + Number(m[2]), k = scene + '|' + name, all = voFixAll_();
  if (set) all[k] = set; else delete all[k];
  if (Object.keys(all).length > 400) return { ok: false, error: 'too_many' };
  props_().setProperty('VO_FIX', JSON.stringify(all));
  log_(me.name, set === 'no' ? 'Marked not a VO' : set === 'add' ? 'Added a VO' : 'Undid a VO change', scene + ' ' + name);
  return { ok: true };
}

/* ---------- daily reports ---------- */

/** Fills in the log sheet link for any day that does not have one yet. */
function linkMissingLogs() {
  var sh = sheet_(), rows = rows_(sh), found = 0;
  rows.forEach(function (r) {
    if (r.log || !r.day) return;
    var hit = findLog_(r.day, r.iso);
    if (!hit) return;
    // Only write if that row still holds the same day and still has no link.
    var now = sh.getRange(r.row, 2, 1, 2).getDisplayValues()[0];
    if (parseHead_(now[0]).day !== r.day || String(now[1] || '').trim()) return;
    sh.getRange(r.row, 3).setValue(hit.url); found++;
  });
  return found;
}

var REPORT_MAX = 20000;   // characters; a long daily report is about 3000

function save_(report, log, originalDay) {
  report = report.replace(/\r/g, '').trim();
  if (report.length > REPORT_MAX) return { ok: false, error: 'too_long' };
  if (log.length > 500) return { ok: false, error: 'bad_link' };
  var info = parseHead_(report);
  if (!info.day) return { ok: false, error: 'no_day' };
  if (!/\d+\s*\/\s*\d+/.test(report)) return { ok: false, error: 'no_scenes' };
  if (log && !/^https:\/\/(drive|docs)\.google\.com\//.test(log)) return { ok: false, error: 'bad_link' };

  var sh = sheet_(), rows = rows_(sh), same = rows.filter(function (r) { return r.day === info.day; });
  var stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
  var logOut = log || (same.length ? same[same.length - 1].log : '');
  var logName = '';
  if (!logOut) { var hit = findLog_(info.day, info.iso); if (hit) { logOut = hit.url; logName = hit.name; } }

  var row;
  if (same.length) {
    row = same[same.length - 1].row;
    // Older duplicates of the same day go, bottom up so row numbers stay valid.
    same.slice(0, -1).map(function (r) { return r.row; }).sort(function (a, b) { return b - a; })
      .forEach(function (n) { sh.deleteRow(n); if (n < row) row--; });
  } else {
    row = Math.max(sh.getLastRow(), 1) + 1;
  }
  var range = sh.getRange(row, 1, 1, 3);
  range.setNumberFormat('@');
  range.setValues([[stamp, report, logOut]]);
  // An edit that changed the shoot day number: the old day's row goes.
  var moved = 0;
  if (originalDay && originalDay !== info.day) {
    rows_(sh).filter(function (r) { return r.day === originalDay; })
      .map(function (r) { return r.row; }).sort(function (a, b) { return b - a; })
      .forEach(function (n) { sh.deleteRow(n); moved++; });
  }
  return { ok: true, day: info.day, replaced: same.length > 0 || moved > 0, log: logOut, logName: logName, logFound: !!logOut };
}

/** Several daily reports pasted at once. Each is saved like a single one. */
function saveMany_(reports) {
  if (!Array.isArray(reports) || !reports.length || reports.length > 60) return { ok: false, error: 'bad_request' };
  var results = reports.map(function (r) {
    var out = save_(String(r || ''), '', 0);
    if (!out.ok) out.day = parseHead_(String(r || '')).day || 0;
    return out;
  });
  var any = results.some(function (r) { return r.ok; });
  return { ok: any, error: any ? undefined : results[0].error, results: results };
}

function remove_(day, me) {
  if (!day) return { ok: false, error: 'bad_request' };
  var sh = sheet_(), rows = rows_(sh).filter(function (r) { return r.day === day; });
  if (!rows.length) return { ok: false, error: 'not_found' };
  // Copied to the Deleted tab first, so "Recently deleted" in Activity can put it back.
  var del = deletedTab_(), when = now_();
  rows.forEach(function (r) {
    var v = sh.getRange(r.row, 1, 1, 3).getDisplayValues()[0];
    var to = del.getRange(del.getLastRow() + 1, 1, 1, 5);
    to.setNumberFormat('@');
    to.setValues([[when, me ? me.name : '', v[0], v[1], v[2]]]);
  });
  rows.map(function (r) { return r.row; }).sort(function (a, b) { return b - a; })
    .forEach(function (n) { sh.deleteRow(n); });
  var last = del.getLastRow();
  if (last > 501) del.deleteRows(2, last - 501);   // keeps the newest 500
  return { ok: true, day: day, removed: rows.length };
}

function deletedTab_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(DELETED_TAB);
  if (!sh) {
    sh = ss.insertSheet(DELETED_TAB);
    sh.getRange(1, 1, 1, 5).setValues([['Deleted', 'By', 'Saved', 'Report', 'Log sheet']]);
    sh.setFrozenRows(1);
  }
  return sh;
}

/** The newest deleted reports, newest first: [{row, when, by, day}]. */
function deletedList_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(DELETED_TAB);
  var last = sh ? sh.getLastRow() : 0;
  if (last < 2) return [];
  var first = Math.max(2, last - 29);
  return sh.getRange(first, 1, last - first + 1, 4).getDisplayValues()
    .map(function (v, i) { return { row: first + i, when: v[0], by: v[1], day: parseHead_(v[3]).day }; })
    .filter(function (x) { return x.day; }).reverse().slice(0, 20);
}

/** Puts a deleted report back (row in the Deleted tab). If that day was added again since,
 *  the deleted copy replaces it, like saving the report again. */
function restore_(row, day) {
  var sh = SpreadsheetApp.getActive().getSheetByName(DELETED_TAB);
  if (!sh || !(row >= 2 && row <= sh.getLastRow() && row === Math.floor(row))) return { ok: false, error: 'not_found' };
  var v = sh.getRange(row, 1, 1, 5).getDisplayValues()[0];
  if (parseHead_(v[3]).day !== day) return { ok: false, error: 'not_found' };   // the list was out of date
  var out = save_(String(v[3] || ''), /^https:\/\/(drive|docs)\.google\.com\//.test(v[4]) ? v[4] : '', 0);
  if (out.ok) sh.deleteRow(row);
  return out;
}

/* ---------- sheet ---------- */

function sheet_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  if (!sh) throw new Error('No tab called ' + SHEET_NAME);
  return sh;
}

function rows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 3).getDisplayValues().map(function (v, i) {
    var info = parseHead_(v[1] || '');
    return { row: i + 2, day: info.day, iso: info.iso, log: String(v[2] || '').trim() };
  });
}

/* ---------- reading a report ---------- */

var MONTHS_ = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];

function parseHead_(raw) {
  var out = { day: 0, iso: '' };
  String(raw).split('\n').forEach(function (line0) {
    var line = line0.replace(/[*_~]/g, '').replace(/[\u231B\u23F3]/g, '').replace(/\s+/g, ' ').trim().replace(/^[^A-Za-z0-9]+(?=[A-Za-z])/, ''), m;
    if (!out.day && (m = /^shoot\s*day\s*[:\-]?\s*(\d+)/i.exec(line))) out.day = Number(m[1]);
    if (!out.iso && (m = /^date\s*[:\-]\s*(.+)$/i.exec(line))) out.iso = inferIso_(m[1]);
  });
  return out;
}

function inferIso_(t) {
  var m, y, mo, d, now = new Date();
  function guessYear(mo, d) { var yy = now.getFullYear(); if (new Date(yy, mo - 1, d) - now > 60 * 864e5) yy--; return yy; }
  if ((m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/.exec(t))) { d = +m[1]; mo = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
  else if ((m = /(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?\s+(\d{4}))?/i.exec(t))) {
    d = +m[1]; mo = MONTHS_.indexOf(m[2].toLowerCase()) + 1; y = m[3] ? +m[3] : guessYear(mo, d);
  } else if ((m = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/i.exec(t))) {
    d = +m[2]; mo = MONTHS_.indexOf(m[1].toLowerCase()) + 1; y = m[3] ? +m[3] : guessYear(mo, d);
  } else return '';
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return '';
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
}

/* ---------- finding the log sheet ---------- */

/** 2 = name has the shoot day AND the date ("Day 9 9.10.2026.pdf", "DAY 9 - 09-10-26").
 *  1 = name starts with the shoot day but has no date ("Day 9.pdf"). 0 = no match. */
function logMatch_(name, day, iso) {
  var dayRe = new RegExp('^\\W*day\\W*0*' + day + '(?!\\d)', 'i');
  if (!dayRe.test(name)) return 0;
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return 1;
  var dateRe = new RegExp('(^|\\D)0?' + Number(m[3]) + '\\s*[./_ -]\\s*0?' + Number(m[2]) + '\\s*[./_ -]\\s*(?:' + m[1] + '|' + m[1].slice(2) + ')(?!\\d)');
  if (dateRe.test(name)) return 2;
  return /\d{1,2}\s*[./_-]\s*\d{1,2}\s*[./_-]\s*\d{2,4}/.test(name) ? 0 : 1;   // a different date: not this day
}

var LOG_TYPES_ = /^(application\/pdf|image\/|application\/vnd\.google-apps\.(document|spreadsheet))/;

/** Searches the log sheets folder and every folder inside it (month / week folders).
 *  A file with the day and date wins. A file with only "Day N" counts when it was
 *  uploaded within 5 days of the shoot. */
function findLog_(day, iso) {
  if (!day) return null;
  var shoot = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''), t0 = shoot ? new Date(+shoot[1], +shoot[2] - 1, +shoot[3]).getTime() : 0;
  var best = null, queue = [{ folder: DriveApp.getFolderById(LOG_ROOT_ID), depth: 0 }];
  while (queue.length) {
    var item = queue.shift(), files = item.folder.getFiles();
    while (files.hasNext()) {
      var f = files.next();
      if (f.isTrashed() || !LOG_TYPES_.test(f.getMimeType())) continue;
      var score = logMatch_(f.getName(), day, iso);
      if (score === 1) {
        var age = t0 ? f.getDateCreated().getTime() - t0 : -1;
        if (!(age > -864e5 && age < 5 * 864e5)) score = 0;
      }
      if (!score) continue;
      if (!best || score > best.score || (score === best.score && f.getDateCreated() > best.created))
        best = { url: 'https://drive.google.com/file/d/' + f.getId() + '/view', name: f.getName(), created: f.getDateCreated(), score: score };
    }
    if (item.depth < 4) {
      var subs = item.folder.getFolders();
      while (subs.hasNext()) { var s = subs.next(); if (!s.isTrashed()) queue.push({ folder: s, depth: item.depth + 1 }); }
    }
  }
  return best;
}

/* ---------- episode scripts ---------- */

/** Episode number in a file or folder name: "Ep 7", "EP07", "Episode 7", "EPISODE 9-6", "E7". */
function episodeOf_(name) {
  var m = /(?:^|[^a-z0-9])(?:ep(?:isode)?|e)\s*[-_.#:]?\s*0*(\d{1,3})(?!\d)/i.exec(String(name));
  return m ? Number(m[1]) : 0;
}

/** Writes the Scripts tab: one row per episode with the newest script found.
 *  budgetMs: how long it may spend reading scene numbers out of new scripts. */
function refreshScripts(budgetMs) {
  if (!SCRIPTS_ROOT_ID || /PASTE/.test(SCRIPTS_ROOT_ID)) return 0;
  budgetMs = Number(budgetMs) || 180000;
  var best = {}, queue = [{ folder: DriveApp.getFolderById(SCRIPTS_ROOT_ID), depth: 0, ep: 0 }];
  /* Best match per episode: a file with the episode in its own name, then the
     episode's own folder, then any other file inside that folder. Newest wins a tie. */
  function consider(ep, item) {
    if (!ep || ep > 999) return;
    var cur = best[ep];
    if (!cur || item.rank > cur.rank || (item.rank === cur.rank && item.updated > cur.updated)) best[ep] = item;
  }
  while (queue.length) {
    var q = queue.shift(), files = q.folder.getFiles();
    while (files.hasNext()) {
      var f = files.next();
      if (f.isTrashed()) continue;
      var own = episodeOf_(f.getName());
      consider(own || q.ep, { name: f.getName(), url: f.getUrl(), updated: f.getLastUpdated(), rank: own ? 3 : 1, file: f });
    }
    if (q.depth < 3) {
      var subs = q.folder.getFolders();
      while (subs.hasNext()) {
        var sub = subs.next();
        if (sub.isTrashed()) continue;
        var ep = episodeOf_(sub.getName()) || q.ep;
        consider(ep, { name: sub.getName(), url: sub.getUrl(), updated: sub.getLastUpdated(), rank: 2 });
        queue.push({ folder: sub, depth: q.depth + 1, ep: ep });
      }
    }
  }
  var ss = SpreadsheetApp.getActive(), tab = ss.getSheetByName(SCRIPTS_TAB) || ss.insertSheet(SCRIPTS_TAB);
  /* Scene numbers already read are kept in the tab itself: same file, same "Updated" time,
     no need to read it again. A replaced or edited script is read again. */
  var known = {};
  tabRows_(tab, 6).forEach(function (r) {
    var v = 0; try { v = JSON.parse(r[5])._v || 0; } catch (e) {}
    if (r[4] && r[5] && v >= NOTES_V) known[r[2] + '|' + r[3]] = { scenes: r[4], notes: r[5] };   // older rules: read again
  });
  var started = Date.now();
  var rows = Object.keys(best).map(Number).sort(function (a, b) { return a - b; }).map(function (ep) {
    var b = best[ep], when = Utilities.formatDate(b.updated, TZ, 'yyyy-MM-dd HH:mm:ss');
    var got = known[b.url + '|' + when] || (b.file && Date.now() - started < budgetMs ? scenesOf_(b.file) : { scenes: '', notes: '' });
    return [String(ep), b.name, b.url, when, got.scenes, got.notes];
  });
  tab.clearContents();
  var out = [['Episode', 'Script', 'Link', 'Updated', 'Scenes', 'Notes']].concat(rows);
  var range = tab.getRange(1, 1, out.length, 6);
  range.setNumberFormat('@');
  range.setValues(out);
  return rows.length;
}

/* ---------- scene numbers in a script ---------- */

/** Scene numbers in a script file, like "1,2,3,4A". '' if it could not be read
 *  (tried again on the next run), 'none' if it was read but has no scene headings. */
function scenesOf_(file) {
  var text = scriptText_(file);
  if (text == null) return { scenes: '', notes: '' };
  return { scenes: sceneNumbers_(text).join(',') || 'none',   // 'none': read fine, no scene headings found; not read again
           notes: JSON.stringify(sceneNotes_(text)) };
}

/** The words in a script. A PDF is first copied as a temporary Google Doc (Google
 *  turns it into text), then that copy is exported as plain text and deleted.
 *  A script that is already a Google Doc is exported directly. */
function scriptText_(file) {
  var mime = file.getMimeType();
  try {
    if (mime === MimeType.GOOGLE_DOCS) return exportText_(file.getId());
    if (mime !== MimeType.PDF) return null;
    var tmp = Drive.Files.create({ name: 'njoro-tracker temp (safe to delete)', mimeType: MimeType.GOOGLE_DOCS }, file.getBlob());
    try { return exportText_(tmp.id); }
    finally {
      try { Drive.Files.remove(tmp.id); } catch (e) { try { DriveApp.getFileById(tmp.id).setTrashed(true); } catch (e2) {} }
    }
  } catch (err) {
    console.warn('Could not read ' + file.getName() + ': ' + err);
    return null;
  }
}

/** Google Doc to plain text, through Drive's own export address. */
function exportText_(id) {
  var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '/export?mimeType=text%2Fplain', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('Drive export answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  return res.getContentText();
}

/** Scene numbers from scene headings: "1 INT. CAB - DAY 1", "INT. CAB - DAY 1 1",
 *  "12A EXT. ROAD - NIGHT 12A", "4 FLASHBACK - ...", "7 INTERCUT - ...", "17 I/E DOOR 17",
 *  and typo'd headings that still carry the number at both ends: "2 NT. CAR - DAY 2". */
var HEAD_ = '(?:INT\\.?\\/EXT|EXT\\.?\\/INT|INT|EXT|I\\/E|INTERCUT|FLASHBACK|FLASH)\\b';
function cleanScript_(text) {
  return String(text).replace(/\r/g, '').replace(/\\(?=[^\s])/g, '').replace(/[*_#>`]/g, ' ').replace(/[\u00A0\t]/g, ' ');
}
function sceneNumbers_(text) {
  var seen = {}, out = [];
  sceneHeads_(cleanScript_(text)).forEach(function (h) { if (!seen[h.n]) { seen[h.n] = 1; out.push(h.n); } });
  return out.sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : a > b ? 1 : 0); });
}
/** Every scene heading in the text with where it starts and ends, in reading order. */
function sceneHeads_(t) {
  var heads = [];
  function add(n, m, front) {
    n = n.toUpperCase().replace(/^0+(?=\d)/, '');
    if (parseInt(n, 10) > 300) return;
    // Where the heading line starts: at its number when the number comes first, else at the first letter.
    var start = m.index + (front ? m[0].search(/\d/) : m[0].search(/\S/));
    // The heading ends with the line that holds INT./EXT. (the number can sit alone on the line above).
    var lineEnd = t.indexOf('\n', m.index + m[0].length);
    if (lineEnd < 0) lineEnd = t.length;
    heads.push({ n: n, at: start, end: lineEnd, line: t.slice(start, lineEnd).replace(/\s+/g, ' ').trim() });
  }
  // Number in front of the heading.
  var front = new RegExp('(?:^|\\n|[.!?"\u201D)]\\s)\\s*(\\d{1,3}[A-Z]?)\\s+' + HEAD_, 'g'), m;
  while ((m = front.exec(t))) add(m[1], m, true);
  // Number only after the heading, written twice: "INT. CAB - EVENING 1 1".
  var back = new RegExp('(?:^|\\n)\\s*' + HEAD_ + '[^\\n]*?\\s(\\d{1,3}[A-Z]?)\\s+(\\d{1,3}[A-Z]?)\\s*(?=\\n|$)', 'g');
  while ((m = back.exec(t))) if (m[1] === m[2]) add(m[1], m);
  // Number tucked just after INT./EXT. and repeated at the end: "INT. 1 LIVING ROOM - NIGHT 1".
  var inside = new RegExp('(?:^|\\n)\\s*' + HEAD_ + '\\.?\\s+(\\d{1,3}[A-Z]?)\\s[^\\n]*\\s(\\d{1,3}[A-Z]?)\\s*(?=\\n|$)', 'g');
  while ((m = inside.exec(t))) if (m[1] === m[2]) add(m[1], m);
  // Any short CAPITALS line with the same number at both ends and a time of day.
  var loose = /(?:^|\n)\s*(\d{1,3}[A-Z]?)\s+([A-Z][^\na-z]{3,90}?)\s+(\d{1,3}[A-Z]?)\s*(?=\n|$)/g;
  while ((m = loose.exec(t))) if (m[1] === m[3] && /(DAY|NIGHT|EVENING|MORNING|AFTERNOON|CONTINUOUS|LATER|DAWN|DUSK)/.test(m[2])) add(m[1], m, true);
  // One entry per scene, the first place it appears, in reading order.
  heads.sort(function (a, b) { return a.at - b.at; });
  var seen = {}, out = [];
  heads.forEach(function (h) { if (!seen[h.n]) { seen[h.n] = 1; out.push(h); } });
  return out;
}

/** Establishing shots and flashbacks, from what each scene says. Version 2 of these rules
 *  (NOTES_V): an Estab is a scene whose action (before anyone speaks) says Estab, or is a
 *  drive-by / various / time lapse / transition in a few words, or a silent exterior of a
 *  line or two. Dialogue after that does not matter: a cab whipping past with a passenger
 *  heard (O.S.) is still the establishing shot of the next scene, and counts as shot.
 *  Flashback: FLASH in the heading or the first line.
 *  Returns {"_v":2,"4":"E|Various activities","2":"F|Cess telling ..."}. */
var NOTES_V = 5;   // 3: V.O. lines ("vo"). 4: phone/TV audio, unseen O.S. 5: drive-by / doorway lines that continue in the next scene, people in the room, and walk-ins are not VOs
function sceneNotes_(text) {
  var t = cleanScript_(text), heads = sceneHeads_(t), out = { _v: NOTES_V, vo: {} }, found = [];
  var JUNK = /^(?:\d{1,3}[A-Z]?\.?|.{0,30}Rev\.\s*\([^)]*\)\s*\d*\.?|\(MORE\)|\(?CONTINUED\)?:?|CONT(?:'|’)?D|CUT TO:?|INTERCUT(?: WITH)?:?|NEW DAY|LATER|DAY \d+|NIGHT \d+|END OF EPISODE|FADE (?:IN|OUT|TO BLACK)\.?:?|NJORO WA UBA TITLE SEQUENCE|TITLE SEQUENCE|BACK TO(?: [A-Z ]+)?\.?|MATCH CUT TO:?|SMASH CUT TO:?)$/i;
  var SPEAKER = /^([A-Z][A-Z0-9 .'’\-]{1,30}?)\s*(\([^)]*\)\s*)*$/;
  var CUE = /\b(?:estab|various|time ?lapse|transition|wipes? (?:the )?frame|whips? past|drives? past|passes by|glides|moves (?:through|along)|in motion|navigates|sunrise|sunset|day turns|night turns|is parked)/i;
  heads.forEach(function (h, i) {
    var whole = t.slice(h.end, i + 1 < heads.length ? heads[i + 1].at : t.length);
    var lines = whole.split('\n')
      .map(function (l) { return l.replace(/.{0,30}Rev\.\s*\([^)]*\)\s*\d*\.?/g, ' ').replace(/\s+/g, ' ').trim(); })
      .filter(function (l) { return l && !JUNK.test(l); });
    var head = h.line.replace(/^\d{1,3}[A-Z]?\s+/, '').replace(/\s+\d{1,3}[A-Z]?(?:\s+\d{1,3}[A-Z]?)?\s*$/, '').trim();
    // Action = everything before the first line that is only a speaker's name ("SAMANTHA (O.S.)").
    var action = [], spokenOs = false, spoken = false;
    for (var k = 0; k < lines.length; k++) {
      var m = SPEAKER.exec(lines[k]);
      if (m && /[A-Z]{2,}/.test(m[1]) && !/^(?:EXT|INT)\b/.test(m[1]) && lines[k].length <= 40 && !/[a-z]/.test(m[1])) {
        spoken = true; spokenOs = /\((?:V\.?\s?O|O\.?\s?S|O\.?\s?C)/i.test(lines[k]); break;
      }
      action.push(lines[k]);
    }
    var act = action.join(' ');
    // Scripts read as one long line: cut the action where a speaker starts ("AMARA What...", "HENRY (O.S.) ...").
    var cut = /(?:^|\s|[.!?])([A-Z][A-Z'’]{2,}(?:\s[A-Z][A-Z'’]{2,})?)\s*(\((?:O\.?\s?S|V\.?\s?O|O\.?\s?C)[^)]*\)|\([a-z][^)]*\)|(?=\s[A-Z][a-z'’]))/.exec(act);
    if (cut && cut.index > 0) { spoken = true; spokenOs = spokenOs || /\((?:O|V)/.test(cut[2] || ''); act = act.slice(0, cut.index + (/^[.!?]/.test(cut[0]) ? 1 : 0)); }
    else if (cut && cut.index === 0) { spoken = true; act = ''; }
    act = act.replace(/\s+/g, ' ').trim();
    var words = act ? act.split(' ').length : 0;
    var note = act.length > 90 ? act.slice(0, 87).replace(/\s+\S*$/, '') + '…' : act;
    var flash = /FLASH/i.test(head) || /^FLASH(?:BACK)?\b/i.test(act);
    var ext = /^(?:EXT|I\/E)\b/i.test(head) || /\bVARIOUS\b/i.test(head);
    var estab = /\bestab/i.test(head) || /^estab/i.test(act) ||
      (CUE.test(act) && words <= 25) ||
      (ext && words <= 18 && (!spoken || spokenOs) && /\b(?:pulls up|comes? to a stop|stops|parked)\b/i.test(act)) ||
      (ext && !spoken && words <= 18) ||
      (ext && spokenOs && words <= 6);                // "The DOORBELL RINGS." then a voice from inside
    if (flash) out[h.n] = 'F|' + (note || head);
    else if (estab) out[h.n] = 'E|' + (/^estab\.?$/i.test(act) || !act ? head : note);
    found.push({ n: h.n, text: whole, v: voices_(whole, !flash && estab) });
  });
  // An off-screen or drive-by voice whose person speaks on camera in the scene just before or just after
  // (EXT. cab passes, then INT. cab) is covered by that scene's dialogue: not a VO.
  found.forEach(function (f, i) {
    var near = [found[i - 1], found[i + 1]].filter(Boolean);
    var who = f.v.always.slice();
    f.v.os.forEach(function (n) {
      if (who.indexOf(n) >= 0) return;
      if (near.some(function (o) { return speaksOnCamera_(o.text, n); })) return;
      who.push(n);
    });
    if (who.length) out.vo[f.n] = who;
  });
  return out;
}
function voEsc_(n) { return n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['\u2019]"); }
/** True when NAME has a plain dialogue cue in the text ("SHIKU Mum nimejua", "HENRY (CONT'D) Sawa"). */
function speaksOnCamera_(text, n) {
  var t = ' ' + String(text).replace(/\s+/g, ' ') + ' ';
  return new RegExp('(?:^|[\\s.!?"\u201D)])' + voEsc_(n) + "(?:\\s*\\((?:CONT|cont|[a-z])[^)]*\\))*\\s+(?=[A-Z]?[a-z\u2019'])").test(t);
}

/** Voices to record on their own (VOs) in one scene's text, for this and every later script:
 *  - every V.O. line ("JOY (V.O.)"), and audio played back: "PHONE AUDIO", "PURITY (ON TV)", "(FILTERED)";
 *  - an O.S. / O.C. voice whose speaker is not seen: the other end of a call, someone in another room,
 *    a voice over a drive-by. It is NOT a VO when the person is seen right after ("Willis is seated",
 *    "Jezebel approaches", "The passenger gets in") or speaks on camera in the same scene;
 *  - in an establishing shot (cab drives past), every line spoken is a VO, tagged or not.
 *  Returns {always: [V.O. and playback], os: [off-screen voices]}; sceneNotes_ then drops an off-screen
 *  voice when that person speaks on camera in the scene before or after (the line is in that dialogue). */
function voices_(text, estab) {
  var t = ' ' + String(text).replace(/.{0,30}Rev\.\s*\([^)]*\)\s*\d*\.?/g, ' ').replace(/\s+/g, ' ') + ' ';
  var SKIP = /^(?:CUT|TO|INSERT|INTERCUT|WITH|SMASH|MATCH|FADE|BACK|NEW|DAY|NIGHT|LATER|CONTINUOUS|THE|A|AN|AND|ON|SCREEN|INT|EXT|MORE|CONT'?D|CONT\u2019D|SFX|V\.?O\.?|O\.?S\.?)$/;
  function nameOf(raw) {
    var w = raw.split(/\.\s|\.\.+|\u2026/).pop().replace(/[.\-]+$/, '').split(/\s+/).filter(Boolean);
    while (w.length && (SKIP.test(w[0]) || w.length > 3)) w.shift();
    var n = w.join(' ');
    return /[A-Z]{2}/.test(n) ? n : '';
  }
  var esc = voEsc_;
  var who = [], os = [], m;
  function add(n) { if (n && who.indexOf(n) < 0) who.push(n); }
  function addOs(n) { if (n && who.indexOf(n) < 0 && os.indexOf(n) < 0) os.push(n); }
  var NAME = "([A-Z][A-Z0-9'\u2019.\\-]*(?:\\s[A-Z0-9][A-Z0-9'\u2019.\\-]*){0,4})";
  // Always a VO: V.O. and playback.
  var ALWAYS = new RegExp(NAME + "\\s*\\(\\s*(?:V\\.?\\s?O\\.?|ON (?:TV|RADIO|SPEAKER|THE RADIO|THE TV|SCREEN|VIDEO)|FILTERED|OVER (?:THE )?PHONE)\\s*\\)", 'g');
  var SEEN0 = "[^.!?]{0,40}?\\b(?:approach|emerge|appear|enter|walk|run|rush|hurr|step|return|stand|seated|sitting|sits|gets? in|gets? out|comes?|arriv|burst|broken away|turns? up|is there|reveal|stumbl|storms? in|reaches|grabs|pulls out)";
  while ((m = ALWAYS.exec(t))) {
    var vn = nameOf(m[1]);
    // A V.O. by someone who then walks into shot (the friend on speakerphone who comes out of the gate) is shot with the scene.
    if (vn && /\(\s*V/.test(m[0]) && new RegExp('\\b' + esc(vn.split(' ').pop()) + '\\b' + SEEN0, 'i').test(t.slice(m.index + m[0].length))) continue;
    add(vn);
  }
  var PLAY = /(?:^|[.!?"\u201D)\u2014:]\s*)((?:[A-Z]+ )?(?:AUDIO|RECORDING|VOICEMAIL|VOICE NOTE)|ANNOUNCER|NEWS ANCHOR|RADIO HOST|TV PRESENTER)(?=\s*(?:\([^)]*\)\s*)*\s+[A-Z]?[a-z\u2019'])/g;
  while ((m = PLAY.exec(t))) add(nameOf(m[1]));
  // O.S. / O.C.: a VO unless the speaker is seen.
  var OS = new RegExp(NAME + "\\s*\\(\\s*O\\.?\\s?[SC]\\.?\\s*\\)", 'g');
  var SEEN = SEEN0;
  var PHONEY = /\b(?:phone|call(?:s|ed|ing)?|speaker|dials?|line|rings?)\b/i.test(t);
  var acts = t.split(/[.!?\u2014]\s+/).filter(function (x) { return !/\b(?:voice|phone|call|speaker|screen|line)\b/i.test(x); }).join(' . ');
  while ((m = OS.exec(t))) {
    var n = nameOf(m[1]); if (!n || who.indexOf(n) >= 0 || os.indexOf(n) >= 0) continue;
    if (estab) { addOs(n); continue; }
    var after = t.slice(m.index + m[0].length), key = esc(n.split(' ').pop());
    if (new RegExp('\\b' + key + '\\b' + SEEN, 'i').test(after)) continue;          // seen right after
    if (speaksOnCamera_(t, n)) continue;                                              // in this scene's dialogue
    // In the room, just out of frame: the action already puts them there ("SUPPORTERS are sprawled across
    // the floor", then "DRUNK SUPPORTER 2 (O.S.)"). Not for calls, where the other end is never there.
    if (!PHONEY && n.split(' ').some(function (w) { return w.length >= 4 && !/^(?:VOICE|MAMA|BABA)$/.test(w) && new RegExp('\\b' + esc(w) + '(?:S|ES)?\\b', 'i').test(acts.replace(new RegExp(esc(n) + '\\s*\\([^)]*\\)', 'g'), ' ')); })) continue;
    addOs(n);
  }
  // Establishing shot: lines spoken with no tag are heard over the shot ("Njoro's cab passes by. SHIRO But ...").
  if (estab) {
    var CUE = /(?:^|[\s.!?"\u201D)])([A-Z][A-Z'\u2019\-]{2,}(?:\s[A-Z0-9][A-Z0-9'\u2019\-]*){0,2})(?:\s*\([a-z][^)]*\))?\s+(?=[A-Z]?[a-z\u2019'])/g;
    while ((m = CUE.exec(t))) { var c = nameOf(m[1]); if (c && !/^(?:ESTAB|VARIOUS|EXT|INT|INSERT|HOOTS?|BANG|PING|DING)/.test(c)) addOs(c); }
  }
  return { always: who, os: os };
}

/* ---------- post production ---------- */

/** Post production lives in Script Properties, NOT in the Sheet.
 *    POST_TX       date Episode 1 goes on air, like 2026-11-07 (blank until known)
 *    POST_EP_<n>   {"editor","sound","trailer","shift","dropped":[{"sc","why","note"}]}
 *  Every other episode's TX date is worked out in the app: one week after the
 *  episode before, plus "shift" days when that episode was moved (a skipped week = 7). */
var DROP_WHY_ = ['Length', 'Performance', 'Other'];

function postAll_(me) {
  var props = props_().getProperties(), eps = {};
  Object.keys(props).forEach(function (k) {
    var m = /^POST_EP_(\d+)$/.exec(k);
    if (!m) return;
    try { eps[m[1]] = JSON.parse(props[k]); } catch (e) {}
  });
  return { ok: true, tx: props.POST_TX || '', eps: eps, notes: notesAll_(), scenes: scenesAll_(), logins: loginsList_(), me: me ? mePage_(me.person, me.role === 'admin') : null };
}

/** Post production for whoever asks: the admin and producers get everything (producers read
 *  only). An editor gets only their own page. */
function postFor_(me) {
  if (me.role === 'admin' || me.role === 'producer') { var out = postAll_(me); out.role = me.role; return out; }
  return { ok: true, me: mePage_(me.person, false) };
}

function clip_(v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, n); }

/** One change at a time, merged into what is already saved, so two people
 *  editing different boxes never undo each other. */
function postSave_(b, me) {
  var props = props_(), who = me ? me.name : '';
  if (b.tx !== undefined) {
    var tx = clip_(b.tx, 10);
    if (tx && !/^\d{4}-\d{2}-\d{2}$/.test(tx)) return { ok: false, error: 'bad_request' };
    if (tx) props.setProperty('POST_TX', tx); else props.deleteProperty('POST_TX');
    log_(who, 'Set Episode 1 TX', tx || 'cleared');
  }
  var ep = Number(b.ep);
  if (ep) {
    if (!(ep >= 1 && ep <= EPISODES && ep === Math.floor(ep))) return { ok: false, error: 'bad_request' };
    var key = 'POST_EP_' + ep, cur, notes = [];
    try { cur = JSON.parse(props.getProperty(key) || '{}'); } catch (e) { cur = {}; }
    var set = b.set || {};
    if (set.editor !== undefined) { cur.editor = clip_(set.editor, 80); notes.push('editor: ' + (cur.editor || 'cleared')); }
    if (set.sound !== undefined) { cur.sound = clip_(set.sound, 80); notes.push('sound: ' + (cur.sound || 'cleared')); }
    // A moved TX: days later (or earlier) than one week after the episode before.
    // Stored as a gap, not a date, so changing Episode 1's TX carries every break along.
    if (set.shift !== undefined) {
      var sh = Number(set.shift) || 0;
      if (ep === 1 || sh !== Math.floor(sh) || sh <= -7 || sh > 365) return { ok: false, error: 'bad_move' };
      if (sh) cur.shift = sh; else delete cur.shift;
      notes.push(sh ? 'TX moved ' + (sh > 0 ? '+' : '') + sh + ' days' : 'TX back to normal');
    }
    if (set.trailer !== undefined) {
      var t = clip_(set.trailer, 500);
      if (t && !/^https:\/\/[^\s"'<>]+$/.test(t)) return { ok: false, error: 'bad_link_any' };
      cur.trailer = t; notes.push('trailer ' + (t ? 'link set' : 'cleared'));
    }
    var list = Array.isArray(cur.dropped) ? cur.dropped : [];
    if (set.dropAdd) {
      var sc = clip_(set.dropAdd.sc, 5).toUpperCase().replace(/^0+(?=\d)/, '');
      if (!/^\d{1,3}[A-Z]?$/.test(sc)) return { ok: false, error: 'bad_scene' };
      var why = DROP_WHY_.indexOf(set.dropAdd.why) >= 0 ? set.dropAdd.why : 'Other';
      list = list.filter(function (d) { return d.sc !== sc; });
      list.push({ sc: sc, why: why, note: clip_(set.dropAdd.note, 200) });
      if (list.length > 80) return { ok: false, error: 'bad_request' };
      notes.push('dropped ' + ep + '/' + sc + ' (' + why + ')');
    }
    if (set.dropRemove !== undefined) {
      var gone = clip_(set.dropRemove, 5).toUpperCase();
      list = list.filter(function (d) { return d.sc !== gone; });
      notes.push('un-dropped ' + ep + '/' + gone);
    }
    cur.dropped = list;
    if (!cur.editor && !cur.sound && !cur.trailer && !cur.shift && !list.length) props.deleteProperty(key);
    else props.setProperty(key, JSON.stringify(cur));
    if (notes.length) log_(who, 'Post production', 'Episode ' + ep + ' ' + notes.join(', '));
  }
  return postAll_(me);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- people: names, animals, last seen ---------- */

function adminName_() { return cleanName_(props_().getProperty('ADMIN_NAME') || 'Nick') || 'Nick'; }
/** The person a password belongs to: the admin for PASSCODE, "Mary W" for PASS_MARY_W. */
function personOfKey_(key) {
  if (!key || key === 'PASSCODE') return adminName_();
  var m = /^(?:PASS|PROD)_([A-Za-z0-9_]{1,30})$/.exec(key);
  return m ? m[1].toLowerCase().replace(/_/g, ' ').replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }) : 'Team';
}
/** admin: the master password. producer: PROD_<NAME>. viewer (an editor): PASS_<NAME>. */
function roleOfKey_(key) { return !key || key === 'PASSCODE' ? 'admin' : /^PROD_/.test(key) ? 'producer' : 'viewer'; }
/** Names compared ignoring capitals, spaces and punctuation: "Mary W" = "MARY_W" = "mary  w". */
function nkey_(name) { return String(name || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim(); }
/** The names in an Editor box: "George & Ted", "George, Ted", "George and Ted". Same rule as the app. */
function peopleIn_(v) {
  return String(v || '').split(/\s*(?:[,\/&+;]|\band\b)\s*/i).map(function (x) { return x.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
}

/* Each person keeps one animal and colour for good. The Big 5 go to the first five people
   (the app knows the colours); anyone after them gets another Kenyan animal. */
var ANIMALS_DEFAULT = { 'NICK': 'lion', 'GEORGE': 'elephant', 'TED': 'leopard', 'SLEDGE': 'rhino', 'NGUGI': 'buffalo' };
var ANIMALS_ORDER = ['lion', 'elephant', 'leopard', 'rhino', 'buffalo', 'cheetah', 'giraffe', 'zebra', 'hippo', 'crocodile', 'hyena', 'ostrich'];
function animals_() {
  var o = null; try { o = JSON.parse(props_().getProperty('ANIMALS') || 'null'); } catch (e) {}
  if (!o || typeof o !== 'object') o = {};
  Object.keys(ANIMALS_DEFAULT).forEach(function (k) { if (!o[k]) o[k] = ANIMALS_DEFAULT[k]; });
  return o;
}
function profileOf_(name) {
  var k = nkey_(name), all = animals_();
  if (!k) return { name: name || '', animal: '' };
  if (!all[k]) {
    var used = {}; Object.keys(all).forEach(function (x) { used[all[x]] = 1; });
    var free = ANIMALS_ORDER.filter(function (a) { return !used[a]; });
    all[k] = free[0] || ANIMALS_ORDER[5 + Object.keys(all).length % (ANIMALS_ORDER.length - 5)];
    props_().setProperty('ANIMALS', JSON.stringify(all));
  }
  return { name: name, animal: all[k] };
}
/** Everyone who can sign in, admin first: [{name, animal, role}]. */
function loginsList_() {
  return passwords_().map(function (x) {
    var p = profileOf_(x.name); p.role = roleOfKey_(x.key); return p;
  });
}

/** Remembers when a person last opened the app (at most one write every 5 minutes each). */
function seen_(person) {
  var k = nkey_(person), c = CacheService.getScriptCache();
  if (!k || c.get('LS_' + k)) return;
  c.put('LS_' + k, '1', 300);
  try {
    var all = {}; try { all = JSON.parse(props_().getProperty('LAST_SEEN') || '{}') || {}; } catch (e) {}
    all[k] = now_();
    props_().setProperty('LAST_SEEN', JSON.stringify(all));
  } catch (e) {}
}
/** For Activity: each login with when they last opened the app and how many notes they have not read. */
function peopleList_() {
  var seen = {}; try { seen = JSON.parse(props_().getProperty('LAST_SEEN') || '{}') || {}; } catch (e) {}
  var eps = postEpsOf_(), notes = notesAll_();
  return loginsList_().map(function (p) {
    var k = nkey_(p.name), mine = epsOfPerson_(k, eps);
    p.lastSeen = seen[k] || '';
    p.episodes = mine.length;
    p.unread = notes.filter(function (n) { return mine.indexOf(n.ep) >= 0 && !(n.read || {})[k]; }).length
      + scenesAll_().filter(function (x) { return mine.indexOf(x.ep) >= 0 && !(x.done || {})[k]; }).length;
    return p;
  });
}

/* ---------- a person's own page ---------- */

function postEpsOf_() {
  var props = props_().getProperties(), eps = {};
  Object.keys(props).forEach(function (k) {
    var m = /^POST_EP_(\d+)$/.exec(k);
    if (m) { try { eps[m[1]] = JSON.parse(props[k]) || {}; } catch (e) {} }
  });
  return eps;
}
function epsOfPerson_(k, eps) {
  var out = [];
  for (var n = 1; n <= EPISODES; n++) {
    if (peopleIn_((eps[n] || {}).editor).some(function (x) { return nkey_(x) === k; })) out.push(n);
  }
  return out;
}
function isoAdd_(iso, days) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return '';
  var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + days));
  return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
}
/** TX date of every episode, the same way the app works it out: Episode 1 on POST_TX, each
 *  one after it a week later plus the days it was moved ("shift"). [1..52], '' = not set. */
function txAll_(tx1, eps) {
  var out = [''], d = tx1 || '';
  for (var n = 1; n <= EPISODES; n++) {
    if (n > 1 && d) d = isoAdd_(d, 7 + (Number((eps[n] || {}).shift) || 0));
    out.push(d);
  }
  return out;
}

/** What one person sees on their own page: the next episode to air (date and editor), their
 *  own episodes with TX dates, and the producer's notes on them. Nothing about anyone else's
 *  episodes, sound, trailers or dropped scenes. */
function mePage_(person, isAdmin) {
  var eps = postEpsOf_(), tx = txAll_(props_().getProperty('POST_TX') || '', eps), k = nkey_(person);
  var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), mine = epsOfPerson_(k, eps);
  var next = 0, last = 0;
  for (var n = 1; n <= EPISODES; n++) {
    if (tx[n] && tx[n] <= today) last = n;
    if (!next && tx[n] && tx[n] >= today) next = n;
  }
  // On air: the last episode whose TX has come, until the next one airs (or a week after the last).
  var airing = last && today < (last < EPISODES && tx[last + 1] ? tx[last + 1] : isoAdd_(tx[last], 7)) ? last : 0;
  var upNext = next ? { ep: next, tx: tx[next], editors: peopleIn_((eps[next] || {}).editor).map(function (x) { return profileOf_(x); }) } : null;
  var notes = notesAll_().filter(function (x) { return mine.indexOf(x.ep) >= 0; }).map(function (x) {
    return { id: x.id, ep: x.ep, text: x.text, at: x.at, by: x.by, readAt: (x.read || {})[k] || '' };
  });
  return {
    profile: profileOf_(person), admin: !!isAdmin, today: today,
    upNext: upNext, airing: airing, season: Math.min(4, Math.max(1, Math.ceil((airing || next || last || 1) / 13))),
    eps: mine.map(function (n) {
      var dr = ((eps[n] || {}).dropped || []).map(function (d) { return { sc: d.sc, why: d.why, note: d.note || '' }; });
      return { ep: n, tx: tx[n], aired: !!(tx[n] && tx[n] <= today), dropped: dr };
    }),
    scenes: scenesAll_().filter(function (x) { return mine.indexOf(x.ep) >= 0; }).map(function (x) {
      return { id: x.id, ep: x.ep, sc: x.sc, kind: x.kind, comment: x.comment, at: x.at, by: x.by, doneAt: (x.done || {})[k] || '' };
    }),
    notes: notes
  };
}

/* ---------- producer / director notes ---------- */

var NOTES_TAB = 'Notes', NOTE_MAX = 2000;
function notesTab_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(NOTES_TAB);
  if (!sh) {
    sh = ss.insertSheet(NOTES_TAB);
    sh.getRange(1, 1, 1, 6).setValues([['Id', 'Episode', 'Note', 'Written', 'Read by', 'By']]);
    sh.setFrozenRows(1);
  } else if (!sh.getRange(1, 6).getDisplayValues()[0][0]) sh.getRange(1, 6).setValue('By');   // tab made by version 18
  return sh;
}
/** Every note, oldest first: [{row, id, ep, text, at, read: {NAME: when}, by}]. Notes from
 *  version 18 have no author: they were written by the admin. */
function notesAll_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(NOTES_TAB);
  return tabRows_(sh, 6).map(function (v, i) {
    var read = {}; try { read = JSON.parse(v[4] || '{}') || {}; } catch (e) {}
    return { row: i + 2, id: v[0], ep: Number(v[1]) || 0, text: v[2], at: v[3], read: read, by: v[5] || adminName_() };
  }).filter(function (x) { return x.id && x.ep; });
}
function noteAdd_(b, me) {
  var ep = Number(b.ep), text = String(b.text || '').replace(/\r/g, '').replace(/[\u0000-\u0008\u000B-\u001F]/g, ' ').trim();
  if (!(ep >= 1 && ep <= EPISODES && ep === Math.floor(ep)) || !text) return { ok: false, error: 'bad_request' };
  if (text.length > NOTE_MAX) return { ok: false, error: 'note_long' };
  var sh = notesTab_(), r = sh.getRange(sh.getLastRow() + 1, 1, 1, 6);
  r.setNumberFormat('@');
  r.setValues([[Utilities.getUuid().slice(0, 8), String(ep), text, now_(), '{}', me.person]]);
  log_(me.name, 'Wrote a note', 'Episode ' + ep);
  return postFor_(me);
}
function noteDel_(b, me) {
  var hit = notesAll_().filter(function (x) { return x.id === String(b.id || ''); })[0];
  if (!hit) return { ok: false, error: 'not_found' };
  if (me.role !== 'admin' && nkey_(hit.by) !== nkey_(me.person)) return { ok: false, error: 'not_yours' };
  notesTab_().deleteRow(hit.row);
  log_(me.name, 'Deleted a note', 'Episode ' + hit.ep);
  return postFor_(me);
}
/** The editor of that episode marks a note as read. Nobody else can. */
function noteSeen_(b, me) {
  var k = nkey_(me.person), lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    var hit = notesAll_().filter(function (x) { return x.id === String(b.id || ''); })[0];
    if (!hit || epsOfPerson_(k, postEpsOf_()).indexOf(hit.ep) < 0) return { ok: false, error: 'not_found' };
    if (!hit.read[k]) {
      hit.read[k] = now_();
      var c = notesTab_().getRange(hit.row, 5); c.setNumberFormat('@'); c.setValue(JSON.stringify(hit.read));
      log_(me.name, 'Read a note', 'Episode ' + hit.ep);
    }
  } finally { lock.releaseLock(); }
  return { ok: true, me: mePage_(me.person, me.role === 'admin') };
}

/* ---------- scene updates: a missing or newly added scene, for the editor ---------- */

var SCENES_TAB = 'Scene updates', SCENE_KINDS = ['Missing', 'New'];
function scenesTab_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(SCENES_TAB);
  if (!sh) {
    sh = ss.insertSheet(SCENES_TAB);
    sh.getRange(1, 1, 1, 8).setValues([['Id', 'Episode', 'Scene', 'Kind', 'Comment', 'Written', 'By', 'Done by']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
/** Every scene update, oldest first: [{row, id, ep, sc, kind, comment, at, by, done: {NAME: when}}]. */
function scenesAll_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SCENES_TAB);
  return tabRows_(sh, 8).map(function (v, i) {
    var done = {}; try { done = JSON.parse(v[7] || '{}') || {}; } catch (e) {}
    return { row: i + 2, id: v[0], ep: Number(v[1]) || 0, sc: v[2], kind: v[3], comment: v[4], at: v[5], by: v[6] || adminName_(), done: done };
  }).filter(function (x) { return x.id && x.ep; });
}
function sceneAdd_(b, me) {
  var ep = Number(b.ep), sc = String(b.sc || '').trim().toUpperCase().replace(/^0+(?=\d)/, '');
  var kind = SCENE_KINDS.indexOf(b.kind) >= 0 ? b.kind : '';
  var comment = String(b.comment || '').replace(/\r/g, '').replace(/[\u0000-\u0008\u000B-\u001F]/g, ' ').trim();
  if (!(ep >= 1 && ep <= EPISODES && ep === Math.floor(ep)) || !kind) return { ok: false, error: 'bad_request' };
  if (!/^\d{1,3}[A-Z]?$/.test(sc)) return { ok: false, error: 'bad_scene' };
  if (comment.length > 500) return { ok: false, error: 'note_long' };
  var sh = scenesTab_(), r = sh.getRange(sh.getLastRow() + 1, 1, 1, 8);
  r.setNumberFormat('@');
  r.setValues([[Utilities.getUuid().slice(0, 8), String(ep), sc, kind, comment, now_(), me.person, '{}']]);
  log_(me.name, kind === 'New' ? 'Sent a new scene' : 'Sent a missing scene', ep + '/' + sc);
  return postFor_(me);
}
function sceneDel_(b, me) {
  var hit = scenesAll_().filter(function (x) { return x.id === String(b.id || ''); })[0];
  if (!hit) return { ok: false, error: 'not_found' };
  if (me.role !== 'admin' && nkey_(hit.by) !== nkey_(me.person)) return { ok: false, error: 'not_yours' };
  scenesTab_().deleteRow(hit.row);
  log_(me.name, 'Deleted a scene update', hit.ep + '/' + hit.sc);
  return postFor_(me);
}
/** The editor of that episode ticks a scene update done (or back to not done). Nobody else can. */
function sceneDone_(b, me) {
  var k = nkey_(me.person), lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    var hit = scenesAll_().filter(function (x) { return x.id === String(b.id || ''); })[0];
    if (!hit || epsOfPerson_(k, postEpsOf_()).indexOf(hit.ep) < 0) return { ok: false, error: 'not_found' };
    if (b.undo) delete hit.done[k]; else if (!hit.done[k]) hit.done[k] = now_();
    var c = scenesTab_().getRange(hit.row, 8); c.setNumberFormat('@'); c.setValue(JSON.stringify(hit.done));
    log_(me.name, b.undo ? 'Undid a scene update' : 'Did a scene update', hit.ep + '/' + hit.sc);
  } finally { lock.releaseLock(); }
  return { ok: true, me: mePage_(me.person, me.role === 'admin') };
}

