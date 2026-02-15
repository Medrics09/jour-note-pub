#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DIR"

# Load test env
set -a
source .env.test
set +a

cleanup() {
  if [ -n "${SERVER_PID:-}" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -f "$DIR/$DB_PATH" "$DIR/${DB_PATH}-shm" "$DIR/${DB_PATH}-wal"
}
trap cleanup EXIT

EXIT_CODE=0

run_suite() {
  local suite_name="$1"
  local multi_user="$2"
  local test_file="$3"

  echo ""
  echo "=== $suite_name ==="
  echo ""

  # Clean DB
  rm -f "$DIR/$DB_PATH" "$DIR/${DB_PATH}-shm" "$DIR/${DB_PATH}-wal"

  # Start server
  MULTI_USER="$multi_user" node server.js &
  SERVER_PID=$!

  # Wait for server to be ready
  for i in $(seq 1 30); do
    if curl -s "http://localhost:$PORT/api/auth/me" > /dev/null 2>&1; then
      break
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "Server failed to start"
      EXIT_CODE=1
      return
    fi
    sleep 0.2
  done

  # Run tests
  MULTI_USER="$multi_user" node --test "$test_file" || EXIT_CODE=$?

  # Stop server
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
  unset SERVER_PID
}

# Suite 1: Single-user mode
run_suite "Single-user API tests" "false" "test/api.test.js"

# Suite 2: Multi-user mode
run_suite "Multi-user API tests" "true" "test/multi-user.test.js"

echo ""
if [ "$EXIT_CODE" -eq 0 ]; then
  echo "All tests passed."
else
  echo "Some tests failed."
fi

exit $EXIT_CODE
