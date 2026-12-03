// Tests fuer den Markdown-Darsteller, vor allem gegen Fehleingaben.
//
// markdown.js laeuft im Browser und braucht ein document. Hier genuegt ein
// kleiner Ersatz mit append und textContent; mehr benutzt der Darsteller nicht.

import test from 'node:test';
import assert from 'node:assert/strict';

class TestKnoten {
  constructor(name) {
    this.name = name;
    this.kinder = [];
    this.dataset = {};
    this.className = '';
    this.eigenerText = '';
  }

  append(...knoten) {
    for (const knoten_ of knoten) this.kinder.push(knoten_);
  }

  set textContent(wert) {
    this.eigenerText = String(wert);
    this.kinder = [];
  }

  get textContent() {
    if (this.kinder.length === 0) return this.eigenerText;
    return this.kinder.map((kind) => kind.textContent).join('');
  }
}

globalThis.document = {
  createElement: (name) => new TestKnoten(name),
  createTextNode: (wert) => {
    const knoten = new TestKnoten('#text');
    knoten.textContent = wert;
    return knoten;
  },
  createDocumentFragment: () => new TestKnoten('#fragment')
};

const { renderMarkdown } = await import('../public/markdown.js');

/** Kurzschreibweise fuer die Struktur: 'p:Text' bzw. 'pre[js]:Code'. */
function struktur(text) {
  const fragment = renderMarkdown(text);
  return fragment.kinder.map((kind) => {
    const sprache = kind.dataset.sprache ? `[${kind.dataset.sprache}]` : '';
    return `${kind.name}${sprache}:${kind.textContent}`;
  });
}

/** Die Namen der Elemente innerhalb eines Blocks, z.B. ['strong', 'em']. */
function inlineNamen(text, index = 0) {
  const fragment = renderMarkdown(text);
  return fragment.kinder[index].kinder.filter((kind) => kind.name !== '#text').map((kind) => kind.name);
}

test('Ein korrekter Code-Block behaelt Sprache und Inhalt', () => {
  assert.deepEqual(struktur('```js\nconst a = 1;\n```'), ['pre[js]:const a = 1;']);
});

test('Vier Backticks statt drei lassen den Darsteller nicht haengen', () => {
  // Fruehere Endlosschleife: der Zaun passte in kein Muster, beendete aber
  // den Absatz. Jetzt gilt er als Zaun, drei Backticks schliessen ihn wieder.
  assert.deepEqual(struktur('````\nconst a = 1;\n```'), ['pre:const a = 1;']);
  assert.deepEqual(struktur('````js\nconst a = 1;\n````'), ['pre[js]:const a = 1;']);
});

test('Ein Zaun mit Text dahinter bleibt verarbeitbar', () => {
  assert.deepEqual(struktur('``` js extra\ncode\n```'), ['pre[js]:code']);
  assert.deepEqual(struktur('```!!!\ncode\n```'), ['pre:code']);
});

test('Ein Zaun ohne Abschluss endet am Textende', () => {
  assert.deepEqual(struktur('```\nohne Ende'), ['pre:ohne Ende']);
  assert.deepEqual(struktur('Text\n\n```py\nx = 1'), ['p:Text', 'pre[py]:x = 1']);
});

test('Tilden werden ebenfalls als Zaun erkannt', () => {
  assert.deepEqual(struktur('~~~\nx\n~~~'), ['pre:x']);
});

test('Backticks in der Infozeile gelten nicht als Zaun', () => {
  // ```js``` ist kein Blockbeginn, sonst verschwindet der Text danach. Die
  // Backticks werden stattdessen als Code im Absatz gelesen.
  assert.deepEqual(struktur('```js```\nText danach'), ['p:js\nText danach']);
  assert.deepEqual(inlineNamen('```js```\nText danach'), ['code']);
});

test('Ein einzelner Backtick bleibt stehen', () => {
  assert.deepEqual(struktur('Ein ` Zeichen'), ['p:Ein ` Zeichen']);
});

test('Ein Zaun allein erzeugt einen leeren Block', () => {
  assert.deepEqual(struktur('```'), ['pre:']);
  assert.deepEqual(struktur('````'), ['pre:']);
});

test('Unpaarige Sternchen werden als Text dargestellt', () => {
  assert.deepEqual(struktur('**fast fett'), ['p:**fast fett']);
  assert.deepEqual(struktur('ein * Sternchen'), ['p:ein * Sternchen']);
  assert.deepEqual(struktur('***'), ['p:***']);
  assert.deepEqual(struktur('****'), ['p:****']);
});

