'use strict';
'require baseclass';
'require fs';
'require poll';
'require uci';
'require ui';
'require view';
'require view.zapret2.tools as tools';

const btn_style_neutral  = 'btn';
const btn_style_action   = 'btn cbi-button-action';
const btn_style_positive = 'btn cbi-button-save important';
const btn_style_negative = 'btn cbi-button-reset important';
const btn_style_warning  = 'btn cbi-button-negative';
const btn_style_success  = 'btn cbi-button-success important';

const fn_dwc_sh   = '/opt/'+tools.appName+'/dwc.sh';

return baseclass.extend({
    appendLog: function(msg, end = '\n')
    {
        this.logArea.value += msg + end;
        this.logArea.scrollTop = this.logArea.scrollHeight;
    },

    setBtnMode: function(check1, check2, cancel)
    {
        this.btn_dpicheck.disabled   = check1  ? false : true;
        this.btn_sitescheck.disabled = check2  ? false : true;
        this.btn_cancel.disabled     = cancel  ? false : true;
    },

    dpiCheck: async function()
    {
        this._action = 'dpiCheck';
        this.setBtnMode(0, 0, 0);
        this.appendLog('DPI check [tcp 16-20]...');
        this.appendLog('Original sources: https://github.com/hyperion-cs/dpi-checkers');
        this.appendLog('WEB-version: https://hyperion-cs.github.io/dpi-checkers/ru/tcp-16-20/');
        let cmd = [ fn_dwc_sh ];
        let dns_ip = document.getElementById('cfg_resolve_dns').value;
        if (dns_ip) {
            cmd.push(...[ '-d', dns_ip.trim() ]);
        }
        //cmd.push('-R');  // show recommendations
        return tools.execAndRead({
            cmd: cmd,
            log: '/tmp/'+tools.appName+'_dwc.log',
            logArea: this.logArea,
            callback: this.execAndReadCallback,
            ctx: this,
        });
    },

    sitesCheck: async function()
    {
        this._action = 'dpiCheck';
        this.setBtnMode(0, 0, 0);
        this.appendLog('Sites check...');
        let cmd = [ fn_dwc_sh ];
        let dns_ip = document.getElementById('cfg_resolve_dns').value;
        if (dns_ip) {
            cmd.push(...[ '-d', dns_ip.trim() ]);
        }
        cmd.push('-s');  // mode: check sites
        return tools.execAndRead({
            cmd: cmd,
            log: '/tmp/'+tools.appName+'_dwc.log',
            logArea: this.logArea,
            callback: this.execAndReadCallback,
            ctx: this,
        });
    },

    execAndReadCallback: function(rc, txt = '')
    {
        this.setBtnMode(1, 1, 1);
        if (rc == 0 && txt) {
            this.appendLog('=========================================================');
            return;
        }
        if (rc >= 500) {
            if (txt) {
                this.appendLog(txt.startsWith('ERROR') ? txt : 'ERROR: ' + txt);
            } else {
                this.appendLog('ERROR: ' + this._action + ': Terminated with error code = ' + rc);
            }
        } else {
            this.appendLog('ERROR: Process finished with retcode = ' + rc);
        }
        this.appendLog('=========================================================');
    },

    openDiagnostDialog: function(pkg_arch)
    {
        this.pkg_arch = pkg_arch;

        let DNS_LIST = [
            [ '8.8.8.8',         'Google' ],
            [ '8.8.4.4',         'Google' ],
            [ '1.1.1.1',         'Cloudflare' ],
            [ '1.0.0.1',         'Cloudflare' ],
            [ '9.9.9.9',         'Quad9' ],
            [ '149.112.112.112', 'Quad9' ],
            [ '208.67.222.222',  'OpenDNS' ],
            [ '208.67.220.220',  'OpenDNS' ],
            [ '8.26.56.26',      'Comodo' ],
            [ '8.20.247.20',     'Comodo' ],
            [ '64.6.64.6',       'Verisign' ],
            [ '64.6.65.6',       'Verisign' ],
        ];
        let dns_list = [ ];
        dns_list.push( E('option', { value: '' }, [ _('Router default') ] ) );
        for (let [ ip, name ] of DNS_LIST) {
            dns_list.push( E('option', { value: ip }, [ ip + ' – ' + name ] ));
        }
        let resolve_dns = E('div', { 'class': 'zp-field' }, [
            E('label', { 'for': 'cfg_resolve_dns' }, _('Resolve domains via')),
            E('select', { id: 'cfg_resolve_dns', 'class': 'cbi-input-select' }, dns_list),
        ]);

        let about = E('div', { 'class': 'zp-note' }, [
            E('div', {}, _('Sites check: opens a list of test sites through the router and reports which ones fail.')),
            E('div', {}, _('DPI check: runs the TCP 16-20 test by hyperion-cs/dpi-checkers.')),
            E('div', {}, _('Both test lists were made for Russian ISPs, so on other networks the results are only a rough guide.')),
        ]);

        this.logArea = E('textarea', {
            'id': 'widget.modal_content',
            'class': 'zp-log',
            'readonly': true,
            'rows': 24,
            'wrap': 'off',
        });

        this.btn_cancel = E('button', {
            'id': 'btn_cancel',
            'name': 'btn_cancel',
            'class': btn_style_neutral,
        }, _('Close'));
        this.btn_cancel.onclick = ui.hideModal;

        this.btn_dpicheck = E('button', {
            'id': 'btn_dpicheck',
            'name': 'btn_dpicheck',
            'class': btn_style_action,
        }, _('DPI check'));
        this.btn_dpicheck.onclick = ui.createHandlerFn(this, this.dpiCheck);

        this.btn_sitescheck = E('button', {
            'id': 'btn_sitescheck',
            'name': 'btn_sitescheck',
            'class': btn_style_action,
        }, _('Sites check'));
        this.btn_sitescheck.onclick = ui.createHandlerFn(this, this.sitesCheck);
        
        ui.showModal(_('Diagnostics'), [
            E('div', { 'class': 'cbi-section' }, [
                about,
                resolve_dns,
                this.logArea,
            ]),
            E('div', { 'class': 'zp-modal-foot' }, [
                E('div', {}, [
                    this.btn_sitescheck,
                    this.btn_dpicheck,
                ]),
                E('div', {}, [
                    this.btn_cancel,
                ]),
            ]),
        ]);
    }    
});
