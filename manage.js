/* MegaPOS — manage restaurants from the command line.
   The MegaPOS console does the same with buttons; team-code is how its first person gets in. It cannot delete anything.

     node manage.js list
     node manage.js add-restaurant "Choros Gulshan"
     node manage.js add-organisation "Uttara Food Court" foodcourt      (or: branches)
     node manage.js link <restaurant-id> <organisation-id>
     node manage.js org-owner <organisation-id> "Name" <phone or email>      an owner of the organisation, with a link to choose a password
     node manage.js history <restaurant-id> [how many]
     node manage.js owner-code <restaurant-id>      a one-time code: set up the owner, or a new password for an owner who forgot it
     node manage.js team-code                       a one-time code for the MegaPOS console: the first admin, or a new password and phone for someone in the team
     node manage.js copy-to <folder>                a copy of everything in the online database, as one private file
     node manage.js copy-back <file>                puts such a copy into an empty database

   Needs DATABASE_URL, except owner-code on a restaurant's own computer (leave out the id there). The first add-restaurant on an empty database also creates the tables. */
const [cmd, a, b, d] = process.argv.slice(2);
const HELP = require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace('/* ', '');

const tell = (code, owners) => console.log(`One-time owner code: ${code}\nIt works once, for 24 hours. Open MegaPOS, choose "I have a setup code" and type it.`
  + (owners.length ? `\nOwner sign-in${owners.length > 1 ? 's' : ''}: ${owners.map(o => `${o.login} (${o.name})`).join(', ')}. Use the same phone or email to set a new password.` : '\nThis restaurant has no owner yet: the first person to use the code becomes the owner.'));
const ownersOf = db => (db.people || []).filter(p => p.role === 'owner' && p.login);
/* on the restaurant's own computer: a file next to the data, so a running MegaPOS is not disturbed */
function localCode() {
  const fs = require('fs'), path = require('path'), { makeCode, CODE_FILE } = require('./access'), { code, row } = makeCode();
  let db = {}; try { db = JSON.parse(fs.readFileSync(path.join(path.dirname(CODE_FILE), 'db.json'), 'utf8')); } catch {}
  fs.mkdirSync(path.dirname(CODE_FILE), { recursive: true }); fs.writeFileSync(CODE_FILE, JSON.stringify(row)); tell(code, ownersOf(db));
}
async function cloudCode(pg, id) {
  const { code, row } = require('./access').makeCode();
  const { db } = await pg.open(id || '').mutate(db => { db.logins = [...db.logins.filter(l => l.id !== '_code'), row]; return { code: 200 }; }, { action: 'owner code', actor: 'MegaPOS' });
  tell(code, ownersOf(db));
}

(async () => {
  if (!['list', 'add-restaurant', 'add-organisation', 'org-owner', 'link', 'history', 'owner-code', 'team-code', 'copy-to', 'copy-back'].includes(cmd)) return console.log(HELP);
  if (cmd === 'owner-code' && !process.env.DATABASE_URL) return localCode();
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to your Postgres database first');
  const pg = require('./store-pg');
  try {
    if (cmd === 'add-restaurant' || cmd === 'add-organisation') await pg.setup(true);
    if (cmd === 'copy-to') {
      const fs = require('fs'), path = require('path'), o = require('./outside'); if (!a) throw new Error('Say in which folder'); fs.mkdirSync(a, { recursive: true });
      const file = path.join(a, o.name()), tmp = file + '.part'; await o.pipe(o.stream(), fs.createWriteStream(tmp)); fs.renameSync(tmp, file); await o.remember('download', fs.statSync(file).size);
      console.log(`Saved ${file} (${Math.max(1, Math.round(fs.statSync(file).size / 1024))} KB). It holds everything, also sign-in secrets: keep it private.`);
    } else if (cmd === 'copy-back') {
      if (!a || !require('fs').existsSync(a)) throw new Error('Say which file'); const r = await require('./outside').restore(require('fs').createReadStream(a));
      console.log(`The copy of ${new Date(r.at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })} is back: ${r.counts.mp_restaurants || 0} restaurants, ${r.counts.mp_records || 0} records. Main computers send what is newer by themselves.`);
    } else if (cmd === 'team-code') {
      console.log(`One-time code for the MegaPOS console: ${await require('./team').makeCode()}\nIt works once, for 24 hours, and gives full access to every restaurant. Open /console on the address without MEGAPOS_RESTAURANT and choose "I have a code".`);
    } else if (cmd === 'add-restaurant') {
      const id = await pg.createRestaurant({ name: a || '' });
      console.log(`Added "${a}". Its id is ${id}\nIts address ends in /r/${id}. For an address of its own, set MEGAPOS_RESTAURANT=${id} there.\n`);
      await cloudCode(pg, id);
    } else if (cmd === 'add-organisation') console.log(`Added "${a}". Its id is ${await pg.createOrganisation({ name: a, kind: b })}`);
    else if (cmd === 'org-owner') { const x = await require('./team').orgOwner(a, { name: b, login: d }, 'MegaPOS'); console.log(`One-time code for ${x.name}: ${x.code}\nIt works once, for 24 hours. Open /o/${a}#/code/${x.code}`); }
    else if (cmd === 'owner-code') await cloudCode(pg, a);
    else if (cmd === 'link') { await pg.link(a, b); console.log(`${a} now belongs to ${b}`); }
    else if (cmd === 'history') {
      for (const h of await pg.open(a || '').history(Math.min(1000, +b || 50)))
        console.log(`${h.at.toISOString()}  ${h.op.padEnd(6)} ${h.kind}/${h.key}  ${h.actor || ''} ${h.action || ''}  ${h.delta ? JSON.stringify(h.delta).slice(0, 300) : ''}`);
    } else {
      const l = await pg.list();
      console.log('Restaurants'); l.restaurants.forEach(r => console.log(`  ${r.id.padEnd(32)} ${r.name}  (${r.deleted_at ? 'deleted' : r.status}, ${r.changes} changes${r.organisations.length ? ', in ' + r.organisations.join(', ') : ''})`));
      console.log('Organisations'); l.organisations.forEach(o => console.log(`  ${o.id.padEnd(32)} ${o.name}  (${o.kind === 'foodcourt' ? 'food court' : 'branches'})`));
    }
  } finally { await pg.close(); }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