test('Fett und kursiv lassen sich schachteln', () => {
  assert.deepEqual(inlineNamen('**fett *und kursiv* ende**'), ['strong']);
  const fragment = renderMarkdown('**fett *und kursiv* ende**');
  assert.equal(fragment.kinder[0].textContent, 'fett und kursiv ende');
  assert.deepEqual(
    fragment.kinder[0].kinder[0].kinder.map((kind) => kind.name),
    ['#text', 'em', '#text']
  );
  // Drei Sternchen am Ende sind unpaarig: das uebrige Zeichen bleibt Text.
  assert.deepEqual(struktur('**fett *und kursiv***'), ['p:fett *und kursiv*']);
  assert.deepEqual(inlineNamen('**a** und **b**'), ['strong', 'strong']);
});

test('Code im Text schluckt Sternchen', () => {
  assert.deepEqual(inlineNamen('Vor `**kein Fett**` danach'), ['code']);
  assert.equal(renderMarkdown('Vor `**kein Fett**` danach').kinder[0].textContent, 'Vor **kein Fett** danach');
});

test('Nur http und https sind als Linkziel erlaubt', () => {
  assert.deepEqual(inlineNamen('[ok](https://example.com)'), ['a']);
  assert.deepEqual(inlineNamen('[nein](javascript:alert(1))'), []);
  assert.deepEqual(struktur('[nein](javascript:alert(1))'), ['p:[nein](javascript:alert(1))']);
});

test('Ein Link ohne Ziel oder Text stuerzt nicht ab', () => {
  assert.deepEqual(struktur('[leer]()'), ['p:[leer]()']);
  assert.deepEqual(struktur('[]'), ['p:[]']);
  assert.deepEqual(struktur('[kein Ende](https://example.com'), ['p:[kein Ende](https://example.com']);
  const fragment = renderMarkdown('[](https://example.com)');
  assert.equal(fragment.kinder[0].textContent, 'https://example.com/');
});

test('Roh-HTML bleibt Text', () => {
  assert.deepEqual(struktur('<img src=x onerror=alert(1)>'), ['p:<img src=x onerror=alert(1)>']);
});

test('Ueberschriften bis sechs Rauten werden erkannt', () => {
  assert.deepEqual(struktur('# eins'), ['h3:eins']);
  assert.deepEqual(struktur('###### sechs'), ['h6:sechs']);
  // Ohne Leerzeichen keine Ueberschrift, aber auch kein Stillstand.
  assert.deepEqual(struktur('#keine'), ['p:#keine']);
  assert.deepEqual(struktur('#######  zu viele'), ['p:#######  zu viele']);
});

test('Listen und Zitate bleiben vollstaendig', () => {
  assert.deepEqual(struktur('- a\n- b'), ['ul:ab']);
  assert.deepEqual(struktur('1. a\n2) b'), ['ol:ab']);
  assert.deepEqual(struktur('> zitiert\n> weiter'), ['blockquote:zitiert weiter']);
  // Listenzeichen ohne Inhalt
  assert.deepEqual(struktur('- \n'), ['ul:']);
  assert.deepEqual(struktur('-'), ['p:-']);
  assert.deepEqual(struktur('>'), ['blockquote:']);
});

test('Jede Eingabe wird in begrenzter Zeit verarbeitet', () => {
  const faelle = [
    '`'.repeat(500),
    '*'.repeat(500),
    '```'.repeat(200),
    '#'.repeat(200),
    '>'.repeat(200),
    '['.repeat(200) + ']'.repeat(200),
    '````\n'.repeat(200),
    ('**a*' + '\n').repeat(200),
    'Zeile\n'.repeat(2000),
    '```js\n' + 'x\n'.repeat(2000)
  ];
  const beginn = Date.now();
  for (const fall of faelle) {
    const fragment = renderMarkdown(fall);
    assert.ok(fragment.kinder.length >= 0);
  }
  assert.ok(Date.now() - beginn < 2000, 'Darstellung dauert zu lange');
});

test('Leere und fehlende Eingaben ergeben einen leeren Baum', () => {
  assert.deepEqual(struktur(''), []);
  assert.deepEqual(struktur('   \n\n  '), []);
  assert.deepEqual(struktur(null), []);
  assert.deepEqual(struktur(undefined), []);
  assert.deepEqual(struktur(42), ['p:42']);
});
