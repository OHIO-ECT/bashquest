/*
 * Bashquest parser. Recursive descent over the lexer's tokens into an AST:
 *
 *   list      { items:[{node, sep}] }                 ; & newline separated
 *   andor     { parts:[{op:null|'&&'|'||', pipeline}] }
 *   pipeline  { negate, cmds:[command,...] }           | separated
 *   simple    { assigns:['NAME=v'], words:['raw'], redirs:[{op,target|body}] }
 *   if        { cond, then, elifs:[{cond,body}], else }
 *   while     { negate, cond, body }
 *   for       { var, words:['raw'], body }
 *   case      { word, clauses:[{patterns:['raw'], body}] }
 *   group     { body }            // { ...; }
 *   subshell  { body }            // ( ... )
 *   cond      { words:['raw'] }   // [[ ... ]]
 *   func      { name, body }
 *
 * WORD values stay raw (quotes/escapes intact); the expander handles them.
 */
(function (NS) {
  'use strict';

  var RESERVED_END = { 'then': 1, 'else': 1, 'elif': 1, 'fi': 1, 'do': 1, 'done': 1, 'esac': 1, '}': 1 };
  var ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

  function parse(tokens) {
    var pos = 0;

    function peek(k) { return tokens[pos + (k || 0)] || { type: 'EOF', value: '' }; }
    function next() { return tokens[pos++] || { type: 'EOF', value: '' }; }
    function atEOF() { return peek().type === 'EOF'; }
    function isOp(v) { var t = peek(); return t.type === 'OP' && t.value === v; }
    function isWord(v) { var t = peek(); return t.type === 'WORD' && t.value === v; }
    function eatOp(v) { if (isOp(v)) { next(); return true; } return false; }
    function expectWord(v) { if (isWord(v)) { next(); return true; } return false; }

    function skipNewlines() { while (isOp('\n')) next(); }
    function skipSeparators() { while (isOp('\n') || isOp(';') || isOp('&')) next(); }

    // Are we at a token that ends the current list?
    function atListEnd(enders) {
      var t = peek();
      if (t.type === 'EOF') return true;
      if (t.type === 'OP' && (t.value === ')' || t.value === ';;')) return true;
      if (t.type === 'WORD' && (RESERVED_END[t.value] || (enders && enders[t.value]))) return true;
      return false;
    }

    function parseList(enders) {
      var items = [];
      skipSeparators();
      while (!atListEnd(enders)) {
        var before = pos;
        var ao = parseAndOr(enders);
        var sep = ';';
        var t = peek();
        if (t.type === 'OP' && (t.value === ';' || t.value === '&' || t.value === '\n')) { sep = t.value; next(); }
        if (ao) items.push({ node: ao, sep: sep });
        skipSeparators();
        if (pos === before) { next(); }      // safety: never spin
      }
      return { type: 'list', items: items };
    }

    function parseAndOr(enders) {
      var first = parsePipeline(enders);
      var parts = [{ op: null, pipeline: first }];
      while (isOp('&&') || isOp('||')) {
        var op = next().value;
        skipNewlines();
        parts.push({ op: op, pipeline: parsePipeline(enders) });
      }
      return { type: 'andor', parts: parts };
    }

    function parsePipeline(enders) {
      var negate = false;
      if (isWord('!')) { next(); negate = true; }
      var cmds = [parseCommand(enders)];
      while (isOp('|')) { next(); skipNewlines(); cmds.push(parseCommand(enders)); }
      return { type: 'pipeline', negate: negate, cmds: cmds };
    }

    function parseCommand(enders) {
      var t = peek();
      if (t.type === 'WORD') {
        switch (t.value) {
          case 'if':       return parseIf();
          case 'while':    return parseWhileUntil(false);
          case 'until':    return parseWhileUntil(true);
          case 'for':      return parseFor();
          case 'case':     return parseCase();
          case 'function': return parseFunc();
          case '{':        return parseGroup();
          case '[[':       return parseCond();
        }
        // function def:  name ( )
        if (peek(1).type === 'OP' && peek(1).value === '(' && peek(2).type === 'OP' && peek(2).value === ')') {
          return parseFunc();
        }
      }
      if (isOp('(')) return parseSubshell();
      return parseSimple();
    }

    function parseCompound() {
      skipNewlines();
      if (isWord('{')) return parseGroup();
      if (isOp('(')) return parseSubshell();
      return parseCommand();
    }

    function parseGroup() {
      expectWord('{');
      var body = parseList({});
      expectWord('}');
      return { type: 'group', body: body };
    }
    function parseSubshell() {
      eatOp('(');
      var body = parseList({});
      eatOp(')');
      return { type: 'subshell', body: body };
    }

    function parseIf() {
      expectWord('if');
      var cond = parseList({ then: 1 });
      expectWord('then');
      var thenB = parseList({ elif: 1, else: 1, fi: 1 });
      var elifs = [];
      while (isWord('elif')) {
        next();
        var c = parseList({ then: 1 }); expectWord('then');
        var b = parseList({ elif: 1, else: 1, fi: 1 });
        elifs.push({ cond: c, body: b });
      }
      var elseB = null;
      if (isWord('else')) { next(); elseB = parseList({ fi: 1 }); }
      expectWord('fi');
      return { type: 'if', cond: cond, then: thenB, elifs: elifs, else: elseB };
    }

    function parseWhileUntil(isUntil) {
      next();
      var cond = parseList({ do: 1 });
      expectWord('do');
      var body = parseList({ done: 1 });
      expectWord('done');
      return { type: 'while', negate: isUntil, cond: cond, body: body };
    }

    function parseFor() {
      expectWord('for');
      var varName = peek().type === 'WORD' ? next().value : '';
      skipNewlines();
      var words = [];
      if (isWord('in')) {
        next();
        while (peek().type === 'WORD' && !isWord('do')) words.push(next().value);
      }
      skipSeparators();
      expectWord('do');
      var body = parseList({ done: 1 });
      expectWord('done');
      return { type: 'for', 'var': varName, words: words, body: body };
    }

    function parseCase() {
      expectWord('case');
      var subject = peek().type === 'WORD' ? next().value : '';
      expectWord('in');
      skipSeparators();
      var clauses = [];
      while (!isWord('esac') && !atEOF()) {
        eatOp('(');
        var patterns = [];
        if (peek().type === 'WORD') patterns.push(next().value);
        while (isOp('|')) { next(); if (peek().type === 'WORD') patterns.push(next().value); }
        eatOp(')');
        var body = parseList({ esac: 1 });
        eatOp(';;');
        clauses.push({ patterns: patterns, body: body });
        skipSeparators();
      }
      expectWord('esac');
      return { type: 'case', word: subject, clauses: clauses };
    }

    function parseCond() {
      expectWord('[[');
      var words = [];
      while (!isWord(']]') && !atEOF()) words.push(next().value);
      expectWord(']]');
      return { type: 'cond', words: words };
    }

    function parseFunc() {
      var name;
      if (isWord('function')) {
        next();
        name = next().value;
        if (eatOp('(')) eatOp(')');
      } else {
        name = next().value;
        eatOp('('); eatOp(')');
      }
      var body = parseCompound();
      return { type: 'func', name: name, body: body };
    }

    function parseSimple() {
      var assigns = [], words = [], redirs = [];
      while (true) {
        var t = peek();
        if (t.type === 'REDIR') {
          next();
          if (t.value === '<<') redirs.push({ op: '<<', body: t.body, quoted: t.quoted });
          else { var tgt = (peek().type === 'WORD') ? next().value : ''; redirs.push({ op: t.value, target: tgt }); }
          continue;
        }
        if (t.type === 'WORD') {
          if (words.length === 0 && ASSIGN_RE.test(t.value)) { assigns.push(next().value); continue; }
          words.push(next().value);
          continue;
        }
        break;   // OP (separator/operator) or EOF ends the simple command
      }
      return { type: 'simple', assigns: assigns, words: words, redirs: redirs };
    }

    var root = parseList({});
    return root;
  }

  NS.parser = { parse: parse };
})(window.bashquest = window.bashquest || {});
