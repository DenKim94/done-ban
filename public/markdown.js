// markdown.js: Kleiner Markdown-Darsteller fuer Learnings.
//
// Bewusst ohne Abhaengigkeit und ohne HTML-Parser: Der Text wird in Bloecke
// zerlegt und ueber DOM-Methoden aufgebaut, Inhalte landen ausschliesslich in
// textContent. Roh-HTML in der Eingabe kann damit nicht ausgefuehrt werden,
// ein nachtraegliches Bereinigen eruebrigt sich (N-03, N-04, N-08).
//
// Unterstuetzt: Code-Bloecke mit ``` oder ~~~, Ueberschriften, Aufzaehlungen,
// Zitate, Absaetze sowie **fett**, *kursiv*, `Code` und [Text](URL).
//
// Robustheit: Die Eingabe kommt von Hand und ist regelmaessig unvollstaendig
// oder vertippt (vier Backticks statt drei, offener Zaun, unpaarige Sternchen).
// Darum gilt hier:
//   1. Jede Zeile wird von genau einem Block beansprucht. Die Erkennung der
//      Bloecke liegt in den Hilfsfunktionen unten und wird sowohl beim
//      Verarbeiten als auch beim Abgrenzen des Absatzes benutzt. Frueher waren
//      beide Stellen getrennt formuliert: ein Zaun aus vier Backticks passte in
//      kein Muster, beendete aber den Absatz -- die Schleife kam nicht weiter
//      und der Browser-Tab blieb stehen.
//   2. Der Absatz-Zweig schiebt notfalls die aktuelle Zeile als Text heraus,
//      damit der Index in jedem Durchlauf waechst.
//   3. Was sich nicht deuten laesst, wird als Text dargestellt und nie
//      verschluckt.

