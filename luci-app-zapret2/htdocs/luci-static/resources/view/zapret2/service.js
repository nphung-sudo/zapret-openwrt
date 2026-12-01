'use strict';
'require fs';
'require poll';
'require uci';
'require ui';
'require view';
'require view.zapret2.tools as tools';

// Overview page: read-only. Status, counters, running configuration, things worth a look and
// recent events. Every action lives on the Settings page (Control tab) and the Strategy page.

const LOG_EVERY = 5;   // read the system log on every 5th poll (15 s)

return view.extend({
    POLL: new tools.POLLER( { } ),

    // full = true on page load: also read the things that do not change while the page is open
    // (package list, arch, host counts). The periodic poll only asks ubus + ps,
    // so the router does not run opkg/apk every few seconds.
    getAppStatus: function(full = true)
    {
        let req = {
            svc_boot   : tools.getInitState(tools.appName),
            svc_info   : tools.getSvcInfo(),
            proc_list  : fs.exec('/bin/busybox', [ 'ps' ]),
            uci_data   : uci.load(tools.appName),
        };
        if (full || !this.static_data) {
            req.pkg_dict    = tools.getPackageDict();
            req.sys_info    = fs.exec('/bin/cat', [ '/etc/openwrt_release' ]);
            req.host_counts = tools.getHostCounts();
        }
        return tools.promiseAllDict(req).then(data => {
            if (!data) {
                return data;
            }
            if (req.pkg_dict) {
                this.static_data = {
                    pkg_dict    : data.pkg_dict,
                    sys_info    : data.sys_info,
                    host_counts : data.host_counts,
                };
            } else {
                Object.assign(data, this.static_data);
            }
            return data;
        }).catch(e => {
            ui.addNotification(null, E('p', _('Unable to execute or read contents')
                + ': %s [ %s | %s | %s ]'.format(
                    e.message, tools.execPath, 'tools.getInitState', 'uci.'+tools.appName
            )));
        });
    },

    setAppStatus: function(data, elems = { })
    {
        tools.execDefferedAction();
        let cfg = uci.get(tools.appName, 'config');
        let fail = (msg) => {
            let elem_status = elems.status || document.getElementById('status');
            if (elem_status) {
                elem_status.innerHTML = tools.makeStatusString(null, '', null);
            }
            if (msg) {
                ui.addNotification(null, E('p', msg));
            }
            this.POLL.running = false;
        };
        if (!data || cfg == null || typeof(cfg) !== 'object') {
            return fail(_('Unable to read the contents') + ': setAppStatus()');
        }
        if (typeof(data.svc_info) !== 'object') {
            return fail(_('Unable to read the service info') + ': setAppStatus()');
        }
        if (data.proc_list.code != 0) {
            return fail(_('Unable to read process list') + ': setAppStatus()');
        }
        this.pkg_arch = tools.getConfigPar(data.sys_info?.stdout || '', 'DISTRIB_ARCH', 'unknown');
        let svcinfo = tools.decode_svc_info(data.svc_boot ? true : false, data.svc_info, data.proc_list, cfg);
        if (Number.isInteger(svcinfo)) {
            return fail(_('Error') + ' %s: return code = %s'.format('decode_svc_info', svcinfo + ' '));
        }
        let pids = (svcinfo && svcinfo.dmn) ? svcinfo.dmn.pids : [ ];
        return tools.getStats(pids).then(stats => {
            this.renderDash(svcinfo, cfg, stats, data.host_counts, elems);
        }).finally(() => {
            this.POLL.running = false;
        });
    },

    // packets/s from the queue counter of two polls in a row, plus a short history for the chart
    updateRate: function(stats)
    {
        let now = Date.now();
        if (!stats?.queue) {
            this.rate = null;
            this.last_q = null;
            return;
        }
        if (this.last_q && stats.queue.packets >= this.last_q.packets) {
            let dt = (now - this.last_q.t) / 1000;
            if (dt > 0.5) {
                this.rate = (stats.queue.packets - this.last_q.packets) / dt;
                this.history.push(this.rate);
                if (this.history.length > 40) {
                    this.history.shift();
                }
            }
        }
        this.last_q = { packets: stats.queue.packets, t: now };
    },

    renderDash: function(svcinfo, cfg, stats, host_counts, elems = { })
    {
        this.updateRate(stats);
        let hero = tools.makeHero(svcinfo, cfg, stats);
        let elem_hero = elems.hero || document.getElementById('zp_hero');
        if (elem_hero) {
            elem_hero.innerHTML = `<span class="zp-dot ${hero.cls}"></span>`
                + `<div><div class="zp-hero-title">${hero.title}</div><div class="zp-hero-sub">${hero.sub}</div></div>`;
        }
        let elem_status = elems.status || document.getElementById('status');
        elem_status.innerHTML = tools.makeStatusString(svcinfo, this.pkg_arch, cfg, stats, {
            rate         : this.rate,
            history      : this.history,
            hosts        : host_counts?.hosts,
            auto_hosts   : host_counts?.auto_hosts,
            version      : this.version,
            ver_mismatch : this.ver_mismatch,
        });
    },

    // Recent zapret events from the system log
    renderLog: function(entries, elem = null)
    {
        elem = elem || this.events_el || document.getElementById('zp_events');
        if (!elem) {
            return;
        }
        if (entries == null) {
            elem.innerHTML = '<div class="zp-dim">' + _('The system log could not be read.') + '</div>';
            return;
        }
        if (!entries.length) {
            elem.innerHTML = '<div class="zp-dim">' + _('No zapret events in the system log yet.') + '</div>';
            return;
        }
        elem.innerHTML = '<ul class="zp-events">' + entries.map(e => {
            let lvl = /^(err|crit|alert|emerg)$/.test(e.level) ? 'err' : (e.level === 'warn' ? 'warn' : '');
            return `<li class="${lvl}"><span class="zp-ev-time">${tools.escapeHtml(e.time)}</span>`
                + `<span class="zp-ev-text">${tools.escapeHtml(e.text)}</span></li>`;
        }).join('') + '</ul>';
    },

    refreshLog: function()
    {
        return tools.getRecentLog(12).then(entries => this.renderLog(entries));
    },

    statusPoll: function()
    {
        if (tools.isModalActive() || document.hidden) {
            this.POLL.running = false;
            return;  // not update page when any modal dialog is active or the tab is in the background
        }
        if (this.POLL.ticks % LOG_EVERY === 0) {
            this.refreshLog();
        }
        return this.getAppStatus(false).then(
            L.bind(this.setAppStatus, this)
        );
    },

    load: function()
    {
        return tools.baseLoad(this, (data) => {
            tools.load_feat_env();
            return this.getAppStatus();
        });
    },

    render: function(data)
    {
        if (!data) {
            return;
        }
        let pkgdict = data.pkg_dict;
        if (pkgdict == null) {
            ui.addNotification(null, E('p', _('Unable to enumerate installed packages') + ': render()'));
            return;
        }

        let pkg_ver = pkgdict[tools.appName];
        this.version = (pkg_ver === undefined || pkg_ver == '')
            ? _('unknown version')
            : 'v' + pkg_ver.replace(/-r1$/, '');
        this.ver_mismatch = (pkg_ver != pkgdict['luci-app-'+tools.appName])
            ? 'v' + pkgdict['luci-app-'+tools.appName] : null;
        this.history = [ ];
        this.rate = null;
        this.last_q = null;

        let status_string = E('div', { 'id': 'status', 'name': 'status', 'class': 'zp-dash' });
        let hero_info = E('div', { 'id': 'zp_hero', 'class': 'zp-hero-info' });
        let events = E('div', { 'id': 'zp_events' }, E('em', { 'class': 'spinning' }, _('Loading')));
        this.events_el = events;   // not in the document yet on the first render

        const page = (p) => L.url('admin', 'services', tools.appName, p);
        let cfg = uci.get(tools.appName, 'config') || { };
        let log_link = (tools.cfgStr(cfg, 'DAEMON_LOG_ENABLE') === '1')
            ? E('a', { 'href': page('dmnlog') }, _('Daemon log') + ' →')
            : E('span', { 'class': 'zp-dim' }, _('Detailed nfqws log: turn on "Write daemon logs" in Settings.'));

        this.setAppStatus(data, { status: status_string, hero: hero_info });
        this.refreshLog();

        // 3 s is enough for a status page; each step is ubus + ps + one cat of /proc files
        this.POLL.mode = 1;
        this.POLL.init( L.bind(this.statusPoll, this), 3000 );
        this.POLL.start(1000);   // second sample after 1 s, so the packet rate shows up quickly

        let url1 = 'https://github.com/bol-van/'+tools.appName;
        let url2 = 'https://github.com/nphung-sudo/zapret-openwrt';

        return E([
            E('div', { 'class': 'zp-header fade-in' }, [
                E('h2', {}, tools.AppName),
                E('span', { 'class': 'zp-ver' }, this.version),
                E('span', { 'class': 'zp-links' }, [
                    E('a', { 'href': url1, 'target': '_blank', 'rel': 'noopener' }, 'bol-van/' + tools.appName),
                    E('a', { 'href': url2, 'target': '_blank', 'rel': 'noopener' }, 'nphung-sudo/zapret-openwrt'),
                ]),
            ]),
            E('div', { 'class': 'cbi-section zp-hero fade-in' }, [
                hero_info,
                E('div', { 'class': 'zp-hero-links' }, [
                    E('a', { 'class': 'btn', 'href': page('strategy') }, _('Strategy')),
                    E('a', { 'class': 'btn', 'href': page('settings') }, _('Settings')),
                ]),
            ]),
            E('div', { 'class': 'fade-in' }, [ status_string ]),
            E('div', { 'class': 'zp-panel zp-events-panel fade-in' }, [
                E('div', { 'class': 'zp-panel-head' }, [
                    E('div', { 'class': 'zp-panel-title' }, _('Recent events')),
                    E('div', { 'class': 'zp-panel-tools' }, [
                        log_link,
                        E('button', { 'class': 'btn', 'type': 'button', 'click': () => this.refreshLog() }, _('Refresh')),
                    ]),
                ]),
                events,
            ]),
        ]);
    },

    handleSave     : null,
    handleSaveApply: null,
    handleReset    : null,
});
