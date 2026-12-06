const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('PostgreSQL room RPCs and staged privileges', async () => {
  const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
  const db = new PGlite();
  const host = '10000000-0000-0000-0000-000000000001';
  const guest = '10000000-0000-0000-0000-000000000002';
  const outsider = '10000000-0000-0000-0000-000000000003';
  const migration = read('sql/room_membership_rpc.sql');
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
        SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      CREATE TABLE rooms (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        room_code varchar(6) NOT NULL UNIQUE, host_id uuid NOT NULL,
        status text NOT NULL DEFAULT 'waiting', started_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(), map_data jsonb
      );
      CREATE TABLE players (
        room_id uuid NOT NULL REFERENCES rooms(id), user_id uuid NOT NULL,
        nickname varchar(20) NOT NULL CHECK (nickname <> 'rejected')
      );
    `);
    const query = async (statement, args) => (await db.query(statement, args)).rows;
    const login = async id => {
      await db.exec('SET ROLE authenticated');
      await query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id]);
    };
    const create = (code, name) => query('SELECT * FROM create_room($1, $2, $3)', [
      code, name, JSON.stringify({ template: 'city', seed: 123 }),
    ]);
    const join = (roomId, name) => query('SELECT * FROM join_room($1, $2)', [roomId, name]);
    const finish = roomId => query('SELECT finish_game($1)', [roomId]);

    await assert.rejects(db.exec(migration), /Missing required unique key on players/);
    await db.exec('ROLLBACK; ALTER TABLE players ADD UNIQUE (room_id, user_id);');
    await db.exec(read('sql/room_membership_preflight.sql'));
    await db.exec(read('sql/start_game.sql'));
    await db.exec(migration);
    await db.exec(read('sql/finish_game.sql'));

    await db.exec('SET ROLE anon');
    await assert.rejects(create('012345', 'Host'), { code: '42501' });
    await assert.rejects(join(host, 'Guest'), { code: '42501' });
    await login('');
    await assert.rejects(create('012345', 'Host'), { code: '42501' });
    await login(host);
    await assert.rejects(create('012345', 'rejected'), { code: '23514' });
    await assert.rejects(create('12345', 'Host'), { code: '22023' });
    // The same code is reusable after the host member insert fails.
    const [room] = await create('012345', 'Host');
    assert.equal(room.host_id, host);
    assert.equal(room.room_code, '012345');
    await assert.rejects(create('012345', 'Duplicate'), { code: 'PT409' });
    await assert.rejects(query('SELECT start_game($1)', [room.id]), /At least two players/);
    await assert.rejects(join(outsider, 'Host'), { code: 'PT404' });
    await login(guest);
    assert.equal((await join(room.id, 'First'))[0].already_joined, false);
    const [rejoined] = await join(room.id, 'Changed');
    assert.equal(rejoined.nickname, 'First');
    assert.equal(rejoined.already_joined, true);
    await db.exec('RESET ROLE');
    assert.deepEqual(await query('SELECT count(*)::int AS count FROM players WHERE room_id = $1', [room.id]),
      [{ count: 2 }]);
    await login(guest);
    await assert.rejects(query('SELECT start_game($1)', [room.id]), /Only the host/);
    await login(host);
    await query('SELECT start_game($1)', [room.id]);
    await login(outsider);
    await assert.rejects(join(room.id, 'Late'), { code: 'PT409' });
    await assert.rejects(finish(room.id), /Only room members/);
    await db.exec('RESET ROLE');
    // This fixture uses the repository's legacy finish_game, not deployed scoring.
    await query("UPDATE rooms SET started_at = now() - INTERVAL '4 minutes' WHERE id = $1", [room.id]);
    await login(guest);
    await assert.rejects(finish(room.id), { code: 'PT409' });
    await db.exec('RESET ROLE');
    await query("UPDATE rooms SET started_at = now() - INTERVAL '5 minutes' WHERE id = $1", [room.id]);
    await login(guest);
    assert.deepEqual(await finish(room.id), [{ finish_game: true }]);
    assert.deepEqual(await finish(room.id), [{ finish_game: true }]);
    await db.exec('RESET ROLE; GRANT INSERT (room_id, user_id, nickname) ON players TO authenticated;');
    await db.exec(read('sql/room_membership_revoke_legacy_insert.sql'));
    await login(host);
    await assert.rejects(query("INSERT INTO rooms (room_code, host_id) VALUES ('987650', $1)", [host]), { code: '42501' });
    await assert.rejects(query("INSERT INTO players (room_id, user_id, nickname) VALUES ($1, $2, 'Direct')",
      [room.id, outsider]), { code: '42501' });
    const [next] = await create('987650', 'Host');
    await login(guest);
    await join(next.id, 'Guest');
    await login(host);
    await query('SELECT start_game($1)', [next.id]);
    assert.deepEqual(await finish(next.id), [{ finish_game: true }]);
  } finally {
    await db.close();
  }
});

test('match end timers stay scoped to the room visit', () => {
  const callbacks = [];
  const timers = new Map();
  const finishedRooms = [];
  let timerId = 0;
  const element = () => ({
    style: {}, setAttribute() {}, after() {}, append() {}, addEventListener() {},
  });
  const context = vm.createContext({
    document: { getElementById: element, createElement: element },
    window: { location: { hostname: 'localhost' } },
    location: { search: '' },
    localStorage: { getItem() {} },
    URLSearchParams,
    CharacterSelect: class {},
    CHARACTERS: {},
    initializeGame(options) {
      callbacks.push(options.onMatchOver);
      return Promise.resolve();
    },
    destroyGame() {},
    setInterval() { return ++timerId; },
    clearInterval() {},
    setTimeout(fn) {
      timers.set(++timerId, fn);
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
    fetch: async () => ({ ok: false }),
    finishedRooms,
  });
  const source = read('js/game-app.js').replace(/^import .*;\r?\n/gm, '')
    .replace(/^export /gm, '').replace(/^testConnection\(\);/m, '');
  const run = code => vm.runInContext(code, context);
  run(source);
  run(`
    finishGame = async () => finishedRooms.push(currentRoomId);
    function openMatch(id) {
      roomVisit += 1;
      currentRoomId = id;
      isHost = true;
      handleRoomState({ id, status: "waiting" });
      handleRoomState({ id, status: "playing", started_at: new Date().toISOString(), map_data: {} });
    }
    openMatch("old");
  `);
  callbacks[0]();
  callbacks[0]();
  assert.equal(timers.size, 1);
  const staleTimer = [...timers.values()][0];
  run('openMatch("new");');
  assert.equal(timers.size, 0);
  callbacks[0]();
  staleTimer();
  assert.equal(timers.size, 0);
  assert.deepEqual(finishedRooms, []);
  callbacks[1]();
  [...timers.values()][0]();
  assert.deepEqual(finishedRooms, ['new']);
});
