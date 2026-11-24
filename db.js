// db.js: Schema, Prepared Statements, Sortierlogik und Repository-Objekt fuer done-ban.

import Database from 'better-sqlite3';

/** Die fuenf erlaubten Status-Schluessel in Board-Reihenfolge. */
export const STATUSES = ['OPEN', 'IN_PROGRESS', 'DONE', 'ON_HOLD', 'BACKLOG'];

/** Erlaubte Arten eines Learnings. */
export const LEARNING_TYPES = ['TIL', 'DEBUGGING', 'DECISION'];

/** Erlaubte Zustaende eines Learnings. */
export const LEARNING_STATUSES = ['DRAFT', 'ACTIVE', 'OUTDATED'];

/** Zuordnung der frueheren deutschen Schluessel auf die heutigen. */
const ALTE_STATUS = {
  OFFEN: 'OPEN',
  IN_ARBEIT: 'IN_PROGRESS',
  CANCELED: 'BACKLOG'
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS todos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL DEFAULT '',
  description TEXT    NOT NULL,
  tag         TEXT,
  links       TEXT    NOT NULL DEFAULT '[]',
  due_date    TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'OPEN'
              CHECK (status IN ('OPEN','IN_PROGRESS','DONE','ON_HOLD','BACKLOG')),
  position    INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_todos_board ON todos (archived_at, status, position);
`;

/* Learnings leben neben den Aufgaben in derselben Datei. Die Tabellen werden
   idempotent angelegt, bestehende Aufgaben bleiben unberuehrt (N-02).
   Zeitstempel sind ISO-8601 in UTC, damit sie sortierbar und in JavaScript
   direkt lesbar sind. */
const SCHEMA_LEARNINGS = `
CREATE TABLE IF NOT EXISTS learnings (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  title            TEXT NOT NULL CHECK (length(trim(title)) > 0),
  insight          TEXT,
  context          TEXT,
  example          TEXT,
  type             TEXT NOT NULL DEFAULT 'TIL'
                   CHECK (type IN ('TIL','DEBUGGING','DECISION')),
  status           TEXT NOT NULL DEFAULT 'DRAFT'
                   CHECK (status IN ('DRAFT','ACTIVE','OUTDATED')),
  project          TEXT,
  superseded_by    INTEGER REFERENCES learnings(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_reviewed_at TEXT
);
CREATE TABLE IF NOT EXISTS tags (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS learning_tags (
  learning_id INTEGER NOT NULL REFERENCES learnings(id) ON DELETE CASCADE,
  tag_id      INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (learning_id, tag_id)
);
/* Die Aufgabentabelle heisst in done-ban todos. Beim Loeschen einer Aufgabe
   faellt nur die Verknuepfung weg, das Learning bleibt bestehen (F-17). */
CREATE TABLE IF NOT EXISTS todo_learnings (
  todo_id     INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
  learning_id INTEGER NOT NULL REFERENCES learnings(id) ON DELETE CASCADE,
  PRIMARY KEY (todo_id, learning_id)
);
CREATE INDEX IF NOT EXISTS idx_learnings_neueste ON learnings (created_at DESC, id DESC);
`;

/**
 * Ergaenzt fehlende Spalten in einer aelteren Datenbank. Die Daten bleiben erhalten:
 * fuer Eintraege ohne Titel wird die erste Zeile der Beschreibung uebernommen.
 */
function migrate(db) {
  migrateStatusKeys(db);
  const columns = db.prepare('PRAGMA table_info(todos)').all().map((column) => column.name);
  if (!columns.includes('title')) {
    db.exec("ALTER TABLE todos ADD COLUMN title TEXT NOT NULL DEFAULT ''");
  }
  if (!columns.includes('tag')) {
    db.exec('ALTER TABLE todos ADD COLUMN tag TEXT');
  }
  const ohneTitel = db.prepare("SELECT id, description FROM todos WHERE title = ''").all();
  if (ohneTitel.length > 0) {
    const setTitle = db.prepare('UPDATE todos SET title = ? WHERE id = ?');
    db.transaction(() => {
      for (const row of ohneTitel) setTitle.run(titleFromDescription(row.description), row.id);
    })();
  }
}

/**
 * Stellt eine Datenbank mit den frueheren deutschen Status-Schluesseln um.
 * SQLite kann eine CHECK-Bedingung nicht aendern, deshalb wird die Tabelle neu
 * aufgebaut und dabei jede Zeile uebernommen: OFFEN wird OPEN, IN_ARBEIT wird
 * IN_PROGRESS, CANCELED wird BACKLOG. Positionen und Archiv bleiben erhalten.
 */
function migrateStatusKeys(db) {
  const tabelle = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'todos'")
    .get();
  if (!tabelle || !tabelle.sql.includes("'OFFEN'")) return;

  const spalten = db
    .prepare('PRAGMA table_info(todos)')
    .all()
    .map((spalte) => spalte.name);
  const faelle = Object.entries(ALTE_STATUS)
    .map(([alt, neu]) => `WHEN '${alt}' THEN '${neu}'`)
    .join(' ');
  const uebernahme = spalten
    .map((name) => (name === 'status' ? `CASE status ${faelle} ELSE status END` : name))
    .join(', ');

  db.transaction(() => {
    db.exec(SCHEMA.replace('todos (', 'todos_neu (').replace(/CREATE INDEX[^;]+;/, ''));
    db.exec(`INSERT INTO todos_neu (${spalten.join(', ')}) SELECT ${uebernahme} FROM todos`);
    db.exec('DROP TABLE todos');
    db.exec('ALTER TABLE todos_neu RENAME TO todos');
  })();
  db.exec(SCHEMA);
}

/** Leitet einen Titel aus der Beschreibung ab: erste nicht leere Zeile, gekuerzt. */
function titleFromDescription(description) {
  const line = String(description ?? '')
    .split('\n')
    .map((part) => part.trim())
    .find((part) => part !== '');
  if (!line) return 'Ohne Titel';
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

/**
 * Wandelt eine Datenbankzeile (snake_case) in das API-Objekt (camelCase) um.
 * Die Links werden dabei aus dem JSON-Text in ein Array umgewandelt.
 */
function toDto(row) {
  if (!row) return null;
  let links = [];
  try {
    const parsed = JSON.parse(row.links);
    if (Array.isArray(parsed)) links = parsed;
  } catch {
    links = [];
  }
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    tag: row.tag ?? null,
    links,
    dueDate: row.due_date,
    status: row.status,
    position: row.position,
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/** Wandelt eine Learning-Zeile in das API-Objekt um. */
function toLearningDto(row, tags = [], todos = []) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    insight: row.insight ?? '',
    context: row.context ?? '',
    example: row.example ?? '',
    type: row.type,
    status: row.status,
    project: row.project ?? null,
    supersededBy: row.superseded_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastReviewedAt: row.last_reviewed_at ?? null,
    tags,
    todos
  };
}

/**
 * Oeffnet die Datenbank, legt das Schema an und liefert das Repository.
 * @param {string} file Pfad zur SQLite-Datei oder ':memory:'
 */
export function openDatabase(file) {
  const db = new Database(file);
  db.exec(SCHEMA);
  // Die Statusmigration baut die Tabelle todos neu auf. Das geschieht bewusst,
  // bevor Fremdschluessel aktiv sind und bevor es verknuepfte Learnings gibt.
  migrate(db);
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA_LEARNINGS);
  // Einmalig beim Start: Tags aus frueheren Versionen aufraeumen, die ohne
  // Verwendung zurueckgeblieben sind.
  db.prepare(
    'DELETE FROM tags WHERE NOT EXISTS (SELECT 1 FROM learning_tags lt WHERE lt.tag_id = tags.id)'
  ).run();

  const stmt = {
    byId: db.prepare('SELECT * FROM todos WHERE id = ?'),
    active: db.prepare(
      'SELECT * FROM todos WHERE archived_at IS NULL ORDER BY position, id'
    ),
    column: db.prepare(
      'SELECT id, due_date FROM todos WHERE archived_at IS NULL AND status = ? ORDER BY position, id'
    ),
    columnByDateDesc: db.prepare(
      'SELECT id FROM todos WHERE archived_at IS NULL AND status = ? ORDER BY due_date DESC, id ASC'
    ),
    columnByDateAsc: db.prepare(
      'SELECT id FROM todos WHERE archived_at IS NULL AND status = ? ORDER BY due_date ASC, id ASC'
    ),
    insert: db.prepare(
      'INSERT INTO todos (title, description, tag, links, due_date, status) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    update: db.prepare(
      `UPDATE todos SET title = ?, description = ?, tag = ?, links = ?, due_date = ?, status = ?,
       updated_at = datetime('now') WHERE id = ?`
    ),
    setStatus: db.prepare(
      `UPDATE todos SET status = ?, updated_at = datetime('now') WHERE id = ?`
    ),
    setPosition: db.prepare('UPDATE todos SET position = ? WHERE id = ?'),
    archive: db.prepare(
      `UPDATE todos SET archived_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ),
    archived: db.prepare(
      'SELECT * FROM todos WHERE archived_at IS NOT NULL ORDER BY archived_at DESC, id DESC'
    ),
    archivedCount: db.prepare(
      'SELECT COUNT(*) AS n FROM todos WHERE archived_at IS NOT NULL'
    ),
    deleteArchived: db.prepare('DELETE FROM todos WHERE archived_at IS NOT NULL'),
    deleteById: db.prepare('DELETE FROM todos WHERE id = ?')
  };

  /** Schreibt die Positionen einer Spalte lueckenlos neu (0, 1, 2, ...). */
  function writePositions(ids) {
    ids.forEach((id, index) => stmt.setPosition.run(index, id));
  }

  /**
   * Regel R1/R2: Die Karte kommt vor die erste Karte der Spalte,
   * deren Zieldatum kleiner ist. Gibt es keine, kommt sie ans Ende.
   */
  function placeByDate(id, status, dueDate) {
    const others = stmt.column.all(status).filter((row) => row.id !== id);
    let index = others.findIndex((row) => row.due_date < dueDate);
    if (index === -1) index = others.length;
    const ids = others.map((row) => row.id);
    ids.splice(index, 0, id);
    writePositions(ids);
  }

  const create = db.transaction((input) => {
    const status = input.status ?? STATUSES[0];
    const info = stmt.insert.run(
      input.title,
      input.description,
      input.tag ?? null,
      JSON.stringify(input.links ?? []),
      input.dueDate,
      status
    );
    const id = Number(info.lastInsertRowid);
    placeByDate(id, status, input.dueDate);
    return toDto(stmt.byId.get(id));
  });

  const update = db.transaction((id, input) => {
    const row = stmt.byId.get(id);
    if (!row || row.archived_at) return null;
    const status = input.status ?? row.status;
    stmt.update.run(
      input.title,
      input.description,
      input.tag ?? null,
      JSON.stringify(input.links ?? []),
      input.dueDate,
      status,
      id
    );
    // R3: Nur bei geaendertem Status oder Zieldatum wird neu einsortiert.
    if (status !== row.status || input.dueDate !== row.due_date) {
      placeByDate(id, status, input.dueDate);
    }
    return toDto(stmt.byId.get(id));
  });

  // R4: Die Karte wird an Index i der Zielspalte eingefuegt.
  const move = db.transaction((id, status, index) => {
    const row = stmt.byId.get(id);
    if (!row || row.archived_at) return false;
    stmt.setStatus.run(status, id);
    const others = stmt.column.all(status).filter((r) => r.id !== id);
    const target = Math.min(Math.max(index, 0), others.length);
    const ids = others.map((r) => r.id);
    ids.splice(target, 0, id);
    writePositions(ids);
    return true;
  });

  // R5: Die ganze Spalte wird nach Zieldatum neu nummeriert, absteigend oder aufsteigend.
  const sortColumn = db.transaction((status, direction = 'desc') => {
    const query = direction === 'asc' ? stmt.columnByDateAsc : stmt.columnByDateDesc;
    writePositions(query.all(status).map((row) => row.id));
  });

  // Loescht ein To-Do endgueltig. Die Positionen der Spalte werden neu geschrieben,
  // damit keine Luecken zurueckbleiben.
  const remove = db.transaction((id) => {
    const row = stmt.byId.get(id);
    if (!row) return false;
    stmt.deleteById.run(id);
    if (!row.archived_at) {
      writePositions(stmt.column.all(row.status).map((entry) => entry.id));
    }
    return true;
  });

  const archive = db.transaction((id) => {
    const row = stmt.byId.get(id);
    if (!row || row.archived_at) return 'not_found';
    if (row.status !== 'DONE') return 'conflict';
    stmt.archive.run(id);
    return 'ok';
  });

  // --- Learnings ---------------------------------------------------------

  const lern = {
    byId: db.prepare('SELECT * FROM learnings WHERE id = ?'),
    insert: db.prepare(
      `INSERT INTO learnings (title, insight, context, example, type, status, project)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ),
    update: db.prepare(
      `UPDATE learnings SET title = ?, insight = ?, context = ?, example = ?, type = ?,
       status = ?, project = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ?`
    ),
    remove: db.prepare('DELETE FROM learnings WHERE id = ?'),
    review: db.prepare(
      `UPDATE learnings SET last_reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
    ),
    tagsOf: db.prepare(
      `SELECT t.name FROM tags t JOIN learning_tags lt ON lt.tag_id = t.id
       WHERE lt.learning_id = ? ORDER BY t.name COLLATE NOCASE`
    ),
    todosOf: db.prepare(
      `SELECT t.id, t.title, t.status, t.archived_at FROM todos t
       JOIN todo_learnings tl ON tl.todo_id = t.id
       WHERE tl.learning_id = ? ORDER BY t.id`
    ),
    learningsOfTodo: db.prepare(
      `SELECT l.* FROM learnings l JOIN todo_learnings tl ON tl.learning_id = l.id
       WHERE tl.todo_id = ? ORDER BY l.created_at DESC, l.id DESC`
    ),
    countsByTodo: db.prepare(
      'SELECT todo_id, COUNT(*) AS anzahl FROM todo_learnings GROUP BY todo_id'
    ),
    insertTag: db.prepare('INSERT INTO tags (name) VALUES (?) ON CONFLICT(name) DO NOTHING'),
    tagByName: db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE'),
    allTags: db.prepare('SELECT name FROM tags ORDER BY name COLLATE NOCASE'),
    clearTags: db.prepare('DELETE FROM learning_tags WHERE learning_id = ?'),
    // Tags gehoeren keinem Learning mehr: Sie wuerden sonst dauerhaft in der
    // Filterleiste stehen bleiben, obwohl sie niemand mehr verwendet.
    verwaisteTags: db.prepare(
      'DELETE FROM tags WHERE NOT EXISTS (SELECT 1 FROM learning_tags lt WHERE lt.tag_id = tags.id)'
    ),
    linkTag: db.prepare(
      'INSERT INTO learning_tags (learning_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING'
    ),
    link: db.prepare(
      'INSERT INTO todo_learnings (todo_id, learning_id) VALUES (?, ?) ON CONFLICT DO NOTHING'
    ),
    unlink: db.prepare('DELETE FROM todo_learnings WHERE todo_id = ? AND learning_id = ?'),
    todoExists: db.prepare('SELECT 1 FROM todos WHERE id = ?')
  };

  /** Ergaenzt ein Learning um seine Tags und die verknuepften Aufgaben. */
  function learningMitBezuegen(row) {
    if (!row) return null;
    const tags = lern.tagsOf.all(row.id).map((eintrag) => eintrag.name);
    const todos = lern.todosOf.all(row.id).map((todo) => ({
      id: todo.id,
      title: todo.title,
      status: todo.status,
      archived: Boolean(todo.archived_at)
    }));
    return toLearningDto(row, tags, todos);
  }

  /** Schreibt die Tags eines Learnings neu. Gross- und Kleinschreibung zaehlt nicht. */
  function setzeTags(learningId, tags) {
    lern.clearTags.run(learningId);
    for (const name of tags) {
      lern.insertTag.run(name);
      const treffer = lern.tagByName.get(name);
      if (treffer) lern.linkTag.run(learningId, treffer.id);
    }
    // Ein ersetzter Tag kann damit ohne Verwendung dastehen und faellt weg.
    lern.verwaisteTags.run();
  }

  /**
   * Leitet den Status ab: ohne Erkenntnis ein Entwurf, sonst aktiv (F-02).
   * Ein ausdruecklich uebergebener Status hat Vorrang.
   */
  function statusFuer(input, bisher) {
    if (input.status) return input.status;
    if (bisher === 'OUTDATED') return 'OUTDATED';
    return input.insight && input.insight.trim() !== '' ? 'ACTIVE' : 'DRAFT';
  }

  const createLearning = db.transaction((input, todoId = null) => {
    const info = lern.insert.run(
      input.title,
      input.insight || null,
      input.context || null,
      input.example || null,
      input.type ?? 'TIL',
      statusFuer(input),
      input.project || null
    );
    const id = Number(info.lastInsertRowid);
    setzeTags(id, input.tags ?? []);
    if (todoId !== null) lern.link.run(todoId, id);
    return learningMitBezuegen(lern.byId.get(id));
  });

  const updateLearning = db.transaction((id, input) => {
    const row = lern.byId.get(id);
    if (!row) return null;
    lern.update.run(
      input.title,
      input.insight || null,
      input.context || null,
      input.example || null,
      input.type ?? row.type,
      statusFuer(input, row.status),
      input.project || null,
      id
    );
    setzeTags(id, input.tags ?? []);
    return learningMitBezuegen(lern.byId.get(id));
  });

  /**
   * Sucht Learnings. Die Volltextsuche laeuft ueber LIKE: Das genuegt fuer die
   * erwarteten Datenmengen und kommt ohne zusaetzliche Tabellen und Trigger aus.
   */
  function listLearnings({ q = '', tag = '', type = '', status = '' } = {}) {
    const bedingungen = [];
    const werte = [];
    if (q.trim() !== '') {
      const muster = `%${q.trim()}%`;
      bedingungen.push(`(l.title LIKE ? OR l.insight LIKE ? OR l.context LIKE ? OR l.example LIKE ?
        OR EXISTS (SELECT 1 FROM learning_tags lt JOIN tags t ON t.id = lt.tag_id
                   WHERE lt.learning_id = l.id AND t.name LIKE ?))`);
      werte.push(muster, muster, muster, muster, muster);
    }
    if (tag.trim() !== '') {
      bedingungen.push(`EXISTS (SELECT 1 FROM learning_tags lt JOIN tags t ON t.id = lt.tag_id
                        WHERE lt.learning_id = l.id AND t.name = ? COLLATE NOCASE)`);
      werte.push(tag.trim());
    }
    if (type.trim() !== '') {
      bedingungen.push('l.type = ?');
      werte.push(type.trim());
    }
    if (status.trim() !== '') {
      bedingungen.push('l.status = ?');
      werte.push(status.trim());
    }
    const wo = bedingungen.length > 0 ? `WHERE ${bedingungen.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT l.* FROM learnings l ${wo} ORDER BY l.created_at DESC, l.id DESC`)
      .all(...werte);
    return rows.map(learningMitBezuegen);
  }

  return {
    /** Alle aktiven To-Dos, sortiert nach Position und ID. */
    listActive: () => stmt.active.all().map(toDto),
    /** Anzahl der archivierten Eintraege. */
    archivedCount: () => stmt.archivedCount.get().n,
    getById: (id) => toDto(stmt.byId.get(id)),
    create,
    update,
    move,
    remove,
    sortColumn,
    archive,
    listArchive: () => stmt.archived.all().map(toDto),
    clearArchive: () => stmt.deleteArchived.run().changes,

    // --- Learnings ---
    listLearnings,
    getLearning: (id) => learningMitBezuegen(lern.byId.get(id)),
    createLearning,
    updateLearning,
    deleteLearning: db.transaction((id) => {
      const geloescht = lern.remove.run(id).changes > 0;
      // Das Loeschen raeumt learning_tags per Fremdschluessel ab, die Tags
      // selbst bleiben aber stehen und werden hier mit entfernt.
      if (geloescht) lern.verwaisteTags.run();
      return geloescht;
    }),
    reviewLearning: (id) => lern.review.run(id).changes > 0,
    listTags: () => lern.allTags.all().map((eintrag) => eintrag.name),
    learningsOfTodo: (todoId) =>
      lern.learningsOfTodo.all(todoId).map((row) => learningMitBezuegen(row)),
    learningCounts: () => {
      const zaehler = {};
      for (const zeile of lern.countsByTodo.all()) zaehler[zeile.todo_id] = zeile.anzahl;
      return zaehler;
    },
    todoExists: (todoId) => Boolean(lern.todoExists.get(todoId)),
    linkLearning: (todoId, learningId) => lern.link.run(todoId, learningId).changes >= 0,
    unlinkLearning: (todoId, learningId) => lern.unlink.run(todoId, learningId).changes > 0,

    close: () => db.close()
  };
}
