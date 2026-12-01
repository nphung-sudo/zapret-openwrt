#!/bin/sh
# Apply one preset strategy and keep every other setting.
# Only what the preset block in def-cfg.sh sets is changed (nfqws options, ports, packet counts).
# restore-def-cfg.sh cannot be used for this: it recreates /etc/config/<name> from scratch.
#
# usage: apply-strat.sh <strategy> [nosync]

EXE_DIR=$(cd "$(dirname "$0")" 2>/dev/null || exit 1; pwd)

. $EXE_DIR/comfunc.sh

opt_strat=$1

case "$opt_strat" in
	""|"-"|*[!A-Za-z0-9_.-]*)
		echo "usage: $0 <strategy>" >&2
		exit 1
		;;
esac

if ! grep -qF "\"\$strat\" = \"$opt_strat\"" $EXE_DIR/def-cfg.sh; then
	echo "unknown strategy: $opt_strat" >&2
	exit 2
fi

# set_cfg_nfqws_strat also writes MODE_FILTER=hostlist; keep the user's filter mode (e.g. autohostlist)
cur_mode="$( uci -q get $ZAPRET_CFG_SEC.MODE_FILTER )"

set_cfg_nfqws_strat "$opt_strat" $ZAPRET_CFG_NAME

if [ -n "$cur_mode" ]; then
	uci set $ZAPRET_CFG_SEC.MODE_FILTER="$cur_mode"
	uci commit $ZAPRET_CFG_NAME
fi

logger -p notice -t $ZAP_LOG_TAG "Strategy $opt_strat applied"

if [ "$2" != "nosync" ]; then
	$EXE_DIR/sync_config.sh
fi
exit 0
