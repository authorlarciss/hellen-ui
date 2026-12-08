PY := .venv/bin/python
RUFF := .venv/bin/ruff
MYPY := .venv/bin/mypy
PYTEST := .venv/bin/pytest
LINT_IMPORTS := .venv/bin/lint-imports

.PHONY: install check fmt lint types imports test wheel

install:
	uv sync --extra dev

check: fmt lint types imports test

fmt:
	$(RUFF) format --check .
	$(RUFF) check .

lint:
	$(RUFF) check .

types:
	$(MYPY) .

imports:
	$(LINT_IMPORTS)

test:
	$(PYTEST)

wheel:
	sh omega/check-wheel.sh
