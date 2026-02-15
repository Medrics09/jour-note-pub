<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="public/logo-light.svg">
    <img alt="JourNote" src="public/logo-light.svg" height="80">
  </picture>
  <br><br>
  <a href="https://github.com/Medrics09/jour-note/actions/workflows/tests.yml">
    <img src="https://github.com/Medrics09/jour-note/actions/workflows/tests.yml/badge.svg" alt="Tests">
  </a>
</p>

A local-first journaling and project management tool. Capture notes, meeting minutes, and chat messages, organize them into projects, and generate AI-powered conclusions using Claude Code or Gemini CLI.

## Features

- **Notes** -- Create, tag, and filter daily notes with rich text
- **Calendar view** -- Browse notes by date
- **Projects** -- Group notes into projects with configurable project types
- **AI conclusions** -- Generate project summaries using Claude Code or Gemini CLI
- **Reminders** -- Browser notifications on a per-day/time schedule
- **Data sources** -- Import meeting notes and chat messages from local JSON files
- **Google Calendar sync** -- Pull calendar events as notes (OAuth)
- **GitLab sync** -- Import merged merge requests as notes
- **Slack sync** -- Import channel messages as chat notes, with Lattice feedback detection
- **Multi-user mode** -- Optional login/registration with per-user data isolation
- **Fully local** -- All data stored in a local SQLite database, nothing leaves your machine unless you use AI features

## Prerequisites

