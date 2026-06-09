/*
 * Bashquest lexer. Turns shell source into a flat token stream the parser
 * consumes. It understands just enough bash to be faithful:
 *
 *   - quoting: '...' (literal), "..." (with $ / `...` / $(...) inside), \x
 *   - command substitution $(...) and `...`, parameter ${...} - captured as
 *     opaque text inside WORD tokens; the expander parses them at run time
 *   - operators: | || & && ; ;; ( )  and redirections > >> < << <<< &> 2> 2>>
 *   - here-docs: << / <<- with quoted or unquoted delimiters. The BODY is
 *     captured verbatim (no expansion here) so a script that here-docs a new
 *     script works - the inner text is only re-lexed when that file is run.
 *
 * WORD tokens keep their quotes/escapes; quote removal + expansion is the
 * expander's job. Reserved words (if/then/while/...) are ordinary WORDs the
 * parser recognises by value.
 */
(function (NS) {
  'use strict';

  function tokenize(src) {
    src = String(src);
    var i = 0, n = src.length;
    var tokens = [];
    var heredocs = [];   // pending << bodies to fill at the next newline

    function skipSpaces() { while (i < n && (src[i] === ' ' || src[i] === '\t')) i++; }

    function readSingle() {           // '...' from the opening quote
      var k = i + 1; while (k < n && src[k] !== "'") k++;
      var s = src.slice(i, Math.min(k + 1, n)); i = (k < n ? k + 1 : n); return s;
    }
    function readDouble() {           // "..." from the opening quote
      var buf = '"'; i++;
      while (i < n) {
        var c = src[i];
        if (c === '"') { buf += '"'; i++; break; }
        if (c === '\\') { buf += c + (src[i + 1] || ''); i += 2; continue; }
        if (c === '$' && src[i + 1] === '(') { buf += readParen(); continue; }
        if (c === '$' && src[i + 1] === '{') { buf += readBrace(); continue; }
        if (c === '`') { buf += readBacktick(); continue; }
        buf += c; i++;
      }
      return buf;
    }
    function readParen() {            // $( ... ) balanced
      var buf = '$('; i += 2; var depth = 1;
      while (i < n) {
        var c = src[i];
        if (c === "'") { buf += readSingle(); continue; }
        if (c === '"') { buf += readDouble(); continue; }
        buf += c; i++;
        if (c === '(') depth++;
        else if (c === ')') { depth--; if (depth === 0) break; }
      }
      return buf;
    }
    function readBrace() {            // ${ ... } balanced
      var buf = '${'; i += 2; var depth = 1;
      while (i < n) { var c = src[i]; buf += c; i++; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; } }
      return buf;
    }
    function readBacktick() {         // `...`
      var buf = '`'; i++;
      while (i < n) { var c = src[i]; if (c === '\\') { buf += c + (src[i + 1] || ''); i += 2; continue; } buf += c; i++; if (c === '`') break; }
      return buf;
    }

    function isWordBreak(c) {
      return c === ' ' || c === '\t' || c === '\n' ||
             c === '|' || c === '&' || c === ';' ||
             c === '<' || c === '>' || c === '(' || c === ')';
    }
    function readWord() {
      var buf = '';
      while (i < n) {
        var c = src[i];
        if (isWordBreak(c)) break;
        if (c === '\\') { buf += c + (src[i + 1] || ''); i += 2; continue; }
        if (c === "'") { buf += readSingle(); continue; }
        if (c === '"') { buf += readDouble(); continue; }
        if (c === '$' && src[i + 1] === '(') { buf += readParen(); continue; }
        if (c === '$' && src[i + 1] === '{') { buf += readBrace(); continue; }
        if (c === '`') { buf += readBacktick(); continue; }
        buf += c; i++;
      }
      return buf;
    }

    function consumeHeredocs(pos) {
      for (var h = 0; h < heredocs.length; h++) {
        var hd = heredocs[h], body = '';
        while (pos < n) {
          var eol = src.indexOf('\n', pos);
          var line = eol < 0 ? src.slice(pos) : src.slice(pos, eol);
          var next = eol < 0 ? n : eol + 1;
          var probe = hd.strip ? line.replace(/^\t+/, '') : line;
          if (probe === hd.delim) { pos = next; break; }
          body += (hd.strip ? line.replace(/^\t+/, '') : line) + '\n';
          pos = next;
          if (eol < 0) break;
        }
        hd.body = body;
      }
      return pos;
    }

    while (i < n) {
      var c = src[i];
      if (c === ' ' || c === '\t') { i++; continue; }
      if (c === '\\' && src[i + 1] === '\n') { i += 2; continue; }  // line continuation
      if (c === '\n') {
        tokens.push({ type: 'OP', value: '\n' }); i++;
        if (heredocs.length) { i = consumeHeredocs(i); heredocs = []; }
        continue;
      }
      if (c === '#') { while (i < n && src[i] !== '\n') i++; continue; }   // comment

      if (c === '|') { if (src[i + 1] === '|') { tokens.push({ type: 'OP', value: '||' }); i += 2; } else { tokens.push({ type: 'OP', value: '|' }); i++; } continue; }
      if (c === '&') {
        if (src[i + 1] === '&') { tokens.push({ type: 'OP', value: '&&' }); i += 2; continue; }
        if (src[i + 1] === '>') { tokens.push({ type: 'REDIR', value: '&>' }); i += 2; continue; }
        tokens.push({ type: 'OP', value: '&' }); i++; continue;
      }
      if (c === ';') { if (src[i + 1] === ';') { tokens.push({ type: 'OP', value: ';;' }); i += 2; } else { tokens.push({ type: 'OP', value: ';' }); i++; } continue; }
      if (c === '(') { tokens.push({ type: 'OP', value: '(' }); i++; continue; }
      if (c === ')') { tokens.push({ type: 'OP', value: ')' }); i++; continue; }
      if (c === '2' && src[i + 1] === '>') {
        if (src[i + 2] === '>') { tokens.push({ type: 'REDIR', value: '2>>' }); i += 3; }
        else { tokens.push({ type: 'REDIR', value: '2>' }); i += 2; }
        continue;
      }
      if (c === '>') { if (src[i + 1] === '>') { tokens.push({ type: 'REDIR', value: '>>' }); i += 2; } else { tokens.push({ type: 'REDIR', value: '>' }); i++; } continue; }
      if (c === '<') {
        if (src[i + 1] === '<' && src[i + 2] === '<') { tokens.push({ type: 'REDIR', value: '<<<' }); i += 3; continue; }
        if (src[i + 1] === '<') {
          var strip = false; i += 2; if (src[i] === '-') { strip = true; i++; }
          skipSpaces();
          var raw = readWord();
          var quoted = /['"]/.test(raw);
          var delim = raw.replace(/['"\\]/g, '');
          var tk = { type: 'REDIR', value: '<<', delim: delim, quoted: quoted, strip: strip, body: '' };
          tokens.push(tk); heredocs.push(tk);
          continue;
        }
        tokens.push({ type: 'REDIR', value: '<' }); i++; continue;
      }

      tokens.push({ type: 'WORD', value: readWord() });
    }

    tokens.push({ type: 'EOF', value: '' });
    return tokens;
  }

  NS.lexer = { tokenize: tokenize };
})(window.bashquest = window.bashquest || {});
