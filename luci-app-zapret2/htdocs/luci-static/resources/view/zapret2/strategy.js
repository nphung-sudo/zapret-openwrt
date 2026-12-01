'use strict';
'require fs';
'require form';
'require uci';
'require ui';
'require view';
'require view.zapret2.tools as tools';

// Strategy page: preset strategies, nfqws options, ports and packet counts.
// A preset is applied with apply-strat.sh, which only touches what the preset sets
// (unlike "Reset settings", which recreates the whole config).

return view.extend({
    svc_info: null,
    strat_list: [ ],

    load: function()
    {
        return tools.baseLoad(this, (data) => {
            tools.load_feat_env();
            return L.resolveDefault(tools.getStratList(), [ ]).then(list => {
                this.strat_list = list || [ ];
                return data;
            });
        });
    },

    applyPreset: async function(name)
    {
        ui.showModal(_('Apply strategy'), E('p', { 'class': 'spinning' }, _('Applying…')));
        let res = await L.resolveDefault(fs.exec(tools.applyStratPath, [ name ]), null);
        if (!res || res.code != 0) {
            ui.hideModal();
            ui.addNotification(null, E('p', _('Unable to apply the strategy: %s').format(
                (res && (res.stderr || res.stdout)) || _('Command failed'))));
            return;
        }
        if (this.svc_info?.dmn.inited) {
            await tools.serviceActionEx('restart');
        }
        window.location.reload();   // show the new values
    },

    confirmPreset: function(name)
    {
        if (!name) {
            return;
        }
        if (tools.checkUnsavedChanges()) {
            ui.addNotification(null, E('p', _('You have unapplied changes. Use "Save & Apply" first.')));
            return;
        }
        ui.showModal(_('Apply strategy'), [
            E('p', {}, _('The %s options, TCP/UDP ports and packet counts are replaced by the preset %s.')
                .format(tools.nfqName(), '<b>' + tools.escapeHtml(name) + '</b>')),
            E('div', { 'class': 'zp-note' },
                _('Host lists, AutoHostList, logging and the other settings stay as they are.')
                + (this.svc_info?.dmn.inited ? ' ' + _('The service restarts afterwards.') : '')),
            E('div', { 'class': 'zp-modal-foot' }, [
                E('div', {}, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')) ]),
                E('div', {}, [ E('button', { 'class': 'btn cbi-button-apply important',
                    'click': () => this.applyPreset(name) }, _('Apply')) ]),
            ]),
        ]);
    },

    render: function(data)
    {
        if (!data) {
            return;
        }
        this.svc_info = data.svc_info;
        tools.execDefferedAction(this.svc_info);

        const app = tools.appName;
        const nfq = (name) => tools.nfqParam(name);
        const NFQ = tools.nfqName();
        const cfg = uci.get(app, 'config') || { };

        let m, s, o;

        m = new form.Map(app, tools.AppName + ' - ' + _('Strategy'),
            _('How nfqws changes the traffic: the preset or your own options, and which ports and packets it gets.'));

        s = m.section(form.NamedSection, 'config');
        s.anonymous = true;
        s.addremove = false;

        const F = tools.formHelpers(s, form);

        /* ---------- presets ---------- */

        F.heading(null, 'preset', _('Preset strategies'),
            _('Presets are ready-made option sets. For Viettel, choose VN_Viettel.'));

        let cur = tools.getCurrentStrat(cfg);
        F.block(null, 'preset', () => {
            let sel = E('select', { 'class': 'cbi-input-select' }, this.strat_list.map(st => {
                let attrs = { value: st };
                if (st === cur) {
                    attrs.selected = true;
                }
                return E('option', attrs, (st === cur) ? st + ' (' + _('current') + ')' : st);
            }));
            let state = cur
                ? _('Current strategy: %s').format('<b>' + tools.escapeHtml(cur) + '</b>')
                : '<em>' + _('No strategy is set.') + '</em>';
            return E('div', { 'class': 'zp-preset' }, [
                E('div', { 'class': 'zp-preset-cur' }, state),
                E('div', { 'class': 'zp-preset-row' }, [
                    sel,
                    E('button', { 'class': 'btn cbi-button-action', 'type': 'button',
                        'click': () => this.confirmPreset(sel.value) }, _('Apply preset…')),
                ]),
            ]);
        });

        // the dashboard checks, shown where they are fixed
        let notes = [ ];
        let opt_now = tools.cfgStr(cfg, nfq('OPT'));
        for (const proto of [ 'tcp', 'udp' ]) {
            let ports = tools.cfgStr(cfg, nfq(proto === 'tcp' ? 'PORTS_TCP' : 'PORTS_UDP'));
            let un = (ports && opt_now) ? tools.unusedPorts(ports, opt_now, proto) : null;
            if (un && un.length) {
                notes.push((proto === 'tcp'
                    ? _('TCP ports %s are queued but no rule of the strategy uses them. Remove them to save CPU.')
                    : _('UDP ports %s are queued but no rule of the strategy uses them. Remove them to save CPU.')).format(un.join(', ')));
            }
        }
        if (notes.length) {
            F.block(null, 'notes', () => E('div', {}, notes.map(n => E('div', { 'class': 'zp-note warn' }, n))));
        }

        /* ---------- options ---------- */

        let opt_param = nfq('OPT');
        F.heading(null, 'opts', _('%s options').format(NFQ),
            _('Command-line options of nfqws. Each "--new" starts a separate rule. Help:')
            + ' <a target="_blank" rel="noopener" href="%s">%s</a>'.format(tools.nfqws_opt_url, tools.nfqws_opt_url));

        o = s.option(form.Button, '_' + opt_param + '_btn', _('Edit options'));
        o.inputtitle = _('Edit');
        o.inputstyle = 'edit btn';
        o.description = _('Editing the options by hand turns the strategy into "Custom".');
        o.onclick = () => new tools.longstrEditDialog({
            cfgsec: 'config',
            cfgparam: opt_param,
            title: opt_param,
            desc: _('One option per line. Placeholders such as &lt;HOSTLIST&gt; are replaced by the package.')
                + '<br/>' + _('Example') + ': <a target="_blank" rel="noopener" href="%s">%s</a>'.format(tools.nfqws_opt_url, tools.nfqws_opt_url),
            rows: 21,
            multiline: 2,
        }).show();

        o = s.option(form.TextValue, '_' + opt_param);
        o.readonly = true;
        o.rows = 16;
        o.wrap = false;
        o.cfgvalue = function(section_id) {
            let value = uci.get(app, section_id, opt_param);
            if (value == null) {
                return '';
            }
            value = value.trim();
            value = value.replace(/\n  --/g, "\n--");
            value = value.replace(/\n --/g, "\n--");
            value = value.replace(/ --/g, "\n--");
            return value;
        };
        o.validate = function(section_id, value) { return true; };
        o.write = function() { };     // saved by the editor dialog
        o.remove = function() { };

        /* ---------- ports and packets ---------- */

        F.heading(null, 'ports', _('Which traffic goes to nfqws'),
            _('Only these destination ports are sent to nfqws. The domain filter inside the strategy is checked after that, so fewer ports and packets mean less CPU load for all devices.'));

        F.tabEmptyValue(null, nfq('PORTS_TCP'), _('TCP ports'),
            _('Comma-separated ports or ranges, e.g. 80,443. Leave empty to not process TCP.'),
            (v) => tools.validatePorts(v));

        F.tabEmptyValue(null, nfq('PORTS_UDP'), _('UDP ports'),
            _('For QUIC (HTTP/3) use 443. Leave empty if the strategy has no UDP rule.'),
            (v) => tools.validatePorts(v));

        o = s.option(form.Value, nfq('TCP_PKT_OUT'), _('TCP packets out'),
            _('How many first outgoing packets of each TCP connection go to nfqws. 0 creates no TCP rule at all, so nothing is bypassed.'));
        o.rmempty = false;
        o.datatype = 'uinteger';

        o = s.option(form.Value, nfq('TCP_PKT_IN'), _('TCP packets in'),
            _('First incoming packets per TCP connection. Needed only for AutoHostList and autottl; 0 otherwise.'));
        o.rmempty = false;
        o.datatype = 'uinteger';

        o = s.option(form.Value, nfq('UDP_PKT_OUT'), _('UDP packets out'),
            _('How many first outgoing packets of each UDP flow go to nfqws.'));
        o.rmempty = false;
        o.datatype = 'uinteger';

        o = s.option(form.Value, nfq('UDP_PKT_IN'), _('UDP packets in'),
            _('First incoming packets per UDP flow. Usually 0.'));
        o.rmempty = false;
        o.datatype = 'uinteger';

        F.heading(null, 'keepalive', _('Keepalive ports'),
            _('Ports whose packets all go to nfqws, not only the first ones. 0 or empty turns it off. Heavy on CPU.'));

        const keep_valid = (v) => ((v || '').trim() === '0' || (v || '').trim() === '') ? true : tools.validatePorts(v);

        o = s.option(form.Value, nfq('PORTS_TCP_KEEPALIVE'), _('TCP keepalive ports'));
        o.rmempty = false;
        o.validate = function(section_id, value) { return keep_valid(value); };

        o = s.option(form.Value, nfq('PORTS_UDP_KEEPALIVE'), _('UDP keepalive ports'));
        o.rmempty = false;
        o.validate = function(section_id, value) { return keep_valid(value); };

        let map_promise = m.render();
        map_promise.then(node => node.classList.add('fade-in'));
        return map_promise;
    },

    handleSaveApply: function(ev, mode)
    {
        return tools.saveApplyRestart(this, ev, mode, this.svc_info);
    },
});