- **`curl`** -- required for auto-installing Node.js (pre-installed on macOS and most Linux distros)
- **`lsof`** -- required for start/stop server management (pre-installed on macOS, most Linux distros)
- [Node.js](https://nodejs.org/) (v18+) -- auto-installed via nvm if not found
- At least one CLI agent for AI conclusions (optional):
  - [Claude Code](https://github.com/anthropics/claude-code): `npm install -g @anthropic-ai/claude-code`
  - [Gemini CLI](https://github.com/google-gemini/gemini-cli): `npm install -g @google/gemini-cli`

## Quick Start

```bash
git clone <repo-url> && cd jour-note

# With make
make local

# Without make
./run.sh local
```

This will:
1. Auto-install Node.js (if needed)
2. Install npm packages
3. Generate local HTTPS certificates via [mkcert](https://github.com/FiloSottile/mkcert) (installed automatically, needed for Slack OAuth)
4. Start the server at **http://localhost:3333**

On first run you'll be prompted for your macOS keychain password to install the local certificate authority -- this is a one-time step.

### Available commands

| Command | Description |
|---|---|
| `local` | First-time setup: install Node.js, dependencies, HTTPS certs, check CLIs, start server |
| `start` | Start the server (install deps if needed) |
| `stop` | Stop the server |
| `restart` | Restart the server |
| `logs` | Tail the server log |

All commands work with both `make <command>` and `./run.sh <command>`.

### Manual start

```bash
npm install
node server.js
```

## Multi-User Mode

By default the app runs in single-user mode with a default account. To enable multi-user mode with login and registration:

1. Copy `.env.dist` to `.env` (done automatically by `make local`)
2. Edit `.env`:

```env
MULTI_USER=true
JWT_SECRET=<a-strong-random-string>
```

3. Restart the server

Each user gets isolated data -- notes, projects, settings, and integrations are all per-user. The default credentials (configurable in `.env`) are:

- **Username**: `admin`
- **Password**: `changeme`

## Integrations

All integrations are configured in the **Settings** page. Auto-sync runs on server start and every 24 hours for all enabled integrations.

### Google Calendar

Syncs calendar events as meeting notes. Supports filtering by keywords, attendee count, email domain, and separate vacation/sick leave detection.

**Setup:**
1. Create an OAuth 2.0 app in the [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
2. Enable the Google Calendar API and Google Docs API
3. Add `http://localhost:3333/api/google/callback` as an authorized redirect URI
4. Enter Client ID, Client Secret, and Calendar ID in **Settings > Google Calendar**
5. Click **Authorize** and complete the OAuth flow

The refresh token does not expire as long as your Google Cloud OAuth app is set to "Production" status. Apps left in "Testing" status have tokens that expire after 7 days.

### GitLab

Imports merged merge requests as notes. Supports filtering by project, target branch, user role, and date field.

**Setup:**
1. Create a [Personal Access Token](https://docs.gitlab.com/ee/user/profile/personal_access_tokens.html) with `read_api` scope
2. Enter your GitLab URL, token, and username in **Settings > GitLab**

### Slack

Imports channel messages as chat notes. Only your own messages are imported. Lattice bot feedback messages (containing "Praise:") are automatically tagged with a "Feedback" label.

**Setup (OAuth -- recommended for multi-user):**
1. Create a [Slack App](https://api.slack.com/apps) with User Token Scopes: `channels:history`, `channels:read`, `groups:history`, `groups:read`, `im:history`, `im:read`, `users:read`
2. Add `https://localhost:3443/api/slack/callback` as a redirect URL in the app's OAuth settings
3. Enter the app's Client ID and Client Secret in **Settings > Slack**
4. Click **Authorize** -- each user authorizes with their own Slack account

HTTPS on port 3443 is set up automatically by `make local` via mkcert. The main app continues to run on HTTP port 3333.

**Setup (manual token):**
1. Create a Slack App with the same scopes as above
2. Install the app to your workspace
3. Copy the User OAuth Token (`xoxp-...`) from the app's OAuth & Permissions page
4. Paste it in **Settings > Slack > Manual token**

**Options:**
- Select which channels to sync (with search and DM filtering)
- "Only threads I started" -- skip thread replies unless you started the thread
- Chat notes are excluded from AI report generation by default (toggle "Include chat" in the project reports tab)

### Data Sources

Import meeting notes and chat messages from local JSON directories. See the template files in Settings for the expected format.

## CLI Agents

CLI agents are used to generate AI-powered project conclusions. You can install and configure them from **Settings > General** in the webapp, or manually:

```bash
# Claude Code
npm install -g @anthropic-ai/claude-code
claude  # authenticate on first run

# Gemini CLI
npm install -g @google/gemini-cli
gemini  # authenticate on first run
```

Select your preferred agent in Settings. You can also configure which tools the agent is allowed to use.

## Configuration

All configuration is managed through the **Settings** page:

| Tab | Description |
|---|---|
| **General** | Display name, CLI agent selection, tool permissions |
| **Data Sources** | Paths to meeting notes and chat message directories, auto-sync status |
| **Google Calendar** | OAuth credentials, calendar sync filters |
| **GitLab** | Personal access token, project and branch filters |
| **Slack** | OAuth or manual token, channel selection, thread filters |
| **Reminders** | Browser notification schedules |
| **Account** | Username, password |
| **Danger Zone** | Clear data, delete account |

### Environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3333` | HTTP server port |
| `HTTPS_PORT` | `3443` | HTTPS server port (for OAuth callbacks) |
| `MULTI_USER` | `false` | Enable multi-user login/registration |
| `JWT_SECRET` | | Secret for signing auth tokens (required when `MULTI_USER=true`) |
| `DEFAULT_USER` | `admin` | Default username (created on first start) |
| `DEFAULT_PASSWORD` | `changeme` | Default password |

## Platform Support

### macOS

Works out of the box. `mkcert` is installed automatically via Homebrew.

### Linux

Works out of the box. Requires `lsof` and `curl` (pre-installed on most distros), and `xdg-open` for the "Reveal documents" feature. `mkcert` is installed via `apt-get` if available.

```bash
# Debian/Ubuntu -- if lsof or curl are not installed
sudo apt install lsof curl
```

### Windows

Use **WSL** (Windows Subsystem for Linux). Open PowerShell as admin and run:

```powershell
wsl --install
```

Then open the WSL terminal and follow the Linux/macOS instructions above.

## Data Storage

- **Database**: `db/yourNote.sqlite` (SQLite)
- **Backups**: `db/backups/` (created automatically during sync)
- **Documents**: `documents/` (project file attachments)

## License

MIT
