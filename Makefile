.PHONY: setup build test lint demo eval

setup:
	npm ci

build:
	npm run build

test:
	npm test

lint:
	npm run typecheck && npm run lint

demo:
	npm run seed && npm run demo

eval:
	npm run eval
