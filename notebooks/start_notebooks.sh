#!/bin/bash
# Start all analysis notebooks in pre-executed mode
# Run with: ./start_notebooks.sh

export ALPHA_DB_PATH=/home/mavdi/Documents/work/alpha/data/alpha.db
cd /home/mavdi/Documents/work/alpha/notebooks

ALPHA_DB_PATH=$ALPHA_DB_PATH /tmp/marimo-venv/bin/marimo run 01_data_overview.py --port 2718 --headless &
ALPHA_DB_PATH=$ALPHA_DB_PATH /tmp/marimo-venv/bin/marimo run 02_channel_analysis.py --port 2719 --headless &
ALPHA_DB_PATH=$ALPHA_DB_PATH /tmp/marimo-venv/bin/marimo run 03_feature_analysis.py --port 2720 --headless &
ALPHA_DB_PATH=$ALPHA_DB_PATH /tmp/marimo-venv/bin/marimo run 04_signal_validation.py --port 2721 --headless &

echo "Notebooks started:"
echo "  01_data_overview:     http://localhost:2718"
echo "  02_channel_analysis:  http://localhost:2719"
echo "  03_feature_analysis:  http://localhost:2720"
echo "  04_signal_validation: http://localhost:2721"
wait
