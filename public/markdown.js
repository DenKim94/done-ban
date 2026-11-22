// markdown.js: Kleiner Markdown-Darsteller fuer Learnings.
//
// Bewusst ohne Abhaengigkeit und ohne HTML-Parser: Der Text wird in Bloecke
// zerlegt und ueber DOM-Methoden aufgebaut, Inhalte landen ausschliesslich in
// textContent. Roh-HTML in der Eingabe kann damit nicht ausgefuehrt werden,
// ein nachtraegliches Bereinigen eruebrigt sich (N-03, N-04, N-08).
//
// Unterstuetzt: Code-Bloecke mit ```, Ueberschriften, Aufzaehlungen,
// Zitate, Absaetze sowie **fett**, *kursiv*, `Code` und [Text](URL).

/** Nur http und https sind als Linkziel erlaubt. */
function sichereUrl(wert) {
  try {
    const url = new URL(wert);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Baut die Auszeichnungen innerhalb einer Zeile in ein Zielelement. */
function fuegeInlineEin(ziel, text) {
  // Reihenfolge: Code zuerst, damit Sternchen in Code nicht ausgewertet werden.
  const muster = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/;
  let rest = text;
  let treffer = muster.exec(rest);
  while (treffer) {
    if (treffer.index > 0) ziel.append(document.createTextNode(rest.slice(0, treffer.index)));
    const [ganz, code, fett, kursiv, linkText, linkZiel] = treffer;
    if (code !== undefined) {
      const el = document.createElement('code');
      el.textContent = code;
      ziel.append(el);
    } else if (fett !== undefined) {
      const el = document.createElement('strong');
      el.textContent = fett;
      ziel.append(el);
    } else if (kursiv !== undefined) {
      const el = document.createElement('em');
      el.textContent = kursiv;
      ziel.append(el);
    } else {
      const url = sichereUrl(linkZiel);
      if (url) {
        const el = document.createElement('a');
        el.href = url;
        el.target = '_blank';
        el.rel = 'noopener';
        el.textContent = linkText;
        ziel.append(el);
      } else {
        // Unsicheres Ziel: der Link wird als reiner Text dargestellt.
        ziel.append(document.createTextNode(ganz));
      }
    }
    rest = rest.slice(treffer.index + ganz.length);
    treffer = muster.exec(rest);
  }
  if (rest !== '') ziel.append(document.createTextNode(rest));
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

/**
 * Wandelt Markdown in DOM-Knoten um.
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
    const zaun = /^```(\w*)\s*$/.exec(zeile);
    if (zaun) {
      const inhalt = [];
      i += 1;
      while (i < zeilen.length && !/^```\s*$/.test(zeilen[i])) {
        inhalt.push(zeilen[i]);
        i += 1;
      }
      i += 1; // schliessenden Zaun ueberspringen
      fragment.append(codeBlock(zaun[1], inhalt.join('\n')));
      continue;
    }

    // Leerzeile
    if (zeile.trim() === '') {
      i += 1;
      continue;
    }

    // Ueberschrift
    const ueberschrift = /^(#{1,4})\s+(.*)$/.exec(zeile);
    if (ueberschrift) {
      const el = document.createElement(`h${Math.min(ueberschrift[1].length + 2, 6)}`);
      el.className = 'md__heading';
      fuegeInlineEin(el, ueberschrift[2]);
      fragment.append(el);
      i += 1;
      continue;
    }

    // Aufzaehlung
    if (/^\s*[-*+]\s+/.test(zeile)) {
      const liste = document.createElement('ul');
      liste.className = 'md__list';
      while (i < zeilen.length && /^\s*[-*+]\s+/.test(zeilen[i])) {
        const eintrag = document.createElement('li');
        fuegeInlineEin(eintrag, zeilen[i].replace(/^\s*[-*+]\s+/, ''));
        liste.append(eintrag);
        i += 1;
      }
      fragment.append(liste);
      continue;
    }

    // Nummerierte Liste
    if (/^\s*\d+\.\s+/.test(zeile)) {
      const liste = document.createElement('ol');
      liste.className = 'md__list';
      while (i < zeilen.length && /^\s*\d+\.\s+/.test(zeilen[i])) {
        const eintrag = document.createElement('li');
        fuegeInlineEin(eintrag, zeilen[i].replace(/^\s*\d+\.\s+/, ''));
        liste.append(eintrag);
        i += 1;
      }
      fragment.append(liste);
      continue;
    }

    // Zitat
    if (/^>\s?/.test(zeile)) {
      const zitat = document.createElement('blockquote');
      zitat.className = 'md__quote';
      const teile = [];
      while (i < zeilen.length && /^>\s?/.test(zeilen[i])) {
        teile.push(zeilen[i].replace(/^>\s?/, ''));
        i += 1;
      }
      fuegeInlineEin(zitat, teile.join(' '));
      fragment.append(zitat);
      continue;
    }

    // Absatz: laeuft bis zur naechsten Leerzeile oder einem Blockanfang
    const absatz = document.createElement('p');
    absatz.className = 'md__paragraph';
    const teile = [];
    while (
      i < zeilen.length &&
      zeilen[i].trim() !== '' &&
      !/^```/.test(zeilen[i]) &&
      !/^#{1,4}\s/.test(zeilen[i]) &&
      !/^\s*[-*+]\s+/.test(zeilen[i]) &&
      !/^\s*\d+\.\s+/.test(zeilen[i]) &&
      !/^>\s?/.test(zeilen[i])
    ) {
      teile.push(zeilen[i]);
      i += 1;
    }
    fuegeInlineEin(absatz, teile.join('\n'));
    fragment.append(absatz);
  }

  return fragment;
}
