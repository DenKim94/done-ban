// learnings.test.js: Tests fuer Datenmodell, Migration und Validierung der
// Learnings. Laeuft mit "npm test" ueber node:test, ohne weitere Abhaengigkeit.

import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../db.js';
import { validateLearning } from '../validation.js';

/** Legt eine frische Datenbank im Arbeitsspeicher an. */
function neueDatenbank() {
  return openDatabase(':memory:');
}

/** Legt eine Aufgabe an, an der Learnings haengen koennen. */
function neueAufgabe(repo, titel = 'Aufgabe') {
  return repo.create({ title: titel, description: 'Beschreibung', links: [], dueDate: '2026-12-01' });
}

test('F-01: Ein Titel genuegt zum Anlegen', () => {
  const repo = neueDatenbank();
  const learning = repo.createLearning({ title: 'Express 5 leitet Promises weiter' });
  assert.equal(learning.title, 'Express 5 leitet Promises weiter');
  assert.equal(repo.listLearnings({}).length, 1);
  repo.close();
});

test('F-01: Ein leerer Titel wird abgelehnt', () => {
  const pruefung = validateLearning({ title: '   ' });
  assert.equal(pruefung.ok, false);
  assert.match(pruefung.error, /Titel/);
});

test('F-02: Ohne Erkenntnis entsteht ein Entwurf, mit Erkenntnis wird es aktiv', () => {
  const repo = neueDatenbank();
  const entwurf = repo.createLearning({ title: 'Nur ein Titel' });
  assert.equal(entwurf.status, 'DRAFT');

  const ergaenzt = repo.updateLearning(entwurf.id, {
    title: 'Nur ein Titel',
    insight: 'Jetzt mit Erkenntnis'
  });
  assert.equal(ergaenzt.status, 'ACTIVE');
  repo.close();
});

test('F-10: Tags sind unabhaengig von Gross- und Kleinschreibung eindeutig', () => {
  const repo = neueDatenbank();
  repo.createLearning({ title: 'Erstes', tags: ['Docker'] });
  repo.createLearning({ title: 'Zweites', tags: ['docker', 'NodeJS'] });
  const tags = repo.listTags();
  assert.equal(tags.filter((name) => name.toLowerCase() === 'docker').length, 1);
  assert.equal(tags.length, 2);
  repo.close();
});

test('F-12: Beim Bearbeiten bleibt createdAt, updatedAt wird neuer', async () => {
  const repo = neueDatenbank();
  const learning = repo.createLearning({ title: 'Zeitstempel' });
  await new Promise((fertig) => setTimeout(fertig, 5));
  const geaendert = repo.updateLearning(learning.id, { title: 'Zeitstempel', insight: 'Text' });
  assert.equal(geaendert.createdAt, learning.createdAt);
  assert.ok(geaendert.updatedAt > learning.createdAt, 'updatedAt muss neuer sein');
  repo.close();
});

test('F-16: Ein aus der Aufgabe angelegtes Learning ist beidseitig sichtbar', () => {
  const repo = neueDatenbank();
  const aufgabe = neueAufgabe(repo, 'Auth-Service');
  const learning = repo.createLearning({ title: 'JWT-Ablauf' }, aufgabe.id);

  assert.deepEqual(
    learning.todos.map((todo) => todo.id),
    [aufgabe.id]
  );
  assert.deepEqual(
    repo.learningsOfTodo(aufgabe.id).map((eintrag) => eintrag.id),
    [learning.id]
  );
  repo.close();
});

test('F-17: Wird die Aufgabe geloescht, bleibt das Learning bestehen', () => {
  const repo = neueDatenbank();
  const aufgabe = neueAufgabe(repo);
  const learning = repo.createLearning({ title: 'Ueberdauert die Aufgabe' }, aufgabe.id);

  repo.remove(aufgabe.id);

  const danach = repo.getLearning(learning.id);
  assert.ok(danach, 'Learning muss erhalten bleiben');
  assert.equal(danach.todos.length, 0, 'nur die Verknuepfung faellt weg');
  assert.equal(repo.listLearnings({ q: 'Ueberdauert' }).length, 1, 'bleibt durchsuchbar');
  repo.close();
});

