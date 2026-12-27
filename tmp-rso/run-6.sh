set -e
python tmp-rso/redo.py
python scripts/sync_trade_values.py
