'use strict';
'require baseclass';
'require fs';
'require rpc';
'require ui';
'require uci';
'require view.zapret2.env as env_tools';

// Shared stylesheet for every zapret page (status badges, cards, dialogs). Loaded once.
if (!document.querySelector('link[data-zapret-css]')) {
    document.head.appendChild(E('link', {
        'rel': 'stylesheet',
        'href': L.resource('view/zapret2/styles.css'),
        'data-zapret-css': '1',
    }));
}

return baseclass.extend({
    __init__() {
        env_tools.load_env(this);
        //console.log('appName: ' + this.appName);
        //console.log('PACKAGER: ' + this.packager.name);
    },

    load_feat_env: function()
    {
        env_tools.load_feat_env(this);
    },

    // 'NFQWS' for zapret, 'NFQWS2' for zapret2
    nfqName: function()
    {
        return (this.appName == 'zapret2') ? 'NFQWS2' : 'NFQWS';
    },

    // nfqParam('PORTS_TCP') => 'NFQWS_PORTS_TCP' or 'NFQWS2_PORTS_TCP'
    nfqParam: function(name)
    {
        return this.nfqName() + '_' + name;
    },

    escapeHtml: function(s)
    {
        return String(s ?? '').replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[c]);
    },

    // Value of a uci option with the "\t" placeholder (= empty) removed
    cfgStr: function(cfg, name)
    {
        let v = (cfg && typeof(cfg) === 'object') ? cfg[name] : null;
        if (typeof(v) !== 'string') {
            return '';
        }
        return v.trim();
    },

    // Strategy name from "--comment=Strategy__<name>" in NFQWS_OPT, '' if the options are empty
    getCurrentStrat: function(cfg)
    {
        let opt = this.cfgStr(cfg, this.nfqParam('OPT'));
        if (!opt) {
            return '';
        }
        let m = opt.match(/--comment=Strategy__(\S+)/);
        return m ? m[1] : _('Custom');
    },

    infoLabelRunning  : '<span class="label-status running">'  + _('Running')  + '</span>',
    infoLabelStarting : '<span class="label-status starting">' + _('Starting') + '</span>',
    infoLabelStopped  : '<span class="label-status stopped">'  + _('Stopped')  + '</span>',
    infoLabelDisabled : '<span class="label-status stopped">'  + _('Disabled') + '</span>',
    infoLabelError    : '<span class="label-status error">'    + _('Error')    + '</span>',

    infoLabelUpdating : '<span class="label-status updating">' + _('Updating') + '</span>',

    statusDict: {
        error    : { code: 0, name: _('Error')    , label: this.infoLabelError    },
        disabled : { code: 1, name: _('Disabled') , label: this.infoLabelDisabled },
        stopped  : { code: 2, name: _('Stopped')  , label: this.infoLabelStopped  },
        starting : { code: 3, name: _('Starting') , label: this.infoLabelStarting },
        running  : { code: 4, name: _('Running')  , label: this.infoLabelRunning  },
    },

    callServiceList: rpc.declare({
        object: 'service',
        method: 'list',
        params: [ 'name', 'verbose' ],
        expect: { '': {} }
    }),

    callInitState: rpc.declare({
        object: 'luci',
        method: 'getInitList',
        params: [ 'name' ],
        expect: { '': {} }
    }),

    callInitAction: rpc.declare({
        object: 'luci',
        method: 'setInitAction',
        params: [ 'name', 'action' ],
        expect: { result: false }
    }),

    getSvcInfo: function(svc_name = null) {
        let name = (svc_name) ? svc_name : this.appName;
        let verbose = 1;
        return this.callServiceList(name, verbose).then(res => {
            return res;
        }).catch(e => {
            ui.addNotification(null, E('p', _('Failed to get %s service info: %s').format(name, e)));
        });
    },

    getInitState: function(name) {
        return this.callInitState(name).then(res => {
            if (res) {
                return res[name].enabled ? true : false;
            } else {
                throw _('Command failed');
            }
        }).catch(e => {
            ui.addNotification(null, E('p', _('Failed to get %s init status: %s').format(name, e)));
        });
    },

    getPackageDict: function()
    {
        let exec_cmd = this.packager.path;
        let exec_arg = this.packager.args;
        return fs.exec(exec_cmd, exec_arg).then(res => {
            let pdict_json = localStorage.getItem(this.skey_pkg_dict);
            if (res.code != 0) {
                console.log(this.appName + ': Unable to enumerate installed packages. code = ' + res.code);
                if (pdict_json != null) {
                    return JSON.parse(pdict_json);  // return cached value
                }
                return null;
            }
            let pdict = this.decode_pkg_list(res.stdout);
            if (pdict != pdict_json) {
                localStorage.setItem(this.skey_pkg_dict, JSON.stringify(pdict));  // renew cache
            }
            return pdict;
        }).catch(e => {
            ui.addNotification(null, E('p', _('Unable to enumerate installed packages.') + ' Error: %s'.format(e)));
        });
    },

    getStratList: function() {
        let exec_cmd = '/bin/busybox';
        let exec_arg = [ 'awk', '-F', '"', '/if \\[ "\\$strat" = "/ {print $4}', this.defCfgPath ];
        return fs.exec(exec_cmd, exec_arg).then(res => {
            if (res.code == 0) {
                return this.getWordsArray(res.stdout);
            }
            return [ ];
        }).catch(e => {
            ui.addNotification(null, E('p', _('Failed to get strat list: %s').format(e)));
        });
    },

    handleServiceAction: function(name, action, throwed = false)
    {
        console.log('handleServiceAction: '+name+' '+action);
        return this.callInitAction(name, action).then(success => {
            if (!success) {
                throw _('Command failed');
            }
            return true;
        }).catch(e => {
            ui.addNotification(null, E('p', _('Service action failed "%s %s": %s').format(name, action, e)));
            if (throwed) {
                throw e;
            }
        });
    },

    serviceActionEx: async function(action, args = [ ], throwed = false)
    {
        let errmsg = null;
        try {
            let exec_cmd = null;
            let exec_arg = [ ];
            if (action == 'start' || action == 'restart') {
                exec_cmd = this.syncCfgPath;
                errmsg = _('Unable to run sync_config.sh script.');
            }
            if (action == 'reset') {
                exec_cmd = this.defaultCfgPath;
                exec_arg = args;  // (reset_ipset)(sync) ==> restore all configs + sync config
                errmsg = _('Unable to run restore-def-cfg.sh script.');
                action = null;
            }
            if (exec_cmd) {
                let res = await fs.exec(exec_cmd, exec_arg);
                if (res.code != 0) {
                    throw Error('res.code = ' + res.code);
                }
            }
            errmsg = null;
            if (action) {
                await this.handleServiceAction(this.appName, action, throwed);
            }
        } catch(e) { 
            if (throwed) {
                throw e;
            } else {
                let msg = errmsg ? errmsg : _('Unable to run service action') + ' "' + action + '".';
                ui.addNotification(null, E('p', msg + ' Error: ' + e.message));
            }
        }
    },

    promiseAllDict: function(promisesDict)
    {
        const keys = Object.keys(promisesDict);
        const promises = keys.map(key => promisesDict[key]);
        return Promise.all(promises)
            .then(results => {
                const resultDict = { };
                keys.forEach((key, index) => {
                    resultDict[key] = results[index];
                });
                return resultDict;
            });
    },    
    
    baseLoad: function(ctx, callback)
    {
        return Promise.all([
            L.probeSystemFeatures(),
            this.getSvcInfo(),           // svc_info
            uci.load(this.appName),
        ])
        .then( ([ sys_feat, svcInfo, uci_data ]) => {
            let svc_info = this.decodeSvcInfo(svcInfo);
            let ret = { sys_feat, svc_info, uci_data };
            if (typeof(callback) === 'function') {
                const res = callback.call(ctx, ret);
                if (res && typeof(res.then) === 'function') {
                    return res.then(() => res);
                }
                return ret;
            }
            return ret;
        })
        .catch(e => {
            ui.addNotification(null, E('p', _('Unable to read the contents') + ' (baseLoad): %s '.format(e.message) ));
            return null;
        });
    },

    decodeSvcInfo: function(svc_info, svc_autorun = true, proc_list = [ ])
    {
        if (svc_info?.autorun !== undefined && svc_info?.dmn !== undefined) {
            return svc_info;
        }
        if (svc_info != null && typeof(svc_info) == 'object') {
            return this.decode_svc_info(svc_autorun, svc_info, proc_list);
        }
        return null;
    },

    setDefferedAction: function(action, svcInfo = null, forced = false)
    {
        let svc_info = this.decodeSvcInfo(svcInfo);
        if (action == 'start' && svc_info?.dmn.inited) {
            action = 'restart';
        }
        if (action == 'start') {
            if (!forced && svc_info?.dmn.inited) {
                action = null;
            }
        }
        if (action == 'restart') {
            if (!forced && !svc_info?.dmn.inited) {
                action = null;
            }
        }
        if (action && localStorage.getItem(this.skey_deffered_action) == null) {
            localStorage.setItem(this.skey_deffered_action, action);
            console.log('setDefferedAction: '+this.skey_deffered_action+' = '+action);
        }
    },
    
    execDefferedAction: function(svcInfo = null)
    {
        let svc_info = this.decodeSvcInfo(svcInfo);
        //console.log('execDefferedAction: svc_info = '+JSON.stringify(svc_info));
        let action = localStorage.getItem(this.skey_deffered_action);
        if (action) {
            localStorage.removeItem(this.skey_deffered_action);
            console.log('execDefferedAction: '+action);
            this.serviceActionEx(action);
        }
    },
    
    checkUnsavedChanges: function()
    {
        if (!ui.changes) return false;
        if (!ui.changes.changes) return false;
        return ui.changes.changes[this.appName] ? true : false;
    },

    normalizeValue: function(v) {
        return (v && typeof(v) === 'string') ? v.trim().replace(/\r?\n/g, '') : v;
    },

    getWordsArray: function (text, { trim = true, removeEmpty = true } = {}) {
        const rawLines = text.split(/\n/);
        const processed = trim ? rawLines.map(line => line.trim()) : rawLines.slice();
        return removeEmpty ? processed.filter(line => line.length > 0) : processed;
    },
    
    getConfigPar: function(txt, key, defval = null) {
        const re = new RegExp(`^${key}\\s*=\\s*(['"])(.*?)\\1`, 'm');
        const m = txt.match(re);
        return m ? m[2] : defval;        
    },

    decode_pkg_list: function(pkg_list) {
        let pkg_dict = { };
        if (!pkg_list) {
            return pkg_dict;
        }
        let lines = pkg_list.trim().split('\n');
        for (let i = 0; i < lines.length; i++) {
            let line = lines[i].trim();
            let name;
            let ver;
            let rev = -1;
            if (this.packager.name == 'apk') {
                let fullname = line.split(' ')[0];
                let match = fullname.match(/^(.*)-r(\d+)$/);
                if (match) {
                    fullname = match[1];
                    rev = parseInt(match[2], 10);
                }
                let mpos = fullname.lastIndexOf('-');
                if (mpos <= 0)
                    continue;   // incorrect format
                name = fullname.slice(0, mpos).trim();
                ver = fullname.slice(mpos + 1).trim();
            } else {
                if (!line.includes(' - '))
                    continue;   // incorrect format
                name = line.split(' - ')[0].trim();
                ver  = line.split(' - ')[1].trim();
                let spos = ver.indexOf(" ");
                if (spos > 0) {
                    ver = ver.substring(0, spos);
                }
                let match = ver.match(/^(.*)-r(\d+)$/);
                if (match) {
                    ver = match[1];
                    rev = parseInt(match[2], 10);
                }
            }
            if (rev >= 0) {
                ver += '-r' + rev;
            }
            pkg_dict[name] = ver;
        }
        return pkg_dict;
    },

    get_pid_list: function(proc_list) {
        let plist = [ ];
        let lines = proc_list.trim().split('\n');
        for (let i = 0; i < lines.length; i++) {
            let line = lines[i].trim();
            if (line.length > 5) {
                let word_list = line.split(/\s+/);
                let pid = word_list[0];
                let isnum = /^\d+$/.test(pid);
                if (isnum) {
                    plist.push(parseInt(pid));
                }
            }
        }
        return plist;
    },

    decode_svc_info: function(svc_autorun, svc_info, proc_list, cfg = null)
    {
        let result = {
            "autorun": svc_autorun,
            "dmn": {
                inited: false,
                total: 0,
                running: 0,
                working: 0,
                pids: [ ],   // pids of the working daemons, for the dashboard counters
            },
            "status": this.statusDict.error,
        };
        let plist = proc_list;
        if (proc_list?.code !== undefined) {
            if (proc_list.code != 0) {
                return -2;
            }        
            plist = this.get_pid_list(proc_list.stdout);
            if (plist.length < 4) {
                return -3;
            }
        }
        if (svc_info == null) {
            return null;
        }
        if (typeof(svc_info) !== 'object') {
            return -4;
        }
        let jdata = svc_info;
        if (typeof(jdata[this.appName]) == 'object') {
            result.dmn.inited = true;
            let dmn_list = jdata[this.appName].instances;
            if (typeof(dmn_list) == 'object') {
                for (const [dmn_name, daemon] of Object.entries(dmn_list)) {
                    result.dmn.total += 1;
                    if (daemon.running) {
                        result.dmn.running += 1;
                    }
                    if (daemon.pid !== undefined && daemon.pid != null) {
                        if (plist.includes(daemon.pid)) {
                            result.dmn.working += 1;
                            result.dmn.pids.push(daemon.pid);
                        }
                    }
                }
            }
        }
        //console.log('SVC_DAEMONS: ' + result.dmn.working + ' / ' + result.dmn.total);
        if (result.dmn.total == 0) {
            result.status = (!svc_autorun) ? this.statusDict.disabled : this.statusDict.stopped;
        } else {
            result.status = (result.dmn.inited) ? this.statusDict.started : this.statusDict.running;
        }
        return result;
    },

    /* ---------- Shared by the Strategy and Settings pages ---------- */

    // Comma-separated ports and ranges: "80,443,50000-50100". Empty is allowed when allow_empty is set.
    validatePorts: function(value, allow_empty = true)
    {
        value = (value || '').trim();
        if (value === '') {
            return allow_empty ? true : _('Enter at least one port');
        }
        for (let part of value.split(',')) {
            let m = part.trim().match(/^(\d{1,5})(?:-(\d{1,5}))?$/);
            if (!m) {
                return _('Use ports or ranges separated by commas, e.g. 80,443 or 50000-50100');
            }
            let lo = parseInt(m[1], 10);
            let hi = (m[2] !== undefined) ? parseInt(m[2], 10) : lo;
            if (lo > 65535 || hi > 65535 || lo > hi) {
                return _('Invalid port or range: %s').format(part.trim());
            }
        }
        return true;
    },

    validateMark: function(value)
    {
        return /^0x[0-9a-fA-F]{1,8}$/.test((value || '').trim()) ? true : _('Use a hexadecimal mark, e.g. 0x40000000');
    },

    // Option builders for a form.NamedSection. tab = null puts the option outside of tabs.
    formHelpers: function(s, form)
    {
        const app = this.appName;
        const tools = this;
        const add = (tab, type, name, title, descr) => tab
            ? s.taboption(tab, type, name, title, descr)
            : s.option(type, name, title, descr);
        return {
            add: add,

            // full-width sub-heading
            heading: function(tab, id, text, descr = null) {
                let o = add(tab, form.DummyValue, '_hdr_' + id);
                o.rawhtml = true;
                o.default = '<div class="zp-subhead">' + text + '</div>'
                    + (descr ? '<div class="cbi-section-descr">' + descr + '</div>' : '');
                return o;
            },

            // full-width block built by render_fn() -> DOM node
            block: function(tab, id, render_fn) {
                let o = add(tab, form.DummyValue, '_blk_' + id);
                o.renderWidget = function() { return E('div', { 'class': 'zp-full' }, render_fn()); };
                o.write = function() { };
                o.remove = function() { };
                return o;
            },

            // Flag stored inverted in uci (DISABLE_xxx = 1 means "off")
            invertedFlag: function(tab, param, title, descr, def_enabled) {
                let o = add(tab, form.Flag, param, title, descr);
                o.rmempty = false;
                o.default = def_enabled ? '1' : '0';
                o.validate = function(section_id, value) { return true; };
                o.load = function(section_id) {
                    let v = uci.get(app, section_id, param);
                    if (v == null) {
                        return def_enabled ? '1' : '0';
                    }
                    return (v === '1') ? '0' : '1';
                };
                o.write = function(section_id, value) {
                    return uci.set(app, section_id, param, value === '1' ? '0' : '1');
                };
                return o;
            },

            // Text option where empty is stored as "\t" (the package treats "\t" as empty)
            tabEmptyValue: function(tab, param, title, descr, validator) {
                let o = add(tab, form.Value, param, title, descr);
                o.rmempty = false;
                o.optional = true;
                o.load = function(section_id) {
                    let v = uci.get(app, section_id, param);
                    return (v == null) ? '' : v.trim();
                };
                o.validate = function(section_id, value) {
                    return validator ? validator(value) : true;
                };
                o.write = function(section_id, value) {
                    value = (value == null) ? '' : value.trim();
                    return uci.set(app, section_id, param, value === '' ? '\t' : value);
                };
                o.remove = function(section_id) {
                    let cur = uci.get(app, section_id, param);
                    if (cur == null || cur.trim() !== '') {   // avoid a fake change on every save
                        return uci.set(app, section_id, param, '\t');
                    }
                };
                return o;
            },

            // One row with several file buttons: files = [ [ label, path, dlg ] ]
            fileBtns: function(tab, id, title, files, descr = null) {
                let o = add(tab, form.DummyValue, id, title, descr);
                o.rawhtml = true;
                o.renderWidget = function() {
                    return E('div', { 'class': 'zp-file-btns' }, files.map(([ label, file, dlg ]) =>
                        E('button', { 'class': 'btn cbi-button-edit', 'type': 'button', 'title': file,
                            'click': () => new tools.fileEditDialog(Object.assign({
                                file: file, title: title + ': ' + label, rows: 15, restart: null,
                            }, dlg || { })).show() }, label)));
                };
                o.write = function() { };
                o.remove = function() { };
                return o;
            },

            // Button that opens a text file on the router in an editor dialog
            fileBtn: function(tab, id, title, file, dlg) {
                let o = add(tab, form.Button, id, title);
                o.inputtitle = _('Edit');
                o.inputstyle = 'edit btn';
                o.description = (dlg.hint ? dlg.hint + '<br/>' : '') + '<span class="zp-path">' + file + '</span>';
                o.onclick = () => new tools.fileEditDialog(Object.assign({
                    file: file,
                    title: title,
                    rows: 15,
                    restart: dlg.kind ? () => tools.serviceActionEx('restart') : null,
                }, dlg)).show();
                return o;
            },
        };
    },

    // Same "Save & Apply" for every form page: apply, then restart the service if it runs
    saveApplyRestart: function(view, ev, mode, svc_info)
    {
        return view.handleSave(ev).then(() => {
            if (this.checkUnsavedChanges()) {
                ui.changes.apply(mode == '0');
                this.setDefferedAction('restart', svc_info);
            } else if (svc_info?.dmn.inited) {
                this.serviceActionEx('restart');
            }
        });
    },

    // zapret lines of the system log (init script, procd, "Strategy applied"), newest last.
    // One logread call; filtering here keeps it independent of the logread flavour.
    getRecentLog: function(max = 12)
    {
        return L.resolveDefault(fs.exec('/sbin/logread', [ '-l', '400' ]), null).then(res => {
            if (!res || typeof(res.stdout) !== 'string') {
                return null;
            }
            let out = [ ];
            const re = new RegExp(this.appName + '|nfqws', 'i');
            for (const line of res.stdout.split('\n')) {
                if (!re.test(line)) {
                    continue;
                }
                // "Mon Dec  1 10:15:01 2026 daemon.notice ZAPRET: Strategy VN_Viettel applied"
                let m = line.match(/^\w{3} \w{3} +\d+ (\d\d:\d\d:\d\d) \d{4} \S+\.(\w+) (.*)$/);
                if (m) {
                    out.push({ time: m[1], level: m[2], text: m[3] });
                } else if (line.trim()) {
                    out.push({ time: '', level: 'info', text: line.trim() });
                }
            }
            return out.slice(-max);
        });
    },

    /* ---------- Service page dashboard ---------- */

    // One cheap read per poll: kernel counters only, no extra processes besides cat.
    statPaths: function(pids = [ ]) {
        let paths = [ '/proc/uptime', '/proc/loadavg', '/proc/meminfo', '/proc/net/netfilter/nfnetlink_queue' ];
        for (const pid of pids) {
            paths.push('/proc/' + pid + '/stat', '/proc/' + pid + '/status');
        }
        return paths;
    },

    getStats: function(pids = [ ]) {
        // cat exits non-zero when a file is missing (no queue yet, daemon gone); the rest is still usable
        return L.resolveDefault(fs.exec('/bin/cat', this.statPaths(pids)), null).then(res => {
            return (res && typeof(res.stdout) === 'string') ? this.parseStats(res.stdout) : null;
        });
    },

    parseStats: function(text) {
        let st = { uptime: null, load: null, mem_total: 0, mem_avail: 0, queue: null, rss_kb: 0, started: [ ] };
        for (const line of text.split('\n')) {
            let m;
            if ((m = line.match(/^(\d+\.\d+) \d+\.\d+$/))) {
                st.uptime = parseFloat(m[1]);
            } else if ((m = line.match(/^(\d+\.\d+) (\d+\.\d+) (\d+\.\d+) \d+\/\d+ \d+$/))) {
                st.load = [ m[1], m[2], m[3] ];
            } else if ((m = line.match(/^MemTotal:\s+(\d+) kB/))) {
                st.mem_total = +m[1];
            } else if ((m = line.match(/^MemAvailable:\s+(\d+) kB/))) {
                st.mem_avail = +m[1];
            } else if ((m = line.match(/^\s*(\d+)\s+\d+\s+\d+\s+\d+\s+\d+\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+\s*$/))) {
                // nfnetlink_queue: num portid waiting mode range queue_dropped user_dropped id_sequence 1
                if (!st.queue) {
                    st.queue = { packets: 0, dropped: 0 };
                }
                st.queue.packets += +m[4];
                st.queue.dropped += +m[2] + +m[3];
            } else if ((m = line.match(/^VmRSS:\s+(\d+) kB/))) {
                st.rss_kb += +m[1];
            } else if ((m = line.match(/^\d+ \(.*\) (.*)$/))) {
                // /proc/<pid>/stat: field 22 (starttime, clock ticks) is the 20th after the comm
                let f = m[1].split(' ');
                if (f.length > 19) {
                    st.started.push(+f[19] / 100);
                }
            }
        }
        return st;
    },

    // Ports (and ranges) from a list like "80,443,1000-2000" -> [[80,80],[443,443],[1000,2000]]
    portRanges: function(str) {
        let out = [ ];
        for (const p of (str || '').split(',')) {
            let m = p.trim().match(/^(\d+)(?:-(\d+))?$/);
            if (m) {
                out.push([ +m[1], +(m[2] || m[1]) ]);
            }
        }
        return out;
    },

    // Entries of `ports` that no --filter-tcp / --filter-udp rule of the strategy uses.
    // Returns null when some rule has no port filter at all (it takes every port).
    unusedPorts: function(ports, opt, proto) {
        let rules = [ ];
        for (const profile of (opt || '').split(/(?:^|\s)--new(?=\s|$)/)) {
            if (!/--filter-(tcp|udp|l7|l3)/.test(profile) && /--(dpi|lua)-desync/.test(profile)) {
                return null;   // catch-all profile
            }
            let re = new RegExp('--filter-' + proto + '=([0-9,-]+)', 'g');
            let m;
            while ((m = re.exec(profile)) !== null) {
                rules.push(...this.portRanges(m[1]));
            }
        }
        let unused = [ ];
        for (const p of (ports || '').split(',')) {
            let r = this.portRanges(p)[0];
            if (r && !rules.some(x => x[0] <= r[0] && r[1] <= x[1])) {
                unused.push(p.trim());
            }
        }
        return unused;
    },

    fmtNum: function(n) {
        if (n >= 1e9) return (n / 1e9).toFixed(1) + 'G';
        if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
        if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
        return '' + n;
    },

    fmtMB: function(kb) {
        return (kb / 1024).toFixed(kb < 10240 ? 1 : 0) + ' MB';
    },

    fmtDuration: function(sec) {
        sec = Math.max(0, Math.floor(sec));
        let d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
        if (d > 0) return _('%d d %d h').format(d, h);
        if (h > 0) return _('%d h %d min').format(h, m);
        if (m > 0) return _('%d min').format(m);
        return _('%d s').format(sec);
    },

    // Tiny inline SVG line chart; values >= 0
    sparkline: function(values, w = 140, h = 32) {
        if (!values || values.length < 2) {
            return '';
        }
        let max = Math.max(1, ...values);
        let step = w / (values.length - 1);
        let pts = values.map((v, i) => (i * step).toFixed(1) + ',' + (h - 2 - (v / max) * (h - 4)).toFixed(1)).join(' ');
        return `<svg class="zp-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">`
            + `<polyline points="0,${h} ${pts} ${w},${h}" class="fill"/><polyline points="${pts}" class="line"/></svg>`;
    },

    // where each health check is fixed: [ page, Settings tab, link text ]
    fixLinks: {
        strategy : [ 'strategy', null,           () => _('Open Strategy') ],
        settings : [ 'settings', null,           () => _('Open Settings') ],
        general  : [ 'settings', 'main_settings', () => _('Open Settings') ],
        lists    : [ 'settings', 'hostlist_tab',  () => _('Open host lists') ],
        advanced : [ 'settings', 'advanced_tab',  () => _('Open Settings') ],
    },

    // URL of a page of this app; tab = Settings tab to open (read by settings.js)
    settingsUrl: function(page, tab = null) {
        return L.url('admin', 'services', this.appName, page) + (tab ? '?tab=' + tab : '');
    },

    /* ---------- a list in the nfqws options (Settings → Host lists) ---------- */

    // options text -> profiles (arrays of lines); "--new" alone on a line separates them
    optProfiles: function(opt) {
        let out = [ [ ] ];
        for (const line of (opt || '').replace(/\r/g, '').split('\n')) {
            if (line.trim() === '--new') {
                out.push([ ]);
            } else {
                out[out.length - 1].push(line);
            }
        }
        return out;
    },

    optJoin: function(profiles) {
        return profiles.map(p => p.join('\n')).join('\n--new\n');
    },

    // a profile that selects traffic by a list (without one it would catch everything)
    optHasListFilter: function(lines) {
        return lines.some(l => /<HOSTLIST(_NOAUTO)?>|--hostlist=|--hostlist-domains=|--ipset=|--ipset-ip=/.test(l));
    },

    // New profiles for a list: a copy of each profile that uses <HOSTLIST>, with the list instead.
    // -> { opt, rules: [ text ] } or null when no profile uses <HOSTLIST>
    optAddList: function(opt, file, kind) {
        let arg = ((kind === 'ips') ? '--ipset=' : '--hostlist=') + file;
        let rules = [ ];
        for (const p of this.optProfiles(opt)) {
            if (!p.some(l => /<HOSTLIST(_NOAUTO)?>/.test(l))) {
                continue;
            }
            let lines = p.filter(l => !/^\s*--comment=Strategy__/.test(l))
                .map(l => l.replace(/<HOSTLIST(_NOAUTO)?>/g, arg).trim())
                .filter(l => l !== '');
            rules.push(lines.join('\n'));
        }
        if (!rules.length) {
            return null;
        }
        let base = (opt || '').replace(/\s+$/, '');
        return { opt: '\n' + base.replace(/^\s+/, '') + '\n\n' + rules.map(r => '--new\n' + r).join('\n\n') + '\n', rules: rules };
    },

    // Take a list out of the options: its argument is removed; a profile left without any list
    // filter is removed as a whole. -> { opt, removed_profiles, removed_args }
    optRemoveList: function(opt, file) {
        const esc = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('\\s*--(hostlist|ipset)=' + esc + '(?=\\s|$)', 'g');
        let profiles = this.optProfiles(opt);
        let keep = [ ], carry = [ ], removed_profiles = 0, removed_args = 0;
        profiles.forEach((p, i) => {
            if (!p.some(l => re.test(l))) {
                re.lastIndex = 0;
                keep.push(carry.concat(p));
                carry = [ ];
                return;
            }
            re.lastIndex = 0;
            let lines = p.map(l => {
                let n = l.replace(re, '');
                if (n !== l) {
                    removed_args++;
                    return n.trim() === '' ? null : n;
                }
                return l;
            }).filter(l => l !== null);
            if (this.optHasListFilter(lines)) {
                keep.push(carry.concat(lines));
                carry = [ ];
            } else {
                removed_profiles++;
                // keep the "--comment=Strategy__..." header of the first profile
                carry = carry.concat(lines.filter(l => /^\s*--comment=/.test(l)));
            }
        });
        if (carry.length) {
            keep.length ? keep[keep.length - 1].push(...carry) : keep.push(carry);
        }
        let out = this.optJoin(keep).replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
        return { opt: '\n' + out.replace(/^\s+/, '') + '\n', removed_profiles: removed_profiles, removed_args: removed_args };
    },

    // Things worth a look, derived from the config and the counters. [ {level, text, page} ]
    // page = where it is fixed: 'strategy', 'settings' (Control tab) or a Settings tab ('general', 'lists', 'advanced')
    healthChecks: function(svcinfo, cfg, stats, extra = { }) {
        let out = [ ];
        const add = (level, text, page = null) => out.push({ level: level, text: text, page: page });
        if (!cfg || typeof(cfg) !== 'object') {
            return out;
        }
        let opt = this.cfgStr(cfg, this.nfqParam('OPT'));
        let tcp = this.cfgStr(cfg, this.nfqParam('PORTS_TCP'));
        let udp = this.cfgStr(cfg, this.nfqParam('PORTS_UDP'));
        let tcp_pkt = this.cfgStr(cfg, this.nfqParam('TCP_PKT_OUT')) || '0';
        let udp_pkt = this.cfgStr(cfg, this.nfqParam('UDP_PKT_OUT')) || '0';

        if (this.cfgStr(cfg, this.nfqParam('ENABLE')) === '0') {
            add('err', _('NFQWS is turned off in Settings → Advanced, so nothing is bypassed.'), 'advanced');
        }
        if (!opt) {
            add('err', _('No strategy is set. Pick a preset on the Strategy page.'), 'strategy');
        }
        if (!tcp || tcp_pkt === '0') {
            add('warn', _('No TCP port is queued (empty port list or 0 packets), so HTTP/HTTPS is not bypassed.'), 'strategy');
        } else if (opt) {
            let un = this.unusedPorts(tcp, opt, 'tcp');
            if (un && un.length) {
                add('warn', _('TCP ports %s are queued but no rule of the strategy uses them. Remove them to save CPU.').format(un.join(', ')), 'strategy');
            }
        }
        if (udp && udp_pkt !== '0' && opt) {
            let un = this.unusedPorts(udp, opt, 'udp');
            if (un && un.length) {
                add('warn', _('UDP ports %s are queued but no rule of the strategy uses them. Remove them to save CPU.').format(un.join(', ')), 'strategy');
            }
        }
        if (this.cfgStr(cfg, 'MODE_FILTER') === 'autohostlist' && (this.cfgStr(cfg, this.nfqParam('TCP_PKT_IN')) || '0') === '0') {
            add('warn', _('AutoHostList is on but "TCP packets in" is 0, so it never sees a failure and adds nothing.'), 'strategy');
        }
        if (stats?.queue && stats.queue.dropped > 0) {
            add('warn', _('%s packets were dropped in the queue: the router could not keep up.').format(this.fmtNum(stats.queue.dropped)));
        }
        // 5%: small routers often sit at 8-10% free and run zapret fine
        if (stats?.mem_total && stats.mem_avail / stats.mem_total < 0.05) {
            add('warn', _('The router has little free RAM left (%s).').format(this.fmtMB(stats.mem_avail)));
        }
        if (this.cfgStr(cfg, 'DAEMON_LOG_ENABLE') === '1') {
            add('info', _('Daemon logging is on. Turn it off when you are done: it costs CPU and RAM.'), 'general');
        }
        if (svcinfo && typeof(svcinfo) === 'object' && svcinfo.autorun === false) {
            add('info', _('The service does not start at boot.'), 'settings');
        }
        if (extra.ver_mismatch) {
            add('warn', _('LuCI app version %s does not match the package version. Reinstall both packages.').format(extra.ver_mismatch));
        }
        return out;
    },

    // { file: { count, preview: [ first entries ] } } for the Host lists tab.
    // Two busybox calls for all files; a missing file just has count 0.
    getListsInfo: function(files, preview_max = 4) {
        const skip = '^[[:space:]]*(#|$)';
        const split = (line) => { let i = line.indexOf(':'); return (i < 0) ? null : [ line.slice(0, i), line.slice(i + 1) ]; };
        let info = { };
        for (const f of files) {
            info[f] = { count: 0, preview: [ ] };
        }
        return Promise.all([
            L.resolveDefault(fs.exec('/bin/busybox', [ 'grep', '-c', '-v', '-E', skip ].concat(files)), null),
            L.resolveDefault(fs.exec('/bin/busybox', [ 'grep', '-H', '-v', '-m', '' + preview_max, '-E', skip ].concat(files)), null),
        ]).then(([ cnt, pre ]) => {
            for (const line of ((cnt && cnt.stdout) || '').split('\n')) {
                let p = split(line);
                if (p && info[p[0]])
                    info[p[0]].count = parseInt(p[1]) || 0;
            }
            for (const line of ((pre && pre.stdout) || '').split('\n')) {
                let p = split(line);
                if (p && info[p[0]] && info[p[0]].preview.length < preview_max)
                    info[p[0]].preview.push(p[1].trim());
            }
            if (files.length === 1 && cnt && /^\d+\s*$/.test(cnt.stdout || '')) {   // one file: grep prints no name
                info[files[0]].count = parseInt(cnt.stdout) || 0;
            }
            return info;
        });
    },

    // Entries in the user host list and the auto list (comments and blank lines skipped). Called on load and after edits only.
    getHostCounts: function() {
        let args = [ 'grep', '-c', '-v', '-E', '^[[:space:]]*(#|$)', this.hostsUserFN, this.autoHostListFN ];
        return L.resolveDefault(fs.exec('/bin/busybox', args), null).then(res => {
            let r = { hosts: null, auto_hosts: 0 };
            if (!res || typeof(res.stdout) !== 'string') {
                return r;
            }
            r.hosts = 0;
            for (const line of res.stdout.split('\n')) {
                let i = line.lastIndexOf(':');
                if (i < 0) {
                    continue;
                }
                let n = parseInt(line.slice(i + 1)) || 0;
                if (line.slice(0, i) === this.hostsUserFN) {
                    r.hosts = n;
                } else if (line.slice(0, i) === this.autoHostListFN) {
                    r.auto_hosts = n;
                }
            }
            return r;
        });
    },

    // Hero line: state, strategy, uptime. Returns { cls, title, sub }
    makeHero: function(svcinfo, cfg, stats) {
        let state = 'unknown', title = _('Unknown');
        if (typeof(svcinfo) == 'object' && svcinfo?.autorun !== undefined) {
            if (!svcinfo.dmn.inited) {
                state = 'stopped'; title = _('Stopped');
            } else if (!svcinfo.dmn.working) {
                state = 'starting'; title = _('Starting');
            } else {
                state = 'running'; title = _('Bypassing DPI');
            }
        }
        let sub = [ ];
        let strat = cfg ? this.getCurrentStrat(cfg) : '';
        sub.push(_('Strategy') + ': <b>' + (strat ? this.escapeHtml(strat) : _('Not set')) + '</b>');
        if (state === 'running') {
            sub.push(_('Daemons: %d of %d working').format(svcinfo.dmn.working, svcinfo.dmn.total));
            if (stats?.uptime && stats.started.length) {
                sub.push(_('Running for %s').format(this.fmtDuration(stats.uptime - Math.min(...stats.started))));
            }
        }
        return { cls: state, title: title, sub: sub.join(' · ') };
    },

    // HTML for the dashboard body (tiles, running config, checks). cfg = uci section 'config' (may be null).
    // stats = parseStats() result or null; extra = { rate, history, hosts, auto_hosts, pkg_arch, version, ver_mismatch }
    makeStatusString: function(svcinfo, pkg_arch, cfg = null, stats = null, extra = { }) {
        const esc = (s) => this.escapeHtml(s);
        const tile = (label, value, sub = '', chart = '') => `
            <div class="zp-tile">
                <div class="zp-tile-label">${label}</div>
                <div class="zp-tile-value">${value}</div>
                ${sub ? `<div class="zp-tile-sub">${sub}</div>` : ''}
                ${chart}
            </div>`;
        const na = '<span class="zp-dim">—</span>';
        let running = (typeof(svcinfo) == 'object' && svcinfo?.dmn?.working > 0);

        // tiles
        let out = '<div class="zp-tiles">';
        if (stats?.queue) {
            let rate = (extra.rate != null && running) ? _('%s packets/s').format(this.fmtNum(Math.round(extra.rate))) : '';
            out += tile(_('Packets through nfqws'), this.fmtNum(stats.queue.packets),
                [ rate, stats.queue.dropped ? _('dropped: %s').format(this.fmtNum(stats.queue.dropped)) : '' ].filter(x => x).join(' · '),
                this.sparkline(extra.history));
        } else {
            out += tile(_('Packets through nfqws'), na, running ? '' : _('The service is not running.'));
        }
        if (extra.hosts != null) {
            let sub = (extra.auto_hosts) ? _('+ %d added automatically').format(extra.auto_hosts) : _('in your bypass list');
            out += tile(_('Domains'), '' + extra.hosts, sub);
        } else {
            out += tile(_('Domains'), na);
        }
        if (stats && (stats.rss_kb || stats.mem_total)) {
            out += tile(_('nfqws memory'), stats.rss_kb ? this.fmtMB(stats.rss_kb) : na,
                stats.mem_total ? _('Router: %s free of %s').format(this.fmtMB(stats.mem_avail), this.fmtMB(stats.mem_total)) : '');
        } else {
            out += tile(_('nfqws memory'), na);
        }
        if (stats?.load) {
            out += tile(_('Router load'), esc(stats.load[0]),
                _('1 / 5 / 15 min: %s').format(stats.load.map(esc).join(' / ')));
        } else {
            out += tile(_('Router load'), na);
        }
        out += '</div>';

        // running config + checks
        out += '<div class="zp-cols">';
        out += '<div class="zp-panel"><div class="zp-panel-title">' + _('Running configuration') + '</div><dl class="zp-kv">';
        const kv = (k, v) => { out += `<dt>${k}</dt><dd>${v}</dd>`; };
        if (cfg && typeof(cfg) === 'object') {
            let tcp = this.cfgStr(cfg, this.nfqParam('PORTS_TCP'));
            let udp = this.cfgStr(cfg, this.nfqParam('PORTS_UDP'));
            let tcp_pkt = this.cfgStr(cfg, this.nfqParam('TCP_PKT_OUT')) || '0';
            let udp_pkt = this.cfgStr(cfg, this.nfqParam('UDP_PKT_OUT')) || '0';
            // ", " lets a long list wrap between ports instead of inside a number
            const ports = (p, pkt) => (p && pkt !== '0') ? esc(p.replace(/\s*,\s*/g, ', ')) : '<span class="zp-dim">' + _('off') + '</span>';
            let mode = this.cfgStr(cfg, 'MODE_FILTER');
            let mode_names = {
                'none'         : _('All traffic'),
                'ipset'        : _('IP list'),
                'hostlist'     : _('Host list'),
                'autohostlist' : _('Host list + AutoHostList'),
            };
            let ipv = [ ];
            if (this.cfgStr(cfg, 'DISABLE_IPV4') !== '1') ipv.push('IPv4');
            if (this.cfgStr(cfg, 'DISABLE_IPV6') !== '1') ipv.push('IPv6');
            let fw = [ this.cfgStr(cfg, 'FWTYPE') || 'nftables' ];
            if (this.cfgStr(cfg, 'POSTNAT') === '1') fw.push('POSTNAT');
            fw.push('offload: ' + (this.cfgStr(cfg, 'FLOWOFFLOAD') || '-'));

            kv(_('TCP ports'), ports(tcp, tcp_pkt));
            kv(_('UDP ports'), ports(udp, udp_pkt));
            kv(_('Packets per connection'), _('first %s TCP / %s UDP').format(esc(tcp_pkt), esc(udp_pkt)));
            kv(_('Filter mode'), esc(mode_names[mode] || mode || '-'));
            kv(_('Protocols'), ipv.length ? ipv.join(' + ') : '<span class="zp-dim">' + _('off') + '</span>');
            kv(_('Firewall'), esc(fw.join(' · ')));
        }
        kv(_('Start at boot'), (svcinfo?.autorun) ? _('Enabled') : _('Disabled'));
        kv(_('Version'), esc((extra.version || '-') + ' · ' + (pkg_arch || '-')));
        out += '</dl></div>';

        let checks = this.healthChecks(svcinfo, cfg, stats, extra);
        const fix = (page) => {
            let link = this.fixLinks[page];
            return link ? ` <a class="zp-fix" href="${this.settingsUrl(link[0], link[1])}">${link[2]()} →</a>` : '';
        };
        out += '<div class="zp-panel"><div class="zp-panel-title">' + _('Worth a look') + '</div><ul class="zp-checks">';
        if (!checks.length) {
            out += '<li class="ok">' + _('Everything looks fine.') + '</li>';
        }
        for (const c of checks) {
            out += `<li class="${c.level}">${esc(c.text)}${fix(c.page)}</li>`;
        }
        // standing tip: the most common task
        out += '<li class="tip">' + _('A site still does not open? Add it to the bypass list.') + fix('lists') + '</li>';
        out += '</ul></div></div>';
        return out;
    },
    
    getLineCount: function(mstr) {
        let count = 0;
        let c = '\n'.charAt(0);
        for (let i = 0; i < mstr.length; ++i) {
            if (c === mstr.charAt(i)) {
                ++count;
            }
        }
        return count;
    },

    fileEditDialog: baseclass.extend({
        __init__: function(opts = {})
        {
            Object.assign(this, {
                file: '',
                title: '',
                desc: '',
                aux: '',
                rows: 10,
                callback: null,
                file_exists: false,
                setperm: 644,
                kind: null,      // 'domains' | 'ips' : list editor with quick add and checks
                restart: null,   // function: when set, show "Save and restart"
            }, opts);
        },

        load: function() {
            return L.resolveDefault(fs.read(this.file), '');
        },

        // Pasted URL, "*.example.com", "WWW.Example.com." -> "example.com". Returns null if not a hostname.
        normDomain: function(s) {
            s = s.trim().toLowerCase().replace(/^\*\./, '');
            if (s === '')
                return null;
            let host;
            try {
                host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : 'http://' + s).hostname;
            } catch(e) {
                return null;
            }
            host = host.replace(/\.$/, '').replace(/^www\./, '');
            // at least one dot: a bare word like "abc" is almost always a typo
            if (!/^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(host))
                return null;
            if (/^[\d.]+$/.test(host))
                return null;   // an IPv4 address belongs in an IP list
            return host;
        },

        normIp: function(s) {
            s = s.trim().toLowerCase();
            let m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\/(\d{1,2}))?$/);
            if (m) {
                if (m.slice(1, 5).some(x => +x > 255) || (m[6] !== undefined && +m[6] > 32))
                    return null;
                return s;
            }
            m = s.match(/^([0-9a-f:]+)(\/(\d{1,3}))?$/);
            if (m && m[1].includes(':') && (m[3] === undefined || +m[3] <= 128))
                return s;
            return null;
        },

        normEntry: function(s) {
            return (this.kind == 'ips') ? this.normIp(s) : this.normDomain(s);
        },

        // Count entries, duplicates and invalid lines; comments (#) and blank lines are ignored
        analyze: function(text) {
            let seen = new Set(), entries = 0, dups = 0, bad = [];
            text.split('\n').forEach((line, i) => {
                let t = line.trim();
                if (t === '' || t[0] === '#')
                    return;
                let n = this.normEntry(t);
                if (n === null || n !== t.toLowerCase()) {
                    bad.push(i + 1);
                }
                let key = (n === null) ? t : n;
                if (seen.has(key)) {
                    dups++;
                } else {
                    seen.add(key);
                    entries++;
                }
            });
            return { entries: entries, dups: dups, bad: bad, seen: seen };
        },

        // Normalize every line, drop duplicates, keep comments and lines that cannot be fixed
        tidy: function(text) {
            let seen = new Set(), out = [], removed = 0, fixed = 0;
            text.split('\n').forEach(line => {
                let t = line.trim();
                if (t === '' || t[0] === '#') {
                    out.push(t);
                    return;
                }
                let n = this.normEntry(t);
                let v = (n === null) ? t : n;
                if (n !== null && n !== t)
                    fixed++;
                if (seen.has(v)) {
                    removed++;
                    return;
                }
                seen.add(v);
                out.push(v);
            });
            let res = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
            return { text: res ? res + '\n' : '', removed: removed, fixed: fixed };
        },

        updateInfo: function(msg) {
            if (!this.infoEl)
                return;
            let a = this.analyze(this.textEl.value);
            let parts = [ _('Entries: %d').format(a.entries) ];
            if (a.dups)
                parts.push(_('Duplicates: %d').format(a.dups));
            if (a.bad.length) {
                let lines = a.bad.slice(0, 5).join(', ') + (a.bad.length > 5 ? '…' : '');
                parts.push(_('Check lines: %s').format(lines));
            }
            this.infoEl.className = 'zp-list-info' + ((a.dups || a.bad.length) ? ' warn' : '');
            this.infoEl.textContent = parts.join(' · ');
            if (msg)
                { let m = E('div', { 'class': 'zp-list-msg' }); m.textContent = msg; this.infoEl.append(m); }   // msg holds user input: no HTML
        },

        // Add the entries found in raw (links, domains or IPs separated by spaces, commas or newlines)
        // to the list text. No DOM: used by the dialog and by the quick add on the Host lists tab.
        // -> { text, added: [ ], dup: [ ], bad: [ ] }
        addEntries: function(text, raw) {
            let have = this.analyze(text).seen;
            let added = [], dup = [], bad = [];
            // a domain list entry also covers its subdomains: "store.x.com" is already in via "x.com"
            let covered = (n) => {
                if (this.kind != 'domains')
                    return have.has(n) ? n : null;
                for (let d = n; d.includes('.'); d = d.slice(d.indexOf('.') + 1)) {
                    if (have.has(d))
                        return d;
                }
                return have.has(n.split('.').pop()) ? n.split('.').pop() : null;
            };
            raw.split(/[\s,;]+/).forEach(tok => {
                if (tok === '')
                    return;
                let n = this.normEntry(tok);
                let by = (n === null) ? null : covered(n);
                if (n === null) {
                    bad.push(tok);
                } else if (by) {
                    dup.push((by == n) ? n : n + ' (' + by + ')');
                } else {
                    have.add(n);
                    added.push(n);
                }
            });
            if (added.length) {
                if (text !== '' && !text.endsWith('\n'))
                    text += '\n';
                text += added.join('\n') + '\n';
            }
            return { text: text, added: added, dup: dup, bad: bad };
        },

        // "Added: … · Already in the list: … · Not valid: …"
        addSummary: function(r) {
            let msg = [];
            if (r.added.length)
                msg.push(_('Added: %s').format(r.added.join(', ')));
            if (r.dup.length)
                msg.push(_('Already in the list: %s').format(r.dup.join(', ')));
            if (r.bad.length)
                msg.push(_('Not valid: %s').format(r.bad.join(', ')));
            return msg.join(' · ');
        },

        handleQuickAdd: function() {
            let raw = this.addEl.value.trim();
            if (raw === '')
                return;
            let r = this.addEntries(this.textEl.value, raw);
            if (r.added.length) {
                this.textEl.value = r.text;
                this.textEl.scrollTop = this.textEl.scrollHeight;
            }
            this.addEl.value = r.bad.join(' ');
            this.addEl.focus();
            this.updateInfo(this.addSummary(r));
        },

        handleTidy: function() {
            let r = this.tidy(this.textEl.value);
            this.textEl.value = r.text;
            let msg = (r.removed || r.fixed)
                ? _('Removed duplicates: %d, fixed entries: %d').format(r.removed, r.fixed)
                : _('Nothing to tidy.');
            this.updateInfo(msg);
        },

        render: function(content) {
            let descr = this.desc || '';
            if (this.aux)
                descr += '<br />' + this.aux;

            this.textEl = E('textarea', {
                'id': 'widget.modal_content',
                'class': 'cbi-input-textarea zp-mono',
                'rows': this.rows,
                'wrap': 'off',
                'spellcheck': 'false',
            }, content);
            this.infoEl = null;

            let body = [
                descr ? E('div', { 'class': 'cbi-section-descr' }, descr) : E('span'),
                E('div', { 'class': 'zp-path' }, this.file),
            ];
            if (this.kind) {
                this.addEl = E('input', {
                    'type': 'text',
                    'class': 'cbi-input-text',
                    'spellcheck': 'false',
                    'autocomplete': 'off',
                    'placeholder': (this.kind == 'ips')
                        ? _('IP address or subnet, e.g. 34.217.90.52 or 128.199.0.0/16')
                        : _('Paste a link or a domain, e.g. https://store.steampowered.com/app/730'),
                    'keydown': (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); this.handleQuickAdd(); } },
                });
                this.infoEl = E('div', { 'class': 'zp-list-info' });
                this.textEl.addEventListener('input', () => this.updateInfo());
                body.push(
                    E('div', { 'class': 'zp-quick-add' }, [
                        this.addEl,
                        E('button', {
                            'class': 'btn cbi-button-add',
                            'click': () => this.handleQuickAdd(),
                        }, _('Add')),
                    ]),
                    (this.kind == 'domains')
                        ? E('div', { 'class': 'zp-hint' },
                            _('The domain is taken from the link and "www." is dropped. A domain also covers its subdomains.'))
                        : E('span'),
                );
            }
            body.push(E('p', {}, this.textEl));
            if (this.infoEl) {
                body.push(E('div', { 'class': 'zp-list-bar' }, [
                    this.infoEl,
                    E('button', {
                        'class': 'btn',
                        'click': () => this.handleTidy(),
                    }, _('Tidy up')),
                ]));
            }

            let save_btns = [
                E('button', {
                    'id': 'btn_save',
                    'class': 'btn cbi-button-positive important',
                    'click': ui.createHandlerFn(this, this.handleSaveAdv),
                }, _('Save')),
            ];
            if (this.restart) {
                save_btns.push(E('button', {
                    'class': 'btn cbi-button-apply important',
                    'click': ui.createHandlerFn(this, (ev) => this.handleSaveAdv(ev, true)),
                }, _('Save and restart')));
            }

            ui.showModal(this.title, [
                E('div', { 'class': 'cbi-section' }, body),
                E('div', { 'class': 'zp-modal-foot' }, [
                    E('button', {
                        'class': 'btn',
                        'click': ui.hideModal,
                    }, _('Dismiss')),
                    E('div', {}, save_btns),
                ]),
            ]);
            this.updateInfo();
            if (this.addEl)
                this.addEl.focus();
        },

        writeAdv: async function(fileName, data, chunkSize = 8000)
        {
            let tmpFile = fileName + '.tmp';
            try {
                for (let wsize = 0; wsize <= data.length; wsize += chunkSize) {
                    let chunk = data.slice(wsize, wsize + chunkSize);
                    if (wsize > 0 && chunk.length == 0) {
                        break;  // EOF
                    }
                    chunk = chunk.replace(/'/g, `'\"'\"'`);
                    let teeArg = (wsize === 0) ? '' : '-a';
                    let cmd = `printf %s '${chunk}' | tee ${teeArg} '${tmpFile}'`;
                    let res = await fs.exec('/bin/busybox', [ 'sh', '-c', cmd ]);
                    if (res.code !== 0) {
                        throw new Error('tee failed, rc = ' + res.code);
                    }
                }
                if (this.setperm) {
                    let res = await fs.exec('/bin/busybox', [ 'chmod', '' + this.setperm, tmpFile ]);
                    if (res.code != 0) {
                        throw new Error('chmod failed, rc = ' + res.code);
                    }
                }
                let res = await fs.exec('/bin/busybox', [ 'mv', '-f', tmpFile, fileName ]);
                if (res.code != 0) {
                    throw new Error('mv failed, rc = ' + res.code);
                }
            } catch(e) {
                try {
                    await fs.exec('/bin/busybox', [ 'rm', '-f', tmpFile ]);
                } catch(e2) {
                    // nothing
                }
                throw e;
            }
            return fs.stat(fileName);
        },

        handleSaveAdv: async function(ev, restart = false)
        {
            let txt = document.getElementById('widget.modal_content');
            let value = txt.value.trim().replace(/\r\n/g, '\n');
            if (value.length > 0) {
                value += '\n';
            }
            return this.writeAdv(this.file, value).then(async rc => {
                txt.value = value;
                if (restart && this.restart) {
                    await this.restart();
                    ui.addNotification(null, E('p', _('Contents have been saved. The service was restarted.')), 'info');
                } else {
                    ui.addNotification(null, E('p', _('Contents have been saved.')), 'info');
                }
                if (this.callback) {
                    return this.callback(rc);
                }
            }).catch(e => {
                ui.addNotification(null, E('p', _('Unable to save the contents') + ': %s'.format(e.message)));
            }).finally(() => {
                ui.hideModal();
            });
        },

        error: function(e) {
            if (!this.file_exists && e instanceof Error && e.name === 'NotFoundError') {
                return this.render();
            } else {
                ui.showModal(this.title, [
                    E('div', { 'class': 'cbi-section' },
                        E('p', {}, _('Unable to read the contents') + ': %s'.format(e.message))
                    ),
                    E('div', { 'class': 'right' },
                        E('button', {
                            'class': 'btn',
                            'click': ui.hideModal,
                        }, _('Dismiss'))
                    ),
                ]);
            }
        },

        show: function() {
            ui.showModal(null,
                E('p', { 'class': 'spinning' }, _('Loading'))
            );
            this.load().then(content => {
                ui.hideModal();
                return this.render(content);
            }).catch(e => {
                ui.hideModal();
                return this.error(e);
            });
        },
    }),

    longstrEditDialog: baseclass.extend({
        __init__: function(opts = {})
        {
            Object.assign(this, {
                cfgsec: '',
                cfgparam: '',
                title: '',
                desc: '',
                rows: 10,
                multiline: false  // may be 2
            }, opts);
            env_tools.load_env(this);
        },

        load: function() {
            let value = uci.get(this.appName, this.cfgsec, this.cfgparam);
            if (typeof(value) === 'string') {
                value = value.trim();
                if (this.multiline == 2) {
                    value = value.replace(/\n\t/g, "\n");
                    value = value.replace(/\n\t/g, "\n");
                    value = value.replace(/\n\t/g, "\n");
                    value = value.replace(/\n\t/g, "\n");
                    value = value.replace(/\n\t/g, "\n");
                    value = value.replace(/\n\t/g, "\n");
                    value = value.replace(/\n  --/g, "\n--");
                    value = value.replace(/\n --/g, "\n--");
                    value = value.replace(/ --/g, "\n--");
                }
            }
            return value;
        },

        render: function(content) {
            ui.showModal(this.title, [
                E('div', { 'class': 'cbi-section' }, [
                    this.desc ? E('div', { 'class': 'cbi-section-descr' }, this.desc) : '',
                    E('p', {},
                        E('textarea', {
                            'id': 'widget.modal_content',
                            'class': 'cbi-input-textarea zp-mono',
                            'rows': this.rows,
                            'wrap': 'off',
                            'spellcheck': 'false',
                        },
                        content)
                    ),
                ]),
                E('div', { 'class': 'right' }, [
                    E('button', {
                        'class': 'btn',
                        'click': ui.hideModal,
                    }, _('Dismiss')),
                    ' ',
                    E('button', {
                        'id': 'btn_save',
                        'class': 'btn cbi-button-positive important',
                        'click': ui.createHandlerFn(this, this.handleSaveAdv),
                    }, _('Save')),
                ]),
            ]);
        },

        handleSaveAdv: function(ev) {
            let txt = document.getElementById('widget.modal_content');
            let value = txt.value.trim();
            if (this.multiline) {
                value = value.replace(/\r/g, '');
                if (value != "" && value != "\t") {
                    value = '\n' + value + '\n';
                    if (this.multiline == 2) {
                        if (value.includes('"')) {
                            alert(_('Unable to save the contents') + ':\n' + _('text cannot contain quotes!'));
                            return false;
                        }
                        value = value.replace(/"/g, '');
                    }
                }
            } else {
                value = value.replace(/\r\n/g, ' ');
                value = value.replace(/\r/g, ' ');
                value = value.replace(/\n/g, ' ');
                value = value.trim();
            }
            if (value == "") {
                value = "\t";
            }
            value = value.replace(/˂/g, '<');
            value = value.replace(/˃/g, '>');
            try {
                let elem = document.getElementById("widget.cbid." + this.appName + ".config._" + this.cfgparam);
                if (elem) {
                    let val = value.trim();
                    elem.textContent = val;
                }
            } catch(e) {
                console.error('ERROR: cannot found elem for ' + this.cfgsec + '.' + this.cfgparam);
            }
            uci.set(this.appName, this.cfgsec, this.cfgparam, value);
            uci.save().then(ui.hideModal);
        },

        error: function(e) {
            let msg = (typeof(e) == 'object') ? e.message : ''+e;
            ui.showModal(this.title, [
                E('div', { 'class': 'cbi-section' },
                    E('p', {}, _('Unable to read the contents') + ': %s'.format(msg))
                ),
                E('div', { 'class': 'right' },
                    E('button', {
                        'class': 'btn',
                        'click': ui.hideModal,
                    }, _('Dismiss'))
                ),
            ]);
        },

        show: function() {
            ui.showModal(null,
                E('p', { 'class': 'spinning' }, _('Loading'))
            );
            L.resolveDefault(this.load(), null)
            .then(content => {
                ui.hideModal();
                return this.render(content);
            }).catch(e => {
                ui.hideModal();
                return this.error(e);
            })
        },
    }),

    isModalActive: function()
    {
        return document.body.classList.contains('modal-overlay-active');
    },

    execAndRead: async function({ cmd = [ ], log = '', logArea = null, callback = null, ctx = null, hiderow = [ ] } = {})
    {
        function appendLog(msg, end = '\n')
        {
            logArea.value += msg + end;
            logArea.scrollTop = logArea.scrollHeight;
        }
        function fixLogEnd()
        {
            if (logArea.value && logArea.value.slice(-1) != '\n') {
                appendLog('');
            }
        }
        let hide_rows = Array.isArray(hiderow) ? hiderow : [ hiderow ];
        const logFile = log;  // file for reading: '/tmp/zapret_pkg_install.log'
        const rcFile = logFile + '.rc';
        try {
            await fs.exec('/bin/busybox', [ 'rm', '-f', logFile ], null);
            await fs.exec('/bin/busybox', [ 'rm', '-f', rcFile  ], null);
            //appendLog('Output file cleared!');
        } catch (e) {
            return callback.call(ctx, 500, 'ERROR: Failed to clear output file');
        }
        let execRetCode = -1;
        let opt_list = [ logFile ];
        try {
            opt_list.push(...cmd);
            //console.log('script-exec.sh ... '+JSON.stringify(opt_list));
            fs.exec(this.appDir+'/script-exec.sh', opt_list, null)
            .then( (res) => {
                if (execRetCode < 0) {
                    execRetCode = res.code;
                    fixLogEnd();
                    if (res.code == 0) {
                        appendLog('Process started....');
                    } else {
                        if (res.stdout) appendLog(res.stdout);
                        appendLog('ERROR: process not executed! ret_code = '+res.code);
                    }
                }
            }).catch( (e) => { 
                console.log('ERROR: execAndRead: process not exec: '+e.message);
                execRetCode = -100;
            });
        } catch (e) {
            return callback.call(ctx, 520, 'ERROR: Failed on execute process: ' + e.message);
        }
        let lastLen = 0;
        let retCode = -2;  // rc file not found
        return await new Promise(async (resolve, reject) => {
            let ticks = 0;
            async function epoll()
            {
                ticks += 1;
                try {
                    if (retCode < 0) {
                        let rc = await fs.exec('/bin/cat', [ rcFile ], null);
                        if (rc.code != 0) {
                            if (ticks >= 2) {
                                console.log('ERROR: execAndRead: '+JSON.stringify(opt_list));
                                fixLogEnd();
                                resolve(callback.call(ctx, 542, 'ERROR: Failed on read process rc-file: code = ' + rc.code));
                                return;
                            }
                            console.log('WARN: execAndRead: read rc-file res.code = '+rc.code);
                        }
                        if (rc.code == 0) {
                            if (rc.stdout) {
                                retCode = parseInt(rc.stdout.trim(), 10);
                            } else {
                                retCode = -1;  // rc file exists, but empty
                            }
                        }
                        if (retCode <= -2) {
                            setTimeout(epoll, 500);
                            return;  // skip first step with error
                        }
                    }
                    let res = await fs.exec('/bin/cat', [ logFile ], null);
                    if (res.code != 0) {
                        fixLogEnd();
                        resolve(callback.call(ctx, 546, 'ERROR: Failed on read process log: code = ' + res.code));
                        return;
                    }
                    if (execRetCode < 0) {
                        execRetCode = 9999;
                        appendLog('Process started...');
                    }
                    if (res.code == 0 && res.stdout && res.stdout.length > lastLen) {
                        let log = res.stdout.slice(lastLen);
                        hide_rows.forEach(re => {
                            log = log.replace(re, '');
                        });                    
                        appendLog(log, '');
                        lastLen = res.stdout.length;
                    }
                    if (retCode >= 0) {
                        fixLogEnd();
                        if (retCode == 0 && res.stdout) {
                            resolve(callback.call(ctx, 0, res.stdout));
                            return;
                        }
                        resolve(callback.call(ctx, retCode, 'ERROR: Process failed with error ' + retCode));
                        return;
                    }
                    setTimeout(epoll, 500);
                } catch (e) {
                    let skip_err = false;
                    if (e.message?.includes('RPC call to file/exec failed with error -32000: Object not found')) {
                        skip_err = true;
                    }
                    if (e.message?.includes('XHR request timed out')) {
                        skip_err = true;
                    }
                    if (skip_err) {
                        console.warn('WARN: execAndRead: ' + e.message);
                        setTimeout(epoll, 500);
                        return;  // goto next epoll iteration
                    }
                    fixLogEnd();
                    let errtxt = 'ERROR: execAndRead: ' + e.message;
                    errtxt    += 'ERROR: execAndRead: ' + e.stack?.trim().split('\n')[0];
                    callback.call(ctx, 540, errtxt);
                    reject(e);
                }
            }
            epoll();
        });
    },

    POLLER: baseclass.extend({
        __init__: function(opts = { })
        {
            Object.assign(this, {
                interval: 1000, // milliseconds
                func: null,
                active: false,
                running: false,
            }, opts);
            env_tools.load_env(this);
            this.ticks = 0;
            this.timer = null;
            this.mode = 0;
        },

        init: function(func, interval = null)
        {
            this.func = func;
            if (interval) {
                this.interval = interval;
            }
        },

        start: function(delay = 0)
        {
            if (this.active) {
                return;
            }
            this.ticks = 0;
            this.active = true;
            if (delay === null) {
                this.step();
                delay = this.interval;
            }
            this.timer = window.setTimeout(this.step.bind(this), delay);
            return true;
        },

        stop: function()
        {
            this.active = false;
            if (this.timer) {
                window.clearTimeout(this.timer);
                this.timer = null;
            }
        },
        
        step: function()
        {
            if (!this.active) {
                return;
            }
            if (this.timer) {
                window.clearTimeout(this.timer);
            }
            if (this.mode == 1 && this.running) {
                this.timer = window.setTimeout(this.step.bind(this), 100);
                return;
            }
            this.ticks += 1;
            this.running = true;
            Promise.resolve(this.func()).finally((function() { 
                if (this.mode == 0) {
                    this.running = false;
                }
                this.timer = null;
                if (this.active) {
                    this.timer = window.setTimeout(this.step.bind(this), this.interval);
                }
            }).bind(this));
        },

        stopAndWait: async function(interval = 50)
        {
            this.stop();
            if (!this.running) {
                return;
            }
            return new Promise((resolve) => {
                if (!this.running) {
                    return resolve();
                }
                const timer = setInterval(() => {
                    if (!this.running) {
                        resolve();
                    }
                }, interval);
            });
        },
    }),

    // original code: https://github.com/openwrt/luci/blob/95319793a27a3554be06070db8c6db71c6e28df1/modules/luci-base/htdocs/luci-static/resources/ui.js#L5342
    createHandlerFnEx: function(ctx, fn, opts = { }, ...args)
    {
        if (typeof(fn) === 'string') {
            fn = ctx[fn];
        }
        if (typeof(fn) !== 'function') {
            return null;
        }
        const {
            callback = null,   // callback(btn, result, error)
            keepDisabled = false,
            noSpin = false
        } = opts;
        return L.bind(function() {
            const btn = arguments[args.length].currentTarget;
            if (!noSpin) {
                btn.classList.add('spinning');
            }
            btn.disabled = true;
            if (btn.blur) btn.blur();
            let result, error;
            return Promise
                .resolve()
                .then(() => fn.apply(ctx, arguments))
                .then(r => { result = r; })
                .catch(e => { error = e; })
                .finally(() => {
                    if (!noSpin) {
                        btn.classList.remove('spinning');
                    }
                    if (!keepDisabled) {
                        btn.disabled = false;
                    }
                    if (typeof(callback) === 'function') {
                        callback.call(ctx, btn, result, error);
                    }
                    if (error) {
                        throw error;
                    }
                });
        }, ctx, ...args);
    },
});
