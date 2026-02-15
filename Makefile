.PHONY: local start stop restart logs test

local:
	@./run.sh local

start:
	@./run.sh start

stop:
	@./run.sh stop

restart:
	@./run.sh restart

logs:
	@./run.sh logs

test:
	@./test/run.sh
