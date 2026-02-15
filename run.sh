#!/usr/bin/env bash
set -e

# Load .env file if it exists
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

PORT="${PORT:-3333}"
LOG_FILE=".server.log"

ensure_node() {
  if command -v node > /dev/null 2>&1 && command -v npm > /dev/null 2>&1; then
    echo "[ok] Node.js $(node --version) and npm $(npm --version) found"
    return
  fi

  echo "[!!] Node.js/npm not found"
  echo "[..] Installing Node.js via nvm..."

  # Install nvm if not present
  if [ ! -d "$HOME/.nvm" ]; then
    echo "[..] Installing nvm..."
    curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
  fi

  # Load nvm
  export NVM_DIR="$HOME/.nvm"
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"

  # Install latest LTS
  nvm install --lts
  nvm use --lts

  if command -v node > /dev/null 2>&1 && command -v npm > /dev/null 2>&1; then
    echo "[ok] Node.js $(node --version) and npm $(npm --version) installed"
  else
    echo "[!!] Failed to install Node.js. Please install manually from https://nodejs.org"
    exit 1
  fi
}

check_cli() {
  missing=0
  echo ""
  if command -v claude > /dev/null 2>&1; then
    echo "[ok] Claude Code CLI found"
  else
    echo "[--] Claude Code CLI not installed"
    echo "     Install: npm install -g @anthropic-ai/claude-code"
    missing=1
  fi
  if command -v gemini > /dev/null 2>&1; then
    echo "[ok] Gemini CLI found"
  else
    echo "[--] Gemini CLI not installed"
    echo "     Install: npm install -g @google/gemini-cli"
    missing=1
  fi
  echo ""
  if [ "$missing" = "1" ]; then
    echo "You can also install CLIs from the Settings page in the webapp."
    echo ""
  fi
}

ensure_certs() {
  if [ -f localhost.pem ] && [ -f localhost-key.pem ]; then
    echo "[ok] SSL certificates found"
    return
  fi

  if ! command -v mkcert > /dev/null 2>&1; then
    echo "[..] Installing mkcert..."
    if command -v brew > /dev/null 2>&1; then
      brew install mkcert
    elif command -v apt-get > /dev/null 2>&1; then
      sudo apt-get install -y mkcert
    else
      echo "[!!] Cannot auto-install mkcert. Please install manually:"
      echo "     https://github.com/FiloSottile/mkcert#installation"
      echo "[--] Continuing without HTTPS (Slack OAuth will not work)"
      return
    fi
  fi

  echo "[..] Setting up local CA and generating certificates..."
  mkcert -install
  mkcert localhost
  echo "[ok] SSL certificates created"
}

install_deps() {
  if [ ! -d node_modules ] || [ package.json -nt node_modules ]; then
    echo "[..] Installing project dependencies..."
    npm install
    touch node_modules
    echo "[ok] Dependencies installed"
  fi
}

start_server() {
  install_deps
  if lsof -ti:"$PORT" > /dev/null 2>&1; then
    echo "[ok] Server already running on port $PORT"
  else
    echo "[..] Starting server on port $PORT..."
    nohup node server.js > "$LOG_FILE" 2>&1 &
    sleep 3
    if lsof -ti:"$PORT" > /dev/null 2>&1; then
      echo "[ok] Server started on http://localhost:$PORT"
    else
      echo "[!!] Server failed to start. Check $LOG_FILE"
      exit 1
    fi
  fi
}

stop_server() {
  if lsof -ti:"$PORT" > /dev/null 2>&1; then
    lsof -ti:"$PORT" | xargs kill
    echo "[ok] Server stopped"
  else
    echo "[ok] Server not running"
  fi
}

show_logs() {
  tail -f "$LOG_FILE"
}

case "${1:-}" in
  local)
    ensure_node
    install_deps
    if [ ! -f .env ] && [ -f .env.dist ]; then
      cp .env.dist .env
      echo "[ok] Created .env from .env.dist"
    fi
    ensure_certs
    check_cli
    start_server
    ;;
  start)
    start_server
    ;;
  stop)
    stop_server
    ;;
  restart)
    stop_server
    start_server
    ;;
  logs)
    show_logs
    ;;
  *)
    echo "Usage: ./run.sh {local|start|stop|restart|logs}"
    echo ""
    echo "  local    - First-time setup: check dependencies, install, start server"
    echo "  start    - Start the server (install deps if needed)"
    echo "  stop     - Stop the server"
    echo "  restart  - Restart the server"
    echo "  logs     - Tail the server log"
    exit 1
    ;;
esac
