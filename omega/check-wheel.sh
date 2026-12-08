#!/usr/bin/env sh
# Проверка упаковки: собрать колесо и импортировать пакет из него.
set -eu
cd "$(dirname "$0")/.."
rm -rf dist
uv build --out-dir dist
wheel=$(ls dist/*.whl | head -1)
echo "проверяю $wheel"
uv run --isolated --no-project --with "$wheel" \
    python -c "import hellen_ui, sys; print(hellen_ui.__version__, sys.version.split()[0])"
