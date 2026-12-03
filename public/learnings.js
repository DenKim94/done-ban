// learnings.js: Ansicht, Erfassung und Pflege der Learnings.
//
// Learnings sind keine Aufgaben und stehen deshalb nicht auf dem Board,
// sondern in einer eigenen Ansicht (Abschnitt 4 der Anforderungen). Dort
// erscheinen sie als Karten im selben Stil wie das Archiv.

import { renderMarkdown } from './markdown.js';

/** Anzeigenamen der Arten und Status. */
const ART_NAMEN = { TIL: 'TIL', DEBUGGING: 'Debugging', DECISION: 'Entscheidung' };
const STATUS_NAMEN = { DRAFT: 'Entwurf', ACTIVE: 'Aktiv', OUTDATED: 'Veraltet' };

/**
 * Richtet die Learnings-Ansicht ein.
 * @param {object} umgebung Hilfsmittel aus app.js
 */
export function createLearnings({ api, createIcon, showToast, askConfirm, formatTimestamp }) {
  const el = {
    view: document.getElementById('learnings-view'),
    list: document.getElementById('learnings-list'),
    tags: document.getElementById('learning-tags'),
    suche: document.getElementById('learning-search'),
    filterArt: document.getElementById('learning-filter-type'),
    filterStatus: document.getElementById('learning-filter-status'),
    dialog: document.getElementById('learning-dialog'),
    form: document.getElementById('learning-form'),
    dialogTitel: document.getElementById('learning-dialog-title'),
    aufgabenHinweis: document.getElementById('learning-task-hint'),
    titel: document.getElementById('learning-title'),
    erkenntnis: document.getElementById('learning-insight'),
    art: document.getElementById('learning-type'),
    projekt: document.getElementById('learning-project'),
    tagsEingabe: document.getElementById('learning-tags-input'),
    tagListe: document.getElementById('learning-tag-list'),
    kontext: document.getElementById('learning-context'),
    beispiel: document.getElementById('learning-example'),
    fehler: document.getElementById('learning-error'),
    fehlerText: document.getElementById('learning-error-text'),
    abbrechen: document.getElementById('learning-cancel'),
    detail: document.getElementById('learning-detail'),
    detailTitel: document.getElementById('learning-detail-title'),
    detailBody: document.getElementById('learning-detail-body'),
    detailBearbeiten: document.getElementById('learning-detail-edit'),
    detailLoeschen: document.getElementById('learning-detail-delete'),
    detailSchliessen: document.getElementById('learning-detail-close')
  };

  let learnings = [];
  let alleTags = [];
  let bearbeiteId = null;
  let verknuepfteAufgabe = null;
  let aktiverTag = '';
  let offenesDetail = null;

  // --- Daten ---------------------------------------------------------------

  /** Holt die Liste passend zu Suche und Filtern. */
  async function laden() {
    const parameter = new URLSearchParams();
    if (el.suche.value.trim() !== '') parameter.set('q', el.suche.value.trim());
    if (aktiverTag !== '') parameter.set('tag', aktiverTag);
    if (el.filterArt.value !== '') parameter.set('type', el.filterArt.value);
    if (el.filterStatus.value !== '') parameter.set('status', el.filterStatus.value);
    try {
      const daten = await api(`/api/learnings?${parameter.toString()}`);
      learnings = daten.learnings;
      alleTags = daten.tags;
    } catch (fehler) {
      showToast(fehler.message);
      return;
    }
    zeichneListe();
    zeichneTags();
    zeichneTagVorschlaege();
    if (offenesDetail !== null) {
      const aktuell = learnings.find((eintrag) => eintrag.id === offenesDetail);
      if (aktuell) zeigeDetail(aktuell, false);
    }
  }

  // --- Liste ---------------------------------------------------------------

  function zeichneListe() {
    if (learnings.length === 0) {
      const leer = document.createElement('div');
      leer.className = 'empty';
      const text = document.createElement('p');
      text.style.margin = '0';
      text.textContent =
        el.suche.value.trim() !== '' || aktiverTag !== '' || el.filterArt.value !== '' || el.filterStatus.value !== ''
          ? 'Keine Learnings passen zu dieser Suche.'
          : 'Noch keine Learnings erfasst.';
      leer.append(createIcon('check'), text);
      el.list.replaceChildren(leer);
      return;
    }
    el.list.replaceChildren(...learnings.map(baueKarte));
  }

  /**
   * Kuerzt Markdown fuer die Vorschau auf der Karte: Code-Bloecke werden durch
   * einen Hinweis ersetzt, Auszeichnungen entfallen, Zeilen werden verbunden.
   */
  function alsVorschau(text) {
    return String(text ?? '')
      // Zaeune mit drei oder mehr Zeichen, auch ohne Abschluss (Tippfehler).
      .replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' [Code] ')
      .replace(/`+([^`]*)`+/g, '$1')
      .replace(/\*\*([\s\S]*?)\*\*/g, '$1')
      .replace(/\*([^*\n]+)\*/g, '$1')
      .replace(/\[([^[\]]*)\]\(([^()\s]*)\)/g, '$1')
      .replace(/^[ \t]{0,8}[-*+][ \t]+/gm, '')
      .replace(/^ {0,3}#{1,6}[ \t]+/gm, '')
      .replace(/^ {0,3}>[ \t]?/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Eine anklickbare Karte je Learning. */
  function baueKarte(learning) {
    const karte = document.createElement('button');
    karte.type = 'button';
    karte.className = 'card card--archive card--learning';
    karte.dataset.id = String(learning.id);
    karte.dataset.status = learning.status;
    karte.setAttribute('aria-label', `${learning.title} – Details anzeigen`);

    const kopf = document.createElement('div');
    kopf.className = 'learning__head';
    const titel = document.createElement('p');
    titel.className = 'card__desc';
    titel.textContent = learning.title;
    const status = document.createElement('span');
    status.className = 'badge badge--status';
    status.textContent = STATUS_NAMEN[learning.status] ?? learning.status;
    kopf.append(titel, status);
    karte.append(kopf);

    if (learning.insight) {
      const auszug = document.createElement('p');
      auszug.className = 'learning__excerpt';
      auszug.textContent = alsVorschau(learning.insight);
      karte.append(auszug);
    }

    if (learning.tags.length > 0) {
      const liste = document.createElement('div');
      liste.className = 'learning__tags';
      for (const name of learning.tags) {
        const chip = document.createElement('span');
        chip.className = 'card__tag';
        chip.textContent = `#${name}`;
        liste.append(chip);
      }
      karte.append(liste);
    }

    const fuss = document.createElement('div');
    fuss.className = 'card__footer';
    const art = document.createElement('span');
    art.className = 'card__date';
    art.append(createIcon('book'), document.createTextNode(ART_NAMEN[learning.type] ?? learning.type));
    const datum = document.createElement('span');
    datum.className = 'card__date';
    datum.append(
      createIcon('calendar'),
      document.createTextNode(`Erfasst: ${formatTimestamp(learning.createdAt)}`)
    );
    fuss.append(art, datum);
    if (learning.todos.length > 0) {
      const aufgaben = document.createElement('span');
      aufgaben.className = 'card__date';
      aufgaben.append(
        createIcon('link'),
        document.createTextNode(`${learning.todos.length} Aufgabe${learning.todos.length === 1 ? '' : 'n'}`)
      );
      fuss.append(aufgaben);
    }
    karte.append(fuss);

    karte.addEventListener('click', () => zeigeDetail(learning));
    return karte;
  }

  /** Leiste mit allen vergebenen Tags. */
  function zeichneTags() {
    if (alleTags.length === 0) {
      el.tags.replaceChildren();
      el.tags.hidden = true;
      return;
    }
    el.tags.hidden = false;
    const chips = [];
    const alle = document.createElement('button');
    alle.className = 'tagchip';
    alle.type = 'button';
    alle.setAttribute('aria-pressed', String(aktiverTag === ''));
    alle.textContent = 'Alle';
    alle.addEventListener('click', () => {
      aktiverTag = '';
      void laden();
    });
    chips.push(alle);
    for (const name of alleTags) {
      const chip = document.createElement('button');
      chip.className = 'tagchip';
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(aktiverTag === name));
      chip.textContent = `#${name}`;
      chip.addEventListener('click', () => {
        aktiverTag = aktiverTag === name ? '' : name;
        void laden();
      });
      chips.push(chip);
    }
    el.tags.replaceChildren(...chips);
  }

  function zeichneTagVorschlaege() {
    el.tagListe.replaceChildren(
      ...alleTags.map((name) => {
        const option = document.createElement('option');
        option.value = name;
        return option;
      })
    );
  }

  // --- Detailansicht -------------------------------------------------------

  function zeigeDetail(learning, oeffnen = true) {
    offenesDetail = learning.id;
    el.detailTitel.textContent = learning.title;

    const koerper = document.createDocumentFragment();

    const kopf = document.createElement('p');
    kopf.className = 'learning__meta';
    kopf.textContent = `${ART_NAMEN[learning.type] ?? learning.type} · ${STATUS_NAMEN[learning.status] ?? learning.status}`;
    if (learning.project) kopf.textContent += ` · ${learning.project}`;
    koerper.append(kopf);

    if (learning.tags.length > 0) {
      const tags = document.createElement('div');
      tags.className = 'learning__tags';
      for (const name of learning.tags) {
        const chip = document.createElement('span');
        chip.className = 'card__tag';
        chip.textContent = `#${name}`;
        tags.append(chip);
      }
      koerper.append(tags);
    }

    for (const [ueberschrift, inhalt] of [
      ['Erkenntnis', learning.insight],
      ['Kontext', learning.context],
      ['Beispiel', learning.example]
    ]) {
      if (!inhalt) continue;
      const titel = document.createElement('h3');
      titel.className = 'learning__section';
      titel.textContent = ueberschrift;
      const bereich = document.createElement('div');
      bereich.className = 'md';
      bereich.append(renderMarkdown(inhalt));
      koerper.append(titel, bereich);
    }

    if (learning.todos.length > 0) {
      const titel = document.createElement('h3');
      titel.className = 'learning__section';
      titel.textContent = 'Verknüpfte Aufgaben';
      const liste = document.createElement('ul');
      liste.className = 'todo-learnings';
      for (const todo of learning.todos) {
        const eintrag = document.createElement('li');
        eintrag.textContent = `${todo.title} (${todo.archived ? 'archiviert' : todo.status})`;
        liste.append(eintrag);
      }
      koerper.append(titel, liste);
    }

    const zeiten = document.createElement('dl');
    zeiten.className = 'detail__meta';
    const angaben = [
      ['Erfasst', formatTimestamp(learning.createdAt)],
      ['Geändert', formatTimestamp(learning.updatedAt)]
    ];
    if (learning.lastReviewedAt) angaben.push(['Geprüft', formatTimestamp(learning.lastReviewedAt)]);
    for (const [bezeichnung, wert] of angaben) {
      const dt = document.createElement('dt');
      dt.textContent = bezeichnung;
      const dd = document.createElement('dd');
      dd.textContent = wert;
      zeiten.append(dt, dd);
    }
    koerper.append(zeiten);

    el.detailBody.replaceChildren(koerper);
    if (oeffnen && !el.detail.open) el.detail.showModal();
  }

  // --- Erfassen und Bearbeiten --------------------------------------------

  function oeffneDialog(learning = null, aufgabe = null) {
    bearbeiteId = learning ? learning.id : null;
    verknuepfteAufgabe = aufgabe;
    el.dialogTitel.textContent = learning ? 'Learning bearbeiten' : 'Neues Learning';
    el.titel.value = learning ? learning.title : '';
    el.erkenntnis.value = learning ? learning.insight : '';
    el.art.value = learning ? learning.type : 'TIL';
    el.projekt.value = learning && learning.project ? learning.project : '';
    el.tagsEingabe.value = learning ? learning.tags.join(', ') : '';
    el.kontext.value = learning ? learning.context : '';
    el.beispiel.value = learning ? learning.example : '';

    el.aufgabenHinweis.hidden = aufgabe === null;
    if (aufgabe) el.aufgabenHinweis.textContent = `Wird mit der Aufgabe „${aufgabe.title}" verknüpft.`;

    versteckeFehler();
    void aktualisiereTagVorschlaege();
    el.dialog.showModal();
    el.titel.focus();
  }

  /** Holt die Tagliste auch dann, wenn die Ansicht noch nie geladen wurde. */
  async function aktualisiereTagVorschlaege() {
    if (alleTags.length > 0) return;
    try {
      const daten = await api('/api/tags');
      alleTags = daten.tags;
      zeichneTagVorschlaege();
    } catch {
      // Vorschlaege sind entbehrlich, der Dialog funktioniert auch ohne.
    }
  }

  function zeigeFehler(meldung) {
    el.fehlerText.textContent = meldung;
    el.fehler.hidden = false;
  }

  function versteckeFehler() {
    el.fehlerText.textContent = '';
    el.fehler.hidden = true;
  }

  async function speichern(ereignis) {
    if (ereignis) ereignis.preventDefault();
    const daten = {
      title: el.titel.value,
      insight: el.erkenntnis.value,
      context: el.kontext.value,
      example: el.beispiel.value,
      type: el.art.value,
      project: el.projekt.value,
      tags: el.tagsEingabe.value
        .split(',')
        .map((eintrag) => eintrag.trim())
        .filter((eintrag) => eintrag !== '')
    };
    if (bearbeiteId === null && verknuepfteAufgabe) daten.todoId = verknuepfteAufgabe.id;

    try {
      if (bearbeiteId === null) await api('/api/learnings', 'POST', daten);
      else await api(`/api/learnings/${bearbeiteId}`, 'PATCH', daten);
    } catch (fehler) {
      zeigeFehler(fehler.message);
      return;
    }
    el.dialog.close();
    await laden();
  }

  async function loeschen(learning) {
    const bestaetigt = await askConfirm({
      heading: 'Learning löschen',
      question: 'Soll dieses Learning endgültig gelöscht werden?',
      subject: learning.title,
      confirmLabel: 'Löschen'
    });
    if (!bestaetigt) return;
    try {
      await api(`/api/learnings/${learning.id}`, 'DELETE');
    } catch (fehler) {
      showToast(fehler.message);
      return;
    }
    offenesDetail = null;
    if (el.detail.open) el.detail.close();
    await laden();
  }

  // --- Ereignisse ----------------------------------------------------------

  el.form.addEventListener('submit', speichern);
  el.abbrechen.addEventListener('click', () => el.dialog.close());
  // F-01: Strg/Cmd + Enter speichert aus jedem Feld heraus.
  el.form.addEventListener('keydown', (ereignis) => {
    if ((ereignis.metaKey || ereignis.ctrlKey) && ereignis.key === 'Enter') {
      ereignis.preventDefault();
      void speichern();
    }
  });

  el.detailSchliessen.addEventListener('click', () => el.detail.close());
  el.detail.addEventListener('close', () => {
    offenesDetail = null;
  });
  el.detailBearbeiten.addEventListener('click', () => {
    const learning = learnings.find((eintrag) => eintrag.id === offenesDetail);
    if (!learning) return;
    el.detail.close();
    oeffneDialog(learning);
  });
  el.detailLoeschen.addEventListener('click', () => {
    const learning = learnings.find((eintrag) => eintrag.id === offenesDetail);
    if (learning) void loeschen(learning);
  });

  let suchTimer = null;
  el.suche.addEventListener('input', () => {
    clearTimeout(suchTimer);
    suchTimer = setTimeout(() => void laden(), 150);
  });
  el.filterArt.addEventListener('change', () => void laden());
  el.filterStatus.addEventListener('change', () => void laden());

  return {
    laden,
    oeffneDialog,
    /** Liefert die verknuepften Learnings einer Aufgabe. */
    async fuerAufgabe(todoId) {
      try {
        const daten = await api(`/api/todos/${todoId}/learnings`);
        return daten.learnings;
      } catch {
        return [];
      }
    }
  };
}
