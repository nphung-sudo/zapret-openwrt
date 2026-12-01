'use strict';
'require fs';
'require form';
'require tools.widgets as widgets';
'require uci';
'require ui';
'require view';
'require view.zapret2.tools as tools';
'require view.zapret2.control as control';
'require view.zapret2.lists as lists';

// Settings page: service control, general options, host lists, AutoHostList, advanced, custom.d.
// Each setting lives in one place only; the Overview links here with ?tab=<tab id>.
// The strategy (nfqws options, ports, packet counts) has its own page: strategy.js.

return view.extend({
    svc_info: null,

    load: function()
    {
        return tools.baseLoad(this, (data) => {
            tools.load_feat_env();
            return data;
        });
    },

    render: function(data)
    {
        if (!data) {
            return;
        }
        this.svc_info = data.svc_info;
        tools.execDefferedAction(this.svc_info);

        const app = tools.appName;
        const nfq = (name) => tools.nfqParam(name);   // NFQWS_xxx or NFQWS2_xxx
        const NFQ = tools.nfqName();                   // NFQWS or NFQWS2

        let m, s, o, tabname;

        m = new form.Map(app, tools.AppName + ' - ' + _('Settings'),
            _('Changes take effect after "Save & Apply"; the service restarts automatically if it is running.'));

        s = m.section(form.NamedSection, 'config');
        s.anonymous = true;
        s.addremove = false;

        const F = tools.formHelpers(s, form);

        /* ---------- Control ---------- */

        tabname = 'control_tab';
        s.tab(tabname, _('Control'));

        F.block(tabname, 'control', () => control.render());

        /* ---------- General ---------- */

        tabname = 'main_settings';
        s.tab(tabname, _('General'));

        F.invertedFlag(tabname, 'DISABLE_IPV4', _('Process IPv4'),
            _('Apply the bypass to IPv4 traffic.'), true);

        F.invertedFlag(tabname, 'DISABLE_IPV6', _('Process IPv6'),
            _('Turn on only if your connection has working IPv6.'), false);

        F.heading(tabname, 'log', _('Logging'));

        o = s.taboption(tabname, form.Flag, 'DAEMON_LOG_ENABLE', _('Write daemon logs'),
            _('Debug output of the daemons, shown on the "Log Viewer" page. Keep it off in normal use: it costs CPU and RAM.'));
        o.rmempty = false;
        o.default = 0;

        let current_size = uci.get(app, 'config', 'DAEMON_LOG_SIZE_MAX') || '0';
        let has_valid_value = false;
        let size_list = [ 500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7000 ];
        current_size = parseInt(current_size, 10);
        if (!isNaN(current_size) && current_size > 0) {
            has_valid_value = true;
            if (!size_list.includes(current_size)) {
                size_list.push(current_size);
                size_list.sort((a, b) => a - b);
            }
        }
        o = s.taboption(tabname, form.ListValue, 'DAEMON_LOG_SIZE_MAX', _('Maximum log size'),
            _('The log is stored in RAM (/tmp). It is trimmed when it grows past this size.'));
        o.rmempty = false;
        o.depends('DAEMON_LOG_ENABLE', '1');
        if (!has_valid_value) {
            o.value('', '');
            o.default = '';
        }
        for (let fsize of size_list) {
            o.value('' + fsize, fsize + ' KB');
            if (has_valid_value && fsize === current_size) {
                o.default = '' + fsize;
            }
        }
        o.validate = function(section_id, value) {
            if (!value) {
                return _('Please select maximum log size');
            }
            return true;
        };

        /* ---------- Host lists ---------- */

        tabname = 'hostlist_tab';
        s.tab(tabname, _('Host lists'));

        lists.svc_info = this.svc_info;   // to restart after a list is put in / taken out of the strategy
        F.block(tabname, 'lists', () => lists.render());

        /* ---------- AutoHostList ---------- */

        tabname = 'autohostlist_tab';
        s.tab(tabname, _('AutoHostList'));

        o = s.taboption(tabname, form.Flag, 'MODE_FILTER', _('Use AutoHostList'),
            _('Domains whose connections keep failing are added to the auto list and bypassed from then on.'));
        o.rmempty = false;
        o.default = '0';
        o.validate = function(section_id, value) { return true; };
        o.load = function(section_id) {
            return (uci.get(app, section_id, 'MODE_FILTER') === 'autohostlist') ? '1' : '0';
        };
        o.write = function(section_id, value) {
            return uci.set(app, section_id, 'MODE_FILTER', value === '1' ? 'autohostlist' : 'hostlist');
        };

        // needs incoming packets, which are set on the Strategy page
        if ((uci.get(app, 'config', nfq('TCP_PKT_IN')) || '0').trim() === '0') {
            F.block(tabname, 'auto_pkt_in', () => E('div', { 'class': 'zp-note warn' }, [
                _('"TCP packets in" is 0 on the Strategy page, so AutoHostList sees no failures and adds nothing.') + ' ',
                E('a', { href: tools.settingsUrl('strategy') }, _('Open Strategy') + ' →'),
            ])).depends('MODE_FILTER', '1');
        }

        let add_auto_num = function(param, title, descr) {
            let o = s.taboption(tabname, form.Value, param, title, descr);
            o.rmempty = false;
            o.datatype = 'uinteger';
            o.depends('MODE_FILTER', '1');
            return o;
        };

        if (app == 'zapret2') {
            add_auto_num('AUTOHOSTLIST_INCOMING_MAXSEQ', _('Incoming max. sequence'), 'AUTOHOSTLIST_INCOMING_MAXSEQ');
            add_auto_num('AUTOHOSTLIST_RETRANS_MAXSEQ', _('Retransmission max. sequence'), 'AUTOHOSTLIST_RETRANS_MAXSEQ');
            add_auto_num('AUTOHOSTLIST_RETRANS_RESET', _('Retransmission reset'), 'AUTOHOSTLIST_RETRANS_RESET');
        }
        add_auto_num('AUTOHOSTLIST_RETRANS_THRESHOLD', _('Retransmission threshold'),
            _('Retransmissions in one connection that count as a failure.'));
        add_auto_num('AUTOHOSTLIST_FAIL_THRESHOLD', _('Failure threshold'),
            _('Failures needed before a domain is added.'));
        add_auto_num('AUTOHOSTLIST_FAIL_TIME', _('Failure window (seconds)'),
            _('The failures must happen within this time.'));
        if (app == 'zapret2') {
            add_auto_num('AUTOHOSTLIST_UDP_IN', _('UDP packets in'), 'AUTOHOSTLIST_UDP_IN');
            add_auto_num('AUTOHOSTLIST_UDP_OUT', _('UDP packets out'), 'AUTOHOSTLIST_UDP_OUT');
        }

        o = s.taboption(tabname, form.Flag, 'AUTOHOSTLIST_DEBUGLOG', _('Debug log'),
            _('Record why each domain was added.'));
        o.rmempty = false;
        o.default = 0;
        o.depends('MODE_FILTER', '1');

        F.fileBtns(tabname, '_auto_files', _('Auto host list'), [
            [ _('Edit list'), tools.autoHostListFN, { kind: 'domains', restart: () => tools.serviceActionEx('restart') } ],
            [ _('View debug log'), tools.autoHostListDbgFN ],
        ], _('Domains added automatically. You can remove wrong entries here.'));

        /* ---------- Advanced ---------- */

        tabname = 'advanced_tab';
        s.tab(tabname, _('Advanced'));

        o = s.taboption(tabname, form.Flag, nfq('ENABLE'), _('Enable %s').format(NFQ),
            _('Run the nfqws daemon that alters outgoing packets so the ISP cannot read the domain name. Off means the service runs but bypasses nothing.'));
        o.rmempty = false;
        o.default = 1;

        F.heading(tabname, 'adv', _('Firewall integration'),
            _('Change these only if you know why. The defaults suit most routers.'));

        o = s.taboption(tabname, form.ListValue, 'FWTYPE', _('Firewall type'), 'FWTYPE');
        o.value('nftables', 'nftables');

        o = s.taboption(tabname, form.Flag, 'POSTNAT', _('Process after NAT'),
            _('Queue packets after NAT (POSTNAT). Recommended with nftables.'));
        o.rmempty = false;
        o.default = 1;

        o = s.taboption(tabname, form.ListValue, 'FLOWOFFLOAD', _('Flow offloading'),
            _('none: zapret turns offloading off. donttouch: leave the firewall setting as it is. software/hardware: turn offloading on, while the first packets zapret needs still go to nfqws.'));
        o.value('none',      'none');
        o.value('donttouch', 'donttouch');
        o.value('software',  'software');
        o.value('hardware',  'hardware');

        o = s.taboption(tabname, form.Flag, 'INIT_APPLY_FW', _('Create firewall rules at start'),
            _('Let the init script add the nftables rules (INIT_APPLY_FW).'));
        o.rmempty = false;
        o.default = 0;

        o = s.taboption(tabname, form.Flag, 'FILTER_TTL_EXPIRED_ICMP', _('Drop "TTL exceeded" replies'),
            _('Hide ICMP errors caused by fake packets with a low TTL, so apps do not see connection errors.'));
        o.rmempty = false;
        o.default = 1;

        o = s.taboption(tabname, form.Value, 'WS_USER', _('Daemon user'),
            _('System account the daemons run as.'));
        o.rmempty = false;
        o.datatype = 'string';

        F.heading(tabname, 'marks', _('Packet marks'));

        o = s.taboption(tabname, form.Value, 'DESYNC_MARK', _('Desync mark'),
            _('Mark that nfqws puts on its own packets so they are not queued again.'));
        o.rmempty = false;
        o.validate = function(section_id, value) { return tools.validateMark(value); };

        o = s.taboption(tabname, form.Value, 'DESYNC_MARK_POSTNAT', _('Desync mark after NAT'),
            _('Mark for packets queued after NAT.'));
        o.rmempty = false;
        o.validate = function(section_id, value) { return tools.validateMark(value); };

        F.tabEmptyValue(tabname, 'FILTER_MARK', _('Filter mark'),
            _('Process only packets that carry this mark. Leave empty to process all traffic.'),
            (v) => ((v || '').trim() === '') ? true : tools.validateMark(v));

        /* ---------- custom.d ---------- */

        tabname = 'custom_d_tab';
        s.tab(tabname, 'custom.d');

        o = s.taboption(tabname, form.Flag, 'DISABLE_CUSTOM', _('Use custom.d scripts'),
            _('Shell scripts run by the init script, for example to add extra firewall rules.'));
        o.rmempty = false;
        o.default = '0';
        o.validate = function(section_id, value) { return true; };
        o.load = function(section_id) {
            return (uci.get(app, section_id, 'DISABLE_CUSTOM') === '1') ? '0' : '1';
        };
        o.write = function(section_id, value) {
            return uci.set(app, section_id, 'DISABLE_CUSTOM', value === '1' ? '0' : '1');
        };

        let example = tools.discord_url.map(url => {
            const filename = url.substring(url.lastIndexOf('/') + 1).split('?')[0];
            return '<a target="_blank" rel="noopener" href="' + url + '">' + filename + '</a>';
        }).join(', ');
        F.fileBtns(tabname, '_customd_files', _('Scripts'),
            tools.customdPrefixList.map(num => [ '#' + num, tools.customdFileFormat.format(num.toString()) ]),
            _('Run in order of their number.') + ' ' + _('Example') + ' (#' + tools.discord_num + '): ' + example);

        let map_promise = m.render();
        map_promise.then(node => {
            node.classList.add('fade-in');
            // ?tab=<id> from the links on the Overview page
            let tab = new URLSearchParams(window.location.search).get('tab');
            let link = tab && node.querySelector('.cbi-tabmenu > li[data-tab="' + tab.replace(/[^A-Za-z0-9_]/g, '') + '"] > a');
            if (link) {
                window.setTimeout(() => link.click(), 0);
            }
        });
        return map_promise;
    },

    handleSaveApply: function(ev, mode)
    {
        return tools.saveApplyRestart(this, ev, mode, this.svc_info);
    },
});
