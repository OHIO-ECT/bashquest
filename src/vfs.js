/*
 * Bashquest virtual filesystem - the dungeon. Directories are rooms,
 * files are scrolls/items, executable files are encounters, symlinks are
 * doors/portals. Everything is mutable: scripts mv/rm/cp files, write new
 * treasures via here-docs, and "un-hide" rooms by renaming .foo -> foo.
 *
 * Node shapes:
 *   dir : { type:'dir',  name, children:{name->node} }
 *   file: { type:'file', name, exec:bool, content:string }
 *   link: { type:'link', name, target:string }   // target may be relative
 *
 * "Hidden" is derived (name starts with "."), never stored - so un-hiding a
 * room is just a rename, exactly as in bash.
 *
 * resolve() follows symlinks component-by-component. followFinal:true is a
 * stat (used by cd, -e, -f); followFinal:false is an lstat (used by ls and
 * the [ -L ] test) so a door can be inspected without walking through it.
 */
(function (NS) {
  'use strict';
  var U = NS.util;

  var root = mkDir('');
  var pristine = null;     // deep copy of the freshly-seeded tree, for instant restart

  function mkDir(name)  { return { type: 'dir', name: name, children: {} }; }
  function clone(node)  { return JSON.parse(JSON.stringify(node)); }

  // Walk REAL components (no symlinks among them) from root; return node or null.
  function nodeAt(parts) {
    var n = root;
    for (var i = 0; i < parts.length; i++) {
      if (!n || n.type !== 'dir') return null;
      n = n.children[parts[i]];
    }
    return n || null;
  }

  // Core walker. Returns {ok, node, parts, parentParts, name} or {ok:false,error,...}.
  function walk(baseParts, comps, followFinal, budget) {
    var cur = baseParts.slice();
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      var isFinal = (i === comps.length - 1);
      if (c === '' || c === '.') continue;
      if (c === '..') { if (cur.length) cur.pop(); continue; }
      var dirNode = nodeAt(cur);
      if (!dirNode || dirNode.type !== 'dir') return { ok: false, error: 'ENOTDIR', parentParts: cur, name: c };
      var child = dirNode.children[c];
      if (!child) return { ok: false, error: 'ENOENT', parentParts: cur, name: c };
      if (child.type === 'link') {
        if (isFinal && !followFinal) {
          return { ok: true, node: child, parts: cur.concat(c), parentParts: cur, name: c };
        }
        if (--budget.n < 0) return { ok: false, error: 'ELOOP', parentParts: cur, name: c };
        var tgt = child.target || '';
        var tgtBase = (tgt.charAt(0) === '/') ? [] : cur.slice();
        var sub = walk(tgtBase, U.splitPath(tgt), true, budget);
        if (!sub.ok) return sub;
        cur = sub.parts.slice();
        continue;
      }
      cur = cur.concat(c);
    }
    return { ok: true, node: nodeAt(cur), parts: cur, name: cur.length ? cur[cur.length - 1] : '', parentParts: cur.slice(0, -1) };
  }

  function resolve(path, opts) {
    opts = opts || {};
    var followFinal = (opts.followFinal !== false);
    var cwd = opts.cwd || NS.state.session.cwd;
    var base = (String(path).charAt(0) === '/') ? [] : U.splitPath(cwd);
    return walk(base, U.splitPath(path), followFinal, { n: 40 });
  }

  // Resolve the PARENT directory of a path + the final name, for create/rename.
  // The dir part is stat-resolved; the final name is taken literally.
  function resolveParent(path, opts) {
    var comps = U.splitPath(path);
    var name = comps.length ? comps[comps.length - 1] : '';
    var dirComps = comps.slice(0, -1);
    var dirPath = (String(path).charAt(0) === '/' ? '/' : '') + dirComps.join('/');
    if (dirPath === '') dirPath = '.';
    var r = resolve(dirPath, { cwd: opts && opts.cwd, followFinal: true });
    return { dir: r.ok ? r.node : null, dirParts: r.parts, name: name, ok: r.ok, error: r.error };
  }

  function isDir(n)  { return !!n && n.type === 'dir'; }
  function isFile(n) { return !!n && n.type === 'file'; }
  function isLink(n) { return !!n && n.type === 'link'; }
  function isExec(n) { return isFile(n) && !!n.exec; }
  function isHidden(name) { return String(name).charAt(0) === '.'; }

  // ── permissions (R24) ────────────────────────────────────────────────
  // Nodes are world-open by default: only an explicit `owner`+`mode` locks
  // one. A simplified owner/other rwx model (no groups) - effective user is
  // session.user; 'root' bypasses everything. Enforced at the COMMAND layer
  // (cd/cat/ls/find/tree/exec), not deep in resolve(), so the game's own
  // privileged mutations (a script's mv/cp/rm) are never blocked.
  function ownerOf(n) { return (n && n.owner) || 'adventurer'; }
  function groupOf(n) { return (n && n.group) || null; }          // R31: optional group label
  function modeOf(n) {
    if (n && n.mode != null) return n.mode;
    if (isDir(n)) return 0x1ED;        // 0755
    if (isExec(n)) return 0x1ED;       // 0755
    return 0x1A4;                      // 0644
  }
  function curUser() { return (NS.state && NS.state.session && NS.state.session.user) || 'adventurer'; }
  // R31: is the PLAYER a member of <group>? Group memberships are tracked on the
  // session (won by beating a trial); they grant the GROUP rwx bits on a node.
  function inGroup(g) { return !!(g && NS.state && NS.state.session && NS.state.session.groups && NS.state.session.groups[g]); }
  function canAccess(node, need, user) {
    if (!node) return false;
    if (NS.state && NS.state.session && NS.state.session.noclip) return true;   // R54: dev noclip ignores perms
    user = user || curUser();
    if (user === 'root') return true;
    var mode = modeOf(node), bits;
    if (user === ownerOf(node)) bits = (mode >> 6) & 7;          // owner
    else if (inGroup(groupOf(node))) bits = (mode >> 3) & 7;     // R31: group member
    else bits = mode & 7;                                        // other
    var want = need === 'r' ? 4 : need === 'w' ? 2 : 1;   // default: x
    return (bits & want) === want;
  }
  function chmod(path, mode, opts) {
    var r = resolve(path, opts);
    if (!r.ok) return { ok: false, error: 'ENOENT' };
    r.node.mode = mode & 0x1FF;
    if (isFile(r.node)) r.node.exec = !!(((mode >> 6) & 1) || (mode & 1));   // keep the script bit in sync
    notify();
    return { ok: true };
  }
  function chown(path, owner, opts) {
    var r = resolve(path, opts);
    if (!r.ok) return { ok: false, error: 'ENOENT' };
    r.node.owner = String(owner);
    notify();
    return { ok: true };
  }
  function chgrp(path, group, opts) {                       // R31: set a node's group
    var r = resolve(path, opts);
    if (!r.ok) return { ok: false, error: 'ENOENT' };
    r.node.group = String(group);
    notify();
    return { ok: true };
  }
  // Can the effective user reach `path` with `need` on the final node? Needs
  // execute (traverse) on every ancestor directory, like a real path walk -
  // so a readable file inside a locked dir is still unreachable.
  function canReach(path, need, opts) {
    var r = resolve(path, opts);
    if (!r.ok) return true;                 // non-existent: let the caller report ENOENT
    for (var i = 0; i < r.parts.length - 1; i++) {
      var anc = nodeAt(r.parts.slice(0, i + 1));
      if (isDir(anc) && !canAccess(anc, 'x')) return false;
    }
    return canAccess(r.node, need);
  }

  function pathOf(parts) { return '/' + parts.join('/'); }

  // ── stat-style predicates (path-based) ───────────────────────────────
  function exists(path, opts) { return resolve(path, opts).ok; }                 // -e (stat)
  function lexists(path, opts) { var r = resolve(path, mergeNoFollow(opts)); return r.ok; }
  function isDirPath(path, opts)  { var r = resolve(path, opts); return r.ok && isDir(r.node); }   // -d
  function isFilePath(path, opts) { var r = resolve(path, opts); return r.ok && isFile(r.node); }  // -f
  function isLinkPath(path, opts) { var r = resolve(path, mergeNoFollow(opts)); return r.ok && isLink(r.node); } // -L
  function mergeNoFollow(opts) { var o = {}; if (opts) for (var k in opts) o[k] = opts[k]; o.followFinal = false; return o; }

  // ── reads ─────────────────────────────────────────────────────────────
  function readFile(path, opts) {
    var r = resolve(path, opts);
    if (!r.ok) return { ok: false, error: r.error };
    if (isDir(r.node)) return { ok: false, error: 'EISDIR' };
    return { ok: true, content: r.node.content || '' };
  }
  function listDir(path, opts) {
    var r = resolve(path, opts);
    if (!r.ok) return { ok: false, error: r.error };
    if (!isDir(r.node)) return { ok: true, entries: [{ name: r.name, node: r.node }] };
    var out = [];
    var ch = r.node.children;
    for (var k in ch) if (Object.prototype.hasOwnProperty.call(ch, k)) out.push({ name: k, node: ch[k] });
    out.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
    return { ok: true, entries: out, dir: r.node };
  }

  // ── mutations (all notify) ─────────────────────────────────────────────
  function notify() { if (NS.state && NS.state.emit) NS.state.emit(); }

  function writeFile(path, content, opts) {
    opts = opts || {};
    var p = resolveParent(path, opts);
    if (!p.ok || !isDir(p.dir)) return { ok: false, error: 'ENOENT' };
    var existing = p.dir.children[p.name];
    var exec = (existing && isFile(existing)) ? !!existing.exec : false;   // '>' keeps mode, doesn't add +x
    if (opts.exec != null) exec = !!opts.exec;
    p.dir.children[p.name] = { type: 'file', name: p.name, exec: exec, content: String(content) };
    notify();
    return { ok: true };
  }
  function appendFile(path, content, opts) {
    var r = readFile(path, opts);
    var prev = r.ok ? r.content : '';
    return writeFile(path, prev + String(content), opts);
  }
  function touch(path, opts) {
    if (exists(path, opts)) return { ok: true };
    return writeFile(path, '', opts);
  }
  function chmodX(path, on, opts) {
    var r = resolve(path, opts);
    if (!r.ok || !isFile(r.node)) return { ok: false, error: 'ENOENT' };
    r.node.exec = !!on;
    notify();
    return { ok: true };
  }
  function rm(path, opts) {
    opts = opts || {};
    // lstat the final so we delete a symlink itself, not its target
    var p = resolveParent(path, opts);
    if (!p.ok || !isDir(p.dir)) return { ok: false, error: 'ENOENT' };
    var node = p.dir.children[p.name];
    if (!node) return { ok: opts.force === true, error: 'ENOENT' };
    if (isDir(node) && Object.keys(node.children).length && !opts.recursive) return { ok: false, error: 'EISDIR' };
    delete p.dir.children[p.name];
    notify();
    return { ok: true };
  }
  function mkdirp(path, opts) {
    var parts = U.splitPath(String(path).charAt(0) === '/' ? path : U.join((opts && opts.cwd) || NS.state.session.cwd, path));
    var n = root;
    for (var i = 0; i < parts.length; i++) {
      if (!n.children[parts[i]]) n.children[parts[i]] = mkDir(parts[i]);
      n = n.children[parts[i]];
      if (n.type !== 'dir') return { ok: false, error: 'ENOTDIR' };
    }
    notify();
    return { ok: true };
  }
  function symlink(target, linkPath, opts) {
    opts = opts || {};
    var p = resolveParent(linkPath, opts);
    if (!p.ok || !isDir(p.dir)) return { ok: false, error: 'ENOENT' };
    if (p.dir.children[p.name] && !opts.force) return { ok: false, error: 'EEXIST' };
    p.dir.children[p.name] = { type: 'link', name: p.name, target: String(target) };
    notify();
    return { ok: true };
  }
  function moveOrCopy(src, dst, opts, isCopy) {
    opts = opts || {};
    var sp = resolveParent(src, opts);                 // lstat src final
    if (!sp.ok || !isDir(sp.dir)) return { ok: false, error: 'ENOENT' };
    var node = sp.dir.children[sp.name];
    if (!node) return { ok: false, error: 'ENOENT' };
    if (isDir(node) && !opts.recursive && isCopy) return { ok: false, error: 'EISDIR' };

    // If dst is an existing directory, drop the node inside it under its name.
    var dstDirNode = resolve(dst, opts);
    var targetDir, targetName;
    if (dstDirNode.ok && isDir(dstDirNode.node)) {
      targetDir = dstDirNode.node; targetName = sp.name;
    } else {
      var dp = resolveParent(dst, opts);
      if (!dp.ok || !isDir(dp.dir)) return { ok: false, error: 'ENOENT' };
      targetDir = dp.dir; targetName = dp.name;
    }
    var placed = isCopy ? clone(node) : node;
    placed.name = targetName;
    targetDir.children[targetName] = placed;
    if (!isCopy) delete sp.dir.children[sp.name];
    notify();
    return { ok: true };
  }
  function mv(src, dst, opts) { return moveOrCopy(src, dst, opts, false); }
  function cp(src, dst, opts) { return moveOrCopy(src, dst, opts, true); }

  // ── seeding / reset ─────────────────────────────────────────────────────
  // entries: [{ path, type:'dir'|'file'|'link', exec?, target?, content? }]
  function seed(entries) {
    root = mkDir('');
    entries.forEach(function (e) {
      if (e.type === 'dir') {
        mkdirpSilent(e.path);
        if (e.owner != null || e.mode != null || e.group != null) {   // R24/R31: a locked room
          var dn = nodeAt(U.splitPath(e.path));
          if (dn) { if (e.owner != null) dn.owner = e.owner; if (e.mode != null) dn.mode = e.mode; if (e.group != null) dn.group = e.group; }
        }
        return;
      }
      var comps = U.splitPath(e.path);
      var name = comps[comps.length - 1];
      var dirPath = '/' + comps.slice(0, -1).join('/');
      mkdirpSilent(dirPath);
      var dir = nodeAt(U.splitPath(dirPath));
      if (!dir || dir.type !== 'dir') return;
      var node;
      if (e.type === 'link') node = { type: 'link', name: name, target: e.target || '' };
      else node = { type: 'file', name: name, exec: !!e.exec, content: e.content || '' };
      if (e.owner != null) node.owner = e.owner;        // R24: locked content
      if (e.mode != null) node.mode = e.mode;
      if (e.group != null) node.group = e.group;        // R31: group label
      dir.children[name] = node;
    });
    pristine = clone(root);
  }
  function mkdirpSilent(path) {
    var parts = U.splitPath(path);
    var n = root;
    for (var i = 0; i < parts.length; i++) {
      if (!n.children[parts[i]]) n.children[parts[i]] = mkDir(parts[i]);
      n = n.children[parts[i]];
    }
  }
  function reseed() { if (pristine) root = clone(pristine); notify(); }

  function getRoot() { return root; }

  // R15 (Save/Load): adopt a previously-serialized tree as the live root. The
  // pristine snapshot (for the $SHELL death-reset) is normally left untouched -
  // a loaded save resumes progress but death still restarts the FRESH dungeon -
  // unless alsoPristine is set (used when the fresh baseline can't be rebuilt).
  function setRoot(tree, alsoPristine) {
    root = clone(tree);
    if (alsoPristine) pristine = clone(tree);
    notify();
  }

  // R82 (SSH portals): snapshot BOTH the live tree AND the pristine baseline, so a
  // whole world can be pushed onto the realm stack and restored EXACTLY on return
  // (death in the popped world still reseeds ITS own pristine). No notify on
  // snapshot (read-only); restore notifies once.
  function snapshot() { return { root: clone(root), pristine: pristine ? clone(pristine) : null }; }
  function restore(snap) { root = clone(snap.root); pristine = snap.pristine ? clone(snap.pristine) : null; notify(); }

  NS.vfs = {
    resolve: resolve,
    resolveParent: resolveParent,
    isDir: isDir, isFile: isFile, isLink: isLink, isExec: isExec, isHidden: isHidden,
    canAccess: canAccess, canReach: canReach, ownerOf: ownerOf, groupOf: groupOf, modeOf: modeOf, chmod: chmod, chown: chown, chgrp: chgrp,
    pathOf: pathOf,
    exists: exists, lexists: lexists,
    isDirPath: isDirPath, isFilePath: isFilePath, isLinkPath: isLinkPath,
    readFile: readFile, listDir: listDir,
    writeFile: writeFile, appendFile: appendFile, touch: touch, chmodX: chmodX,
    rm: rm, mkdirp: mkdirp, symlink: symlink, mv: mv, cp: cp,
    seed: seed, reseed: reseed, getRoot: getRoot, setRoot: setRoot,
    snapshot: snapshot, restore: restore   // R82: push/pop a whole world (ssh realm stack)
  };
})(window.bashquest = window.bashquest || {});
