'use strict';
'require baseclass';
'require fs';
'require ui';
'require view.zapret2.tools as tools';
'require view.zapret2.diagnost as diagnost';
'require view.zapret2.updater as updater';

// Service control panel (start/stop, autostart, diagnostics, upgrade, reset).
// Shown on the "Control" tab of the Settings page. The status is read when the panel is
// built and after each action only; there is no periodic polling here.
// Lists, strategy and options are edited on their own tabs/pages, not here.

const btn_action  = 'btn cbi-button-action';
const btn_warning = 'btn cbi-button-negative';
const btn_neutral = 'btn';

return baseclass.extend({
    __init__: function()
    {
        this.btn = { };
        this.pkg_arch = '';
    },

    getStatus: function()
    {
        return tools.promiseAllDict({
            svc_boot  : tools.getInitState(tools.appName),
            svc_info  : tools.getSvcInfo(),
            proc_list : fs.exec('/bin/busybox', [ 'ps' ]),
        }).then(d => {
            if (!d) {
                return null;
            }
            let info = tools.decode_svc_info(d.svc_boot ? true : false, d.svc_info, d.proc_list);
            return (typeof(info) === 'object') ? info : null;
        });
    },

    setBusy: function(flag)
    {
        for (const b of Object.values(this.btn)) {
            b.disabled = flag;
        }
    },

    // badges + button states from a decode_svc_info() result
    update: function(info)
    {
        let b = this.btn;
        this.info = info;
        this.setBusy(false);
        if (!info) {
            this.state_el.innerHTML = '<span class="label-status error">' + _('Unknown') + '</span>';
            this.boot_el.innerHTML = '';
            return;
        }
        let running = info.dmn.inited;
        this.state_el.innerHTML = !running ? '<span class="label-status stopped">' + _('Stopped') + '</span>'
            : (info.dmn.working ? '<span class="label-status running">' + _('Running') + '</span>'
                                : '<span class="label-status starting">' + _('Starting') + '</span>');
        this.boot_el.innerHTML = info.autorun
            ? '<span class="label-status running">' + _('Enabled') + '</span>'
            : '<span class="label-status stopped">' + _('Disabled') + '</span>';
        b.start.disabled   = running;
        b.restart.disabled = !running;
        b.stop.disabled    = !running;
        // one toggle instead of an Enable/Disable pair
        b.boot.textContent = info.autorun ? _('Disable') : _('Enable');
        b.boot.className   = info.autorun ? btn_warning : btn_action;
    },

    refresh: function()
    {
        return this.getStatus().then(info => this.update(info));
    },

    runAction: async function(action, okmsg)
    {
        if ((action === 'start' || action === 'restart') && tools.checkUnsavedChanges()) {
            ui.addNotification(null, E('p', _('You have unapplied changes. Use "Save & Apply" first.')));
            return;
        }
        this.setBusy(true);
        try {
            await tools.serviceActionEx(action, [ ], true);
            ui.addNotification(null, E('p', okmsg), 'info');
        } catch(e) {
            // serviceActionEx already showed the error
        }
        // init scripts return before the daemons are up; give them a moment
        await new Promise(r => setTimeout(r, (action === 'start' || action === 'restart') ? 1500 : 300));
        return this.refresh();
    },

    toggleBoot: function()
    {
        return (this.info?.autorun)
            ? this.runAction('disable', _('Autostart is off.'))
            : this.runAction('enable',  _('Autostart is on.'));
    },

    // Everything back to the package defaults (default strategy included).
    // Switching the strategy, AutoHostList and custom.d have their own pages/tabs.
    dialogReset: function(ev)
    {
        if (tools.checkUnsavedChanges()) {
            ui.addNotification(null, E('p', _('You have unapplied changes')));
            return;
        }
        let make_opt = function(id, title, hint) {
            return E('label', { 'class': 'zp-opt', 'for': id }, [
                E('input', { type: 'checkbox', id: id }),
                E('span', {}, [ title, E('small', {}, hint) ]),
            ]);
        };
        let opts = [
            make_opt('cfg_reset_ipset', _('Also restore host and IP lists'),
                _('Your edited host lists and IP lists are replaced by the package defaults.')),
            make_opt('cfg_erase_autohostlist', _('Clear the AutoHostList'),
                _('Delete all domains collected automatically so far.')),
        ];

        let do_reset = async () => {
            const on = id => document.getElementById(id).checked;
            let flags = '';
            if (on('cfg_reset_ipset'))        flags += '(reset_ipset)';
            if (on('cfg_erase_autohostlist')) flags += '(erase_autohostlist)';
            flags += '(sync)';
            ui.showModal(_('Reset settings to default'), E('p', { 'class': 'spinning' }, _('Applying…')));
            try {
                await tools.serviceActionEx('reset', [ flags ], true);   // no strategy argument: the default one
                if (this.info?.dmn.inited) {
                    await tools.serviceActionEx('restart', [ ], true);
                }
            } catch(e) { }
            window.location.reload();   // the form shows the old values otherwise
        };

        ui.showModal(_('Reset settings to default'), [
            E('div', { 'class': 'cbi-section' }, [
                E('p', {}, _('All settings go back to the package defaults, including the default strategy. Start at boot is kept.')),
                E('div', { 'class': 'zp-opts' }, opts),
                E('div', { 'class': 'zp-note warn' },
                    _('This cannot be undone. To only switch the strategy, use the Strategy page.')),
            ]),
            E('div', { 'class': 'zp-modal-foot' }, [
                E('div', {}, [ E('button', { 'class': btn_neutral, 'click': ui.hideModal }, _('Cancel')) ]),
                E('div', {}, [ E('button', { 'class': btn_warning, 'click': do_reset }, _('Reset settings')) ]),
            ]),
        ]);
    },

    // The panel (DOM). Loads the status and the arch once.
    render: function()
    {
        const mk = (name, cls, text, fn) => {
            this.btn[name] = E('button', { 'class': cls, 'type': 'button', 'click': fn }, text);
            this.btn[name].disabled = true;
            return this.btn[name];
        };
        const row = (title, descr, btns) => E('div', { 'class': 'zp-action-row' }, [
            E('div', { 'class': 'zp-action-title' }, [ ...title, E('small', {}, descr) ]),
            E('div', { 'class': 'zp-action-btns' }, btns),
        ]);
        this.state_el = E('span', { 'class': 'zp-ctl-state' }, E('em', { 'class': 'spinning' }, _('Loading')));
        this.boot_el  = E('span', { 'class': 'zp-ctl-state' });

        let panel = E('div', { 'class': 'zp-actions' }, [
            row([ _('Service'), ' ', this.state_el ], _('Start, restart or stop the DPI bypass daemons.'), [
                mk('start',   btn_action,  _('Start'),   () => this.runAction('start',   _('The service was started.'))),
                mk('restart', btn_action,  _('Restart'), () => this.runAction('restart', _('The service was restarted.'))),
                mk('stop',    btn_warning, _('Stop'),    () => this.runAction('stop',    _('The service was stopped.'))),
            ]),
            row([ _('Start at boot'), ' ', this.boot_el ], _('Start the service automatically when the router boots.'), [
                mk('boot', btn_action, _('Enable'), () => this.toggleBoot()),
            ]),
            row([ _('Diagnostics') ], _('Check which sites open and whether DPI is detected.'), [
                mk('diag', btn_neutral, _('Run diagnostics…'), () => diagnost.openDiagnostDialog(this.pkg_arch)),
            ]),
            row([ _('Package') ], _('Check GitHub for a newer version and install it.'), [
                mk('update', btn_neutral, _('Upgrade…'), () => updater.openUpdateDialog(this.pkg_arch)),
            ]),
            row([ _('Reset to defaults') ], _('Recreate the configuration from the package defaults.'), [
                mk('reset', btn_warning, _('Reset settings…'), (ev) => this.dialogReset(ev)),
            ]),
        ]);

        Promise.all([
            this.getStatus(),
            L.resolveDefault(fs.exec('/bin/cat', [ '/etc/openwrt_release' ]), null),
        ]).then(([ info, rel ]) => {
            this.pkg_arch = rel ? tools.getConfigPar(rel.stdout, 'DISTRIB_ARCH', 'unknown') : 'unknown';
            this.update(info);
        });
        return panel;
    },
});
