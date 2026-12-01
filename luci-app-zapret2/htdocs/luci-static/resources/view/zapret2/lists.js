'use strict';
'require baseclass';
'require fs';
'require uci';
'require ui';
'require view.zapret2.tools as tools';

// "Host lists" tab of the Settings page: quick add on top, then one compact row per list
// with its entry count and first entries. Custom lists can be added, renamed and deleted.
// The files are read when the tab is built and after each change; there is no polling.
//
// A custom list is a file <ipset dir>/cust*.txt that a strategy points to with --hostlist= or
// --ipset=. Its name and type are kept in comment lines at the top (nfqws skips comments):
//   # title: Trò chơi
//   # type: domains
// The file name is made once from the title and never changes, so a rename keeps the strategy working.

const TITLE_MAX = 40;

return baseclass.extend({
    __init__: function()
    {
        const host_desc = _('One domain per line. A domain also covers its subdomains.') + '<br/>' + _('Examples:');
        const ip_desc = _('One IP address or subnet per line.') + '<br/>' + _('Examples:');
        const ip_aux = '<code>128.199.0.0/16<br/>34.217.90.52<br/>2a00:1450::/32</code>';
        this.desc = { domains: host_desc, ips: ip_desc };
        this.ip_aux = ip_aux;
        this.dir = tools.custFileTemplate.replace(/\/[^\/]*$/, '');

        // fixed lists: [ group title, [ { file, title, hint, kind, desc, aux } ] ]
        this.groups = [
            [ _('Domains'), [
                { file: tools.hostsUserFN, title: _('Domains to bypass'), kind: 'domains',
                  hint: _('Used as &lt;HOSTLIST&gt; in the strategy.'),
                  desc: host_desc, aux: '<code>steampowered.com<br/>steamcommunity.com</code>' },
                { file: tools.hostsUserExcludeFN, title: _('Domains never to touch'), kind: 'domains',
                  hint: _('Always skipped, even if they match another list.'),
                  desc: host_desc, aux: '<code>domain.net<br/>sub.domain.com</code>' },
            ] ],
            [ _('IP addresses'), [
                { file: tools.iplstUserFN, title: _('IP addresses to bypass'), kind: 'ips',
                  desc: ip_desc, aux: ip_aux },
                { file: tools.iplstUserExcludeFN, title: _('IP addresses never to touch'), kind: 'ips',
                  desc: ip_desc, aux: ip_aux },
                { file: tools.iplstExcludeFN, title: _('Built-in excluded IP addresses'), kind: 'ips',
                  hint: _('Shipped with the package. Put your own entries in the list above.'),
                  desc: ip_desc, aux: ip_aux },
            ] ],
        ];
        // the Google list is just a list some presets point to (the ones made for Russia, where
        // YouTube needs its own rule); its file name stays because those presets use it
        this.google = { file: tools.hostsGoogleFN, title: _('Google domains'), kind: 'domains', fixed: true,
            hint: _('Used only by the presets made for Russia; VN_Viettel does not use it.'),
            desc: host_desc, aux: '<code>youtube.com<br/>googlevideo.com</code>' };
        this.custom = [ ];   // [ { file, title, kind, named } ] from scanCustom()
        this.rows = { };     // file -> { count_el, preview_el, row_el }
        this.info = { };
        this.helper = new tools.fileEditDialog({ kind: 'domains' });   // parsing only, never shown
    },

    // element with plain text (list entries, file names and typed input must never become HTML)
    text: function(tag, cls, str)
    {
        let el = E(tag, cls ? { 'class': cls } : {});
        el.textContent = str;
        return el;
    },

    strategyOpt: function()
    {
        return uci.get(tools.appName, 'config', tools.nfqParam('OPT')) || '';
    },

    usedByStrategy: function(file)
    {
        return this.strategyOpt().includes(file);
    },

    // "Trò chơi & Steam" -> "tro-choi-steam"
    slug: function(title)
    {
        let s = title.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd')
            .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
        return s || 'list';
    },

    cleanTitle: function(title)
    {
        return (title || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
    },

    // custom list files and their "# title:" / "# type:" lines: one busybox call
    scanCustom: function()
    {
        let script = 'cd "' + this.dir + '" 2>/dev/null || exit 0; '
            + 'for f in cust*.txt; do [ -f "$f" ] && echo "F:$f"; done; '
            + 'grep -H -E "^#[[:space:]]*(title|type):" cust*.txt 2>/dev/null; exit 0';
        return L.resolveDefault(fs.exec('/bin/busybox', [ 'sh', '-c', script ]), null).then(res => {
            let found = { }, order = [ ];
            for (const line of ((res && res.stdout) || '').split('\n')) {
                let m = line.match(/^F:(cust[^\/:]*\.txt)$/);
                if (m) {
                    order.push(m[1]);
                    found[m[1]] = { file: this.dir + '/' + m[1], title: '', kind: null };
                    continue;
                }
                m = line.match(/^(cust[^\/:]*\.txt):#\s*(title|type):\s*(.*)$/);
                if (m && found[m[1]]) {
                    if (m[2] === 'title' && !found[m[1]].title)
                        found[m[1]].title = this.cleanTitle(m[3]);
                    else if (m[2] === 'type')
                        found[m[1]].kind = (m[3].trim() === 'ips') ? 'ips' : 'domains';
                }
            }
            return order.map(name => {
                let l = found[name];
                l.named = !!l.title;
                if (!l.title) {   // cust1.txt -> "Custom list #1", others -> file name
                    let n = name.match(/^cust(\d+)\.txt$/);
                    l.title = n ? _('Custom list #%d').format(n[1]) : name;
                }
                return l;
            });
        });
    },

    // every list row that exists right now
    allLists: function()
    {
        return [].concat(...this.groups.map(g => g[1]), [ this.google ], this.custom);
    },

    refresh: function()
    {
        return this.scanCustom().then(custom => {
            this.custom = custom;
            return tools.getListsInfo(this.allLists().map(l => l.file));
        }).then(info => {
            this.info = info;
            this.renderCustom();
            for (const [ file, r ] of Object.entries(this.rows)) {
                let i = info[file] || { count: 0, preview: [ ] };
                r.row_el.classList.toggle('empty', i.count === 0);
                r.count_el.textContent = i.count ? _('%d entries').format(i.count) : _('empty');
                let more = i.count - i.preview.length;
                r.preview_el.replaceChildren(...i.preview.map(p => this.text('span', 'zp-chip', p)),
                    ...(more > 0 ? [ E('span', { 'class': 'zp-dim' }, '+' + more) ] : [ ]));
            }
        });
    },

    openEditor: function(l)
    {
        return new tools.fileEditDialog({
            file: l.file, title: l.title, rows: 15, kind: l.kind || null,
            desc: l.desc || this.desc[l.kind] || '', aux: l.aux || ((l.kind === 'ips') ? this.ip_aux : ''),
            restart: l.kind ? () => tools.serviceActionEx('restart') : null,
            callback: () => this.refresh(),
        }).show();
    },

    // Quick add: read the user list, add, write it back. Keeps the old text for "Undo".
    quickAdd: async function()
    {
        let raw = this.add_el.value.trim();
        if (raw === '') {
            return;
        }
        this.add_btn.disabled = true;
        try {
            let old = await L.resolveDefault(fs.read(tools.hostsUserFN), '');
            let r = this.helper.addEntries(old, raw);
            if (r.added.length) {
                await this.helper.writeAdv(tools.hostsUserFN, r.text);
                this.undo_text = old;
            }
            this.add_el.value = r.bad.join(' ');
            this.showResult(r);
            await this.refresh();
        } catch(e) {
            this.msg_el.className = 'zp-qa-msg err';
            this.msg_el.textContent = _('Unable to save the contents') + ': ' + e.message;
        } finally {
            this.add_btn.disabled = false;
            this.add_el.focus();
        }
    },

    showResult: function(r)
    {
        let parts = [ this.text('span', '', this.helper.addSummary(r)) ];
        if (r.added.length) {
            parts.push(
                E('button', { 'class': 'btn cbi-button-apply', 'type': 'button',
                    'click': ui.createHandlerFn(this, async () => {
                        await tools.serviceActionEx('restart');
                        this.msg_el.replaceChildren(E('span', {}, _('The service was restarted.')));
                    }) }, _('Restart to apply')),
                E('button', { 'class': 'btn', 'type': 'button',
                    'click': ui.createHandlerFn(this, async () => {
                        await this.helper.writeAdv(tools.hostsUserFN, this.undo_text);
                        this.msg_el.replaceChildren(E('span', {}, _('Undone.')));
                        return this.refresh();
                    }) }, _('Undo')));
        }
        this.msg_el.className = 'zp-qa-msg' + ((r.bad.length || (!r.added.length && r.dup.length)) ? ' warn' : ' ok');
        this.msg_el.replaceChildren(...parts);
    },

    /* ---------- custom lists: add, rename, delete ---------- */

    // name (+ type for a new list) dialog; done(title, kind) returns a promise
    dialogName: function(heading, l, done)
    {
        let name = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'maxlength': TITLE_MAX,
            'placeholder': _('e.g. Games'), 'value': l ? l.title : '' });
        let kind = E('select', { 'class': 'cbi-input-select' }, [
            E('option', { 'value': 'domains' }, _('Domains')),
            E('option', { 'value': 'ips' }, _('IP addresses')),
        ]);
        let err = E('div', { 'class': 'zp-list-info warn' });
        let ok_btn;
        const submit = async () => {
            let t = this.cleanTitle(name.value);
            if (!t) {
                err.textContent = _('Enter a name.');
                return;
            }
            if (this.custom.concat([ this.google ]).some(x => x !== l && x.title.toLowerCase() === t.toLowerCase())) {
                err.textContent = _('A list with this name already exists.');
                return;
            }
            ok_btn.disabled = true;
            try {
                await done(t, kind.value);
                ui.hideModal();
                await this.refresh();
            } catch(e) {
                err.textContent = _('Unable to save the contents') + ': ' + e.message;
                ok_btn.disabled = false;
            }
        };
        name.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } });
        ok_btn = E('button', { 'class': 'btn cbi-button-positive important', 'type': 'button', 'click': submit },
            l ? _('Rename') : _('Create'));
        ui.showModal(heading, [
            E('div', { 'class': 'cbi-section' }, [
                E('div', { 'class': 'zp-field' }, [ E('label', {}, _('Name')), name ]),
                l ? E('div', { 'class': 'zp-hint' }, _('Only the name changes; the file stays the same, so the strategy keeps working.'))
                  : E('div', { 'class': 'zp-field' }, [ E('label', {}, _('Contains')), kind ]),
                err,
            ]),
            E('div', { 'class': 'zp-modal-foot' }, [
                E('button', { 'class': 'btn', 'type': 'button', 'click': ui.hideModal }, _('Cancel')),
                E('div', {}, [ ok_btn ]),
            ]),
        ]);
        name.focus();
    },

    newFile: function(title)
    {
        let base = this.dir + '/cust-' + this.slug(title);
        let used = new Set(this.custom.map(l => l.file));
        let file = base + '.txt';
        for (let n = 2; used.has(file); n++) {
            file = base + '-' + n + '.txt';
        }
        return file;
    },

    dialogAdd: function()
    {
        this.dialogName(_('New list'), null, async (title, kind) => {
            let file = this.newFile(title);
            await this.helper.writeAdv(file, '# title: ' + title + '\n# type: ' + kind + '\n');
            this.created = file;
        });
    },

    dialogRename: function(l)
    {
        this.dialogName(_('Rename list'), l, async (title) => {
            let text = await L.resolveDefault(fs.read(l.file), '');
            let line = '# title: ' + title;
            text = /^#[ \t]*title:.*$/m.test(text) ? text.replace(/^#[ \t]*title:.*$/m, line) : line + '\n' + text;
            await this.helper.writeAdv(l.file, text);
        });
    },

    dialogDelete: function(l)
    {
        let used = this.usedByStrategy(l.file);
        let del = async () => {
            await fs.exec('/bin/busybox', [ 'rm', '-f', l.file ]);
            ui.hideModal();
            return this.refresh();
        };
        let body = [ this.text('p', '', _('Delete the list "%s" and its file?').format(l.title)) ];
        let note = used
            ? E('div', { 'class': 'zp-note warn' },
                _('The strategy uses this file. Use "Remove from strategy…" first, otherwise nfqws fails to start.'))
            : E('div', { 'class': 'zp-note' }, _('This cannot be undone.'));
        let del_btn = E('button', { 'class': 'btn cbi-button-negative', 'type': 'button',
            'click': ui.createHandlerFn(this, del) }, _('Delete'));
        del_btn.disabled = used;
        ui.showModal(_('Delete list'), [
            E('div', { 'class': 'cbi-section' }, body.concat([ this.text('div', 'zp-path', l.file), note ])),
            E('div', { 'class': 'zp-modal-foot' }, [
                E('button', { 'class': 'btn', 'type': 'button', 'click': ui.hideModal }, _('Cancel')),
                E('div', {}, [ del_btn ]),
            ]),
        ]);
    },

    /* ---------- a custom list in the strategy ---------- */

    // write the new options, apply and restart like "Save & Apply" (the page reloads after apply)
    applyOpt: async function(opt)
    {
        uci.set(tools.appName, 'config', tools.nfqParam('OPT'), opt);
        await uci.save();
        tools.setDefferedAction('restart', this.svc_info);
        ui.hideModal();
        return ui.changes.apply(true);
    },

    blockedByChanges: function()
    {
        if (tools.checkUnsavedChanges()) {
            ui.addNotification(null, E('p', _('You have unapplied changes. Use "Save & Apply" first.')));
            return true;
        }
        return false;
    },

    // a copy of each <HOSTLIST> rule with this list, shown before it is added
    dialogUse: function(l)
    {
        if (this.blockedByChanges()) {
            return;
        }
        let res = tools.optAddList(this.strategyOpt(), l.file, l.kind);
        const foot = (btn) => E('div', { 'class': 'zp-modal-foot' }, [
            E('button', { 'class': 'btn', 'type': 'button', 'click': ui.hideModal }, _('Cancel')),
            E('div', {}, btn ? [ btn ] : [ ]),
        ]);
        if (!res) {
            ui.showModal(_('Use in strategy'), [
                E('div', { 'class': 'cbi-section' }, [
                    E('p', {}, _('The strategy has no rule with &lt;HOSTLIST&gt; to copy, so the rule has to be written by hand on the Strategy page, for example:')),
                    this.text('pre', 'zp-rule', '--new\n--filter-tcp=443\n' + ((l.kind === 'ips') ? '--ipset=' : '--hostlist=') + l.file + '\n--dpi-desync=multisplit\n--dpi-desync-split-pos=2'),
                    E('a', { href: tools.settingsUrl('strategy') }, _('Open Strategy') + ' →'),
                ]),
                foot(null),
            ]);
            return;
        }
        ui.showModal(_('Use in strategy'), [
            E('div', { 'class': 'cbi-section' }, [
                this.text('p', '', _('These rules are added to the end of the strategy. They treat "%s" the same way as your bypass list:').format(l.title)),
                ...res.rules.map(r => this.text('pre', 'zp-rule', '--new\n' + r)),
                E('div', { 'class': 'zp-note' }, [
                    _('Applying a preset on the Strategy page later replaces all options, and these rules with them.'), ' ',
                    _('The service restarts after applying.'),
                ]),
            ]),
            foot(E('button', { 'class': 'btn cbi-button-apply important', 'type': 'button',
                'click': ui.createHandlerFn(this, () => this.applyOpt(res.opt)) }, _('Add and apply'))),
        ]);
    },

    dialogUnuse: function(l)
    {
        if (this.blockedByChanges()) {
            return;
        }
        let res = tools.optRemoveList(this.strategyOpt(), l.file);
        let what = [ ];
        if (res.removed_profiles) {
            what.push(_('%d rules that use only this list are removed.').format(res.removed_profiles));
        }
        if (res.removed_args > res.removed_profiles) {
            what.push(_('Rules that also use other lists keep working without it.'));
        }
        ui.showModal(_('Remove from strategy'), [
            E('div', { 'class': 'cbi-section' }, [
                this.text('p', '', _('Stop using "%s" in the strategy? The list and its entries stay.').format(l.title)),
                E('div', { 'class': 'zp-note' }, what.concat([ _('The service restarts after applying.') ]).join(' ')),
            ]),
            E('div', { 'class': 'zp-modal-foot' }, [
                E('button', { 'class': 'btn', 'type': 'button', 'click': ui.hideModal }, _('Cancel')),
                E('div', {}, [ E('button', { 'class': 'btn cbi-button-apply important', 'type': 'button',
                    'click': ui.createHandlerFn(this, () => this.applyOpt(res.opt)) }, _('Remove and apply')) ]),
            ]),
        ]);
    },

    // one list row; custom rows also show how to use the list and rename/delete
    makeRow: function(l)
    {
        let r = {
            count_el: E('span', { 'class': 'zp-list-count' }, '…'),
            preview_el: E('div', { 'class': 'zp-list-preview' }),
        };
        let name = [ E('div', {}, [ this.text('span', '', l.title), ' ', r.count_el ]) ];
        let btns = [ E('button', { 'class': 'btn cbi-button-edit', 'type': 'button',
            'click': () => this.openEditor(l) }, _('Edit')) ];
        if (l.hint) {
            name.push(E('small', {}, l.hint));
        }
        if (l.custom) {
            let used = this.usedByStrategy(l.file);
            let use = ((l.kind === 'ips') ? '--ipset=' : '--hostlist=') + l.file;
            name.push(E('small', { 'class': 'zp-list-use' }, [
                E('span', { 'class': 'zp-badge' + (used ? ' on' : '') }, used ? _('used by the strategy') : _('not in the strategy')),
                ' ', this.text('code', '', use),
            ]));
            if (!l.fixed) {
                btns.push(used
                    ? E('button', { 'class': 'btn', 'type': 'button', 'click': () => this.dialogUnuse(l) }, _('Remove from strategy…'))
                    : E('button', { 'class': 'btn cbi-button-action', 'type': 'button', 'click': () => this.dialogUse(l) }, _('Use in strategy…')));
                btns.push(
                    E('button', { 'class': 'btn', 'type': 'button', 'click': () => this.dialogRename(l) }, _('Rename')),
                    E('button', { 'class': 'btn cbi-button-negative', 'type': 'button', 'click': () => this.dialogDelete(l) }, _('Delete')));
            }
        }
        r.row_el = E('div', { 'class': 'zp-list-row' + (l.custom ? ' custom' : ''), 'title': l.file }, [
            E('div', { 'class': 'zp-list-name' }, name),
            r.preview_el,
            E('div', { 'class': 'zp-list-btns' }, btns),
        ]);
        if (this.created === l.file) {
            r.row_el.classList.add('new');
        }
        this.rows[l.file] = r;
        return r.row_el;
    },

    // custom group: the Google list, named lists, and the old unnamed cust1-4.txt only when they hold something or are used
    renderCustom: function()
    {
        for (const f of Object.keys(this.rows)) {
            if (!this.groups.some(g => g[1].some(l => l.file === f))) {
                delete this.rows[f];
            }
        }
        let shown = [ this.google ].concat(this.custom.filter(l =>
            l.named || (this.info[l.file]?.count) || this.usedByStrategy(l.file) || this.created === l.file));
        // packages before this one shipped empty cust1-4.txt; postinst removes the empty unused ones,
        // and any left over appear once they hold something or the strategy uses them
        this.cust_el.replaceChildren(
            E('div', { 'class': 'zp-lists' }, shown.map(l => this.makeRow(Object.assign(l, { custom: true })))));
    },

    render: function()
    {
        this.add_el = E('input', {
            'type': 'text', 'class': 'cbi-input-text', 'spellcheck': 'false', 'autocomplete': 'off',
            'placeholder': _('Paste a link or a domain, e.g. https://store.steampowered.com/app/730'),
            'keydown': (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); this.quickAdd(); } },
        });
        this.add_btn = E('button', { 'class': 'btn cbi-button-add', 'type': 'button',
            'click': () => this.quickAdd() }, _('Add'));
        this.msg_el = E('div', { 'class': 'zp-qa-msg' });
        this.cust_el = E('div', {}, E('em', { 'class': 'spinning' }, _('Loading')));

        let out = [
            E('div', { 'class': 'zp-qa' }, [
                E('div', { 'class': 'zp-qa-title' }, _('Add a blocked site')),
                E('div', { 'class': 'zp-quick-add' }, [ this.add_el, this.add_btn ]),
                E('div', { 'class': 'zp-hint' },
                    _('Saved to "Domains to bypass" right away. Several links at once are fine; "www." is dropped and a domain also covers its subdomains.')),
                this.msg_el,
            ]),
        ];
        for (const [ gtitle, lists ] of this.groups) {
            out.push(E('div', { 'class': 'zp-subhead' }, gtitle));
            out.push(E('div', { 'class': 'zp-lists' }, lists.map(l => this.makeRow(l))));
        }
        out.push(
            E('div', { 'class': 'zp-subhead zp-subhead-tools' }, [
                E('span', {}, _('Custom lists')),
                E('button', { 'class': 'btn cbi-button-add', 'type': 'button', 'click': () => this.dialogAdd() }, _('New list…')),
            ]),
            E('div', { 'class': 'zp-hint' }, _('Your own lists for sites that need their own rules. A list does nothing until \"Use in strategy…\" puts it in the strategy.')),
            this.cust_el);
        this.refresh();
        return E('div', { 'class': 'zp-lists-tab' }, out);
    },
});