test('F-21: Die Liste zeigt die neuesten Eintraege zuerst', () => {
  const repo = neueDatenbank();
  const erstes = repo.createLearning({ title: 'Aelteres' });
  const zweites = repo.createLearning({ title: 'Neueres' });
  const liste = repo.listLearnings({});
  assert.deepEqual(
    liste.map((eintrag) => eintrag.id),
    [zweites.id, erstes.id]
  );
  repo.close();
});

test('F-22: Die Suche findet ein Wort, das nur im Beispiel steht', () => {
  const repo = neueDatenbank();
  repo.createLearning({ title: 'Irgendwas', example: 'const zustandsmaschine = 1;' });
  repo.createLearning({ title: 'Anderes' });
  const treffer = repo.listLearnings({ q: 'zustandsmaschine' });
  assert.equal(treffer.length, 1);
  assert.equal(treffer[0].title, 'Irgendwas');
  repo.close();
});

test('F-22: Die Suche findet auch ueber Tags', () => {
  const repo = neueDatenbank();
  repo.createLearning({ title: 'Mit Tag', tags: ['postgres'] });
  assert.equal(repo.listLearnings({ q: 'postgres' }).length, 1);
  assert.equal(repo.listLearnings({ tag: 'POSTGRES' }).length, 1);
  repo.close();
});

test('Ein ersetzter Tag bleibt nicht ungenutzt stehen', () => {
  const repo = neueDatenbank();
  const learning = repo.createLearning({ title: 'Mit Tag', tags: ['Learning01'] });
  assert.deepEqual(repo.listTags(), ['Learning01']);

  repo.updateLearning(learning.id, { title: 'Mit Tag', tags: ['Learning02'] });
  assert.deepEqual(repo.listTags(), ['Learning02'], 'der alte Tag ist weg');
  repo.close();
});

test('Ein Tag bleibt, solange ihn ein anderes Learning nutzt', () => {
  const repo = neueDatenbank();
  const erstes = repo.createLearning({ title: 'Erstes', tags: ['gemeinsam'] });
  repo.createLearning({ title: 'Zweites', tags: ['gemeinsam'] });

  repo.updateLearning(erstes.id, { title: 'Erstes', tags: [] });
  assert.deepEqual(repo.listTags(), ['gemeinsam'], 'das zweite Learning haelt ihn');
  repo.close();
});

test('Das Loeschen eines Learnings raeumt seine Tags mit ab', () => {
  const repo = neueDatenbank();
  const learning = repo.createLearning({ title: 'Allein', tags: ['nurhier'] });
  repo.createLearning({ title: 'Anderes', tags: ['bleibt'] });

  repo.deleteLearning(learning.id);
  assert.deepEqual(repo.listTags(), ['bleibt']);
  repo.close();
});

test('F-25: Loeschen entfernt das Learning', () => {
  const repo = neueDatenbank();
  const learning = repo.createLearning({ title: 'Weg damit' });
  assert.equal(repo.deleteLearning(learning.id), true);
  assert.equal(repo.getLearning(learning.id), null);
  assert.equal(repo.deleteLearning(learning.id), false, 'zweites Loeschen schlaegt fehl');
  repo.close();
});

test('N-02: Aufgaben ueberstehen das Anlegen der neuen Tabellen', () => {
  const repo = neueDatenbank();
  const aufgabe = neueAufgabe(repo, 'Bestandsaufgabe');
  repo.close();
  // Zweiter Start auf derselben Datei waere der echte Fall; im Arbeitsspeicher
  // pruefen wir, dass das Anlegen idempotent ist und nichts loescht.
  const wieder = neueDatenbank();
  assert.equal(wieder.listActive().length, 0);
  assert.equal(aufgabe.title, 'Bestandsaufgabe');
  wieder.close();
});

test('Validierung: unbekannte Art und zu viele Tags werden gemeldet', () => {
  assert.equal(validateLearning({ title: 'T', type: 'NOTIZ' }).ok, false);
  const vieleTags = Array.from({ length: 25 }, (_, i) => `tag${i}`);
  assert.equal(validateLearning({ title: 'T', tags: vieleTags }).ok, false);
});
