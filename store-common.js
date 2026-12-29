/* MegaPOS — rules shared by the local and the cloud storage: what counts as a database,
   when a backup is due, how long backups are kept, and the order of steps in one change. */
const crypto = require('crypto');
const core = require('./core');
const roles = require('./roles');

const DAY = 86400000, KEEP_BACKUPS = 120 * DAY;
const BACKUP_ID = /^\d{8}-\d{9}-(daily|upgrade|restore|golive|demo|manual|support|org|link|sync)$/;

const fail = (code, msg) => Object.assign(new Error(msg), { status: code });
const isDb = db => !!db && typeof db === 'object' && !!db.settings && ['orders', 'menu', 'tables', 'expenses'].every(k => Array.isArray(db[k]));
const parseDb = buf => { const db = JSON.parse(buf.toString('utf8')); if (!isDb(db)) throw new Error('not a MegaPOS database'); return db; };
const newId = (reason, t = Date.now()) => { const s = new Date(t).toISOString().replace(/\D/g, ''); return `${s.slice(0, 8)}-${s.slice(8, 17)}-${reason}`; };
const idTime = id => { const m = id.match(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)(\d{3})/); return Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6], m[7]); };
const upgradeDue = db => (db.menuVer || 0) < core.DB_VERSION;
/* why a backup is due before this change, or null */
const backupDue = db => upgradeDue(db) ? 'upgrade' : db.lastBackupDay !== core.dayKey() ? 'daily' : null;

/* ids newest first → the ones to remove: daily copies stay 30 days, then one a week up to 120 days; the newest always stays */
function expired(ids) {
  const weeks = new Set(), now = Date.now();
  return ids.slice(1).filter(id => {
    const age = now - idTime(id), week = Math.floor(idTime(id) / (7 * DAY));
    if (age > KEEP_BACKUPS) return true;
    if (age < 30 * DAY) return false;
    return weeks.has(week) || (weeks.add(week), false);
  });
}

/* one change: today's backup first, then upgrade, then fn(db).
   db null = first run. opts.backup forces a named backup.
   to.addBackup(text, reason) saves one · to.failed(message | null) remembers a failed automatic backup */
async function applyChange(db, text, fn, opts, to) {
  if (db) {
    if (opts.backup) await to.addBackup(text, opts.backup);
    const reason = backupDue(db);
    if (reason) {
      /* the daily backup must never stop a sale: a failure is remembered and shown in Settings */
      try { await to.addBackup(text, reason); db.lastBackupDay = core.dayKey(); to.failed(null); } catch (e) {
        if (reason === 'upgrade') throw fail(503, 'The backup before this change failed, so nothing was changed: ' + e.message);
        to.failed(e.message); console.error('Daily backup failed:', e.message);
      }
    }
  } else db = core.seed();
  core.migrateMenu(db); core.prune(db);
  const result = await fn(db);
  return { db, result };
}

const backupActions = ({ read, mutate, readBackup }) => ({
  /* inside(fn) = the same change with the permission checks around it, see access.js */
  backupNow: (inside = fn => fn, more) => mutate(inside(() => ({ code: 200, body: { ok: 1 } })), { backup: 'manual', action: 'backup', ...more }),
  /* replace everything with a backup; check(db) may refuse first. The current data is backed up before.
     People, roles, devices and activity stay as they are now, so an old backup cannot lock anyone out or let someone back in. */
  async restore(id, check, inside = fn => fn, more) {
    const src = await readBackup(id);
    const bad = check && check(await read()); // also proves the current data is readable, so its backup below is good
    if (bad) return { result: bad };
    return mutate(inside(db => {
      const { recoveries, lastBackupDay } = db, access = roles.keep(db);
      Object.keys(db).forEach(k => delete db[k]);
      Object.assign(db, src, { recoveries, lastBackupDay }, access);
      core.migrateMenu(db); core.prune(db);
      return { code: 200, body: { ok: 1 } };
    }), { backup: 'restore', action: 'restore backup ' + id, ...more });
  },
});

/* the answer to the number on a locked screen: the cloud and the main computer work it out from the secret they share */
const unlockAnswer = (secret, number) => String(crypto.createHmac('sha256', secret).update('unlock ' + number).digest().readUInt32BE(0) % 1e8).padStart(8, '0');

module.exports = { unlockAnswer, backupDue, fail, isDb, parseDb, newId, idTime, upgradeDue, BACKUP_ID, expired, applyChange, backupActions };