/** Nur http und https sind als Linkziel erlaubt. */
function sichereUrl(wert) {
  try {
    const url = new URL(wert);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Schachtelungsgrenze fuer Auszeichnungen in Auszeichnungen. */
const MAX_TIEFE = 6;

/**
 * Baut die Auszeichnungen innerhalb einer Zeile in ein Zielelement.
 * Reihenfolge: Code zuerst, damit Sternchen in Code nicht ausgewertet werden.
 * Unpaarige Zeichen bleiben als Text stehen.
 */
function fuegeInlineEin(ziel, text, tiefe = 0) {
  const quelle = String(text ?? '');
  if (quelle === '') return;
  if (tiefe >= MAX_TIEFE) {
    ziel.append(document.createTextNode(quelle));
    return;
  }

  // Eigene Instanz je Aufruf, damit lastIndex nicht zwischen Aufrufen wirkt.
  const muster =
    /(?<zaun>`+)(?<code>[\s\S]*?)\k<zaun>|\*\*(?<fett>[\s\S]+?)\*\*|\*(?<kursiv>[^*\n]+)\*|\[(?<linkText>[^[\]]*)\]\((?<linkZiel>[^()\s]*)\)/g;
  let zuletzt = 0;
  let treffer = muster.exec(quelle);

  while (treffer) {
    if (treffer[0] === '') {
      // Kann mit den Mustern oben nicht vorkommen, verhindert aber in jedem
      // Fall eine Endlosschleife.
      muster.lastIndex += 1;
      treffer = muster.exec(quelle);
      continue;
    }

    if (treffer.index > zuletzt) {
      ziel.append(document.createTextNode(quelle.slice(zuletzt, treffer.index)));
    }

    const { code, fett, kursiv, linkText, linkZiel } = treffer.groups;
    if (code !== undefined) {
      const el = document.createElement('code');
      el.textContent = code;
      ziel.append(el);
    } else if (fett !== undefined) {
      const el = document.createElement('strong');
      fuegeInlineEin(el, fett, tiefe + 1);
      ziel.append(el);
    } else if (kursiv !== undefined) {
      const el = document.createElement('em');
      fuegeInlineEin(el, kursiv, tiefe + 1);
      ziel.append(el);
    } else {
      const url = sichereUrl(linkZiel);
      if (url) {
        const el = document.createElement('a');
        el.href = url;
        el.target = '_blank';
        el.rel = 'noopener';
        // Ein Link ohne Text zeigt wenigstens sein Ziel.
        if (linkText.trim() === '') el.textContent = url;
        else fuegeInlineEin(el, linkText, tiefe + 1);
        ziel.append(el);
      } else {
        // Leeres oder unsicheres Ziel: der Link wird als reiner Text dargestellt.
        ziel.append(document.createTextNode(treffer[0]));
      }
    }

    zuletzt = treffer.index + treffer[0].length;
    treffer = muster.exec(quelle);
  }

  if (zuletzt < quelle.length) ziel.append(document.createTextNode(quelle.slice(zuletzt)));
}

/** Erzeugt einen Code-Block, optional mit Sprachangabe als Beschriftung. */
function codeBlock(sprache, inhalt) {
  const pre = document.createElement('pre');
  pre.className = 'md__code';
  if (sprache) pre.dataset.sprache = sprache;
  const code = document.createElement('code');
  code.textContent = inhalt;
  pre.append(code);
  return pre;
}

// --- Blockerkennung: diese Funktionen sind die einzige Wahrheit darueber,
// --- welche Zeile zu welchem Block gehoert.

const UEBERSCHRIFT = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const PUNKT = /^[ \t]{0,8}[-*+][ \t]+(.*)$/;
const NUMMER = /^[ \t]{0,8}\d{1,9}[.)][ \t]+(.*)$/;
const ZITAT = /^ {0,3}>[ \t]?(.*)$/;

/**
 * Erkennt den Beginn eines Code-Zauns: mindestens drei Backticks oder Tilden.
 * Vier oder mehr Zeichen sind erlaubt (haeufiger Tippfehler), eine Infozeile
 * mit weiteren Backticks gilt wie in CommonMark nicht als Zaun.
 * @returns {{zeichen: string, laenge: number, sprache: string} | null}
 */
function zaunStart(zeile) {
  const treffer = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/.exec(zeile);
  if (!treffer) return null;
  const marke = treffer[1];
  const info = treffer[2].trim();
  if (marke[0] === '`' && info.includes('`')) return null;
  const sprache = /^[\w+#.-]{1,20}/.exec(info);
  return { zeichen: marke[0], laenge: marke.length, sprache: sprache ? sprache[0] : '' };
}

/**
 * Erkennt das Ende eines Zauns. Bewusst nachsichtig: es genuegen drei Zeichen
 * derselben Art, damit ein Block mit vier eroeffneten Backticks auch von drei
 * geschlossen wird.
 */
function zaunEnde(zeile, zaun) {
  const treffer = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(zeile);
  return Boolean(treffer) && treffer[1][0] === zaun.zeichen;
}

/** Wahr, wenn die Zeile einen neuen Block beginnt und somit den Absatz beendet. */
function beginntBlock(zeile) {
  return (
    zaunStart(zeile) !== null ||
    UEBERSCHRIFT.test(zeile) ||
    PUNKT.test(zeile) ||
    NUMMER.test(zeile) ||
    ZITAT.test(zeile)
  );
}

/**
 * Wandelt Markdown in DOM-Knoten um. Fehlerhafte Eingaben fuehren zu einer
 * schlichteren Darstellung, nie zu einem Abbruch.
 * @param {string} text
 * @returns {DocumentFragment}
 */
export function renderMarkdown(text) {
  const fragment = document.createDocumentFragment();
  const zeilen = String(text ?? '').split('\n');
  let i = 0;

  while (i < zeilen.length) {
    const zeile = zeilen[i];

    // Code-Block
    const zaun = zaunStart(zeile);
    if (zaun) {
      const inhalt = [];
      i += 1;
      while (i < zeilen.length && !zaunEnde(zeilen[i], zaun)) {
        inhalt.push(zeilen[i]);
        i += 1;
      }
      // Fehlt der schliessende Zaun, endet der Block am Textende.
      i += 1;
      fragment.append(codeBlock(zaun.sprache, inhalt.join('\n')));
      continue;
    }

    // Leerzeile
    if (zeile.trim() === '') {
      i += 1;
      continue;
    }

    // Ueberschrift
    const ueberschrift = UEBERSCHRIFT.exec(zeile);
    if (ueberschrift) {
      const el = document.createElement(`h${Math.min(ueberschrift[1].length + 2, 6)}`);
      el.className = 'md__heading';
      fuegeInlineEin(el, ueberschrift[2]);
      fragment.append(el);
      i += 1;
      continue;
    }

    // Aufzaehlung
    if (PUNKT.test(zeile)) {
      const liste = document.createElement('ul');
      liste.className = 'md__list';
      let eintragTreffer = PUNKT.exec(zeilen[i]);
      while (eintragTreffer) {
        const eintrag = document.createElement('li');
        fuegeInlineEin(eintrag, eintragTreffer[1]);
        liste.append(eintrag);
        i += 1;
        eintragTreffer = i < zeilen.length ? PUNKT.exec(zeilen[i]) : null;
      }
      fragment.append(liste);
      continue;
    }

    // Nummerierte Liste
    if (NUMMER.test(zeile)) {
      const liste = document.createElement('ol');
      liste.className = 'md__list';
      let eintragTreffer = NUMMER.exec(zeilen[i]);
      while (eintragTreffer) {
        const eintrag = document.createElement('li');
        fuegeInlineEin(eintrag, eintragTreffer[1]);
        liste.append(eintrag);
        i += 1;
        eintragTreffer = i < zeilen.length ? NUMMER.exec(zeilen[i]) : null;
      }
      fragment.append(liste);
      continue;
    }

    // Zitat
    if (ZITAT.test(zeile)) {
      const zitat = document.createElement('blockquote');
      zitat.className = 'md__quote';
      const teile = [];
      let zeilenTreffer = ZITAT.exec(zeilen[i]);
      while (zeilenTreffer) {
        teile.push(zeilenTreffer[1]);
        i += 1;
        zeilenTreffer = i < zeilen.length ? ZITAT.exec(zeilen[i]) : null;
      }
      fuegeInlineEin(zitat, teile.join(' ').trim());
      fragment.append(zitat);
      continue;
    }

    // Absatz: laeuft bis zur naechsten Leerzeile oder einem Blockanfang
    const absatz = document.createElement('p');
    absatz.className = 'md__paragraph';
    const teile = [];
    while (i < zeilen.length && zeilen[i].trim() !== '' && !beginntBlock(zeilen[i])) {
      teile.push(zeilen[i]);
      i += 1;
    }
    if (teile.length === 0) {
      // Darf nicht vorkommen, da beginntBlock und die Zweige oben dieselben
      // Muster benutzen. Sicherheitsnetz gegen eine Endlosschleife: die Zeile
      // wird als Text ausgegeben und der Index wandert weiter.
      teile.push(zeile);
      i += 1;
    }
    fuegeInlineEin(absatz, teile.join('\n'));
    fragment.append(absatz);
  }

  return fragment;
}
